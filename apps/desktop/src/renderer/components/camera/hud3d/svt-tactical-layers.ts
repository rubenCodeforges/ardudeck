/**
 * Tactical 3D SVT/HUD world-locked layers rendered inside HudWorldOverlay:
 *  - Highway-in-the-sky (HITS) perspective corridor tunnel along mission legs
 *  - 3D Geofence curtains (inclusion emerald / exclusion red, polygons + circles)
 *  - 3D Home landing pad (helipad ring, H marking, locator beacon)
 *  - 3D Approach glide slope funnel descending into Home
 *
 * Uses the exact same local NED -> Three.js Y-up mapping as HudWorldOverlay:
 *   three.x =  East  =  ned[1]
 *   three.y =  Up    = -ned[2]
 *   three.z = -North = -ned[0]
 */

import * as THREE from 'three';
import type { Wp } from './waypoint-symbology';

export interface TacticalPolygonFence {
  id: string;
  type: 'inclusion' | 'exclusion';
  /** Local NED [north, east] metres + optional base terrain Y (metres relative to origin MSL). */
  points: Array<[number, number, number?]>;
}

export interface TacticalCircleFence {
  id: string;
  type: 'inclusion' | 'exclusion';
  /** Local NED [north, east] metres relative to scene origin. */
  center: [number, number];
  radiusM: number;
  /** Optional sampled terrain Y per circle vertex (metres relative to origin MSL). */
  baseYs?: number[];
}

export interface TacticalFenceHomeInput {
  polygons: TacticalPolygonFence[];
  circles: TacticalCircleFence[];
  /** Wall height in metres above ground (e.g. FENCE_ALT_MAX or 120 m). */
  fenceHeightM: number;
  /** True when FC reports an active fence breach. */
  breached: boolean;
  /** True when a valid Home position exists at the local origin (0, 0, 0). */
  hasHome: boolean;
  /** Sampled terrain Y at Home relative to origin MSL (0 when flat/unknown). */
  homeBaseY?: number;
  /** Outbound bearing (deg true, 0=North, 90=East) along which the approach glide slope extends from Home. */
  approachBearingDeg: number;
}

export interface SvtTacticalLayers {
  group: THREE.Group;
  updateTunnel(waypoints: Wp[], activeSeq: number | null, enabled: boolean): void;
  updateFenceAndHome(input: TacticalFenceHomeInput, enabled: boolean): void;
  dispose(): void;
}

const DEG = Math.PI / 180;
const TUNNEL_ACTIVE_COLOR = 0x38f2b0;
const TUNNEL_NEXT_COLOR = 0x22d3ee;
const FENCE_INCLUSION_COLOR = 0x22c55e;
const FENCE_EXCLUSION_COLOR = 0xef4444;
const FENCE_BREACH_COLOR = 0xff3b3b;
const HOME_PAD_COLOR = 0x3dff7a;
const GLIDE_SLOPE_COLOR = 0x3df0ff;

function nedToThree(n: number, e: number, d: number): THREE.Vector3 {
  return new THREE.Vector3(e, -d, -n);
}

function disposeGroupChildren(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0]!;
    group.remove(child);
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
  }
}

/**
 * Create a chamfered aviation gate frame (8 vertices) centered at origin in XY plane.
 */
function gateLocalCorners(halfW: number, halfH: number, chamfer: number): THREE.Vector3[] {
  const c = Math.min(chamfer, halfW * 0.4, halfH * 0.4);
  return [
    new THREE.Vector3(-halfW + c, halfH, 0),
    new THREE.Vector3(halfW - c, halfH, 0),
    new THREE.Vector3(halfW, halfH - c, 0),
    new THREE.Vector3(halfW, -halfH + c, 0),
    new THREE.Vector3(halfW - c, -halfH, 0),
    new THREE.Vector3(-halfW + c, -halfH, 0),
    new THREE.Vector3(-halfW, -halfH + c, 0),
    new THREE.Vector3(-halfW, halfH - c, 0),
  ];
}

