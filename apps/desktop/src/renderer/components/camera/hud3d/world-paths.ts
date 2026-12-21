// Same NED -> three.js mapping as the other hud3d layers: x = East, y = Up, z = -North.

import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export interface WorldPathPoint {
  lat: number;
  lon: number;
  /** MSL metres. Omitted = on the ground under this point. */
  altMsl?: number;
  /** Metres above the ground under this point, or under the path's `base` when it has one. */
  aglM?: number;
}

export type WorldPathGlyph = 'H' | 'WP' | 'ROI' | 'PIN';

export interface WorldPath {
  id: string;
  points: WorldPathPoint[];
  /** ribbon = flat band of `widthM` lying along the path; line = thin bright line. */
  kind: 'ribbon' | 'line';
  /** CSS colour, e.g. '#3dff7a'. */
  color: string;
  /** Ribbon width in metres (ignored for lines). Default 6. */
  widthM?: number;
  /** Fill opacity. Default 0.45. */
  opacity?: number;
  /** A marker at the last point, kept a constant size on screen. */
  end?: { glyph: WorldPathGlyph; label?: string; distanceM?: number };
  /** Ground reference for `aglM`: heights measured from the terrain here, not under each point. */
  base?: { lat: number; lon: number };
  /** Thick lines with a dark halo, for the active navigation guide. */
  bold?: boolean;
}

/** A path in local three.js coordinates (metres), ready to draw. */
export interface LocalWorldPath extends Omit<WorldPath, 'points'> {
  points: THREE.Vector3[];
}

export interface WorldPathsLayer {
  group: THREE.Group;
  update(paths: LocalWorldPath[]): void;
  /** Canvas size in CSS pixels, needed by the thick-line material. */
  setResolution(w: number, h: number): void;
  dispose(): void;
}

const BOLD_PX = 2;
const HALO_PX = 4;

const DEFAULT_WIDTH_M = 6;
const DEFAULT_OPACITY = 0.45;
/** Constant on-screen size of the end marker, as a fraction of the view height. */
const END_MARKER_SCREEN = 0.055;

/** Smooth distance fade for 3D map marker pins (1.0 <= 500 m, 0.55 at 5 km, 0.32 at 15 km). */
export function markerDistanceOpacity(distanceM: number | undefined): number {
  if (distanceM == null || !Number.isFinite(distanceM) || distanceM <= 500) return 1;
  if (distanceM <= 5000) return 1 - ((distanceM - 500) / 4500) * 0.45;
  return Math.max(0.32, 0.55 - ((distanceM - 5000) / 10000) * 0.23);
}

/** Distance-based screen scale for 3D map marker reticles so far pins stay compact. */
function markerReticleScale(distanceM: number | undefined): number {
  if (distanceM == null || !Number.isFinite(distanceM) || distanceM <= 400) return 0.042;
  const t = Math.min(1, (distanceM - 400) / 4600);
  return 0.042 - t * 0.016;
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) {
      (m as THREE.SpriteMaterial).map?.dispose();
      m.dispose();
    }
  });
}

/** Flat band along the polyline: two vertices per point, offset sideways in the horizontal plane. */
function ribbonGeometry(points: THREE.Vector3[], widthM: number): THREE.BufferGeometry {
  const half = widthM / 2;
  const pos: number[] = [];
  const alpha: number[] = [];
  const idx: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(n - 1, i + 1)]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    // Horizontal normal to the direction of travel.
    const nx = -dz / len;
    const nz = dx / len;
    const p = points[i]!;
    pos.push(p.x + nx * half, p.y, p.z + nz * half, p.x - nx * half, p.y, p.z - nz * half);
    // Fade in over the first stretch so the band does not start as a hard edge under the camera.
    const f = n > 1 ? Math.min(1, (i / (n - 1)) * 6) : 1;
    alpha.push(f, f);
    if (i < n - 1) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('alpha', new THREE.Float32BufferAttribute(alpha, 1));
  g.setIndex(idx);
  return g;
}

