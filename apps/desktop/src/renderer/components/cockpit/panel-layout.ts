import type { Cockpit } from './cockpit-model';
import { CUTOUT_PLAY_MM, mounted, turnBox, type Box, type Mounted } from './display-modules';

/** Millimetres. `x`, `y` of a screen are the centre of its visible area, from the panel's top left. */
export interface Placed extends Mounted { x: number; y: number; view: Box; /** The whole circuit board. */ board: Box; holes: [number, number][] }
export interface PanelPlan { w: number; h: number; screens: Placed[] }
const GAP = 6; const EDGE = 8; const CORNER = 0.8;
export const PANEL_LIMITS = { min: 30, max: 600 };

function place(on: Mounted, x: number, y: number): Placed {
  const a = turnBox(on.module, on.module.active, on.rot); const { w, h } = on.module; const left = x - a.x - a.w / 2; const top = y - a.y - a.h / 2;
  return { ...on, x, y, view: { x: x - a.w / 2, y: y - a.h / 2, w: a.w, h: a.h }, board: { x: left, y: top, w: on.rot % 2 ? h : w, h: on.rot % 2 ? w : h }, holes: on.module.holes.map(([hx, hy]) => { const p = turnBox(on.module, { x: hx, y: hy, w: 0, h: 0 }, on.rot); return [left + p.x, top + p.y]; }) };
}
/** Screens without a place yet go in a row: all of them in the middle, or a new one right of the others. */
export function panelPlan(kit: Cockpit): PanelPlan {
  const ons = kit.screens.map(mounted); const zero = ons.map((m) => place(m, 0, 0));
  const rowW = zero.reduce((a, p) => a + p.board.w, 0) + GAP * Math.max(0, zero.length - 1); const tall = Math.max(0, ...zero.map((p) => p.board.h));
  const w = kit.panel?.w ?? Math.ceil(rowW + 2 * EDGE); const h = kit.panel?.h ?? Math.ceil(tall + 2 * EDGE);
  const fresh = kit.screens.every((s) => s.x === undefined || s.y === undefined);
  let at = fresh ? (w - rowW) / 2 : Math.max(...kit.screens.map((s, i) => (s.x === undefined ? 0 : place(ons[i]!, s.x, s.y ?? 0).board.x + ons[i]!.module.w))) + GAP;
  const screens = kit.screens.map((s, i) => {
    if (s.x !== undefined && s.y !== undefined) return place(ons[i]!, s.x, s.y);
    const z = zero[i]!; const x = at - z.board.x; at += z.board.w + GAP; return place(ons[i]!, round(x), round(h / 2 - z.board.y - z.board.h / 2));
  });
  return { w, h, screens };
}
const round = (n: number) => Math.round(n * 10) / 10;

export interface Guide { axis: 'x' | 'y'; at: number }
const NEAR = 1.2;
/** Snaps a moved screen to the middle of the panel and to the edges and middles of the other screens, else to half a millimetre. */
export function snap(plan: PanelPlan, index: number, x: number, y: number): { x: number; y: number; guides: Guide[] } {
  const me = plan.screens[index]!; const others = plan.screens.filter((_, i) => i !== index); const guides: Guide[] = [];
  const axis = (a: 'x' | 'y', want: number): number => {
    const half = (a === 'x' ? me.view.w : me.view.h) / 2; const lines = [(a === 'x' ? plan.w : plan.h) / 2, ...others.flatMap((o) => (a === 'x' ? [o.view.x, o.x, o.view.x + o.view.w] : [o.view.y, o.y, o.view.y + o.view.h]))];
    let best: { d: number; at: number; line: number } | null = null;
    for (const line of lines) for (const off of [0, -half, half]) { const d = Math.abs(want + off - line); if (d < NEAR && (!best || d < best.d - 1e-6)) best = { d, at: line - off, line }; }
    if (best) guides.push({ axis: a, at: best.line }); return best ? round(best.at) : Math.round(want * 2) / 2;
  };
  return { x: axis('x', x), y: axis('y', y), guides };
}

const inside = (b: Box, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h;
const meet = (a: Box, b: Box) => a.x < b.x + b.w - 0.05 && b.x < a.x + a.w - 0.05 && a.y < b.y + b.h - 0.05 && b.y < a.y + a.h - 0.05;
export type Problem = 'overlap' | 'outside' | null;
/** `outside`: the opening would cut the panel's edge, so there is nothing to export. `overlap`: the circuit boards collide. */
export function problemOf(plan: PanelPlan): Problem {
  if (plan.screens.some((s) => !inside(cutout(s), plan.w, plan.h))) return 'outside';
  return plan.screens.some((a, i) => plan.screens.some((b, j) => j > i && meet(a.board, b.board))) ? 'overlap' : null;
}
export const cutout = (s: Placed): Box => ({ x: s.view.x - CUTOUT_PLAY_MM, y: s.view.y - CUTOUT_PLAY_MM, w: s.view.w + 2 * CUTOUT_PLAY_MM, h: s.view.h + 2 * CUTOUT_PLAY_MM });
/** Free panel around the visible area, and to the next screen where one is in the way. */
export function distances(plan: PanelPlan, index: number): { left: number; right: number; top: number; bottom: number } {
  const { view: v } = plan.screens[index]!; const d = { left: v.x, right: plan.w - v.x - v.w, top: v.y, bottom: plan.h - v.y - v.h };
  plan.screens.forEach((o, i) => {
    if (i === index) return; const b = o.view;
    if (b.y < v.y + v.h && v.y < b.y + b.h) { if (b.x >= v.x + v.w) d.right = Math.min(d.right, b.x - v.x - v.w); if (b.x + b.w <= v.x) d.left = Math.min(d.left, v.x - b.x - b.w); }
    if (b.x < v.x + v.w && v.x < b.x + b.w) { if (b.y >= v.y + v.h) d.bottom = Math.min(d.bottom, b.y - v.y - v.h); if (b.y + b.h <= v.y) d.top = Math.min(d.top, v.y - b.y - b.h); }
  });
  return d;
}

/** What gets cut: openings and screw holes that lie on the panel. */
export interface Cut { x: number; y: number; w: number; h: number; round: boolean }
export function cuts(plan: PanelPlan): { openings: Cut[]; holes: { x: number; y: number; d: number }[] } {
  const openings = plan.screens.map((s) => ({ ...cutout(s), round: s.round }));
  const holes = plan.screens.flatMap((s) => s.holes.map(([x, y]) => ({ x, y, d: s.module.holeD })));
  const clear = (q: { x: number; y: number; d: number }) => inside({ x: q.x - q.d / 2 - 1, y: q.y - q.d / 2 - 1, w: q.d + 2, h: q.d + 2 }, plan.w, plan.h) && !openings.some((o) => (o.round ? Math.hypot(q.x - o.x - o.w / 2, q.y - o.y - o.h / 2) < o.w / 2 + q.d / 2 + 0.4 : meet(o, { x: q.x - q.d / 2 - 0.4, y: q.y - q.d / 2 - 0.4, w: q.d + 0.8, h: q.d + 0.8 })));
  return { openings, holes: holes.filter((q, i) => clear(q) && !holes.slice(0, i).some((o) => Math.hypot(o.x - q.x, o.y - q.y) < (o.d + q.d) / 2)) };
}
export const CUT_CORNER = CORNER;
