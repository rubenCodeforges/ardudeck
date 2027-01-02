import type { FaceId, Fitted } from './faces';

/** A part of the picture with its own instrument; the box is in parts of the whole picture, so it survives turning the display. */
export interface Area extends Adjust { x: number; y: number; w: number; h: number; face: FaceId }
/** How an instrument sits in its area. Left out: as large as fits whole, in the middle. */
export interface Adjust { /** Over the whole area, even where the edge cuts it off. */ fill?: boolean; zoom?: number; /** Moved, in parts of the whole picture. */ dx?: number; dy?: number }
type Box = Pick<Area, 'x' | 'y' | 'w' | 'h'>;
export interface PixelBox { x: number; y: number; w: number; h: number }

export const MAX_AREAS = 6;
export const ZOOM = { min: 0.5, max: 3, step: 0.05 };
/** Back to the automatic size and place. */
export const unadjusted = ({ x, y, w, h, face }: Area): Area => ({ x, y, w, h, face });
/** Smallest side of an area the board takes, and the grid its borders snap to. */
export const MIN_AREA_PX = 20;
export const AREA_STEP_PX = 4;
const EPS = 1e-4;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

export type SplitId = 'side' | 'stack' | 'three' | 'grid' | 'five' | 'six' | 'ring';
const THIRD = 1 / 3;
/** Equal areas row by row, from `top` down to `end`. */
const tiles = (across: number, down: number, top = 0, end = 1): Box[] => Array.from({ length: across * down }, (_, i) => ({ x: (i % across) / across, y: top + (Math.floor(i / across) * (end - top)) / down, w: 1 / across, h: (end - top) / down }));
export const SPLITS: Record<SplitId, (wide: boolean, tall?: boolean) => Box[]> = {
  side: () => [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }],
  stack: () => [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }],
  three: (wide) => (wide ? [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }] : [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }]),
  grid: () => [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
  five: (_wide, tall) => (tall ? [{ x: 0, y: 0, w: 1, h: THIRD }, ...tiles(2, 2, THIRD)] : [...tiles(2, 1, 0, 0.5), ...tiles(3, 1, 0.5)]),
  six: (_wide, tall) => (tall ? tiles(2, 3) : tiles(3, 2)),
  // Round glass only: an arc along each side, and over them one instrument in the middle.
  ring: () => [ringSide(0, true), ringSide(1, true), { x: 1 / 6, y: 1 / 6, w: 2 / 3, h: 2 / 3 }],
};
export const SPLIT_IDS: SplitId[] = ['side', 'stack', 'three', 'grid', 'five', 'six'];
export const splitIds = (round: boolean): SplitId[] => (round ? ['ring', ...SPLIT_IDS] : SPLIT_IDS);
/** Its middle lies over its sides, so it has no borders to drag. */
export const isRing = (areas: Box[]): boolean => areas.length === 3 && isMiddle(areas[2]!) && [0, 1].every((i) => [true, false].some((arc) => same(areas[i]!, ringSide(i, arc))));
/** A side of it: half the glass for an arc along the rim, or just what the middle leaves free for any other instrument. */
export const ringSide = (i: number, arc: boolean): Box => ({ x: i ? (arc ? 0.5 : 5 / 6) : 0, y: 0, w: arc ? 0.5 : 1 / 6, h: 1 });
const same = (a: Box, b: Box): boolean => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
/** The ready-made division these areas are, if any. */
export const splitOf = (areas: Box[], wide: boolean, tall = false): SplitId | undefined => splitIds(true).find((id) => { if (id === 'ring') return isRing(areas); const s = SPLITS[id](wide, tall); return s.length === areas.length && s.every((b, i) => same(b, areas[i]!)); });

/** Whole pixels; neighbours share their edge exactly. */
export function pixels(a: Box, w: number, h: number): PixelBox {
  const x = Math.round(a.x * w); const y = Math.round(a.y * h);
  return { x, y, w: Math.round((a.x + a.w) * w) - x, h: Math.round((a.y + a.h) * h) - y };
}

