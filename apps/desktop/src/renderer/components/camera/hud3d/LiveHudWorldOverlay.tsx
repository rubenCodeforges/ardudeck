/**
 * Live data source for the HUD world overlay. Mirrors LiveFighterHud: the
 * overlay itself (HudWorldOverlay) is pure, this maps the mission store into it.
 * The vehicle POSE + FOV are passed in by the background view (SyntheticVisionView
 * hands down its SVT camera's exact pose + fov) so the world-locked waypoints
 * align with the terrain with no calibration.
 */

import { memo, useMemo, useRef } from 'react';
import { useMissionStore } from '../../../stores/mission-store';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useVehicleMissionView } from '../../../stores/vehicle-mission-store';
import { useFenceStore } from '../../../stores/fence-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { useHudStore } from '../../../stores/hud-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { useMapHomeStore } from '../../map/instruments/registry';
import { resolveHudHome } from '../hud/home-readout';
import { bearingDeg, haversineMeters } from '../../../utils/osd/live-telemetry';
import { wrap180 } from '../hud/hud-geometry';
import { resolveHudProfile, HUD_COLORS } from '../hud/hud-config';
import { useWorldPathStore } from '../../../stores/world-path-store';
import { isMarker, useGuideStore } from '../../../stores/guide-store';
import { useRoiTargetStore } from '../../../stores/roi-target-store';
import { useTerrainSampler } from './use-terrain-sampler';
import { ACTIVE_NAV_COLOR, guideWorldPaths } from './guide-paths';
import { useApproachContext } from './use-approach-context';
import type { WorldPath } from './world-paths';
import type { FramePoseBus } from './frame-pose-bus';
import { HudWorldOverlay, type OverlayWaypoint } from './HudWorldOverlay';

/** Cap on waypoints fed to the overlay so a large survey does not flood it. The
    converging route line still reads as a highway toward the horizon. */
const MAX_OVERLAY_WAYPOINTS = 28;

export interface WorldOverlayPose {
  /** Vehicle geodetic position. */
  lat: number;
  lon: number;
  /** Vehicle MSL altitude, metres. */
  altMsl: number;
  /** Orientation, degrees. */
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  /** Background camera vertical FOV, degrees (match it exactly). */
  fov: number;
  /** Optional terrain MSL elevation sampler from SVT so ground layers hug hills/slopes. */
  sampleTerrainMsl?: (lat: number, lon: number) => number | null;
  /** Surface (3D buildings/tiles) sampler for single anchor points such as runway thresholds. */
  sampleSurfaceMsl?: (lat: number, lon: number) => number | null;
  /** Leave guides out (live video until its optics are calibrated). */
  hideGuides?: boolean;
  /** Background horizontal FOV, degrees, for object-contain video (live camera only). */
  hfov?: number;
  /** Per-frame pose of the background camera; without it the overlay redraws on pose prop changes. */
  frames?: FramePoseBus;
}

/** Below this the home path would sit under the vehicle and only clutter the view. */
const HOME_PATH_MIN_M = 15;
/** Cap on map markers shown simultaneously in 3D SVT / Live camera overlays. */
const MAX_OVERLAY_MARKERS = 24;
/** Maximum range (metres) for rendering map markers in 3D overlays. */
const MAX_MARKER_DIST_M = 15_000;

