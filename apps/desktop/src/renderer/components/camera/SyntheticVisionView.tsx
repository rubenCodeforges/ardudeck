/**
 * Synthetic-vision view: a Garmin-SVT-style 3D terrain world locked to one
 * vehicle's GPS position and attitude, with the same overlay stack as the live
 * camera feed drawn on top. Needs no configured camera source — only a position
 * fix — so it works for any vehicle, and is the natural fallback when a real
 * feed is unavailable.
 *
 * The Three.js scene runs its own rAF loop reading a pose ref (so high-rate
 * attitude updates drive the camera without re-mounting anything). Terrain is
 * streamed from the DEM around the vehicle and rebuilt as it travels.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMissionStore } from '../../stores/mission-store';
import { useMapHomeStore } from '../map/instruments/registry';
import { resolveHudHome } from './hud/home-readout';
import type { OsdLayers } from '../../../shared/camera-types';
import { useFcOsdStore } from '../../stores/fc-osd-store';
import { FcOsdOverlay } from './FcOsdOverlay';
import type { FleetVehicle } from '../../hooks/useFleet';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useSmoothTelemetry } from '../../perf/render-governor';
import { useConnectionStore } from '../../stores/connection-store';
import { getVehicleClass } from '../../../shared/telemetry-types';
import { useFleetTelemetryStore } from '../../stores/fleet-telemetry-store';
import { useCameraStore } from '../../stores/camera-store';
import { useHudStore } from '../../stores/hud-store';
import { COMPACT_BELOW_PX, useBoxSize } from './hud/use-box-size';
import { useMapKeysStore } from '../../stores/map-keys-store';
import { CameraOverlays } from './CameraOverlays';
import { createSvtScene, type SvtScene, type SvtPose } from './svt/svt-scene';
import type { Svt3dTilesSceneConfig, Svt3dTilesState } from './svt/svt-3d-tiles';
import { createFramePoseBus } from './hud3d/frame-pose-bus';
import { isValidCustomTilesUrl, valid3dTilesMode } from './svt/svt-3d-tiles-sources';
import { TAWS_CAUTION_M, type TerrainAlert } from './svt/svt-taws';
import { offerTourOnAppear } from '../../stores/tours-store';
import { useSettingsStore } from '../../stores/settings-store';
import {
  approxDistanceM,
  buildTerrainGeometry,
  loadElevationGrid,
  lonLatToLocal,
  sampleElevation,
  SVT_QUALITY,
  SVT_REBUILD_DISTANCE_M,
  type ElevationGrid,
  type SvtQuality,
} from './svt/svt-terrain';
import { loadDrapeRings, recenterDistanceM, validImagery } from './svt/svt-satellite';
import { loadBuildings, buildBuildingsGeometry, cancelBuildingLoads, BUILDINGS_RECENTER_M, type Building } from './svt/svt-buildings';
import { exclusionZonesFor } from '../../three/scene-model-exclusion';
import { validBuildings } from './svt/svt-building-sources';
import { AttitudeTrack, PositionTrack, RateMeter, VehicleClock, type AttitudeInput, type PositionInput, type LeanKind } from './svt/svt-motion';
import { SvtRateNotice } from './svt/SvtRateNotice';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { useTranslation } from 'react-i18next';
import { observeSettledResize } from '../../utils/observe-settled-resize';
import { subscribeTerrainChanged, useTileSourceStore } from '../../stores/tile-source-store';
import { meshesFor, useSceneMeshStore } from '../../stores/scene-mesh-store';

/**
 * Module-level cache of the last loaded terrain grid per vehicle. Grids are plain
 * data (not GPU resources), so they survive this component unmounting/remounting
 * across screen switches — a remount rebuilds the mesh from the cached grid
 * instantly instead of re-fetching and re-decoding tiles. Bounded to a few
 * vehicles so it never grows unbounded.
 */
const gridCache = new Map<string, ElevationGrid>();
/** Offset from a vehicle's reported MSL to the terrain model, per vehicle: each one has its own home and baro datum. */
// homeMsl (MSL minus height above home) is the reference the offset was taken against;
// when it moves (SITL/EKF origin settling, home reset) the offset is stale and is redone.
const datumByVehicle = new Map<string, { offset: number; fromGround: boolean; homeMsl: number; refGround: number; at: [number, number]; lift: number | null }>();
const DATUM_REF_JUMP_M = 20;
// The eye may never sit further than this from (home terrain + height above home):
// a stale or missing datum otherwise flies the camera at raw MSL, hundreds of metres off.
const EYE_REF_TOLERANCE_M = 30;
subscribeTerrainChanged(() => gridCache.clear());
const GRID_CACHE_MAX = 6;
/** Cache EGM96 geoid undulation (metres) per ~0.25 deg cell so re-anchoring is instant. */
const geoidCache = new Map<string, number>();

async function lookupGeoidUndulation(lat: number, lon: number): Promise<number> {
  const key = `${Math.round(lat * 4)}:${Math.round(lon * 4)}`;
  const cached = geoidCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const fn = window.electronAPI?.getGeoidUndulation;
    if (!fn) return 0;
    const n = await fn(lat, lon);
    const val = Number.isFinite(n) ? n : 0;
    geoidCache.set(key, val);
    return val;
  } catch {
    return 0;
  }
}

function cacheGrid(key: string, grid: ElevationGrid): void {
  gridCache.delete(key);
  gridCache.set(key, grid);
  while (gridCache.size > GRID_CACHE_MAX) {
    const oldest = gridCache.keys().next().value;
    if (oldest === undefined) break;
    gridCache.delete(oldest);
  }
}

interface SyntheticVisionViewProps {
  vehicle: FleetVehicle | null;
  /** True when this view's vehicle is the active selection (enables the full HUD). */
  isPrimary: boolean;
  osd: OsdLayers;
  /** Grid mode: clicking the tile activates the vehicle. */
  onActivate?: () => void;
  /** Cargo camera overlays; off in the map's Vision instrument. */
  moduleOverlays?: boolean;
  /** Rendered inside the view with its canvas and container, for the stream window's publisher. */
  streamSlot?: (refs: { canvasRef: RefObject<HTMLCanvasElement>; containerRef: RefObject<HTMLDivElement> }) => ReactNode;
}

/** Beyond this a position sample is a teleport (new vehicle, first fix), not
 * motion, and the buffer restarts instead of gliding across the world. */
const SNAP_DIST_M = 250;

/** Terrain clearance below this raises the caution chip, the order of
 * magnitude general-aviation synthetic vision annunciates at. */
const TERRAIN_CAUTION_M = 30;

/** Render floor above the DEM: a rover's camera mast, an aircraft's clearance. */
const ROVER_EYE_M = 1;
const AIR_EYE_M = 2;

/** ATTITUDE yaw (deg, may be signed) wrapped to a compass heading; falls back
 * to the VFR_HUD heading when yaw is not being streamed. */
function headingFrom(yawDeg: number, fallbackDeg: number): number {
  if (yawDeg === 0) return fallbackDeg;
  return ((yawDeg % 360) + 360) % 360;
}

