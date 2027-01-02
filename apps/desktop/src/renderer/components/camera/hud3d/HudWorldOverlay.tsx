/**
 * HUD world overlay — a transparent 3D layer that paints WORLD-LOCKED mission
 * symbology (the shared waypoint "highway in the sky") over whatever background
 * the HUD sits on. Today that background is Synthetic Vision; tomorrow it can be
 * a real camera feed. The overlay owns its own three.js renderer + perspective
 * camera; the background is just a video stream we paint over.
 *
 * Alignment: the overlay is driven with the SAME pose + FOV as the background
 * camera. For Synthetic Vision we own that camera, so we take its FOV directly
 * and place this camera at the vehicle with the same euler + fov — the waypoints
 * then land on the SVT terrain with no per-scene calibration. Horizontal bearing
 * is exact by construction (only the relative camera->waypoint geometry drives
 * the projection); vertical uses true MSL for both the eye and the waypoints, so
 * it is exact in flight (it can differ only when landed, where SVT floors the eye
 * a few metres off the surface).
 *
 * Performance: no loop of its own. With `frames` (Synthetic Vision) it redraws in
 * the background view's render frame; without it (live camera) it draws once per
 * pose / mission / size change. Sprites are static, nothing to gate for reduced motion.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { latLngToLocal } from '../../survey/geo-math';
import { mavFrameToAltFrame } from '../../../../shared/mission-types';
import { createWaypointSymbology, type Wp, type WaypointSymbology } from './waypoint-symbology';
import {
  createSvtTacticalLayers,
  type SvtTacticalLayers,
  type TacticalCircleFence,
  type TacticalPolygonFence,
} from './svt-tactical-layers';
import { createWorldPaths, markerDistanceOpacity, type LocalWorldPath, type WorldPath, type WorldPathsLayer } from './world-paths';
import { releaseWebGl } from '../../../utils/release-webgl';
import { observeSettledResize } from '../../../utils/observe-settled-resize';
import { effectiveVfovDeg } from '../hud/hud-projection';
import type { FramePose, FramePoseBus } from './frame-pose-bus';

const DEG = Math.PI / 180;

/** A mission waypoint in geodetic space, for the world-locked overlay. */
export interface OverlayWaypoint {
  seq: number;
  lat: number;
  lon: number;
  /** Altitude metres, in this waypoint's own MAV_FRAME (see `frame`). */
  alt: number;
  /** MAV_FRAME of `alt` (relative-to-home vs MSL vs terrain). */
  frame: number;
}

interface HudWorldOverlayProps {
  /** Vehicle geodetic position (the overlay camera sits here). */
  lat: number;
  lon: number;
  /** Vehicle MSL altitude, metres. */
  altMsl: number;
  /** Local NED origin (home). Falls back to the vehicle position when null.
      `altMsl` is home's MSL altitude, used to lift relative-frame waypoints. */
  origin: { lat: number; lon: number; altMsl: number } | null;
  /** Orientation, degrees. */
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  /** Camera vertical FOV, degrees — match the background camera exactly. */
  fov: number;
  waypoints: OverlayWaypoint[];
  /** Sequence of the active / next waypoint (brighter, larger reticle), or null. */
  activeSeq: number | null;
  /** Toggle 3D waypoint reticles + route line. */
  showWaypoints?: boolean;
  /** Toggle 3D highway-in-the-sky perspective tunnel hoops. */
  showTunnel?: boolean;
  /** Toggle 3D geofence walls, home pad, and approach glide slope. */
  showFenceHome?: boolean;
  /** Draw the Home landing pad and 6 deg approach funnel (hidden when parked on Home). */
  showHomePad?: boolean;
  /** Polygon geofences (geodetic) to render as 3D curtains. */
  fencePolygons?: Array<{ id: string; type: 'inclusion' | 'exclusion'; vertices: Array<{ lat: number; lon: number }> }>;
  /** Circle geofences (geodetic) to render as 3D cylinders. */
  fenceCircles?: Array<{ id: string; type: 'inclusion' | 'exclusion'; center: { lat: number; lon: number }; radius: number }>;
  /** Fence ceiling height in metres AGL. */
  fenceHeightM?: number;
  /** Active fence breach flag. */
  fenceBreached?: boolean;
  /** Outbound bearing from Home for the approach glide slope funnel, degrees true. */
  approachBearingDeg?: number;
  /** Optional terrain MSL sampler from SVT so ground-referenced layers hug hills/slopes. */
  sampleTerrainMsl?: (lat: number, lon: number) => number | null;
  /** Surface sampler (3D tiles) for a path's single base point; falls back to the terrain sampler. */
  sampleSurfaceMsl?: (lat: number, lon: number) => number | null;
  /** AR paths laid into the world (home path, routes); see world-paths.ts. */
  worldPaths?: WorldPath[];
  /** Background horizontal FOV, degrees. When set the view is letterboxed like object-contain video. */
  hfov?: number;
  /** Per-frame pose of the background camera. When set the overlay redraws every frame with it. */
  frames?: FramePoseBus;
}