function homeLabel(m: number, imperial: boolean): string {
  if (imperial) {
    const ft = m * 3.28084;
    return ft >= 5280 ? `${(ft / 5280).toFixed(1)}mi` : `${Math.round(ft)}ft`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`;
}

export const LiveHudWorldOverlay = memo(function LiveHudWorldOverlay({ pose }: { pose: WorldOverlayPose }) {
  const { items: missionItems } = useVehicleMissionView();
  const currentSeq = useMissionStore((s) => s.currentSeq);
  const missionHome = useMissionStore((s) => s.homePosition);
  const mapHome = useMapHomeStore((s) => s.home);
  const relAlt = useTelemetryStore((s) => s.position.relativeAlt);
  const hasTelemetryPos = useTelemetryStore((s) => s.position.lat !== 0 || s.position.lon !== 0);
  const fencePolygons = useFenceStore((s) => s.polygons);
  const fenceCircles = useFenceStore((s) => s.circles);
  const fenceStatus = useFenceStore((s) => s.fenceStatus);
  const parameters = useParameterStore((s) => s.parameters);

  // World-locked 3D overlays live in the HUD instruments editor (HudPanel),
  // gated by the active air/ground widget flags.
  const config = useHudStore((s) => s.config);
  const mavType = useConnectionStore((s) => s.connectionState.mavType);
  const profile = resolveHudProfile(config.profile, mavType);
  const widgets = profile === 'ground' ? config.widgetsGround : config.widgets;
  const showWaypoints = !!widgets.waypoints;
  const showTunnel = !!widgets.wpTunnel;
  const showFenceHome = !!widgets.fenceHome;
  const showHomePath = !!widgets.homePath;
  const showAllMarkers = !!widgets.markers;
  const showGuides = !!widgets.guides;
  const guides = useGuideStore((s) => s.guides);
  const storePaths = useWorldPathStore((s) => s.paths);
  const approach = useApproachContext();
  const roiTarget = useRoiTargetStore((s) => s.target);

  const visibleMarkers = useMemo(() => {
    const out: Array<{ id: string; name: string; color: string; lat: number; lon: number; d: number }> = [];
    for (const g of guides) {
      if (!g.visible || !isMarker(g)) continue;
      if (!showAllMarkers && !g.showInVision) continue;
      const pt = g.polygon[0];
      if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
      const d = haversineMeters(pose.lat, pose.lon, pt.lat, pt.lng);
      if (d > MAX_MARKER_DIST_M) continue;
      out.push({ id: g.id, name: g.name, color: g.color, lat: pt.lat, lon: pt.lng, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, MAX_OVERLAY_MARKERS);
  }, [guides, showAllMarkers, pose.lat, pose.lon]);

  // Re-evaluated per ~100 m of travel, not per pose tick.
  const guideLat = Math.round(pose.lat * 1000) / 1000;
  const guideLon = Math.round(pose.lon * 1000) / 1000;
  const guidePaths = useMemo<WorldPath[]>(
    () => (pose.hideGuides ? [] : guideWorldPaths(guides, guideLat, guideLon, showGuides, approach)),
    [guides, showGuides, guideLat, guideLon, pose.hideGuides, approach],
  );

  const fallbackTerrain = useTerrainSampler(
    pose.lat,
    pose.lon,
    !pose.sampleTerrainMsl && (showHomePath || roiTarget != null || visibleMarkers.length > 0 || guidePaths.length > 0 || Object.keys(storePaths).length > 0),
  );
  const terrain = pose.sampleTerrainMsl ?? fallbackTerrain ?? undefined;

  // Resolve Home position + true ground MSL datum.
  // When connected, `pose.altMsl - relAlt` is the FC's exact home MSL altitude
  // (preventing a stale offline mission's home.alt from putting 3D waypoints,
  // tunnel, geofence walls, or home pad hundreds of metres below SVT terrain).
  const resolvedHome = resolveHudHome(mapHome, missionHome);
  // Held within 1.5 m: the raw difference jitters per tick and rebuilt every layer and terrain raycast.
  const rawHomeAltMsl = hasTelemetryPos ? pose.altMsl - relAlt : undefined;
  const heldHomeAlt = useRef<number | undefined>(undefined);
  if (rawHomeAltMsl == null) heldHomeAlt.current = undefined;
  else if (heldHomeAlt.current == null || Math.abs(rawHomeAltMsl - heldHomeAlt.current) > 1.5) heldHomeAlt.current = Math.round(rawHomeAltMsl);
  const liveHomeAltMsl = heldHomeAlt.current;
  const origin = resolvedHome
    ? {
        lat: resolvedHome[0],
        lon: resolvedHome[1],
        altMsl: liveHomeAltMsl ?? missionHome?.alt ?? pose.altMsl,
      }
    : missionHome
      ? { lat: missionHome.lat, lon: missionHome.lon, altMsl: liveHomeAltMsl ?? missionHome.alt }
      : null;

  // Include ArduPilot's built-in cylindrical fence (FENCE_ENABLE + FENCE_RADIUS) if no explicit
  // circle/polygon fence is uploaded, so 3D geofence walls still protect the pilot out of the box.
  const fenceAltMax = parameters.get('FENCE_ALT_MAX')?.value;
  const fenceHeightM = fenceAltMax && fenceAltMax >= 20 ? fenceAltMax : 120;
  const effectiveCircles = useMemo(() => {
    if (!showFenceHome) return [];
    const list = fenceCircles.map((c) => ({
      id: c.id,
      type: c.type,
      center: c.center,
      radius: c.radius,
    }));
    const fenceEnable = parameters.get('FENCE_ENABLE')?.value ?? 0;
    const fenceType = parameters.get('FENCE_TYPE')?.value ?? 0;
    const fenceRadius = parameters.get('FENCE_RADIUS')?.value ?? 0;
    // ArduPilot FENCE_TYPE bit 1 (value 2) enables the circular boundary around Home
    if (fenceEnable > 0 && (fenceType & 2) !== 0 && fenceRadius >= 15 && origin && list.length === 0) {
      list.push({
        id: 'param:circle-inclusion',
        type: 'inclusion',
        center: { lat: origin.lat, lon: origin.lon },
        radius: fenceRadius,
      });
    }
    return list;
  }, [showFenceHome, fenceCircles, parameters, origin]);

  // Approach glide slope points outbound from Home toward the vehicle's current sector
  // (when > 40 m from Home) or opposite the current heading when near Home.
  const homeDistM = origin ? haversineMeters(origin.lat, origin.lon, pose.lat, pose.lon) : 0;
  // Hide the 18 m Home H-pad and 6 deg glide slope while parked right on/beside Home
  // so the camera never sits underneath the pad disc.
  const showHomePad = origin != null && (homeDistM >= 25 || relAlt >= 8);
  const approachBearingDeg = useMemo(() => {
    if (!origin) return 0;
    if (homeDistM > 40) return bearingDeg(origin.lat, origin.lon, pose.lat, pose.lon);
    return (pose.yawDeg + 180) % 360;
  }, [origin, homeDistM, pose.lat, pose.lon, pose.yawDeg]);

  // Show the nearest waypoints that are AHEAD of the vehicle (within the forward
  // hemisphere of its heading). A forward-facing HUD can only render what is in
  // front; when the drone sits inside a survey grid, waypoints beside and behind
  // it fill the map but project off-screen or behind the camera, so an
  // all-directions "nearest" set left the HUD looking empty. Restricting to the
  // forward cone keeps exactly the waypoints actually in frame, and their seq+1
  // numbers still match the map for those same waypoints. (0,0) placeholders are
  // dropped; the kept set is ordered by seq for a coherent route line. If the
  // vehicle happens to face away from every waypoint we fall back to the nearest
  // overall so it never blanks entirely.
  const { list: waypoints, activeSeq } = useMemo<{ list: OverlayWaypoint[]; activeSeq: number | null }>(() => {
    const coords = missionItems.filter(
      (it) => Number.isFinite(it.latitude) && Number.isFinite(it.longitude) && (it.latitude !== 0 || it.longitude !== 0),
    );
    if (coords.length === 0) return { list: [], activeSeq: null };
    const withDist = coords.map((it) => {
      const d = haversineMeters(pose.lat, pose.lon, it.latitude, it.longitude);
      const rel = Math.abs(wrap180(bearingDeg(pose.lat, pose.lon, it.latitude, it.longitude) - pose.yawDeg));
      return { it, d, ahead: rel <= 80 };
    });
    const ahead = withDist.filter((x) => x.ahead);
    const pool = ahead.length > 0 ? ahead : withDist;
    pool.sort((a, b) => a.d - b.d);
    const near = pool
      .slice(0, MAX_OVERLAY_WAYPOINTS)
      .map((x) => x.it)
      .sort((a, b) => a.seq - b.seq);
    const list = near.map((it) => ({
      seq: it.seq,
      lat: it.latitude,
      lon: it.longitude,
      alt: it.altitude,
      frame: it.frame,
    }));
    // Emphasise the FC's active waypoint (matches the map's amber highlight) when
    // it is one of the shown ones; nothing is "active" when the mission is idle.
    const active = currentSeq != null && near.some((it) => it.seq === currentSeq) ? currentSeq : null;
    return { list, activeSeq: active };
  }, [missionItems, currentSeq, pose.lat, pose.lon, pose.yawDeg]);

  const homeLat = origin?.lat;
  const homeLon = origin?.lon;
  const imperial = config.units === 'imperial';
  const hudColor = HUD_COLORS[config.color] ?? '#3dff7a';
  // ~1 m steps: 10 m steps made the home path start visibly jump behind the aircraft.
  const qLat = Math.round(pose.lat * 1e5) / 1e5;
  const qLon = Math.round(pose.lon * 1e5) / 1e5;
  const qAgl = Math.round(Math.max(0, relAlt) / 5) * 5;
  const worldPaths = useMemo<WorldPath[]>(() => {
    const list = [...guidePaths, ...Object.values(storePaths)];
    if (showHomePath && homeLat != null && homeLon != null) {
      const d = haversineMeters(qLat, qLon, homeLat, homeLon);
      if (d >= HOME_PATH_MIN_M) {
        const agl = qAgl;
        list.push({
          id: 'home-path',
          kind: 'ribbon',
          color: hudColor,
          widthM: Math.min(40, Math.max(4, agl * 0.12)),
          opacity: 0.4,
          points: [{ lat: qLat, lon: qLon }, { lat: homeLat, lon: homeLon }],
          end: { glyph: 'H', label: homeLabel(Math.round(d / 50) * 50, imperial) },
        });
      }
    }
    for (const m of visibleMarkers) {
      const shortName = m.name.trim().slice(0, 12);
      const distLabel = homeLabel(m.d, imperial);
      list.push({
        id: `marker:${m.id}`,
        kind: 'line',
        color: m.color,
        // Omit altMsl so HudWorldOverlay anchors the marker on terrain height.
        points: [{ lat: m.lat, lon: m.lon }],
        end: { glyph: 'PIN', label: shortName ? `${shortName} ${distLabel}` : distLabel, distanceM: m.d },
      });
    }
    // Active ROI (SPI): always shown, it is a live command, not a map layer.
    if (roiTarget) {
      const d = haversineMeters(qLat, qLon, roiTarget.lat, roiTarget.lon);
      list.push({
        id: 'roi-target',
        kind: 'line',
        color: ACTIVE_NAV_COLOR,
        points: [{ lat: roiTarget.lat, lon: roiTarget.lon }],
        // No distance label: it changed every metre and rebuilt the sprite texture each frame; the ROI box shows it.
        end: { glyph: 'ROI', distanceM: d },
      });
    }
    return list;
  }, [guidePaths, storePaths, showHomePath, homeLat, homeLon, qLat, qLon, qAgl, imperial, hudColor, visibleMarkers, roiTarget]);

  const hasMissionLayer = (showWaypoints || showTunnel) && waypoints.length > 0;
  const hasFenceHomeLayer = showFenceHome && (origin != null || fencePolygons.length > 0 || effectiveCircles.length > 0);
  if (!hasMissionLayer && !hasFenceHomeLayer && worldPaths.length === 0) return null;

  return (
    <HudWorldOverlay
      lat={pose.lat}
      lon={pose.lon}
      altMsl={pose.altMsl}
      origin={origin}
      yawDeg={pose.yawDeg}
      pitchDeg={pose.pitchDeg}
      rollDeg={pose.rollDeg}
      fov={pose.fov}
      waypoints={waypoints}
      activeSeq={activeSeq}
      showWaypoints={showWaypoints}
      showTunnel={showTunnel}
      showFenceHome={showFenceHome}
      showHomePad={showHomePad}
      fencePolygons={fencePolygons}
      fenceCircles={effectiveCircles}
      fenceHeightM={fenceHeightM}
      fenceBreached={fenceStatus?.breachStatus === 1}
      approachBearingDeg={approachBearingDeg}
      sampleTerrainMsl={terrain}
      sampleSurfaceMsl={pose.sampleSurfaceMsl}
      worldPaths={worldPaths}
      hfov={pose.hfov}
      frames={pose.frames}
    />
  );
});