/** Latitude and longitude from the same message as the velocity. The raw GPS fix
 * arrives on its own schedule: pairing it with a newer velocity restarts the
 * dead reckoning from an old place, which throws the camera backwards. */
function fixFrom(gps: { lat: number; lon: number }, position: { lat: number; lon: number }): { lat: number; lon: number } {
  const source = position.lat !== 0 || position.lon !== 0 ? position : gps;
  return { lat: source.lat, lon: source.lon };
}

/**
 * Eye height in the terrain model's frame. Normally reported MSL plus the datum offset, but
 * never trusted past (home terrain + height above home): without a datum, or with a stale one,
 * that reference is used instead. Without any terrain reference only the height above home is known.
 */
export function eyeMslFor(altMsl: number, heightAboveHome: number, datumOffset: number, refGround: number): number {
  const fromRef = Number.isFinite(refGround) ? refGround + heightAboveHome : NaN;
  const fromDatum = Number.isFinite(datumOffset) ? altMsl + datumOffset : NaN;
  if (Number.isFinite(fromDatum) && (!Number.isFinite(fromRef) || Math.abs(fromDatum - fromRef) <= EYE_REF_TOLERANCE_M)) return fromDatum;
  if (Number.isFinite(fromRef)) return fromRef;
  return heightAboveHome;
}

interface AlertHold {
  level: TerrainAlert['level'];
  since: number;
  shown: TerrainAlert;
  clearAt: number;
}
const ALERT_RAISE_MS = 1000;
const ALERT_CLEAR_MS = 2000;

/** An alert shows after holding for ALERT_RAISE_MS and clears ALERT_CLEAR_MS after it ends, so it never blinks. */
function debounceAlert(h: AlertHold, raw: TerrainAlert, now: number): TerrainAlert {
  if (raw.level !== h.level) {
    h.level = raw.level;
    h.since = now;
  }
  const rank = { none: 0, caution: 1, warning: 2 } as const;
  if (raw.level !== 'none' && now - h.since >= ALERT_RAISE_MS && rank[raw.level] >= rank[h.shown.level]) {
    h.shown = raw;
    h.clearAt = now + ALERT_CLEAR_MS;
  } else if (raw.level !== 'none' && raw.level === h.shown.level) {
    h.shown = raw;
    h.clearAt = now + ALERT_CLEAR_MS;
  } else if (h.shown.level !== 'none' && now >= h.clearAt) {
    h.shown = raw.level !== 'none' && now - h.since >= ALERT_RAISE_MS ? raw : { level: 'none', seconds: NaN };
    h.clearAt = now + ALERT_CLEAR_MS;
  }
  return h.shown;
}

/** A lost graphics context that has not come back by itself after this long gets a new one. */
const CONTEXT_WAIT_MS = 1500;
/** Frames in a row that may fail before the scene is built anew. */
const MAX_BAD_FRAMES = 5;
/** More new starts than this within a minute: the fault stays, and the pilot decides. */
const MAX_RESTARTS_PER_MIN = 4;

/** Newest data older than this is no basis for a picture of now. */
const OLD_ATTITUDE_MS = 1500;
const OLD_POSITION_MS = 2500;