export function createSvtTacticalLayers(): SvtTacticalLayers {
  const root = new THREE.Group();
  const tunnelGroup = new THREE.Group();
  const fenceHomeGroup = new THREE.Group();
  root.add(tunnelGroup);
  root.add(fenceHomeGroup);

  let lastTunnelSig = '';
  let lastFenceHomeSig = '';

  function updateTunnel(waypoints: Wp[], activeSeq: number | null, enabled: boolean): void {
    tunnelGroup.visible = enabled;
    if (!enabled || waypoints.length < 2) {
      if (lastTunnelSig !== '') {
        disposeGroupChildren(tunnelGroup);
        lastTunnelSig = '';
      }
      return;
    }

    // Build signature so we only rebuild Three.js buffers when mission/active leg changes
    const sig = `${activeSeq ?? -1}|${waypoints.map((w) => `${w.seq}:${w.position[0].toFixed(1)},${w.position[1].toFixed(1)},${w.position[2].toFixed(1)}`).join(';')}`;
    if (sig === lastTunnelSig) return;
    lastTunnelSig = sig;
    disposeGroupChildren(tunnelGroup);

    // Pick up to 3 legs starting right before/at the active waypoint
    let startIdx = 0;
    if (activeSeq != null) {
      const activeIdx = waypoints.findIndex((w) => w.seq === activeSeq);
      if (activeIdx > 0) startIdx = activeIdx - 1;
      else if (activeIdx === 0) startIdx = 0;
    }
    const legCount = Math.min(3, waypoints.length - 1 - startIdx);
    if (legCount <= 0) return;

    const worldUp = new THREE.Vector3(0, 1, 0);
    const baseCorners = gateLocalCorners(12, 7, 2.6);
    let totalGates = 0;
    const MAX_GATES = 26;

    for (let leg = 0; leg < legCount && totalGates < MAX_GATES; leg++) {
      const a = waypoints[startIdx + leg]!;
      const b = waypoints[startIdx + leg + 1]!;
      const pA = nedToThree(a.position[0], a.position[1], a.position[2]);
      const pB = nedToThree(b.position[0], b.position[1], b.position[2]);
      const dir = new THREE.Vector3().subVectors(pB, pA);
      const legLen = dir.length();
      if (legLen < 12) continue;

      const fwd = dir.clone().normalize();
      const right = new THREE.Vector3().crossVectors(fwd, worldUp);
      if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
      else right.normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

      const isActiveLeg = activeSeq != null && b.seq === activeSeq;
      const color = isActiveLeg ? TUNNEL_ACTIVE_COLOR : TUNNEL_NEXT_COLOR;
      const gateOpacity = isActiveLeg ? 0.68 : 0.36;
      const railOpacity = isActiveLeg ? 0.32 : 0.16;

      // Place gates every ~65 m along the leg (capped at 1400 m per leg)
      const usableLen = Math.min(legLen, 1400);
      const step = Math.max(45, Math.min(85, usableLen / Math.max(2, Math.round(usableLen / 65))));
      const gateFrames: THREE.Vector3[][] = [];

      for (let d = step * 0.5; d <= usableLen - step * 0.2 && totalGates < MAX_GATES; d += step) {
        const center = pA.clone().addScaledVector(fwd, d);
        const worldCorners = baseCorners.map((lc) =>
          center.clone().addScaledVector(right, lc.x).addScaledVector(up, lc.y)
        );
        gateFrames.push(worldCorners);
        totalGates += 1;
      }

      if (gateFrames.length === 0) continue;

      // Batch all gate loop line segments into one BufferGeometry for crisp performance
      const gatePositions: number[] = [];
      for (const corners of gateFrames) {
        for (let i = 0; i < corners.length; i++) {
          const p0 = corners[i]!;
          const p1 = corners[(i + 1) % corners.length]!;
          gatePositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        }
      }
      const gateGeo = new THREE.BufferGeometry();
      gateGeo.setAttribute('position', new THREE.Float32BufferAttribute(gatePositions, 3));
      const gateMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: gateOpacity,
        depthWrite: false,
      });
      tunnelGroup.add(new THREE.LineSegments(gateGeo, gateMat));

      // Connect bottom-left and bottom-right corners along the leg as subtle highway rails
      if (gateFrames.length >= 2) {
        const railPositions: number[] = [];
        const railIndices = [2, 3, 6, 7]; // left/right side rails
        for (let g = 0; g < gateFrames.length - 1; g++) {
          const f0 = gateFrames[g]!;
          const f1 = gateFrames[g + 1]!;
          for (const idx of railIndices) {
            const p0 = f0[idx]!;
            const p1 = f1[idx]!;
            railPositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
          }
        }
        const railGeo = new THREE.BufferGeometry();
        railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
        const railMat = new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: railOpacity,
          depthWrite: false,
        });
        tunnelGroup.add(new THREE.LineSegments(railGeo, railMat));
      }
    }
  }

  function addWallCurtain(
    ringPts: Array<[number, number, number?]>,
    heightM: number,
    color: number,
    fillOpacity: number,
    edgeOpacity: number,
    stanchionEvery: number
  ): void {
    if (ringPts.length < 3) return;
    const n = ringPts.length;
    const quadPositions: number[] = [];
    const linePositions: number[] = [];

    for (let i = 0; i < n; i++) {
      const [n0, e0, y0 = 0] = ringPts[i]!;
      const [n1, e1, y1 = 0] = ringPts[(i + 1) % n]!;
      const b0 = nedToThree(n0, e0, -y0);
      const b1 = nedToThree(n1, e1, -y1);
      const t0 = new THREE.Vector3(b0.x, y0 + heightM, b0.z);
      const t1 = new THREE.Vector3(b1.x, y1 + heightM, b1.z);

      // Two triangles for this wall segment
      quadPositions.push(
        b0.x, b0.y, b0.z,
        b1.x, b1.y, b1.z,
        t1.x, t1.y, t1.z,
        b0.x, b0.y, b0.z,
        t1.x, t1.y, t1.z,
        t0.x, t0.y, t0.z,
      );

      // Top rim and ground trace
      linePositions.push(
        t0.x, t0.y, t0.z, t1.x, t1.y, t1.z,
        b0.x, b0.y + 0.3, b0.z, b1.x, b1.y + 0.3, b1.z,
      );

      // Vertical stanchion
      if (i % stanchionEvery === 0) {
        linePositions.push(b0.x, b0.y, b0.z, t0.x, t0.y, t0.z);
      }
    }

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(quadPositions, 3));
    const wallMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: fillOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    fenceHomeGroup.add(new THREE.Mesh(wallGeo, wallMat));

    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    const edgeMat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: edgeOpacity,
      depthWrite: false,
    });
    fenceHomeGroup.add(new THREE.LineSegments(edgeGeo, edgeMat));
  }

  function addHomePadAndGlideSlope(approachBearingDeg: number, homeBaseY = 0): void {
    const padY = homeBaseY + 0.08;

    // 1. Translucent circular ground pad disc (radius 9 m, top-face only so it never shows from underneath)
    const discGeo = new THREE.CircleGeometry(9, 32);
    discGeo.rotateX(-Math.PI / 2);
    discGeo.translate(0, padY, 0);
    const discMat = new THREE.MeshBasicMaterial({
      color: HOME_PAD_COLOR,
      transparent: true,
      opacity: 0.14,
      side: THREE.FrontSide,
      depthWrite: false,
    });
    fenceHomeGroup.add(new THREE.Mesh(discGeo, discMat));

    // 2. Crisp double ring + H marking + cardinal ticks + vertical locator beacon
    const padLines: number[] = [];
    const addCircleRing = (r: number, segs: number, y: number) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        padLines.push(
          Math.cos(a0) * r, y, Math.sin(a0) * r,
          Math.cos(a1) * r, y, Math.sin(a1) * r,
        );
      }
    };
    addCircleRing(9.0, 32, padY + 0.05);
    addCircleRing(7.2, 32, padY + 0.05);

    // Bold "H" helipad symbol oriented along approach heading
    const rad = approachBearingDeg * DEG;
    const fwd = new THREE.Vector3(Math.sin(rad), 0, -Math.cos(rad));
    const right = new THREE.Vector3(Math.cos(rad), 0, Math.sin(rad));
    const pt = (rx: number, fy: number, h = padY + 0.08) =>
      new THREE.Vector3(right.x * rx + fwd.x * fy, h, right.z * rx + fwd.z * fy);

    const hLeftTop = pt(-2.6, 3.6);
    const hLeftBot = pt(-2.6, -3.6);
    const hRightTop = pt(2.6, 3.6);
    const hRightBot = pt(2.6, -3.6);
    const hMidLeft = pt(-2.6, 0);
    const hMidRight = pt(2.6, 0);
    padLines.push(
      hLeftTop.x, hLeftTop.y, hLeftTop.z, hLeftBot.x, hLeftBot.y, hLeftBot.z,
      hRightTop.x, hRightTop.y, hRightTop.z, hRightBot.x, hRightBot.y, hRightBot.z,
      hMidLeft.x, hMidLeft.y, hMidLeft.z, hMidRight.x, hMidRight.y, hMidRight.z,
    );

    // 4 cardinal ticks around the pad + 14 m vertical locator mast
    for (let i = 0; i < 4; i++) {
      const a = rad + (i * Math.PI) / 2;
      padLines.push(
        Math.sin(a) * 9.5, padY + 0.05, -Math.cos(a) * 9.5,
        Math.sin(a) * 12.5, padY + 0.05, -Math.cos(a) * 12.5,
      );
    }
    padLines.push(0, padY, 0, 0, padY + 14, 0);

    const padLineGeo = new THREE.BufferGeometry();
    padLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(padLines, 3));
    const padLineMat = new THREE.LineBasicMaterial({
      color: HOME_PAD_COLOR,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    fenceHomeGroup.add(new THREE.LineSegments(padLineGeo, padLineMat));

    // 3. 3D Approach Glide Slope funnel (6 deg descent, extending 240 m outbound from Home)
    const slopeTan = Math.tan(6 * DEG);
    const maxDist = 240;
    const gsLines: number[] = [];

    // Centerline + left/right descending rails
    const pOrigin = new THREE.Vector3(0, padY + 0.4, 0);
    const pFarCenter = new THREE.Vector3(fwd.x * maxDist, padY + maxDist * slopeTan, fwd.z * maxDist);
    gsLines.push(pOrigin.x, pOrigin.y, pOrigin.z, pFarCenter.x, pFarCenter.y, pFarCenter.z);

    const nearHalfW = 5;
    const farHalfW = 14;
    for (const side of [-1, 1]) {
      const p0 = new THREE.Vector3(right.x * side * nearHalfW, padY + 0.4, right.z * side * nearHalfW);
      const p1 = new THREE.Vector3(
        fwd.x * maxDist + right.x * side * farHalfW,
        padY + maxDist * slopeTan,
        fwd.z * maxDist + right.z * side * farHalfW,
      );
      gsLines.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
    }

    // 4 descending approach gate chevrons at 60, 120, 180, 240 m
    for (const d of [60, 120, 180, 240]) {
      const t = d / maxDist;
      const halfW = nearHalfW + (farHalfW - nearHalfW) * t;
      const gateH = 5 + 5 * t;
      const yBase = padY + d * slopeTan;
      const cx = fwd.x * d;
      const cz = fwd.z * d;

      const bl = new THREE.Vector3(cx - right.x * halfW, yBase, cz - right.z * halfW);
      const br = new THREE.Vector3(cx + right.x * halfW, yBase, cz + right.z * halfW);
      const tl = new THREE.Vector3(bl.x, yBase + gateH, bl.z);
      const tr = new THREE.Vector3(br.x, yBase + gateH, br.z);

      // U-shaped landing cradle (bottom floor + vertical goalposts + small top return ticks)
      const topTick = halfW * 0.25;
      const tli = new THREE.Vector3(tl.x + right.x * topTick, tl.y, tl.z + right.z * topTick);
      const tri = new THREE.Vector3(tr.x - right.x * topTick, tr.y, tr.z - right.z * topTick);

      gsLines.push(
        bl.x, bl.y, bl.z, br.x, br.y, br.z,
        bl.x, bl.y, bl.z, tl.x, tl.y, tl.z,
        br.x, br.y, br.z, tr.x, tr.y, tr.z,
        tl.x, tl.y, tl.z, tli.x, tli.y, tli.z,
        tr.x, tr.y, tr.z, tri.x, tri.y, tri.z,
      );
    }

    const gsGeo = new THREE.BufferGeometry();
    gsGeo.setAttribute('position', new THREE.Float32BufferAttribute(gsLines, 3));
    const gsMat = new THREE.LineBasicMaterial({
      color: GLIDE_SLOPE_COLOR,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    fenceHomeGroup.add(new THREE.LineSegments(gsGeo, gsMat));
  }

  function updateFenceAndHome(input: TacticalFenceHomeInput, enabled: boolean): void {
    fenceHomeGroup.visible = enabled;
    if (!enabled) {
      if (lastFenceHomeSig !== '') {
        disposeGroupChildren(fenceHomeGroup);
        lastFenceHomeSig = '';
      }
      return;
    }

    // Snap approach bearing to 15 deg sectors so the glide slope stays steady in flight
    const snappedBearing = Math.round(input.approachBearingDeg / 15) * 15;
    const sig = [
      input.hasHome ? 'H1' : 'H0',
      Math.round(input.homeBaseY ?? 0),
      snappedBearing,
      Math.round(input.fenceHeightM),
      input.breached ? 'B1' : 'B0',
      input.polygons.map((p) => `${p.id}:${p.type}:${p.points.map((x) => `${x[0].toFixed(0)},${x[1].toFixed(0)},${(x[2] ?? 0).toFixed(0)}`).join(',')}`).join(';'),
      input.circles.map((c) => `${c.id}:${c.type}:${c.center[0].toFixed(0)},${c.center[1].toFixed(0)},${c.radiusM.toFixed(0)},${c.baseYs?.length ?? 0}`).join(';'),
    ].join('|');

    if (sig === lastFenceHomeSig) return;
    lastFenceHomeSig = sig;
    disposeGroupChildren(fenceHomeGroup);

    const h = Math.max(20, Math.min(500, input.fenceHeightM || 120));

    // Polygon geofence curtains
    for (const poly of input.polygons) {
      if (poly.points.length < 3) continue;
      const isExcl = poly.type === 'exclusion';
      const color = input.breached
        ? FENCE_BREACH_COLOR
        : isExcl
          ? FENCE_EXCLUSION_COLOR
          : FENCE_INCLUSION_COLOR;
      addWallCurtain(poly.points, h, color, isExcl ? 0.2 : 0.12, isExcl ? 0.9 : 0.78, 1);
    }

    // Circle geofence cylinders (48 segments)
    for (const circle of input.circles) {
      if (circle.radiusM < 5) continue;
      const segs = 48;
      const pts: Array<[number, number, number?]> = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push([
          circle.center[0] + Math.cos(a) * circle.radiusM,
          circle.center[1] + Math.sin(a) * circle.radiusM,
          circle.baseYs?.[i] ?? 0,
        ]);
      }
      const isExcl = circle.type === 'exclusion';
      const color = input.breached
        ? FENCE_BREACH_COLOR
        : isExcl
          ? FENCE_EXCLUSION_COLOR
          : FENCE_INCLUSION_COLOR;
      addWallCurtain(pts, h, color, isExcl ? 0.2 : 0.11, isExcl ? 0.9 : 0.76, 4);
    }

    // Home landing pad + 6 deg approach glide slope
    if (input.hasHome) {
      addHomePadAndGlideSlope(snappedBearing, input.homeBaseY ?? 0);
    }
  }

  return {
    group: root,
    updateTunnel,
    updateFenceAndHome,
    dispose() {
      disposeGroupChildren(tunnelGroup);
      disposeGroupChildren(fenceHomeGroup);
    },
  };
}