const PATH_STEP_M = 25;
const PATH_MAX_SAMPLES = 400;
const PATH_GROUND_LIFT_M = 0.6;
const MAX_PIN_LABELS = 10;
const MAX_PIN_LABEL_DIST_M = 8_000;

interface ScreenPinLabel {
  id: string;
  label: string;
  color: string;
  opacity: number;
  pinX: number;
  pinY: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
}

interface Box2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function overlaps(a: Box2D, b: Box2D, pad = 4): boolean {
  return !(a.x1 + pad < b.x0 || a.x0 - pad > b.x1 || a.y1 + pad < b.y0 || a.y0 - pad > b.y1);
}

/**
 * Project 1-point PIN markers into screen space and place each label pill in a
 * collision-free slot that avoids the central boresight/FPM zone and every other
 * marker label, fading smoothly with distance.
 */
function layoutPinLabels(
  paths: LocalWorldPath[],
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): ScreenPinLabel[] {
  if (width < 40 || height < 40) return [];
  camera.updateMatrixWorld();
  const projected: Array<{
    id: string;
    label: string;
    color: string;
    distM: number;
    pinX: number;
    pinY: number;
  }> = [];
  const tmp = new THREE.Vector3();
  for (const p of paths) {
    if (p.points.length !== 1 || p.end?.glyph !== 'PIN' || !p.end.label) continue;
    const distM = p.end.distanceM ?? camera.position.distanceTo(p.points[0]!);
    if (distM > MAX_PIN_LABEL_DIST_M) continue;
    tmp.copy(p.points[0]!).project(camera);
    // Reject points behind the camera or outside the viewport.
    if (tmp.z < -1 || tmp.z > 1) continue;
    const pinX = (tmp.x * 0.5 + 0.5) * width;
    const pinY = (-tmp.y * 0.5 + 0.5) * height;
    if (pinX < -24 || pinX > width + 24 || pinY < -24 || pinY > height + 24) continue;
    projected.push({ id: p.id, label: p.end.label, color: p.color, distM, pinX, pinY });
  }
  if (projected.length === 0) return [];
  projected.sort((a, b) => a.distM - b.distM);

  // Protect the central boresight / FPM area so marker text never obscures flight guidance.
  const cx = width / 2;
  const cy = height / 2;
  const fpmHalfW = Math.min(82, width * 0.14);
  const fpmHalfH = Math.min(60, height * 0.16);
  const occupied: Box2D[] = [{ x0: cx - fpmHalfW, y0: cy - fpmHalfH, x1: cx + fpmHalfW, y1: cy + fpmHalfH }];

  const placed: ScreenPinLabel[] = [];
  const margin = 8;
  const boxH = 20;

  for (const item of projected.slice(0, MAX_PIN_LABELS)) {
    const boxW = Math.min(156, Math.max(46, Math.round(item.label.length * 6.5 + 14)));
    const halfW = boxW / 2;
    const halfH = boxH / 2;
    // Prefer slots cleanly above or off to the upper flanks so horizon pins rise out of the FPM.
    const candidates: Array<[number, number]> = [
      [0, -28],
      [halfW + 20, -16],
      [-(halfW + 20), -16],
      [0, -54],
      [halfW + 24, -44],
      [-(halfW + 24), -44],
      [0, -80],
      [halfW + 24, 18],
      [-(halfW + 24), 18],
      [0, 32],
      [0, -106],
      [halfW + 24, -70],
      [-(halfW + 24), -70],
    ];
    let chosen: { x: number; y: number } | null = null;
    for (const [dx, dy] of candidates) {
      const bx = Math.max(margin + halfW, Math.min(width - margin - halfW, item.pinX + dx));
      const by = Math.max(margin + halfH, Math.min(height - margin - halfH, item.pinY + dy));
      const rect: Box2D = { x0: bx - halfW, y0: by - halfH, x1: bx + halfW, y1: by + halfH };
      if (!occupied.some((o) => overlaps(rect, o, 4))) {
        chosen = { x: bx, y: by };
        occupied.push(rect);
        break;
      }
    }
    if (!chosen) continue;
    placed.push({
      id: item.id,
      label: item.label,
      color: item.color,
      opacity: markerDistanceOpacity(item.distM),
      pinX: item.pinX,
      pinY: item.pinY,
      boxX: chosen.x,
      boxY: chosen.y,
      boxW,
      boxH,
    });
  }
  return placed;
}