/** Keeps the view alive: whatever breaks it, it starts again by itself. */
export function SyntheticVisionView(props: SyntheticVisionViewProps) {
  const { t } = useTranslation();
  const [life, setLife] = useState(0);
  const [gaveUp, setGaveUp] = useState(false);
  const restartsRef = useRef<number[]>([]);
  const restart = useCallback((why: string) => {
    const now = performance.now();
    console.error(`[SVT] starting again: ${why}`);
    restartsRef.current = [...restartsRef.current.filter((at) => now - at < 60_000), now];
    if (restartsRef.current.length > MAX_RESTARTS_PER_MIN) setGaveUp(true);
    else setLife((n) => n + 1);
  }, []);
  if (gaveUp) {
    return (
      <div className="relative h-full w-full bg-black">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
          <div className="text-sm on-dark text-amber-300">{t('camera:svt.stopped')}</div>
          <button
            type="button"
            className="rounded bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
            onClick={(e) => { e.stopPropagation(); restartsRef.current = []; setGaveUp(false); setLife((n) => n + 1); }}
          >
            {t('camera:svt.startAgain')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <ErrorBoundary key={life} fallback={(error) => <Restarting why={error.message} restart={restart} />}>
      <LiveSyntheticVision {...props} onBroken={restart} />
    </ErrorBoundary>
  );
}

function Restarting({ why, restart }: { why: string; restart: (why: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => restart(why), 500);
    return () => clearTimeout(timer);
  }, [why, restart]);
  return <div className="h-full w-full bg-black" />;
}

function LiveSyntheticVision({ vehicle, isPrimary, osd, onActivate, streamSlot, moduleOverlays = true, onBroken }: SyntheticVisionViewProps & { onBroken: (why: string) => void }) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SvtScene | null>(null);
  const poseRef = useRef<SvtPose | null>(null);
  const gridCenterRef = useRef<{ lat: number; lon: number } | null>(null);
  // Monotonic token so only the newest in-flight load applies — a cancelled or
  // superseded load can never wedge the view on "loading" (important in swarms,
  // where active-vehicle churn cancels loads for parked vehicles that then never
  // move enough to re-trigger).
  const loadTokenRef = useRef(0);
  // The scene is static between inputs: the loop repaints only when the pose,
  // viewport or terrain changed, instead of burning GPU at display rate.
  const dirtyRef = useRef(true);
  // Position and attitude arrive at different rates and fill each other's gaps, see svt-motion.
  const leanKindRef = useRef<LeanKind>('none');
  const [tracks] = useState(() => {
    const att = new AttitudeTrack();
    return { att, pos: new PositionTrack(SNAP_DIST_M, att, () => leanKindRef.current) };
  });
  const posTrackRef = useRef(tracks.pos);
  const attTrackRef = useRef(tracks.att);
  /** Arrival of the last message of each kind, changed or not. */
  const heardRef = useRef({ att: 0, pos: 0 });
  const [oldForS, setOldForS] = useState(0);
  const onBrokenRef = useRef(onBroken);
  onBrokenRef.current = onBroken;
  const posRateRef = useRef(new RateMeter());
  const attRateRef = useRef(new RateMeter());
  // Offset between the vehicle's altitude reference and the DEM's, measured
  // while it sits on the ground: SITL origins, baro drift and geoid models all
  // shift one against the other.
  const datumOffsetRef = useRef(0);
  const datumKnownRef = useRef(false);
  // Terrain height of the vehicle's height-above-home reference; NaN until a terrain patch is in.
  const refGroundRef = useRef(NaN);
  const [heightRefKnown, setHeightRefKnown] = useState(false);
  const [clearanceM, setClearanceM] = useState(NaN);
  const [terrainAlert, setTerrainAlert] = useState<TerrainAlert>({ level: 'none', seconds: NaN });

  const tourPromptsOn = useSettingsStore((st) => st.tourPromptsEnabled);
  useEffect(() => {
    const timer = setTimeout(() => offerTourOnAppear('vision-terrain-v013', tourPromptsOn), 1200);
    return () => clearTimeout(timer);
  }, [tourPromptsOn]);
  // Read inside the render loop, which is set up once.
  const tawsLiveRef = useRef(false);
  const alertHoldRef = useRef<AlertHold>({ level: 'none', since: 0, shown: { level: 'none', seconds: NaN }, clearAt: 0 });
  // Published to React at ~30 Hz for the world-locked HUD overlay, which has to
  // sit on the same interpolated terrain or its symbology swims.
  const shownRef = useRef<SvtPose | null>(null);
  const [shownPose, setShownPose] = useState<SvtPose | null>(null);
  const publishAtRef = useRef(0);
  const isPrimaryRef = useRef(isPrimary);
  isPrimaryRef.current = isPrimary;
  const hasStreamSlotRef = useRef(streamSlot != null);
  hasStreamSlotRef.current = streamSlot != null;
  const [terrainStatus, setTerrainStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  // The SVT camera's vertical FOV, captured on mount so the world-locked HUD
  // overlay can drive its own camera with the exact same fov (zero calibration).
  const [svtFov, setSvtFov] = useState(62);
  const satellite = useCameraStore((s) => s.svtSatellite);
  const imagery = useCameraStore((s) => validImagery(s.svtImagery));
  const quality = useCameraStore((s) => s.svtQuality);
  const buildingsSource = useCameraStore((s) => validBuildings(s.svtBuildings));
  const roofImagery = useCameraStore((s) => s.svtRoofImagery);
  const facades = useCameraStore((s) => s.svtFacades);
  const tiles3dMode = useCameraStore((s) => valid3dTilesMode(s.svt3dTilesMode));
  const customTilesUrl = useCameraStore((s) => s.svtCustomTilesUrl);
  const customTilesAttribution = useCameraStore((s) => s.svtCustomTilesAttribution);
  const tiles3dHeightOffsetM = useCameraStore((s) => s.svt3dTilesHeightOffsetM);
  const google3dTilesKey = useMapKeysStore((s) => s.google3dTilesKey);
  const [tiles3dState, setTiles3dState] = useState<Svt3dTilesState>({
    status: 'idle',
    hasVisibleTiles: false,
    attribution: '',
  });
  const [geoidUndulationM, setGeoidUndulationM] = useState(0);
  const [renderFps, setRenderFps] = useState(0);
  const showFps = useHudStore((st) => st.config.overlays.fps);
  const [fpsBoxRef, fpsBox] = useBoxSize();
  const smallView = fpsBox.h > 0 && Math.min(fpsBox.w, fpsBox.h) < COMPACT_BELOW_PX;
  const googleTilesActive = tiles3dMode === 'google' && google3dTilesKey.length > 0;
  const customTilesActive = tiles3dMode === 'custom' && isValidCustomTilesUrl(customTilesUrl);
  const any3dTilesActive = googleTilesActive || customTilesActive;
  useEffect(() => {
    sceneRef.current?.setBuildingStyle({ roofImagery, facades });
    dirtyRef.current = true;
  }, [roofImagery, facades]);
  const buildingsTokenRef = useRef(0);
  const [buildingsStatus, setBuildingsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const buildingsShownRef = useRef<string | null>(null);
  const buildingsRequestedRef = useRef<string | null>(null);
  // the last building set, kept so a model change re-cuts it without a reload
  const buildingsDataRef = useRef<{ list: Building[]; grid: ElevationGrid; lat: number; lon: number } | null>(null);
  const [modelsLoaded, setModelsLoaded] = useState(0);
  const modelExclusions = () => exclusionZonesFor(meshesFor('svt'), (k) => sceneRef.current?.modelRadius(k));
  // The grid the drape follows: state, not a ref, so a new patch re-runs the
  // imagery effect. Quality changes and the toggle do the same.
  const [drapeGrid, setDrapeGrid] = useState<ElevationGrid | null>(null);
  const drapeTokenRef = useRef(0);
  // One imagery load at a time: overlapping runs hold several hundred MB of
  // mosaics at once. A request that arrives during one is remembered and run
  // after it, never dropped: a parked aircraft produces no further move to
  // re-trigger on, so a dropped one left the drape blank until a remount.
  const drapeBusyRef = useRef(false);
  const drapePendingRef = useRef(false);
  const [drapeRetry, setDrapeRetry] = useState(0);
  // Quality the live mesh was built at: changing the level has to rebuild it
  // even though the vehicle has not moved.
  const terrainQualityRef = useRef<SvtQuality | null>(null);

  const mavType = useConnectionStore((s) => s.connectionState.mavType);
  // A rover sits on the surface: terrain clearance is zero by definition, so
  // the CFIT caution is an aircraft idea and would latch red for a whole drive.
  const vehicleClass = getVehicleClass(mavType);
  const onSurface = vehicleClass === 'rover';
  leanKindRef.current = !isPrimary ? 'none' : vehicleClass === 'copter' ? 'copter' : vehicleClass === 'plane' || vehicleClass === 'vtol' ? 'wing' : 'none';
  // Read by the render loop, which never re-closes over props.
  const [ownGround, setOwnGround] = useState(false);
  const liftRef = useRef(0);
  const liftAtRef = useRef(0);
  const eyeFloorRef = useRef(ROVER_EYE_M);
  eyeFloorRef.current = onSurface ? ROVER_EYE_M : AIR_EYE_M;

  // Flies the camera off the live position: a thinned store reads as the
  // aircraft lurching backwards between samples.
  useSmoothTelemetry();

  const flatArmed = useTelemetryStore((s) => s.flight.armed);
  const flatClimb = useTelemetryStore((s) => s.vfrHud.climb);
  const flatGroundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const flatAttitude = useTelemetryStore((s) => s.attitude);
  const flatAltMsl = useTelemetryStore((s) => s.position.alt);
  const flatAltMslRef = useRef(flatAltMsl);
  flatAltMslRef.current = flatAltMsl;
  // World overlays redraw from this every frame, locked to the terrain camera.
  const framePoses = useMemo(() => createFramePoseBus(), []);
  const flatRelAlt = useTelemetryStore((s) => s.position.relativeAlt);
  const fleetAttitude = useFleetTelemetryStore((s) => (vehicle ? s.byVehicle[vehicle.key]?.attitude : undefined));

  const position = vehicle?.position ?? null;
  const att = isPrimary ? flatAttitude : fleetAttitude;
  const armed = isPrimary ? flatArmed : (vehicle?.armed ?? false);
  const flightModeName = useTelemetryStore((s) => s.flight.mode);
  // Landing modes descend onto the ground on purpose; the look-ahead would cry PULL UP on every landing.
  tawsLiveRef.current = isPrimary && armed && !onSurface && heightRefKnown && !/land/i.test(flightModeName);
  const climbRate = isPrimary ? flatClimb : 0;
  const groundspeed = isPrimary ? flatGroundspeed : (vehicle?.groundspeed ?? 0);

  // Calibrate the altitude datum while the vehicle is on the ground: there its
  // true eye height IS the terrain height, so the difference from its reported
  // MSL is the offset between the two references. Once airborne the offset is
  // held, so a climb raises the eye by exactly what the vehicle climbed and
  // rising ground rises into view as it does in the world.
  useEffect(() => {
    // Disarmed and stationary means it is standing on the ground, so its eye
    // height IS the terrain height. NOT keyed on relative altitude: that is
    // measured from HOME, which can sit metres above or below the ground the
    // vehicle is actually on, and a wrong offset pins the camera to the terrain
    // floor for the first several metres of a climb.
    if (!drapeGrid || !position || !vehicle) return;
    const altMsl = isPrimary ? flatAltMsl : vehicle.altitudeMsl ?? 0;
    if (altMsl === 0) return;
    const ground = sampleElevation(drapeGrid, position[0], position[1]);
    if (!Number.isFinite(ground)) return;
    const onGround = !armed && Math.abs(climbRate) <= 0.5 && groundspeed <= 1;
    const relAlt = isPrimary ? flatRelAlt : vehicle.altitudeAgl ?? 0;
    const homeMsl = altMsl - relAlt;
    const stored = datumByVehicle.get(vehicle.key);
    const known = stored && Math.abs(stored.homeMsl - homeMsl) <= DATUM_REF_JUMP_M ? stored : undefined;
    if (onGround) {
      datumByVehicle.set(vehicle.key, { offset: ground - altMsl, fromGround: true, homeMsl, refGround: ground - relAlt, at: [position[0], position[1]], lift: stored?.lift ?? null });
    } else if (!known) {
      // Opened in the air: no ground fix, so take home's terrain (focused vehicle, home nearby) or else the terrain below, plus the height above home.
      const resolved = vehicle.isActive ? resolveHudHome(useMapHomeStore.getState().home, useMissionStore.getState().homePosition) : null;
      const home = resolved ? { lat: resolved[0], lon: resolved[1] } : null;
      const homeLocal = home ? lonLatToLocal(drapeGrid, home.lat, home.lon) : null;
      const homeInGrid = !!homeLocal && Math.abs(homeLocal.x) < drapeGrid.halfSizeM && Math.abs(homeLocal.z) < drapeGrid.halfSizeM;
      const homeGround = home && homeInGrid ? sampleElevation(drapeGrid, home.lat, home.lon) : NaN;
      const base = Number.isFinite(homeGround) ? homeGround : ground;
      datumByVehicle.set(vehicle.key, { offset: base + relAlt - altMsl, fromGround: false, homeMsl, refGround: base, at: home && Number.isFinite(homeGround) ? [home.lat, home.lon] : [position[0], position[1]], lift: null });
    } else if (datumKnownRef.current && Number.isFinite(refGroundRef.current) && (!ownGround || known.lift !== null)) {
      return;
    }
    const datum = datumByVehicle.get(vehicle.key)!;
    // Own 3D tiles lie higher or lower than the terrain model: take the difference where the height was set,
    // or below the aircraft while that place is not loaded, and keep it for the flight.
    const now = performance.now();
    if (!ownGround) datum.lift = null;
    else if (now - liftAtRef.current > 1000 && (onGround || datum.lift === null)) {
      liftAtRef.current = now;
      datum.lift = sceneRef.current?.ownGroundLiftAt(...datum.at) ?? sceneRef.current?.ownGroundLiftAt(position[0], position[1]) ?? datum.lift;
    }
    liftRef.current = datum.lift ?? 0;
    datumOffsetRef.current = datum.offset + liftRef.current;
    refGroundRef.current = datum.refGround + liftRef.current;
    datumKnownRef.current = true;
    setHeightRefKnown(true);
    dirtyRef.current = true;
  }, [armed, drapeGrid, position, climbRate, groundspeed, vehicle, vehicle?.altitudeMsl, flatAltMsl, flatRelAlt, isPrimary, ownGround]);

  useEffect(() => {
    const known = vehicle ? datumByVehicle.get(vehicle.key) : undefined;
    liftRef.current = known?.lift ?? 0;
    datumOffsetRef.current = (known?.offset ?? 0) + liftRef.current;
    refGroundRef.current = (known?.refGround ?? NaN) + liftRef.current;
    datumKnownRef.current = !!known;
    setHeightRefKnown(!!known);
    dirtyRef.current = true;
  }, [vehicle?.key]);

  // Latest pose for the render loop — assigned during render (cheap, idempotent).
  const nextPose = position
    ? {
        lat: position[0],
        lon: position[1],
        agl: vehicle?.altitudeAgl ?? 0,
        altMsl: isPrimary ? flatAltMsl : vehicle?.altitudeMsl ?? 0,
        eyeMsl: 0, // resolved against the datum offset in the render loop
        rollDeg: att?.roll ?? 0,
        pitchDeg: att?.pitch ?? 0,
        headingDeg: vehicle?.heading ?? 0,
      }
    : null;
  if ((nextPose === null) !== (poseRef.current === null)) {
    if (nextPose === null) {
      posTrackRef.current.clear();
      attTrackRef.current.clear();
      shownRef.current = null;
    }
    dirtyRef.current = true;
  }
  poseRef.current = nextPose;

  const vehicleKey = vehicle?.key ?? null;

  // ─── Telemetry sampling ───────────────────────────────────────────────────
  // Straight off the store, not out of the render body: React coalesces updates
  // that land in the same frame and would stamp them with the render time, so
  // attitude lost samples and got uneven timestamps (it stepped while position
  // glided). A store subscription sees every update at its arrival instant.
  useEffect(() => {
    // One clock for both, so attitude and position describe the same instant.
    const clock = new VehicleClock();
    posRateRef.current = new RateMeter();
    attRateRef.current = new RateMeter();
    heardRef.current = { att: 0, pos: 0 };
    let lastPos: PositionInput | null = null;
    let lastAtt: AttitudeInput | null = null;
    const same = <T extends object>(a: T | null, b: T): boolean =>
      a !== null && (Object.keys(b) as Array<keyof T>).every((k) => a[k] === b[k]);
    const pushPos = (t: number, bootMs: number | undefined, v: PositionInput) => {
      heardRef.current.pos = t;
      if (same(lastPos, v)) return;
      lastPos = v;
      posRateRef.current.add(t);
      posTrackRef.current.push(clock.toLocal(bootMs, t), v);
      dirtyRef.current = true;
    };
    const pushAtt = (t: number, bootMs: number | undefined, v: AttitudeInput) => {
      heardRef.current.att = t;
      if (same(lastAtt, v)) return;
      lastAtt = v;
      attRateRef.current.add(t);
      attTrackRef.current.push(clock.toLocal(bootMs, t), v);
      dirtyRef.current = true;
    };

    if (isPrimary) {
      return useTelemetryStore.subscribe((st, prevSt) => {
        const t = performance.now();
        if (st.gps !== prevSt.gps || st.position !== prevSt.position) {
          const fix = fixFrom(st.gps, st.position);
          if (st.gps.fixType >= 2 && (fix.lat !== 0 || fix.lon !== 0)) {
            pushPos(t, st.position.bootMs, {
              ...fix,
              altMsl: st.position.alt,
              agl: st.position.relativeAlt,
              vN: st.position.vx,
              vE: st.position.vy,
              vD: st.position.vz,
            });
          }
        }
        if (st.attitude !== prevSt.attitude || st.vfrHud !== prevSt.vfrHud) {
          pushAtt(t, st.attitude.bootMs, {
            rollDeg: st.attitude.roll,
            pitchDeg: st.attitude.pitch,
            // ATTITUDE's own yaw, not VFR_HUD's whole-degree heading: it shares
            // this message's timestamp and rates, so the prediction advances
            // continuously instead of resetting to a stale heading.
            headingDeg: headingFrom(st.attitude.yaw, st.vfrHud.heading),
            rollRate: st.attitude.rollSpeed,
            pitchRate: st.attitude.pitchSpeed,
            yawRate: st.attitude.yawSpeed,
          });
        }
      });
    }
    if (!vehicleKey) return;
    return useFleetTelemetryStore.subscribe((st, prevSt) => {
      const tel = st.byVehicle[vehicleKey];
      if (!tel || tel === prevSt.byVehicle[vehicleKey]) return;
      const t = performance.now();
      if (tel.gps && tel.gps.fixType >= 2 && tel.position) {
        pushPos(t, tel.position.bootMs, {
          ...fixFrom(tel.gps, tel.position),
          altMsl: tel.position.alt,
          agl: tel.position.relativeAlt,
          vN: tel.position.vx,
          vE: tel.position.vy,
          vD: tel.position.vz,
        });
      }
      if (tel.attitude) {
        pushAtt(t, tel.attitude.bootMs, {
          rollDeg: tel.attitude.roll,
          pitchDeg: tel.attitude.pitch,
          headingDeg: headingFrom(tel.attitude.yaw, tel.vfrHud?.heading ?? 0),
          rollRate: tel.attitude.rollSpeed,
          pitchRate: tel.attitude.pitchSpeed,
          yawRate: tel.attitude.yawSpeed,
        });
      }
    });
  }, [isPrimary, vehicleKey]);

  // ─── Scene lifecycle (mount once) ─────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const scene = createSvtScene(canvas, {
      onDirty: () => { dirtyRef.current = true; },
      onModelsLoaded: () => setModelsLoaded((n) => n + 1),
      onWorld3dTilesState: (st) => setTiles3dState(st),
      onOwnGround: setOwnGround,
    });
    sceneRef.current = scene;
    const probeHandle = {
      probeRay: (
        from: { lat: number; lon: number; altMsl: number },
        to: { lat: number; lon: number; altMsl: number },
      ) => scene.probeObstacleRay(from, to),
      getObstacleSource: () => scene.getObstacleSource(),
      getFov: () => scene.getFov(),
    };
    (window as unknown as { __ardudeckSvtProbe?: typeof probeHandle }).__ardudeckSvtProbe = probeHandle;
    const cam = useCameraStore.getState();
    scene.setBuildingStyle({ roofImagery: cam.svtRoofImagery, facades: cam.svtFacades });
    setSvtFov(scene.getFov());

    let lastWidth = 0;
    let lastHeight = 0;
    const sizeToContainer = () => {
      const r = container.getBoundingClientRect();
      const width = Math.round(r.width);
      const height = Math.round(r.height);
      if (width === 0 || height === 0 || (width === lastWidth && height === lastHeight)) return;
      lastWidth = width;
      lastHeight = height;
      scene.resize(width, height);
      dirtyRef.current = true;
    };
    sizeToContainer();
    // Reallocating the WebGL buffer on every frame of a layout animation stalls it;
    // the canvas stretches via CSS until the resize settles.
    const stopObservingSize = observeSettledResize(container, sizeToContainer);

    let contextTimer: ReturnType<typeof setTimeout> | null = null;
    const onContextLost = () => {
      console.error('[SVT] graphics context lost');
      contextTimer ??= setTimeout(() => onBrokenRef.current('graphics context lost'), CONTEXT_WAIT_MS);
    };
    const onContextRestored = () => {
      if (contextTimer) clearTimeout(contextTimer);
      contextTimer = null;
      dirtyRef.current = true;
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    let raf = 0;
    let badFrames = 0;
    let oldCheckAt = 0;
    let fpsFrames = 0;
    let fpsLastAt = performance.now();
    const frame = () => {
      const now = performance.now();
      const pos = posTrackRef.current.at(now);
      const att = attTrackRef.current.at(now);
      if (now - oldCheckAt > 250) {
        oldCheckAt = now;
        const heard = heardRef.current;
        const attAge = heard.att > 0 ? now - heard.att : 0;
        const posAge = heard.pos > 0 ? now - heard.pos : 0;
        const age = Math.max(attAge > OLD_ATTITUDE_MS ? attAge : 0, posAge > OLD_POSITION_MS ? posAge : 0);
        setOldForS(Math.round(age / 1000));
      }
      const shown: SvtPose | null = pos && att
        ? { ...pos, ...att, eyeMsl: eyeMslFor(pos.altMsl, pos.agl, datumKnownRef.current ? datumOffsetRef.current : NaN, refGroundRef.current), eyeFloorM: eyeFloorRef.current, liftM: liftRef.current }
        : null;
      const was = shownRef.current;
      const moved =
        (shown === null) !== (was === null) ||
        (shown !== null && was !== null && (
          shown.lat !== was.lat || shown.lon !== was.lon || shown.eyeMsl !== was.eyeMsl ||
          shown.rollDeg !== was.rollDeg || shown.pitchDeg !== was.pitchDeg ||
          shown.headingDeg !== was.headingDeg
        ));
      shownRef.current = shown;
      const domHidden =
        typeof container.checkVisibility === 'function'
          ? !container.checkVisibility({ visibilityProperty: true, opacityProperty: true })
          : false;
      const hidden = domHidden || (!hasStreamSlotRef.current && document.hidden);
      if (hidden && moved) dirtyRef.current = true;
      if (!hidden && (dirtyRef.current || moved)) {
        dirtyRef.current = false;
        if (shown) scene.setPose(shown);
        scene.render();
        if (shown && isPrimaryRef.current) {
          framePoses.publish({
            lat: shown.lat,
            lon: shown.lon,
            altMsl: shown.altMsl !== 0 ? shown.altMsl : flatAltMslRef.current,
            agl: shown.agl,
            vN: shown.vN,
            vE: shown.vE,
            vD: shown.vD,
            yawDeg: shown.headingDeg,
            pitchDeg: shown.pitchDeg,
            rollDeg: shown.rollDeg,
          });
        }
        fpsFrames++;
        if (isPrimaryRef.current && now - publishAtRef.current > 33) {
          publishAtRef.current = now;
          setShownPose(shown);
          setClearanceM(scene.getClearanceM());
          const live = tawsLiveRef.current && shown !== null;
          const p = useTelemetryStore.getState().position;
          const raw: TerrainAlert = live ? scene.assessTerrain(p.vx, p.vy, -p.vz) : { level: 'none', seconds: NaN };
          const next = debounceAlert(alertHoldRef.current, raw, now);
          // Tint only while an alert stands, in a band scaled to the height, so low flight
          // over flat land is never painted and DEM noise cannot make it flicker.
          const shading = live && shown && next.level !== 'none';
          scene.setTerrainShade(shading ? shown.eyeMsl : NaN, shading ? Math.min(TAWS_CAUTION_M, 0.5 * Math.max(0, scene.getClearanceM())) : 0);
          setTerrainAlert((prev) => (prev.level === next.level && prev.seconds === next.seconds ? prev : next));
        }
      }
      if (!hidden) {
        const fpsElapsed = now - fpsLastAt;
        if (fpsElapsed >= 750) {
          const nextFps = Math.round((fpsFrames * 1000) / fpsElapsed);
          setRenderFps((prev) => (prev === nextFps ? prev : nextFps));
          fpsFrames = 0;
          fpsLastAt = now;
        }
      } else {
        fpsFrames = 0;
        fpsLastAt = now;
      }
    };
    // The next frame is booked before this one is drawn: one failing frame must not end the picture.
    const loop = () => {
      raf = requestAnimationFrame(loop);
      try {
        frame();
        badFrames = 0;
      } catch (err) {
        badFrames++;
        if (badFrames === 1) console.error('[SVT] frame failed:', err instanceof Error ? err.stack ?? err.message : err);
        if (badFrames === MAX_BAD_FRAMES) {
          cancelAnimationFrame(raf);
          onBrokenRef.current('frames keep failing');
        }
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden) dirtyRef.current = true;
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    raf = requestAnimationFrame(loop);

    return () => {
      const w = window as unknown as { __ardudeckSvtProbe?: typeof probeHandle };
      if (w.__ardudeckSvtProbe === probeHandle) delete w.__ardudeckSvtProbe;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancelAnimationFrame(raf);
      if (contextTimer) clearTimeout(contextTimer);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      stopObservingSize();
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  // ─── Terrain streaming ────────────────────────────────────────────────────
  const lat = position?.[0] ?? null;
  const lon = position?.[1] ?? null;
  // Re-check on ~100 m moves; the distance gate below avoids needless reloads.
  const terrainVersion = useTileSourceStore((s) => s.version);
  const meshVersion = useSceneMeshStore((s) => s.version);
  // A new or changed module DEM invalidates the patch wherever it is; force the next load.
  useEffect(() => {
    gridCenterRef.current = null;
  }, [terrainVersion]);
  const latKey = lat != null ? Math.round(lat * 1000) : null;
  const lonKey = lon != null ? Math.round(lon * 1000) : null;


  useEffect(() => {
    if (lat == null || lon == null || vehicleKey == null) return;
    const scene = sceneRef.current;
    if (!scene) return;

    // Instant restore after a remount (e.g. screen switch): rebuild the mesh from
    // the cached grid if it still covers us — cheap, no network, no reload flash.
    const cacheKey = `${vehicleKey}:${quality}`;
    if (!scene.hasTerrain()) {
      const cached = gridCache.get(cacheKey);
      if (cached && approxDistanceM(cached.centerLat, cached.centerLon, lat, lon) <= SVT_REBUILD_DISTANCE_M) {
        scene.setTerrain(buildTerrainGeometry(cached), cached);
        dirtyRef.current = true;
        gridCenterRef.current = { lat: cached.centerLat, lon: cached.centerLon };
        terrainQualityRef.current = quality;
        setDrapeGrid(cached);
        setTerrainStatus('ready');
      }
    }

    const center = gridCenterRef.current;
    const needsLoad =
      !center ||
      terrainQualityRef.current !== quality ||
      approxDistanceM(center.lat, center.lon, lat, lon) > SVT_REBUILD_DISTANCE_M;
    if (!needsLoad) return;

    const token = ++loadTokenRef.current; // newest load wins; stale ones no-op
    setTerrainStatus((s) => (s === 'ready' ? s : 'loading'));
    void (async () => {
      try {
        const grid = await loadElevationGrid(lat, lon, quality);
        if (token !== loadTokenRef.current) return; // superseded by a newer load
        sceneRef.current?.setTerrain(buildTerrainGeometry(grid), grid);
        dirtyRef.current = true;
        gridCenterRef.current = { lat, lon };
        terrainQualityRef.current = quality;
        setDrapeGrid(grid);
        cacheGrid(cacheKey, grid);
        setTerrainStatus('ready');
      } catch {
        if (token === loadTokenRef.current) setTerrainStatus((s) => (s === 'ready' ? s : 'error'));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latKey, lonKey, vehicleKey, quality, terrainVersion]);

  // Module meshes ride the terrain grid; re-place them on every mesh or terrain change.
  useEffect(() => {
    sceneRef.current?.setMeshes(meshesFor('svt'));
    dirtyRef.current = true;
  }, [meshVersion, terrainVersion, terrainStatus]);

  // ─── Satellite drape ──────────────────────────────────────────────────────
  // Rings follow the AIRCRAFT, not the terrain patch: the sharp inner ring is
  // small, so it is re-fetched every few hundred metres of travel (mostly cache
  // hits) instead of sitting at a patch centre kilometres behind.
  const drapeStep = recenterDistanceM() / 111_320;
  const drapeLatKey = lat != null ? Math.round(lat / drapeStep) : null;
  const drapeLonKey = lon != null ? Math.round(lon / drapeStep) : null;

  useEffect(() => {
    const scene = sceneRef.current;
    const grid = drapeGrid;
    if (!scene) return;
    if (!satellite || !grid || lat == null || lon == null) {
      scene.setDrape(null);
      dirtyRef.current = true;
      return;
    }
    if (drapeBusyRef.current) {
      drapePendingRef.current = true;
      return;
    }
    const token = ++drapeTokenRef.current;
    drapeBusyRef.current = true;
    void (async () => {
      try {
        const rings = await loadDrapeRings(grid, SVT_QUALITY[quality].outerRingTiles, { lat, lon }, undefined, undefined, imagery);
        if (token !== drapeTokenRef.current) {
          for (const ring of rings) ring.texture.dispose();
          return;
        }
        sceneRef.current?.setDrape(rings.length > 0 ? rings : null);
        dirtyRef.current = true;
      } catch {
        // Imagery is optional; the elevation ramp stays.
      } finally {
        drapeBusyRef.current = false;
        if (drapePendingRef.current) {
          drapePendingRef.current = false;
          setDrapeRetry((n) => n + 1);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satellite, imagery, quality, drapeGrid, drapeLatKey, drapeLonKey, drapeRetry]);

  // ─── World-scale 3D Tiles (Google Photorealistic / custom agency URL) ─────
  const geoidLat = drapeGrid?.centerLat ?? null;
  const geoidLon = drapeGrid?.centerLon ?? null;
  useEffect(() => {
    if (!any3dTilesActive || geoidLat == null || geoidLon == null) return;
    let cancelled = false;
    void lookupGeoidUndulation(geoidLat, geoidLon).then((n) => {
      if (!cancelled) setGeoidUndulationM(n);
    });
    return () => { cancelled = true; };
  }, [any3dTilesActive, geoidLat, geoidLon]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    let cfg: Svt3dTilesSceneConfig | null = null;
    if (googleTilesActive) {
      cfg = {
        mode: 'google',
        apiKey: google3dTilesKey,
        geoidUndulationM,
        heightOffsetM: tiles3dHeightOffsetM,
        quality,
      };
    } else if (customTilesActive) {
      cfg = {
        mode: 'custom',
        customUrl: customTilesUrl,
        customAttribution: customTilesAttribution,
        geoidUndulationM,
        heightOffsetM: tiles3dHeightOffsetM,
        quality,
      };
    }
    scene.setWorld3dTiles(cfg);
    dirtyRef.current = true;
  }, [
    googleTilesActive,
    customTilesActive,
    google3dTilesKey,
    customTilesUrl,
    customTilesAttribution,
    geoidUndulationM,
    tiles3dHeightOffsetM,
    quality,
  ]);

  // ─── Buildings ────────────────────────────────────────────────────────────
  const buildingsStep = BUILDINGS_RECENTER_M / 111_320;
  const buildingsLatKey = lat != null ? Math.round(lat / buildingsStep) : null;
  const buildingsLonKey = lon != null ? Math.round(lon / buildingsStep) : null;

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const grid = drapeGrid;
    if (buildingsSource === 'off' || googleTilesActive || !grid || lat == null || lon == null) {
      if (buildingsRequestedRef.current !== null) cancelBuildingLoads();
      buildingsRequestedRef.current = null;
      ++buildingsTokenRef.current;
      buildingsShownRef.current = null;
      buildingsDataRef.current = null;
      scene.setBuildings(null);
      setBuildingsStatus('idle');
      dirtyRef.current = true;
      return;
    }
    const token = ++buildingsTokenRef.current;
    // a new source clears at once so the switch is visible; moving on keeps the old set until the next arrives
    if (buildingsRequestedRef.current !== null && buildingsRequestedRef.current !== buildingsSource) cancelBuildingLoads();
    buildingsRequestedRef.current = buildingsSource;
    if (buildingsShownRef.current !== buildingsSource) {
      scene.setBuildings(null);
      dirtyRef.current = true;
    }
    setBuildingsStatus('loading');
    void (async () => {
      try {
        const list = await loadBuildings(buildingsSource, lat, lon);
        if (token !== buildingsTokenRef.current) return;
        buildingsDataRef.current = { list, grid, lat, lon };
        sceneRef.current?.setBuildings(buildBuildingsGeometry(list, grid, { lat, lon }, undefined, modelExclusions()));
        buildingsShownRef.current = buildingsSource;
        setBuildingsStatus('ready');
        dirtyRef.current = true;
      } catch {
        // the last set stays up; buildings are optional
        if (token === buildingsTokenRef.current) setBuildingsStatus('error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildingsSource, googleTilesActive, drapeGrid, buildingsLatKey, buildingsLonKey]);

  // models cut the procedural buildings they stand in; re-cut when the set changes or a model's size becomes known
  useEffect(() => {
    const data = buildingsDataRef.current;
    const scene = sceneRef.current;
    if (!data || !scene) return;
    scene.setBuildings(buildBuildingsGeometry(data.list, data.grid, { lat: data.lat, lon: data.lon }, undefined, modelExclusions()));
    dirtyRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meshVersion, modelsLoaded]);

  const overlayAttitude = att ? { roll: att.roll, pitch: att.pitch } : null;
  // The 3D scene already shows a true banked horizon — drop the flat cyan line.
  const fcOsdLive = useFcOsdStore((s) => s.status.state === 'live') && !!vehicle?.isActive;
  const fcOsdAlone = useFcOsdStore((s) => s.hideOwnHud) && fcOsdLive;
  const svtOsd: OsdLayers = fcOsdAlone
    ? (Object.fromEntries(Object.keys(osd).map((k) => [k, false])) as unknown as OsdLayers)
    : { ...osd, artificialHorizon: false };

  // Drive the world-locked waypoint overlay with the SAME pose + fov the SVT
  // camera uses, so the symbology lands on the terrain. altMsl is the primary's
  // telemetry MSL (only the primary vehicle draws the overlay).
  const overlayPose = shownPose ?? nextPose;
  // New identity per terrain patch, so ground-following overlay layers rebuild when it changes.
  // Draping samples the DEM; only single anchor points (runway thresholds) ray into Google 3D,
  // whose meshes have no BVH and cost far too much per path vertex.
  const sampleTerrainMsl = useMemo(
    () => (drapeGrid ? (pLat: number, pLon: number) => sceneRef.current?.terrainMslAt(pLat, pLon) ?? null : undefined),
    [drapeGrid],
  );
  const sampleSurfaceMsl = useMemo(
    () => (drapeGrid ? (pLat: number, pLon: number) => sceneRef.current?.surfaceMslAt(pLat, pLon) ?? null : undefined),
    [drapeGrid],
  );
  const worldOverlay = position && overlayPose
    ? {
        lat: overlayPose.lat,
        lon: overlayPose.lon,
        altMsl: overlayPose.altMsl !== 0 ? overlayPose.altMsl : flatAltMsl,
        yawDeg: overlayPose.headingDeg,
        pitchDeg: overlayPose.pitchDeg,
        rollDeg: overlayPose.rollDeg,
        fov: svtFov,
        sampleTerrainMsl,
        sampleSurfaceMsl,
        frames: framePoses,
      }
    : null;

  return (
    <div
      ref={containerRef}
      data-tour="vision-svt"
      className="relative h-full w-full overflow-hidden bg-black"
      onClick={onActivate}
      title={onActivate ? t('camera:view.clickToActivate') : undefined}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {streamSlot?.({ canvasRef, containerRef })}

      <div ref={fpsBoxRef} className="pointer-events-none absolute inset-0" />

      {/* Live SVT frame-rate readout tucked below the top-right battery indicator. */}
      {renderFps > 0 && showFps && (
        <div
          className={`pointer-events-none absolute right-2 top-7 z-20 select-none rounded border border-white/10 bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
            renderFps >= 50 ? 'on-dark text-emerald-300' : renderFps >= 30 ? 'on-dark text-amber-300' : 'on-dark text-red-400'
          }`}
          data-testid="svt-fps-counter"
        >
          {/* i18n-exempt: FPS diagnostic readout */}
          {smallView ? `${renderFps} fps` : `SVT ${renderFps} fps`}
        </div>
      )}

      {position && <CameraOverlays vehicle={vehicle} isPrimary={isPrimary} osd={svtOsd} attitude={overlayAttitude} worldOverlay={worldOverlay} moduleOverlays={moduleOverlays} />}
      {fcOsdLive && <FcOsdOverlay />}

      {!position && (
        <Center>
          <div className="text-sm on-dark text-amber-300">{t('camera:svt.noFix')}</div>
          <div className="max-w-[80%] text-[11px] text-white/60">
            {t('camera:svt.needsFix', { vehicle: vehicle?.label ?? t('camera:svt.theVehicle') })}
          </div>
        </Center>
      )}

      {position && armed && !onSurface && (terrainAlert.level !== 'none' || (Number.isFinite(clearanceM) && clearanceM < TERRAIN_CAUTION_M)) && (
        <div
          className={
            'pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded px-2 py-1 font-semibold tracking-wide ' +
            (terrainAlert.level === 'warning'
              ? 'animate-pulse bg-red-600 px-4 py-1.5 text-[15px] text-white shadow-lg ring-2 ring-red-300/70'
              : terrainAlert.level === 'caution' || clearanceM <= 0
                ? 'bg-amber-500/95 text-[12px] text-black'
                : 'bg-amber-500/90 text-[11px] text-black')
          }
        >
          {/* i18n-exempt: GPWS-style callouts */}
          {terrainAlert.level === 'warning'
            ? `PULL UP  ${terrainAlert.seconds} s` // i18n-exempt: GPWS callout
            : terrainAlert.level === 'caution'
              ? `TERRAIN AHEAD  ${terrainAlert.seconds} s`
              : clearanceM <= 0 ? 'TERRAIN' : `TERRAIN ${Math.round(clearanceM)} m`}
        </div>
      )}

      {position && !smallView && (
        <SvtRateNotice attRate={attRateRef} posRate={posRateRef} canRequest={isPrimary} armed={armed} />
      )}

      {position && oldForS > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-12 z-20 -translate-x-1/2 rounded bg-amber-500 px-3 py-1.5 text-[13px] font-semibold text-black shadow-lg" data-testid="svt-old-picture">
          {t('camera:svt.oldPicture', { seconds: oldForS })}
        </div>
      )}
      {position && !heightRefKnown && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded bg-amber-500/90 px-3 py-1.5 text-[12px] font-semibold text-black shadow-lg">
          {t('camera:svt.heightUnverified')}
        </div>
      )}
      {position && terrainStatus === 'loading' && (
        <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded bg-black/55 px-2 py-1 text-[11px] text-white/80">
          <div className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white/90" />
          {t('camera:svt.loadingTerrain')}
        </div>
      )}
      {position && buildingsSource !== 'off' && !any3dTilesActive && (
        <div className={`absolute bottom-1 right-2 text-[9px] ${buildingsStatus === 'error' ? 'on-dark text-amber-300' : 'text-white/50'}`}>
          {buildingsStatus === 'error' ? t('camera:svt.buildingsUnavailable') : t('camera:svt.osmCredit')}
        </div>
      )}
      {position && googleTilesActive && tiles3dState.hasVisibleTiles && (
        <div
          className="pointer-events-auto absolute bottom-1.5 right-2 flex max-w-[78%] items-center gap-1.5 rounded bg-black/65 px-2 py-0.5 text-[10px] text-white/90 shadow-sm"
          title={tiles3dState.attribution || 'Google'}
          data-testid="svt-google-attribution"
        >
          <GoogleOnDarkWordmark />
          {tiles3dState.attribution && (
            <span className="truncate text-[9px] text-white/80">{tiles3dState.attribution}</span>
          )}
        </div>
      )}
      {position && customTilesActive && tiles3dState.attribution && (
        <div
          className="pointer-events-auto absolute bottom-1.5 right-2 max-w-[78%] truncate rounded bg-black/60 px-2 py-0.5 text-[9px] text-white/80"
          title={tiles3dState.attribution}
          data-testid="svt-custom-tiles-attribution"
        >
          {tiles3dState.attribution}
        </div>
      )}
      {position && any3dTilesActive && tiles3dState.status === 'loading' && terrainStatus !== 'loading' && (
        <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded bg-black/55 px-2 py-1 text-[11px] text-white/80">
          <div className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white/90" />
          {t('camera:svt.loading3dTiles')}
        </div>
      )}
      {position && any3dTilesActive && tiles3dState.status === 'error' && (
        <div
          className="absolute bottom-2 left-2 rounded bg-black/65 px-2 py-1 text-[11px] on-dark text-amber-300"
          title={tiles3dState.errorMessage}
        >
          {t('camera:svt.tiles3dUnavailable')}
        </div>
      )}
      {position && buildingsStatus === 'loading' && terrainStatus !== 'loading' && !any3dTilesActive && (
        <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded bg-black/55 px-2 py-1 text-[11px] text-white/80">
          <div className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white/90" />
          {t('camera:svt.loadingBuildings')}
        </div>
      )}
      {position && terrainStatus === 'error' && (
        <div className="absolute bottom-2 left-2 rounded bg-black/55 px-2 py-1 text-[11px] on-dark text-amber-300">
          {t('camera:svt.terrainUnavailable')}
        </div>
      )}
    </div>
  );
}

/** Official-proportioned Google wordmark SVG for dark backdrops (Google Maps Platform 3D Tiles policy). */
function GoogleOnDarkWordmark() {
  return (
    <svg
      viewBox="0 0 272 92"
      height={13}
      className="shrink-0 select-none"
      role="img"
      aria-label={'Google' /* i18n-exempt: Google Maps Platform brand mark */}
      fill="#ffffff"
    >
      <path d="M115.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18C71.25 34.32 81.24 25 93.5 25s22.25 9.32 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44S80.99 39.2 80.99 47.18c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z" />
      <path d="M163.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18c0-12.85 9.99-22.18 22.25-22.18s22.25 9.32 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44s-12.51 5.46-12.51 13.44c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z" />
      <path d="M209.75 26.34v39.82c0 16.38-9.66 23.07-21.08 23.07-10.75 0-17.22-7.19-19.66-13.07l8.48-3.53c1.51 3.61 5.21 7.87 11.17 7.87 7.31 0 11.84-4.51 11.84-13v-3.19h-.34c-2.18 2.69-6.38 5.04-11.68 5.04-11.09 0-21.25-9.66-21.25-22.09 0-12.52 10.16-22.26 21.25-22.26 5.29 0 9.49 2.35 11.68 4.96h.34v-3.61h9.25zm-8.56 20.92c0-7.81-5.21-13.52-11.84-13.52-6.72 0-12.35 5.71-12.35 13.52 0 7.73 5.63 13.36 12.35 13.36 6.63 0 11.84-5.63 11.84-13.36z" />
      <path d="M225 3v65h-9.5V3h9.5z" />
      <path d="M262.02 54.48l7.56 5.04c-2.44 3.61-8.32 9.83-18.48 9.83-12.6 0-22.01-9.74-22.01-22.18 0-13.19 9.49-22.18 20.92-22.18 11.51 0 17.14 9.16 18.98 14.11l1.01 2.52-29.65 12.28c2.27 4.45 5.8 6.72 10.75 6.72 4.96 0 8.4-2.44 10.92-6.14zm-23.27-7.98l19.82-8.23c-1.09-2.77-4.37-4.7-8.23-4.7-4.95 0-11.84 4.37-11.59 12.93z" />
      <path d="M35.29 41.41V32H67c.31 1.64.47 3.58.47 5.68 0 7.06-1.93 15.79-8.15 22.01-6.05 6.3-13.78 9.66-24.02 9.66C16.32 69.35.36 53.89.36 34.91.36 15.93 16.32.47 35.3.47c10.5 0 17.98 4.12 23.6 9.49l-6.64 6.64c-4.03-3.78-9.49-6.72-16.97-6.72-13.86 0-24.7 11.17-24.7 25.03 0 13.86 10.84 25.03 24.7 25.03 8.99 0 14.11-3.61 17.39-6.89 2.66-2.66 4.41-6.46 5.1-11.65l-22.49.01z" />
    </svg>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 text-center">
      {children}
    </div>
  );
}