/** A border between areas: `up` runs top to bottom. `before` lie left of or above it. */
export interface Border { up: boolean; at: number; from: number; to: number; before: number[]; after: number[] }
/** Every border that can move on its own, with all areas that have to move along. */
export function borders(areas: Box[]): Border[] {
  const out: Border[] = [];
  for (const up of [true, false]) {
    const lo = (a: Box) => (up ? a.x : a.y); const hi = (a: Box) => (up ? a.x + a.w : a.y + a.h); const s0 = (a: Box) => (up ? a.y : a.x); const s1 = (a: Box) => (up ? a.y + a.h : a.x + a.w);
    const left = new Set(areas.map((_, i) => i).filter((i) => hi(areas[i]!) < 1 - EPS));
    while (left.size) {
      const first = [...left][0]!; const at = hi(areas[first]!); const b: Border = { up, at, from: s0(areas[first]!), to: s1(areas[first]!), before: [first], after: [] }; let grew = true;
      while (grew) {
        grew = false;
        areas.forEach((a, i) => {
          const side = near(hi(a), at) ? b.before : near(lo(a), at) ? b.after : null;
          if (!side || side.includes(i) && s0(a) >= b.from - EPS && s1(a) <= b.to + EPS || s0(a) >= b.to - EPS || s1(a) <= b.from + EPS) return;
          if (!side.includes(i)) side.push(i); b.from = Math.min(b.from, s0(a)); b.to = Math.max(b.to, s1(a)); grew = true;
        });
      }
      b.before.forEach((i) => left.delete(i)); out.push(b);
    }
  }
  return out;
}
/** Moves a border to `to` (part of the picture), on whole steps and never making an area too small. */
export function moveBorder<T extends Box>(areas: T[], b: Border, to: number, w: number, h: number): T[] {
  const full = b.up ? w : h; const min = MIN_AREA_PX / full;
  const lowest = Math.max(...b.before.map((i) => (b.up ? areas[i]!.x : areas[i]!.y))) + min; const highest = Math.min(...b.after.map((i) => (b.up ? areas[i]!.x + areas[i]!.w : areas[i]!.y + areas[i]!.h))) - min;
  if (lowest > highest) return areas;
  const at = Math.min(highest, Math.max(lowest, (Math.round((to * full) / AREA_STEP_PX) * AREA_STEP_PX) / full));
  return areas.map((a, i) => {
    if (b.before.includes(i)) return b.up ? { ...a, w: at - a.x } : { ...a, h: at - a.y };
    if (b.after.includes(i)) return b.up ? { ...a, x: at, w: a.x + a.w - at } : { ...a, y: at, h: a.y + a.h - at };
    return a;
  });
}
export const canSplit = (a: Box, up: boolean, w: number, h: number): boolean => (up ? a.w * w : a.h * h) >= 2 * MIN_AREA_PX;
export function splitArea(areas: Area[], i: number, up: boolean, face: FaceId): Area[] {
  const a = areas[i]!; const half = up ? { w: a.w / 2 } : { h: a.h / 2 };
  return [...areas.slice(0, i), { ...unadjusted(a), ...half }, { ...unadjusted(a), ...half, ...(up ? { x: a.x + a.w / 2 } : { y: a.y + a.h / 2 }), face }, ...areas.slice(i + 1)];
}
/** Takes an area away; the ones along a whole side of it grow into its place. */
export function removeArea(areas: Area[], i: number): Area[] {
  const gone = areas[i]!;
  for (const b of borders(areas)) {
    const [mine, others] = b.before.includes(i) ? [b.before, b.after] : b.after.includes(i) ? [b.after, b.before] : [[], []];
    if (mine.length !== 1) continue;
    return areas.flatMap((a, j) => { if (j === i) return []; if (!others.includes(j)) return [a]; const x = Math.min(a.x, b.up ? gone.x : a.x); const y = Math.min(a.y, b.up ? a.y : gone.y); return [{ ...a, x, y, w: b.up ? a.w + gone.w : a.w, h: b.up ? a.h : a.h + gone.h }]; });
  }
  return areas;
}

const boxes = new Map<string, PixelBox>();
/** Fine enough, and small enough to search all sizes. */
const SEARCH_PX = 2;
/** The middle of a ring is a smaller round glass of its own. */
export const isMiddle = (a: Box) => near(a.x, 1 / 6) && near(a.y, 1 / 6) && near(a.w, 2 / 3);
/** Where an instrument goes in its area. On round glass: the largest circle, or the largest box shaped like `room`, that the edge leaves whole. */
export function placeIn(a: Box, w: number, h: number, round: boolean, kind: 'circle' | 'arc' | [number, number]): PixelBox {
  const p = pixels(a, w, h); if (!round || kind === 'arc') return p;
  const key = `${p.x} ${p.y} ${p.w} ${p.h} ${w} ${String(kind)}`; const known = boxes.get(key); if (known) return known;
  const R = (isMiddle(a) ? p.w : w) / 2; const C = w / 2; let best: PixelBox = { ...p, w: 0, h: 0 }; let score = 0;
  if (kind === 'circle') {
    for (let y = p.y; y <= p.y + p.h; y += SEARCH_PX) for (let x = p.x; x <= p.x + p.w; x += SEARCH_PX) { const r = Math.min(x - p.x, p.x + p.w - x, y - p.y, p.y + p.h - y, R - Math.hypot(x - C, y - C)); if (r > score) { score = r; const f = Math.floor(r); best = { x: x - f, y: y - f, w: 2 * f, h: 2 * f }; } }
  } else {
    for (let bw = 8; bw <= p.w; bw += SEARCH_PX) for (let bh = 8; bh <= p.h; bh += SEARCH_PX) {
      const fit = Math.min(bw / kind[0], bh / kind[1]) + (bw * bh) / 1e7; if (fit <= score) continue;
      const x = Math.round(Math.min(Math.max(C - bw / 2, p.x), p.x + p.w - bw)); const y = Math.round(Math.min(Math.max(C - bh / 2, p.y), p.y + p.h - bh));
      if (Math.hypot(Math.max(C - x, x + bw - C), Math.max(C - y, y + bh - C)) <= R - 1) { score = fit; best = { x, y, w: bw, h: bh }; }
    }
  }
  boxes.set(key, best); return best;
}