function sameLabels(a: ScreenPinLabel[], b: ScreenPinLabel[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.id !== y.id || x.label !== y.label || x.opacity !== y.opacity) return false;
    if (Math.abs(x.pinX - y.pinX) > 0.5 || Math.abs(x.pinY - y.pinY) > 0.5 || Math.abs(x.boxX - y.boxX) > 0.5 || Math.abs(x.boxY - y.boxY) > 0.5) return false;
  }
  return true;
}

/** three.x = East, three.y = Up, three.z = -North (NED [n,e,d] -> three). */
function nedToThree(pos: [number, number, number], out: THREE.Vector3): THREE.Vector3 {
  return out.set(pos[1], -pos[2], -pos[0]);
}

export function HudWorldOverlay({
  lat,
  lon,
  altMsl,
  origin,
  yawDeg,
  pitchDeg,
  rollDeg,
  fov,
  waypoints,
  activeSeq,
  showWaypoints = true,
  showTunnel = false,
  showFenceHome = false,
  showHomePad = true,
  fencePolygons = [],
  fenceCircles = [],
  fenceHeightM = 120,
  fenceBreached = false,
  approachBearingDeg = 0,
  sampleTerrainMsl,
  sampleSurfaceMsl,
  worldPaths = [],
  hfov,
  frames,
}: HudWorldOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const symRef = useRef<WaypointSymbology | null>(null);
  const tacticalRef = useRef<SvtTacticalLayers | null>(null);
  const pathsRef = useRef<WorldPathsLayer | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [pinLabels, setPinLabels] = useState<ScreenPinLabel[]>([]);

  // Local NED origin: home if we have it, else the vehicle itself (a vehicle-
  // centred frame is equally valid - only relative geometry drives the view).
  const org = origin ?? { lat, lon, altMsl };

  // Geodetic waypoints -> NED [north, east, down] from the origin, with down set
  // so three.y = (waypoint MSL - origin MSL). Relative/terrain frames are lifted
  // onto home's MSL; asl frames are already MSL. Memoised on the mission inputs.
  const wps = useMemo<Wp[]>(() => {
    return waypoints.map((wp) => {
      const l = latLngToLocal({ lat: org.lat, lng: org.lon }, { lat: wp.lat, lng: wp.lon });
      const wpMsl = mavFrameToAltFrame(wp.frame) === 'asl' ? wp.alt : org.altMsl + wp.alt;
      const down = org.altMsl - wpMsl;
      return { seq: wp.seq, position: [l.y, l.x, down] as [number, number, number], active: wp.seq === activeSeq };
    });
  }, [waypoints, org.lat, org.lon, org.altMsl, activeSeq]);

  // Ground under a point in the vehicle's altitude datum: terrain is anchored at home, where
  // the vehicle's home MSL is known, so a baro/terrain-model offset cancels out.
  const groundMsl = useMemo(() => {
    const homeTerrain = sampleTerrainMsl?.(org.lat, org.lon);
    return (pLat: number, pLon: number): number => {
      if (homeTerrain == null || !Number.isFinite(homeTerrain)) return org.altMsl;
      const t = sampleTerrainMsl?.(pLat, pLon);
      return t != null && Number.isFinite(t) ? org.altMsl + (t - homeTerrain) : org.altMsl;
    };
  }, [sampleTerrainMsl, org.lat, org.lon, org.altMsl]);
  const surfaceMsl = useMemo(() => {
    if (!sampleSurfaceMsl) return groundMsl;
    const homeSurface = sampleSurfaceMsl(org.lat, org.lon);
    return (pLat: number, pLon: number): number => {
      const t = sampleSurfaceMsl(pLat, pLon);
      if (homeSurface == null || t == null || !Number.isFinite(homeSurface) || !Number.isFinite(t)) return groundMsl(pLat, pLon);
      return org.altMsl + (t - homeSurface);
    };
  }, [sampleSurfaceMsl, groundMsl, org.lat, org.lon, org.altMsl]);

  // Project geodetic geofences into local NED [north, east, baseY] relative to org,
  // using home-anchored groundMsl so wall bases hug slopes without baro/DEM offset.
  const localPolygons = useMemo<TacticalPolygonFence[]>(() => {
    if (!showFenceHome || fencePolygons.length === 0) return [];
    return fencePolygons.map((p) => ({
      id: p.id,
      type: p.type,
      points: p.vertices.map((v) => {
        const l = latLngToLocal({ lat: org.lat, lng: org.lon }, { lat: v.lat, lng: v.lon });
        const baseY = groundMsl(v.lat, v.lon) - org.altMsl;
        return [l.y, l.x, baseY] as [number, number, number];
      }),
    }));
  }, [showFenceHome, fencePolygons, org.lat, org.lon, org.altMsl, groundMsl]);

  const localCircles = useMemo<TacticalCircleFence[]>(() => {
    if (!showFenceHome || fenceCircles.length === 0) return [];
    const mPerDegLat = 111_320;
    const mPerDegLon = 111_320 * Math.cos(org.lat * DEG);
    return fenceCircles.map((c) => {
      const l = latLngToLocal({ lat: org.lat, lng: org.lon }, { lat: c.center.lat, lng: c.center.lon });
      let baseYs: number[] | undefined;
      if (sampleTerrainMsl) {
        baseYs = [];
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * Math.PI * 2;
          const vLat = c.center.lat + (Math.cos(a) * c.radius) / mPerDegLat;
          const vLon = c.center.lon + (Math.sin(a) * c.radius) / Math.max(1, mPerDegLon);
          baseYs.push(groundMsl(vLat, vLon) - org.altMsl);
        }
      }
      return {
        id: c.id,
        type: c.type,
        center: [l.y, l.x] as [number, number],
        radiusM: c.radius,
        baseYs,
      };
    });
  }, [showFenceHome, fenceCircles, org.lat, org.lon, org.altMsl, sampleTerrainMsl, groundMsl]);

  const homeBaseY = useMemo(() => {
    if (!showFenceHome || !origin) return 0;
    return groundMsl(origin.lat, origin.lon) - org.altMsl;
  }, [showFenceHome, origin, org.altMsl, groundMsl]);

  const localPaths = useMemo<LocalWorldPath[]>(() => {
    const toThree = (pLat: number, pLon: number, msl: number) => {
      const l = latLngToLocal({ lat: org.lat, lng: org.lon }, { lat: pLat, lng: pLon });
      return new THREE.Vector3(l.x, msl - org.altMsl, -l.y);
    };
    return worldPaths.map((path) => {
      const out: THREE.Vector3[] = [];
      const pts = path.points;
      const baseMsl = path.base ? surfaceMsl(path.base.lat, path.base.lon) : null;
      const aglAt = (pLat: number, pLon: number, agl: number) => (baseMsl ?? groundMsl(pLat, pLon)) + agl;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[i + 1];
        const segM = b ? latLngToLocal({ lat: a.lat, lng: a.lon }, { lat: b.lat, lng: b.lon }) : null;
        const steps = b && segM ? Math.max(1, Math.ceil(Math.hypot(segM.x, segM.y) / PATH_STEP_M)) : 1;
        const n = b ? Math.min(steps, PATH_MAX_SAMPLES - out.length) : 1;
        for (let k = 0; k < n; k++) {
          const u = b ? k / n : 0;
          const pLat = b ? a.lat + (b.lat - a.lat) * u : a.lat;
          const pLon = b ? a.lon + (b.lon - a.lon) * u : a.lon;
          const groundLift = pts.length === 1 && path.end?.glyph === 'PIN' ? 0 : PATH_GROUND_LIFT_M;
          const msl = a.altMsl != null && (!b || b.altMsl != null)
            ? a.altMsl + ((b?.altMsl ?? a.altMsl) - a.altMsl) * u
            : a.aglM != null && (!b || b.aglM != null)
              ? aglAt(pLat, pLon, a.aglM + ((b?.aglM ?? a.aglM) - a.aglM) * u)
              : groundMsl(pLat, pLon) + groundLift;
          out.push(toThree(pLat, pLon, msl));
        }
        if (out.length >= PATH_MAX_SAMPLES) break;
      }
      const last = pts[pts.length - 1];
      if (last && pts.length > 1) {
        out.push(toThree(last.lat, last.lon, last.altMsl ?? (last.aglM != null ? aglAt(last.lat, last.lon, last.aglM) : groundMsl(last.lat, last.lon) + PATH_GROUND_LIFT_M)));
      }
      return { ...path, points: out };
    });
  }, [worldPaths, groundMsl, surfaceMsl, org.lat, org.lon, org.altMsl]);

  // ─── Renderer lifecycle (mount once) ──────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Transparent context: clear colour alpha 0 so only the symbology paints.
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    // Same cap as SVT with 3D tiles: a second full-screen Retina pass costs the frame rate.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(fov, 1, 1, 200_000);
    camera.rotation.order = 'YXZ';

    // Compact HUD mode: constant screen-size reticles + ≤2 labels + thin route
    // line, so close-up waypoints augment rather than obscure the view.
    const sym = createWaypointSymbology({ compact: true });
    scene.add(sym.group);

    const tactical = createSvtTacticalLayers();
    scene.add(tactical.group);

    const paths = createWorldPaths();
    scene.add(paths.group);
    pathsRef.current = paths;

    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;
    symRef.current = sym;
    tacticalRef.current = tactical;

    const parent = canvas.parentElement;
    const measure = () => {
      const r = (parent ?? canvas).getBoundingClientRect();
      setSize({ w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) });
    };
    measure();
    const stopObservingSize = parent ? observeSettledResize(parent, measure) : () => {};

    return () => {
      stopObservingSize();
      sym.dispose();
      tactical.dispose();
      paths.dispose();
      pathsRef.current = null;
      releaseWebGl(renderer);
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      symRef.current = null;
      tacticalRef.current = null;
    };
    // fov is applied in the draw effect; only mount/unmount here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // setSize reallocates the drawing buffer even for an unchanged size, so it
  // must not run in the draw effect below, which follows every pose update.
  useEffect(() => {
    rendererRef.current?.setSize(size.w, size.h, false);
    pathsRef.current?.setResolution(size.w, size.h);
  }, [size.w, size.h]);

  // Everything a frame needs besides the pose, refreshed by the draw effect below.
  const frameStateRef = useRef({ org, fov, hfov, size, localPaths });
  frameStateRef.current = { org, fov, hfov, size, localPaths };

  const placeCamera = (pose: FramePose) => {
    const camera = cameraRef.current;
    if (!camera) return;
    const st = frameStateRef.current;
    camera.aspect = st.size.w / Math.max(1, st.size.h);
    camera.fov = effectiveVfovDeg(st.fov, st.hfov, st.size.w / Math.max(1, st.size.h));
    // Camera at the vehicle, oriented like the background camera (SVT/sim euler:
    // order YXZ, x = pitch, y = -yaw, z = -roll). Position in the same NED-from-
    // origin frame as the waypoints (three.y = vehicle MSL - origin MSL).
    const l = latLngToLocal({ lat: st.org.lat, lng: st.org.lon }, { lat: pose.lat, lng: pose.lon });
    nedToThree([l.y, l.x, st.org.altMsl - pose.altMsl], camera.position);
    camera.rotation.set(pose.pitchDeg * DEG, -pose.yawDeg * DEG, -pose.rollDeg * DEG);
    camera.updateProjectionMatrix();
  };

  const drawFrame = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;
    renderer.render(scene, camera);
    const st = frameStateRef.current;
    const nextLabels = layoutPinLabels(st.localPaths, camera, st.size.w, st.size.h);
    setPinLabels((prev) => (sameLabels(prev, nextLabels) ? prev : nextLabels));
  };
  const placeCameraRef = useRef(placeCamera);
  placeCameraRef.current = placeCamera;
  const drawFrameRef = useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  // Content changes draw once per animation frame; a background-view frame that lands first
  // draws them already, so the pending draw is dropped instead of rendering twice.
  const pendingDrawRef = useRef(0);
  const requestDraw = () => {
    if (!frames) {
      drawFrame();
      return;
    }
    if (pendingDrawRef.current) return;
    pendingDrawRef.current = requestAnimationFrame(() => {
      pendingDrawRef.current = 0;
      drawFrameRef.current();
    });
  };
  useEffect(() => () => cancelAnimationFrame(pendingDrawRef.current), []);

  // Redraw in the background view's own frame, so symbology never trails the terrain.
  useEffect(() => {
    if (!frames) return;
    return frames.subscribe((pose) => {
      if (pendingDrawRef.current) {
        cancelAnimationFrame(pendingDrawRef.current);
        pendingDrawRef.current = 0;
      }
      placeCameraRef.current(pose);
      drawFrameRef.current();
    });
  }, [frames]);

  // ─── On-demand draw: one render per pose / mission / size change ───────────
  useEffect(() => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const sym = symRef.current;
    if (!renderer || !scene || !camera || !sym) return;
    placeCamera(frames?.last() ?? { lat, lon, altMsl, yawDeg, pitchDeg, rollDeg });

    // Slant-range captions are measured from the vehicle (the camera position).
    sym.setVisible(showWaypoints && wps.length > 0);
    if (showWaypoints && wps.length > 0) {
      sym.update(wps, camera.position, activeSeq);
    }

    const tactical = tacticalRef.current;
    if (tactical) {
      tactical.updateTunnel(wps, activeSeq, showTunnel);
      tactical.updateFenceAndHome(
        {
          polygons: localPolygons,
          circles: localCircles,
          fenceHeightM,
          breached: fenceBreached,
          hasHome: origin != null && showHomePad,
          homeBaseY,
          approachBearingDeg,
        },
        showFenceHome
      );
    }

    pathsRef.current?.update(localPaths);

    requestDraw();
  }, [
    size.w,
    size.h,
    fov,
    lat,
    lon,
    altMsl,
    org.lat,
    org.lon,
    org.altMsl,
    origin,
    yawDeg,
    pitchDeg,
    rollDeg,
    wps,
    activeSeq,
    showWaypoints,
    showTunnel,
    showFenceHome,
    showHomePad,
    localPolygons,
    localCircles,
    fenceHeightM,
    fenceBreached,
    homeBaseY,
    approachBearingDeg,
    localPaths,
    hfov,
    frames,
  ]);

  return (
    <div className="pointer-events-none absolute inset-0 h-full w-full">
      <canvas ref={canvasRef} className="block h-full w-full" />
      {pinLabels.length > 0 && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          {pinLabels.map((p) => {
            const dx = p.boxX - p.pinX;
            const dy = p.boxY - p.pinY;
            const dist = Math.hypot(dx, dy);
            const startOff = 9;
            const lx0 = dist > startOff ? p.pinX + (dx / dist) * startOff : p.pinX;
            const ly0 = dist > startOff ? p.pinY + (dy / dist) * startOff : p.pinY;
            const ly1 = p.boxY + (p.boxY < p.pinY ? p.boxH / 2 : -p.boxH / 2);
            return (
              <g key={p.id} opacity={p.opacity}>
                {dist > 14 && (
                  <line
                    x1={lx0}
                    y1={ly0}
                    x2={p.boxX}
                    y2={ly1}
                    stroke={p.color}
                    strokeWidth={1}
                    strokeOpacity={0.65}
                  />
                )}
                <rect
                  x={p.boxX - p.boxW / 2}
                  y={p.boxY - p.boxH / 2}
                  width={p.boxW}
                  height={p.boxH}
                  rx={4}
                  fill="rgba(0, 0, 0, 0.65)"
                  stroke={p.color}
                  strokeOpacity={0.55}
                  strokeWidth={1}
                />
                <text
                  x={p.boxX}
                  y={p.boxY + 0.5}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={p.color}
                  fontFamily="ui-monospace, Menlo, monospace"
                  fontSize={10.5}
                  fontWeight={600}
                >
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
