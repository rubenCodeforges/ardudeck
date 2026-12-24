/**
 * Insets of a simple polygon that stay correct when edges vanish and when a waist
 * closes and the area falls apart into several pieces.
 */
import * as polygonClippingModule from 'polygon-clipping';
import type { MultiPolygon as PCMultiPolygon, Polygon as PCPolygon } from 'polygon-clipping';
import { polygonSignedArea2D } from './geo-math';

export interface Pt { x: number; y: number }

// polygon-clipping ships a UMD bundle: Vite's dev pre-bundling puts the exports on `.default`.
type PCGeomFn = (geom: PCPolygon | PCMultiPolygon, ...geoms: Array<PCPolygon | PCMultiPolygon>) => PCMultiPolygon;
const clipper = ((polygonClippingModule as { default?: unknown }).default ?? polygonClippingModule) as { union: PCGeomFn; difference: PCGeomFn };

/** polygon-clipping can throw on nearly touching edges; a coarser grid (metres) puts those on top of each other. */
const CLIP_GRIDS = [1e-5, 1e-4, 1.3e-3, 7e-3];
function clip(op: 'union' | 'difference', first: PCPolygon | PCMultiPolygon, ...rest: PCPolygon[]): Pt[][] {
  const snap = (g: PCPolygon | PCMultiPolygon, grid: number): PCPolygon | PCMultiPolygon => {
    const walk = (v: unknown): unknown => (Array.isArray(v) ? v.map(walk) : Math.round((v as number) / grid) * grid);
    return walk(g) as PCPolygon | PCMultiPolygon;
  };
  let failure: unknown;
  for (const grid of CLIP_GRIDS) {
    try {
      return clipper[op](snap(first, grid), ...rest.map((g) => snap(g, grid))).map((poly) => poly[0]!.map(([x, y]) => ({ x, y })));
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

const EPS = 1e-6;
/** Slack for the "keeps its distance" check, metres. */
const CHECK_SLACK_M = 1e-3;
/** An outside corner sharper than this gets a flat tip instead of a long spike. */
const MIN_MITER_COS = 0.4;

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export function nearestOnSegment(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Do the two segments cross at a point inside both? Touching does not count. */
function properCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)) return false;
  if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false;
  const lab = dist(a, b) || 1;
  const lcd = dist(c, d) || 1;
  const d1 = cross(a, b, c) / lab;
  const d2 = cross(a, b, d) / lab;
  const d3 = cross(c, d, a) / lcd;
  const d4 = cross(c, d, b) / lcd;
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

export function pointInRing(p: Pt, ring: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Does the straight line a to b stay inside the ring? Running along its edge is fine. */
export function segmentInside(a: Pt, b: Pt, ring: readonly Pt[]): boolean {
  const len = dist(a, b);
  if (len < EPS) return true;
  // Split at every boundary vertex on the line, so a line through a corner is judged on both sides of it.
  const cuts = [0, 1];
  for (let i = 0; i < ring.length; i++) {
    const c = ring[i]!;
    if (properCross(a, b, c, ring[(i + 1) % ring.length]!)) return false;
    const t = ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / (len * len);
    if (t > 0 && t < 1 && Math.abs(cross(a, b, c)) / len < 1e-4) cuts.push(t);
  }
  cuts.sort((m, n) => m - n);
  for (let i = 1; i < cuts.length; i++) {
    const t = (cuts[i - 1]! + cuts[i]!) / 2;
    const mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (!pointInRing(mid, ring) && distanceToRing(mid, ring) > CHECK_SLACK_M) return false;
  }
  return true;
}

export function distanceToRing(p: Pt, ring: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = dist(p, nearestOnSegment(p, ring[i]!, ring[(i + 1) % ring.length]!));
    if (d < best) best = d;
  }
  return best;
}

/** Drop repeated points, points on a straight line and out-and-back spikes. */
function tidy(ring: readonly Pt[], tolerance = EPS): Pt[] {
  const out = ring.map((p) => ({ x: p.x, y: p.y }));
  let changed = true;
  while (changed && out.length >= 3) {
    changed = false;
    for (let i = 0; i < out.length && out.length >= 3; i++) {
      const prev = out[(i - 1 + out.length) % out.length]!;
      const cur = out[i]!;
      const next = out[(i + 1) % out.length]!;
      const base = dist(prev, next);
      if (dist(cur, next) <= tolerance || base <= tolerance || Math.abs(cross(prev, cur, next)) / base <= tolerance) {
        out.splice(i, 1);
        i--;
        changed = true;
      }
    }
  }
  return out.length >= 3 ? out : [];
}

/** Counter-clockwise, without a boundary that crosses itself; a figure of eight becomes several rings. */
export function cleanRings(points: readonly Pt[]): Pt[][] {
  const ring = tidy(points, 1e-3);
  if (ring.length < 3) return [];
  let crosses = false;
  for (let i = 0; i < ring.length && !crosses; i++) {
    for (let j = i + 2; j < ring.length && !crosses; j++) {
      crosses = properCross(ring[i]!, ring[(i + 1) % ring.length]!, ring[j]!, ring[(j + 1) % ring.length]!);
    }
  }
  const rings = crosses
    ? clip('union', [ring.map((p): [number, number] => [p.x, p.y])]).map((r) => tidy(r, 1e-3))
    : [ring];
  return rings
    .filter((r) => r.length >= 3)
    .map((r) => (polygonSignedArea2D(r) < 0 ? r.reverse() : r))
    .sort((a, b) => polygonSignedArea2D(b) - polygonSignedArea2D(a));
}

interface Corner { n1: Pt; n2: Pt; step: Pt; cosHalf: number; reflex: boolean }

/** How a corner moves per metre of inset. */
function cornerOf(prev: Pt, cur: Pt, next: Pt): Corner {
  const l1 = dist(prev, cur) || 1;
  const l2 = dist(cur, next) || 1;
  const n1 = { x: -(cur.y - prev.y) / l1, y: (cur.x - prev.x) / l1 };
  const n2 = { x: -(next.y - cur.y) / l2, y: (next.x - cur.x) / l2 };
  const bx = n1.x + n2.x;
  const by = n1.y + n2.y;
  const bl = Math.hypot(bx, by);
  const cosHalf = bl / 2;
  const k = bl > EPS ? 1 / (bl * cosHalf) : 0;
  return { n1, n2, step: { x: bx * k, y: by * k }, cosHalf, reflex: cross(prev, cur, next) < 0 };
}

/** Move all edges in together, merging corners as edges shrink away. Null when that is not enough. */
function shrink(ring: readonly Pt[], distance: number): Pt[] | null {
  let cur: Pt[] = [...ring];
  let left = distance;
  while (left > EPS) {
    const n = cur.length;
    if (n < 3) return [];
    const corners = cur.map((p, i) => cornerOf(cur[(i - 1 + n) % n]!, p, cur[(i + 1) % n]!));
    if (corners.some((c) => c.cosHalf < 1e-4 || (c.reflex && c.cosHalf < MIN_MITER_COS))) return null;
    let advance = left;
    for (let i = 0; i < n; i++) {
      const a = cur[i]!;
      const b = cur[(i + 1) % n]!;
      const len = dist(a, b);
      const va = corners[i]!.step;
      const vb = corners[(i + 1) % n]!.step;
      const rate = ((vb.x - va.x) * (b.x - a.x) + (vb.y - va.y) * (b.y - a.y)) / len;
      if (rate < 0) advance = Math.min(advance, len / -rate);
    }
    cur = tidy(cur.map((p, i) => ({ x: p.x + corners[i]!.step.x * advance, y: p.y + corners[i]!.step.y * advance })), 1e-5);
    left -= advance;
  }
  return cur;
}

/** Is `inner` one clean ring inside `outer` that keeps the asked distance everywhere? */
function isCleanInset(inner: readonly Pt[], outer: readonly Pt[], distance: number): boolean {
  if (polygonSignedArea2D(inner as Pt[]) <= 0) return false;
  const min = distance - CHECK_SLACK_M;
  for (const p of inner) if (!pointInRing(p, outer) || distanceToRing(p, outer) < min) return false;
  for (const p of outer) if (distanceToRing(p, inner) < min) return false;
  for (let i = 0; i < inner.length; i++) {
    const a = inner[i]!;
    const b = inner[(i + 1) % inner.length]!;
    for (let j = i + 2; j < inner.length; j++) if (properCross(a, b, inner[j]!, inner[(j + 1) % inner.length]!)) return false;
    for (let j = 0; j < outer.length; j++) if (properCross(a, b, outer[j]!, outer[(j + 1) % outer.length]!)) return false;
  }
  return true;
}

/** Cut a band of the asked width off along the whole boundary. Slower, but it also handles an area that falls apart. */
function carve(ring: readonly Pt[], distance: number): Pt[][] {
  const n = ring.length;
  const at = (p: Pt, v: Pt, k = distance): [number, number] => [p.x + v.x * k, p.y + v.y * k];
  const bands: PCPolygon[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const c = cornerOf(ring[(i - 1 + n) % n]!, a, b);
    bands.push([[[a.x, a.y], [b.x, b.y], at(b, c.n2), at(a, c.n2)]]);
    if (!c.reflex) continue;
    if (c.cosHalf >= MIN_MITER_COS) {
      bands.push([[[a.x, a.y], at(a, c.n1), at(a, c.step), at(a, c.n2)]]);
    } else {
      // Two flat cuts around the tip, each still a full `distance` away from it.
      const l = dist(ring[(i - 1 + n) % n]!, a) || 1;
      const u = { x: (a.x - ring[(i - 1 + n) % n]!.x) / l, y: (a.y - ring[(i - 1 + n) % n]!.y) / l };
      const l2 = dist(a, b) || 1;
      const w = { x: -(b.x - a.x) / l2, y: -(b.y - a.y) / l2 };
      bands.push([[
        [a.x, a.y], at(a, c.n1), at(a, { x: c.n1.x + u.x, y: c.n1.y + u.y }), at(a, { x: c.n2.x + w.x, y: c.n2.y + w.y }), at(a, c.n2),
      ]]);
    }
  }
  const outer: PCPolygon = [ring.map((p): [number, number] => [p.x, p.y])];
  return clip('difference', outer, ...bands).map((r) => tidy(r, 1e-4));
}

/**
 * The ring moved in by `distance` metres. Empty when nothing is left, several rings when
 * the area splits. Expects a ring from `cleanRings`.
 */
export function insetRing(ring: readonly Pt[], distance: number, minArea = 0): Pt[][] {
  const quick = shrink(ring, distance);
  if (quick && quick.length >= 3 && isCleanInset(quick, ring, distance)) {
    return polygonSignedArea2D(quick) > minArea ? [quick] : [];
  }
  return carve(ring, distance)
    .filter((r) => r.length >= 3)
    .map((r) => (polygonSignedArea2D(r) < 0 ? r.reverse() : r))
    .filter((r) => polygonSignedArea2D(r) > minArea);
}

/** The way from a to b without leaving `area`: straight when possible, else along its edge. */
export function connectInside(a: Pt, b: Pt, area: readonly Pt[]): Pt[] {
  if (segmentInside(a, b, area)) return [];
  const hop = (p: Pt): { p: Pt; edge: number } => {
    let best = { p: area[0]!, edge: 0 };
    let bestD = Infinity;
    for (let i = 0; i < area.length; i++) {
      const q = nearestOnSegment(p, area[i]!, area[(i + 1) % area.length]!);
      if (dist(p, q) < bestD) { bestD = dist(p, q); best = { p: q, edge: i }; }
    }
    return best;
  };
  const from = hop(a);
  const to = hop(b);
  const n = area.length;
  const forward: Pt[] = [from.p];
  for (let i = from.edge; i !== to.edge; i = (i + 1) % n) forward.push(area[(i + 1) % n]!);
  forward.push(to.p);
  const back: Pt[] = [from.p];
  for (let i = from.edge; i !== to.edge; i = (i - 1 + n) % n) back.push(area[i]!);
  back.push(to.p);
  const length = (path: Pt[]): number => path.reduce((s, p, i) => (i ? s + dist(path[i - 1]!, p) : 0), 0);
  const way = [a, ...(length(forward) <= length(back) ? forward : back), b];
  // Pull the detour tight: skip every point that can be seen past.
  const out: Pt[] = [];
  let i = 0;
  while (i < way.length - 1) {
    let j = way.length - 1;
    while (j > i + 1 && !segmentInside(way[i]!, way[j]!, area)) j--;
    if (j < way.length - 1) out.push(way[j]!);
    i = j;
  }
  return out;
}

/** Fewer points on a curved ring, never further than `tolerance` from it (Douglas-Peucker from two far ends). */
function thin(ring: Pt[], tolerance: number): Pt[] {
  if (ring.length < 8) return ring;
  let far = 0;
  for (let i = 1; i < ring.length; i++) if (dist(ring[0]!, ring[i]!) > dist(ring[0]!, ring[far]!)) far = i;
  const closed = [...ring, ring[0]!];
  const keep = new Set([0, far]);
  const spans: [number, number][] = [[0, far], [far, ring.length]];
  while (spans.length > 0) {
    const [lo, hi] = spans.pop()!;
    let worst = tolerance;
    let at = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = dist(closed[i]!, nearestOnSegment(closed[i]!, closed[lo]!, closed[hi]!));
      if (d > worst) { worst = d; at = i; }
    }
    if (at < 0) continue;
    keep.add(at);
    spans.push([lo, at], [at, hi]);
  }
  const out = ring.filter((_, i) => keep.has(i));
  return out.length >= 3 ? out : ring;
}

/** What neither a lap nor the ones inside it reach: narrow arms and sharp tips the next lap no longer enters. */
function leftOver(ring: readonly Pt[], next: Pt[][], step: number, minArea: number): Pt[][] {
  const reach = step / 2;
  const beyond = insetRing(ring, reach, minArea);
  if (next.length === 0) return beyond;
  // Ordinary corners leave a speck the overlap takes care of; only a spot well out of reach earns its own lap.
  const isFar = (r: Pt[]): boolean => r.some((p) => next.every((q) => distanceToRing(p, q) > reach * 3));
  if (!beyond.some(isFar)) return [];
  const covered: PCPolygon[] = [];
  for (const q of next) {
    covered.push([q.map((p): [number, number] => [p.x, p.y])]);
    for (let i = 0; i < q.length; i++) {
      const a = q[i]!;
      const b = q[(i + 1) % q.length]!;
      const l = dist(a, b) || 1;
      const nx = ((b.y - a.y) / l) * reach;
      const ny = (-(b.x - a.x) / l) * reach;
      covered.push([[[a.x, a.y], [a.x + nx, a.y + ny], [b.x + nx, b.y + ny], [b.x, b.y]]]);
      covered.push([Array.from({ length: 12 }, (_, k): [number, number] => [
        a.x + reach * Math.cos((k * Math.PI) / 6), a.y + reach * Math.sin((k * Math.PI) / 6),
      ])]);
    }
  }
  return clip('difference', beyond.map((r): PCPolygon => [r.map((p): [number, number] => [p.x, p.y])]), ...covered)
    .map((r) => tidy(r, step * 0.02))
    .filter((r) => r.length >= 3 && isFar(r));
}

export interface RingWalk {
  path: Pt[];
  /** Laps around the area. */
  rings: number;
  /** What the laps left over in the middle, one ring per piece; empty when they went all the way in. */
  rest: Pt[][];
}

/**
 * Laps around the area, each `step` metres inside the one before, joined into one path that
 * stays inside. Goes all the way in unless `maxLaps` stops it.
 */
export function walkInward(points: readonly Pt[], step: number, maxLaps = Infinity): RingWalk {
  const walk: RingWalk = { path: [], rings: 0, rest: [] };
  const minArea = step * step * 0.01;
  const lap = (ring: Pt[], within: readonly Pt[]): void => {
    let start = 0;
    const prev = walk.path[walk.path.length - 1];
    if (prev) {
      for (let i = 1; i < ring.length; i++) if (dist(prev, ring[i]!) < dist(prev, ring[start]!)) start = i;
      walk.path.push(...connectInside(prev, ring[start]!, within));
    }
    for (let i = 0; i <= ring.length; i++) walk.path.push(ring[(start + i) % ring.length]!);
    walk.rings++;
  };

  const pieces = cleanRings(points);
  const whole = pieces.length === 1 ? pieces[0]! : null;
  for (const piece of pieces) {
    // Depth first: a piece that splits off is finished before the next one starts.
    const todo: { ring: Pt[]; lapNo: number }[] = [{ ring: piece, lapNo: 1 }];
    while (todo.length > 0) {
      const { ring, lapNo } = todo.pop()!;
      lap(ring, whole ?? piece);
      const next = insetRing(ring, step, minArea).map((r) => thin(r, step * 0.05));
      for (const r of leftOver(ring, next, step, minArea)) lap(r, whole ?? piece);
      if (lapNo >= maxLaps) { walk.rest.push(...next); continue; }
      for (const r of next.reverse()) todo.push({ ring: r, lapNo: lapNo + 1 });
    }
  }
  return walk;
}