type Kind = 'circle' | 'arc' | [number, number];
export interface Spot extends PixelBox { /** Enlargement the box is drawn with; its own layout is `w / zoom` wide. Below 1 where the instrument needs more room than there is. */ zoom: number; /** What the area can show; `round` is a circle in it. */ cell: PixelBox & { round: boolean }; /** The edge takes something away. */ cut: boolean; /** Shaped to the window instead. */ fitted?: Fitted; /** How thick and large an arc and its text are. */ arc?: number }
/** What the board can enlarge by. */
export const DRAWN = { min: 0.1, max: 3 };
/** The instrument as the user placed it, and the window it is seen through. With too little space for `room` it is drawn whole, but smaller. */
export function placed(a: Box & Adjust, w: number, h: number, round: boolean, kind: Kind, room: [number, number], /** `shape` keeps the shape of `room`, and it and `grow` also enlarge what is drawn for a smaller `room`. */ fit?: 'shape' | 'grow'): Spot {
  const p = pixels(a, w, h); const cell = { ...p, round: round && isMiddle(a) }; if (kind === 'arc') return { ...p, x: p.x + Math.round((a.dx ?? 0) * w), y: p.y + Math.round((a.dy ?? 0) * h), zoom: 1, arc: a.zoom ?? 1, cell, cut: false };
  const side = Math.max(p.w, p.h); const open = !a.fill ? placeIn(a, w, h, round, kind) : kind === 'circle' ? { x: Math.round(p.x + (p.w - side) / 2), y: Math.round(p.y + (p.h - side) / 2), w: side, h: side } : p;
  const s = (a.fill ? Math.max : Math.min)(open.w / room[0], open.h / room[1]); const sw = Math.round(room[0] * s); const sh = Math.round(room[1] * s);
  const base = fit === 'shape' ? { x: Math.round(open.x + (open.w - sw) / 2), y: Math.round(open.y + (open.h - sh) / 2), w: sw, h: sh } : open;
  const zoom = a.zoom ?? 1; const bw = Math.round(base.w * zoom); const bh = Math.round(base.h * zoom);
  const x = Math.round(base.x + (base.w - bw) / 2 + (a.dx ?? 0) * w); const y = Math.round(base.y + (base.h - bh) / 2 + (a.dy ?? 0) * h);
  const R = (cell.round ? p.w : w) / 2; const mx = cell.round ? p.x + R : w / 2; const my = cell.round ? p.y + R : h / 2; const glass = round || cell.round; const play = 1.5;
  const r = Math.min(bw, bh) / 2; const seen = kind === 'circle' ? { x: x + bw / 2 - r, y: y + bh / 2 - r, w: 2 * r, h: 2 * r } : { x, y, w: bw, h: bh };
  const off = seen.x < p.x - play || seen.y < p.y - play || seen.x + seen.w > p.x + p.w + play || seen.y + seen.h > p.y + p.h + play;
  const past = glass && (kind === 'circle' ? Math.hypot(x + bw / 2 - mx, y + bh / 2 - my) + r : Math.hypot(Math.max(mx - x, x + bw - mx), Math.max(my - y, y + bh - my))) > R + play;
  const drawn = zoom * Math.min(fit ? Infinity : 1, base.w / room[0], base.h / room[1]);
  return { x, y, w: bw, h: bh, zoom: Math.floor(Math.max(DRAWN.min, Math.min(DRAWN.max, drawn)) * 100 + EPS) / 100, cell, cut: off || past };
}
/** Left and right end of what can be seen over rows `y1` to `y2`. */
export function openAcross(cell: Spot['cell'], w: number, round: boolean, y1: number, y2: number): [number, number] {
  let from = cell.x; let to = cell.x + cell.w; if (!round && !cell.round) return [from, to];
  const R = (cell.round ? cell.w : w) / 2; const cx = cell.round ? cell.x + R : w / 2; const cy = cell.round ? cell.y + R : w / 2; const half = Math.sqrt(Math.max(0, R * R - Math.max(Math.abs(y1 - cy), Math.abs(y2 - cy)) ** 2));
  from = Math.max(from, cx - half); to = Math.min(to, cx + half); return [from, to];
}
/** Moves an instrument by whole pixels, never so far that its middle leaves the area. */
export function nudge(a: Area, px: number, py: number, w: number, h: number): Area {
  const lim = (v: number, half: number) => Math.max(-half, Math.min(half, v)); const dx = lim((a.dx ?? 0) + px / w, a.w / 2); const dy = lim((a.dy ?? 0) + py / h, a.h / 2);
  return { ...a, dx: Math.abs(dx) < EPS ? undefined : dx, dy: Math.abs(dy) < EPS ? undefined : dy };
}
export const zoomTo = (a: Area, zoom: number): Area => { const z = Math.round(Math.max(ZOOM.min, Math.min(ZOOM.max, zoom)) / ZOOM.step) * ZOOM.step; return { ...a, zoom: near(z, 1) ? undefined : Math.round(z * 100) / 100 }; };