function ribbonMaterial(color: THREE.Color, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color }, uOpacity: { value: opacity } },
    vertexShader: `
      attribute float alpha;
      varying float vAlpha;
      void main() {
        vAlpha = alpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() { gl_FragColor = vec4(uColor, uOpacity * vAlpha); }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Edge lines of a ribbon (or the line itself), brighter than the fill. */
function edgeLines(points: THREE.Vector3[], widthM: number | null, color: THREE.Color): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false });
  const offsets = widthM == null ? [0] : [widthM / 2, -widthM / 2];
  for (const off of offsets) {
    const pts = points.map((p, i) => {
      if (off === 0) return p.clone();
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return new THREE.Vector3(p.x + (-(b.z - a.z) / len) * off, p.y, p.z + ((b.x - a.x) / len) * off);
    });
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), off === offsets[0] ? mat : mat.clone()));
  }
  return g;
}

/** Thick edge lines over a dark halo, a constant width on screen. */
function boldEdgeLines(points: THREE.Vector3[], widthM: number | null, color: THREE.Color, mats: Set<LineMaterial>, res: THREE.Vector2, alpha = 1): THREE.Group {
  const g = new THREE.Group();
  const offsets = widthM == null ? [0] : [widthM / 2, -widthM / 2];
  for (const off of offsets) {
    const pts = points.map((p, i) => {
      if (off === 0) return p;
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return new THREE.Vector3(p.x + (-(b.z - a.z) / len) * off, p.y, p.z + ((b.x - a.x) / len) * off);
    });
    const flat = pts.flatMap((p) => [p.x, p.y, p.z]);
    for (const [px, c, op, order] of [[HALO_PX, new THREE.Color('#0a0a14'), 0.4 * alpha, 1], [BOLD_PX, color, alpha, 2]] as const) {
      const geo = new LineGeometry();
      geo.setPositions(flat);
      const mat = new LineMaterial({ color: c, linewidth: px, transparent: true, opacity: op, depthTest: false, depthWrite: false });
      mat.resolution.copy(res);
      mats.add(mat);
      const line = new Line2(geo, mat);
      line.computeLineDistances();
      line.renderOrder = order;
      g.add(line);
    }
  }
  return g;
}

/** Ring with a glyph inside and an optional caption under it, as a canvas texture. */
function markerTexture(glyph: WorldPathGlyph, label: string | undefined, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  if (glyph === 'PIN') {
    // PIN renders ONLY the centred reticle ring + diamond in 3D; its text label is
    // placed in screen space by HudWorldOverlay so it never covers the FPM or stacks.
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const cx = 64;
    const cy = 64;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 7;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx + 12, cy);
    ctx.lineTo(cx, cy + 12);
    ctx.lineTo(cx - 12, cy);
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 9;
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.arc(128, 92, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${glyph.length > 1 ? 40 : 62}px ui-monospace, Menlo, monospace`;
  ctx.fillText(glyph, 128, 96);
  if (label) {
    ctx.font = 'bold 40px ui-monospace, Menlo, monospace';
    ctx.fillText(label, 128, 200);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Small ground anchor cross sitting directly on the terrain point under a single-point marker. */
function groundAnchorCross(base: THREE.Vector3, color: THREE.Color): THREE.Group {
  const g = new THREE.Group();
  const tick = 2.0;
  const crossMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false });
  g.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(base.x - tick, base.y, base.z),
        new THREE.Vector3(base.x + tick, base.y, base.z),
      ]),
      crossMat,
    ),
  );
  g.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(base.x, base.y, base.z - tick),
        new THREE.Vector3(base.x, base.y, base.z + tick),
      ]),
      crossMat.clone(),
    ),
  );
  return g;
}

function signature(p: LocalWorldPath): string {
  const pts = p.points.map((v) => `${v.x.toFixed(1)},${v.y.toFixed(1)},${v.z.toFixed(1)}`).join(';');
  const distBucket = p.end?.distanceM != null ? Math.round(p.end.distanceM / 100) : '';
  return `${p.bold ? 'b' : ''}${p.kind}|${p.color}|${p.widthM ?? ''}|${p.opacity ?? ''}|${p.end?.glyph ?? ''}|${p.end?.glyph === 'PIN' ? distBucket : (p.end?.label ?? '')}|${pts}`;
}

export function createWorldPaths(): WorldPathsLayer {
  const group = new THREE.Group();
  group.name = 'world-paths';
  const built = new Map<string, { sig: string; obj: THREE.Group }>();
  const lineMats = new Set<LineMaterial>();
  const res = new THREE.Vector2(1, 1);
  const release = (obj: THREE.Object3D) => {
    obj.traverse((o) => { if (o instanceof Line2) lineMats.delete(o.material); });
    disposeObject(obj);
  };

  return {
    group,
    update(paths) {
      const keep = new Set<string>();
      for (const p of paths) {
        if (p.points.length === 0 || (p.points.length < 2 && !p.end)) continue;
        keep.add(p.id);
        const sig = signature(p);
        const prev = built.get(p.id);
        if (prev && prev.sig === sig) continue;
        if (prev) {
          group.remove(prev.obj);
          release(prev.obj);
        }
        const obj = new THREE.Group();
        const color = new THREE.Color(p.color);
        let endAnchor = p.points[p.points.length - 1]!;
        if (p.points.length >= 2) {
          const width = p.widthM ?? DEFAULT_WIDTH_M;
          if (p.kind === 'ribbon') {
            obj.add(new THREE.Mesh(ribbonGeometry(p.points, width), ribbonMaterial(color, p.opacity ?? DEFAULT_OPACITY)));
            obj.add(p.bold ? boldEdgeLines(p.points, width, color, lineMats, res) : edgeLines(p.points, width, color));
          } else {
            obj.add(p.bold ? boldEdgeLines(p.points, null, color, lineMats, res, p.opacity ?? 1) : edgeLines(p.points, null, color));
          }
        } else {
          obj.add(groundAnchorCross(p.points[0]!, color));
          endAnchor = p.points[0]!;
        }
        if (p.end) {
          const isPin = p.end.glyph === 'PIN';
          const opacity = isPin ? markerDistanceOpacity(p.end.distanceM) : 1;
          const sprite = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: markerTexture(p.end.glyph, p.end.label, p.color),
              transparent: true,
              opacity,
              depthTest: false,
              depthWrite: false,
              sizeAttenuation: false,
            }),
          );
          if (isPin) {
            const s = markerReticleScale(p.end.distanceM);
            sprite.scale.set(s, s, 1);
            sprite.center.set(0.5, 0.5);
          } else {
            sprite.scale.set(END_MARKER_SCREEN * 2, END_MARKER_SCREEN * 2, 1);
            sprite.center.set(0.5, 0.36);
          }
          sprite.position.copy(endAnchor);
          sprite.renderOrder = 10;
          obj.add(sprite);
        }
        group.add(obj);
        built.set(p.id, { sig, obj });
      }
      for (const [id, b] of built) {
        if (keep.has(id)) continue;
        group.remove(b.obj);
        release(b.obj);
        built.delete(id);
      }
    },
    setResolution(w, h) {
      res.set(w, h);
      for (const m of lineMats) m.resolution.set(w, h);
    },
    dispose() {
      for (const b of built.values()) release(b.obj);
      built.clear();
    },
  };
}
