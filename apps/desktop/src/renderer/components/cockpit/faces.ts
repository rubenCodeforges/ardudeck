import { LOOKS, type Look, type LookId } from './looks';
import { drawDial, isDial, type DialId as PanelDialId } from './dials';
import { HUD_GREEN, paint, type Colors } from './schemes';
import { isMiddle, openAcross, placed, type Area, type Spot } from './areas';
import type { BearingId, Flight } from './flight';

/**
 * Cockpit screens, drawn in the screen's own pixels with lines, filled shapes, arcs and text only,
 * so the firmware can draw the same picture. Text is never under 9 px: the FPV camera has to read it.
 */
/** One instrument on its own: the dials of the six-pack, the gauges and the boxes of the systems page. */
export type SingleId = 'asi' | 'adi' | 'alt' | 'turn' | 'hsi' | 'vsi' | 'gauge-batt' | 'gauge-curr' | 'gauge-thr' | 'gauge-rc' | 'boxes';
/** Along the rim of round glass, next to the instrument in the middle. */
export type ArcId = 'arc-batt' | 'arc-curr' | 'arc-thr' | 'arc-rc';
/** Every version of a page. Without one it takes the version that suits its area. */
export const FORMS = {
  fighter: ['wide', 'tall', 'round', 'compact'], glass: ['wide', 'tall', 'compact'], heli: ['wide', 'round', 'compact'], map: ['wide', 'round', 'compact'], radar: ['wide', 'round', 'compact'], systems: ['wide', 'tall', 'round', 'compact'], sixpack: ['wide', 'tall', 'round'],
} as const;
type PageId = keyof typeof FORMS;
export type FormId = 'wide' | 'tall' | 'round' | 'compact';
export type FormFace = { [P in PageId]: `${P}-${(typeof FORMS)[P][number]}` }[PageId];
export type BaseFace = PageId | SingleId | ArcId | PanelDialId;
export type FaceId = BaseFace | FormFace;
export const FORM_FACES = Object.entries(FORMS).flatMap(([p, forms]) => forms.map((f) => `${p}-${f}` as FormFace));
/** What each version is drawn for; it is scaled from there. */
const FORM_ROOM: Record<FormId, [number, number]> = { wide: [320, 240], tall: [240, 320], round: [240, 240], compact: [128, 128] };
export const formOf = (f: string): FormId | undefined => /-(wide|tall|round|compact)$/.exec(f)?.[1] as FormId | undefined;
export const baseOf = <T extends string>(f: T): Exclude<T, FormFace> => (formOf(f) ? f.slice(0, f.lastIndexOf('-')) : f) as Exclude<T, FormFace>;
/** Room an instrument needs, width and height, in pixels. Dials and gauges are round. */
export const ROOM: Partial<Record<FaceId, [number, number]>> = { fighter: [112, 104], heli: [112, 104], glass: [112, 104], map: [100, 100], radar: [100, 100], systems: [112, 104], sixpack: [150, 150], boxes: [56, 44], 'gauge-batt': [64, 62], 'gauge-curr': [64, 62], 'gauge-thr': [64, 62], 'gauge-rc': [64, 62], 'arc-batt': [110, 220], 'arc-curr': [110, 220], 'arc-thr': [110, 220], 'arc-rc': [110, 220] };
const BOXED: FaceId[] = ['fighter', 'heli', 'glass', 'map', 'radar', 'systems', 'sixpack', 'boxes'];
const DIAL_ROOM: [number, number] = [76, 76];
export const roomOf = (f: FaceId): [number, number] => ROOM[f] ?? DIAL_ROOM;
/** The pixels an instrument gets in its area. */
export const spotOf = (a: Area, w: number, h: number, round: boolean): Spot => {
  const spot = plainSpot(a, w, h, round); const p = { ...a, zoom: undefined, dx: undefined, dy: undefined }; const { cell } = plainSpot(p, w, h, round); const page = fittedPage(a, w, round); if (!page) return spot;
  const R = (cell.round ? cell.w : w) / 2; const dx = Math.round((a.dx ?? 0) * w); const dy = Math.round((a.dy ?? 0) * h); const zoom = a.zoom ?? 1;
  return { ...cell, x: cell.x + dx, y: cell.y + dy, zoom, cell, cut: zoom > roomy(page) || !!dx || !!dy, fitted: { page, more: formOf(a.face) === 'tall', x0: cell.x, y0: cell.y, x1: cell.x + cell.w, y1: cell.y + cell.h, cx: cell.round ? cell.x + R : w / 2, cy: cell.round ? cell.y + R : h / 2, R, dx, dy, zoom } };
};
const FITTED = ['fighter', 'glass', 'systems', 'map', 'radar', 'sixpack'] as const;
export type FittedPage = (typeof FITTED)[number];
/** A page drawn for its window on round glass: the window, the glass around it, and what the user changed. */
export interface Fitted { page: FittedPage; /** The tall version has more to show. */ more: boolean; x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; R: number; dx: number; dy: number; zoom: number }
/** Below this a whole round glass gets the compact version, unless the user picks another one. */
const FULL_PAGE_PX = 170;
const wholeGlass = (a: Area, round: boolean): boolean => round && ((a.w > 0.99 && a.h > 0.99) || isMiddle(a));
function fittedPage(a: Area, w: number, round: boolean): FittedPage | undefined {
  const form = formOf(a.face); if (!round || a.fill || !(form ? form === 'wide' || form === 'tall' : wholeGlass(a, round) && a.w * w >= FULL_PAGE_PX)) return undefined; return FITTED.find((p) => p === baseOf(a.face));
}
/** The other instruments have their own version for round glass, which is the one to show on all of it. */
const roundOnly = (a: Area, w: number, round: boolean): boolean => (baseOf(a.face) === 'heli' || (round && a.w > 0.99 && !a.face.startsWith('arc-') && !FITTED.some((p) => p === baseOf(a.face)))) && !a.fill && wholeGlass(a, round) && (formOf(a.face) === 'wide' || (!formOf(a.face) && a.w * w >= FULL_PAGE_PX));
/** Drawn in a circle, as its version for round glass. */
export const asDisc = (a: Area, w: number, round: boolean): boolean => formOf(a.face) === 'round' || roundOnly(a, w, round);
const plainSpot = (a: Area, w: number, h: number, round: boolean): Spot => { const form = roundOnly(a, w, round) ? 'round' : formOf(a.face); return form ? placed(a, w, h, round, form === 'round' ? 'circle' : FORM_ROOM[form], FORM_ROOM[form], form === 'compact' ? 'grow' : 'shape') : placed(a, w, h, round, a.face.startsWith('arc-') ? 'arc' : BOXED.includes(a.face) ? ROOM[a.face]! : 'circle', roomOf(a.face)); };
/** The areas of a display. One instrument alone gets one where it has to be drawn smaller, or needs corners that round glass does not have. */
export const areasOf = (p: Picture, w: number, h: number, round: boolean): Area[] | undefined => { if (p.areas) return p.areas; const [rw, rh] = roomOf(p.face); return (formOf(p.face) ? true : round ? FITTED.some((q) => q === p.face) : w < rw || h < rh) ? [{ x: 0, y: 0, w: 1, h: 1, face: p.face }] : undefined; };
export type HudId = 'fighterHud' | 'heliHud';

/** For drawing a face elsewhere in the app. Left out, every face looks as it does on the board. */
export interface FaceOptions {
  /** The window around a compact layout, seen from its corner: sky, ground and map run on to it, and the numbers move out to `left` and `right`. */ around?: Around;
  map?: { /** Metres from the aircraft to the rose. */ rangeM?: number; northUp?: boolean; hideHome?: boolean; /** No route, waypoints or trail, for a vehicle without a fix. */ hideRoute?: boolean; hideTraffic?: boolean; /** Closed outlines in metres from home. */ fence?: [number, number][][] };
  glass?: { /** Leaves out sky and ground, for drawing over a picture of the world. */ overlay?: boolean; /** Pixels per degree. */ ppd?: number; /** Symbol and ladder in the middle of the picture, with a smaller rose below. */ centered?: boolean; /** Speed arcs in km/h: from, to, colour. */ speedBands?: [number, number, string][]; /** Largest size of tapes, boxes and text, 1 being a 240 px screen. A bigger view then gets longer tapes instead of bigger ones. */ maxScale?: number };
}
/** The waypoint being flown, or none without a mission. */
const target = (f: Flight): [number, number] | undefined => f.wps[f.wp];

interface Around { x: number; y: number; r: number; b: number; left: number; right: number }

type Ctx = CanvasRenderingContext2D;
const D = Math.PI / 180;
const MONO = '"B612 Mono", monospace'; const SANS = 'B612, sans-serif';
/** The look being drawn. Plain, unless a picture asks for another. */
let C: Look = LOOKS.plain;
/** The pointers being drawn on every compass. */
let marks: readonly BearingId[] = [];

function line(c: Ctx, color: string, w: number, ...p: number[]): void {
  c.strokeStyle = color; c.lineWidth = w; c.beginPath(); c.moveTo(p[0]!, p[1]!);
  for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!);
  c.stroke();
}
function poly(c: Ctx, color: string, ...p: number[]): void {
  c.fillStyle = color; c.beginPath(); c.moveTo(p[0]!, p[1]!);
  for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!);
  c.closePath(); c.fill();
}
function ring(c: Ctx, color: string, w: number, x: number, y: number, r: number, a0 = 0, a1 = 360): void {
  c.strokeStyle = color; c.lineWidth = w; c.beginPath(); c.arc(x, y, r, a0 * D, a1 * D); c.stroke();
}
function dot(c: Ctx, color: string, x: number, y: number, r: number): void { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
function rect(c: Ctx, color: string, x: number, y: number, w: number, h: number): void { c.fillStyle = color; c.fillRect(x, y, w, h); }
function text(c: Ctx, s: string, x: number, y: number, size: number, color = C.white, align: CanvasTextAlign = 'center', font = C.letters === 'sans' ? SANS : MONO, weight = 700): void {
  // The mono cut spaces . and : too wide; the sans digits have the same width.
  c.font = `${weight} ${size}px ${/[.:]/.test(s) ? SANS : font}`; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillStyle = color; c.fillText(s, x, y + size * 0.36);
}
function clip(c: Ctx, x: number, y: number, w: number, h: number, fn: () => void): void { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); fn(); c.restore(); }
function turn(c: Ctx, x: number, y: number, deg: number, fn: () => void): void { c.save(); c.translate(x, y); c.rotate(deg * D); fn(); c.restore(); }
const pad = (n: number, l: number) => String(Math.round(n)).padStart(l, '0');
const wrap = (d: number) => ((d + 540) % 360) - 180;
const CARD = ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'];

// ── Shared parts ────────────────────────────────────────────────

/** Sky, ground and pitch ladder. `ppd` is pixels per degree. */
function horizon(c: Ctx, f: Flight, cx: number, cy: number, ppd: number, r: number, ladder: { color: string; w: number; size: number; half: number; max: number; reach: number }, clear = false): void {
  turn(c, cx, cy, -f.roll, () => {
    const y0 = f.pitch * ppd;
    const sky = c.createLinearGradient(0, y0 - 70 * (ppd / 4), 0, y0); sky.addColorStop(0, C.skyTop); sky.addColorStop(1, C.sky);
    const gnd = c.createLinearGradient(0, y0, 0, y0 + 70 * (ppd / 4)); gnd.addColorStop(0, C.ground); gnd.addColorStop(1, C.groundLow);
    if (!clear) { c.fillStyle = sky; c.fillRect(-r, -r * 3, 2 * r, r * 3 + y0); c.fillStyle = gnd; c.fillRect(-r, y0, 2 * r, r * 3); }
    line(c, C.white, 1.6, -r, y0, r, y0);
    for (let d = -ladder.max; d <= ladder.max; d += 5) {
      if (d === 0) continue;
      const y = y0 - d * ppd; if (Math.abs(y) > ladder.reach) continue;
      const half = d % 10 === 0 ? ladder.half * 0.42 : ladder.half * 0.2;
      line(c, ladder.color, ladder.w, -half, y, half, y);
      if (d % 10 === 0 && ladder.size) { text(c, String(Math.abs(d)), -half - 4, y, ladder.size, ladder.color, 'right'); text(c, String(Math.abs(d)), half + 4, y, ladder.size, ladder.color, 'left'); }
    }
  });
}
function bankScale(c: Ctx, f: Flight, cx: number, cy: number, r: number, color = C.white, w = 1.4): void {
  for (const b of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) turn(c, cx, cy, b, () => line(c, color, w, 0, -r, 0, -r - (b % 30 === 0 ? 9 : 5)));
  poly(c, color, cx, cy - r, cx - 5, cy - r - 8, cx + 5, cy - r - 8);
  turn(c, cx, cy, -f.roll, () => { poly(c, color, 0, -r + 1, -5, -r + 9, 5, -r + 9); rect(c, color, -5 + f.slip * 8, -r + 10.5, 10, 2.5); });
}
/** Scrolling scale with the value in a box. `side` is where the scale's edge faces the picture. */
function tape(c: Ctx, o: { x: number; y: number; w: number; h: number; v: number; step: number; label: number; px: number; side: 'l' | 'r'; size: number; box: number; digits?: number; min?: number; back?: string; bands?: [number, number, string][]; color?: string; edge?: boolean }): void {
  const { x, y, w, h, v, side } = o; const col = o.color ?? C.white; const mid = y + h / 2; const ex = side === 'l' ? x + w : x; const s = side === 'l' ? -1 : 1;
  if (o.back) rect(c, o.back, x, y, w, h);
  clip(c, x, y, w, h, () => {
    for (const [a, b, bc] of o.bands ?? []) { const y1 = mid - (b - v) * o.px; const y2 = mid - (a - v) * o.px; rect(c, bc, side === 'l' ? x + w - 4 : x, y1, 4, y2 - y1); }
    for (let n = Math.floor((v - h / 2 / o.px) / o.step) * o.step; n <= v + h / 2 / o.px + o.step; n += o.step) {
      if (n < (o.min ?? -1e9)) continue;
      const ty = mid - (n - v) * o.px; const major = Math.round(n) % o.label === 0;
      line(c, col, 1.2, ex, ty, ex + s * (major ? 8 : 4.5), ty);
      if (major) text(c, String(Math.round(n)), ex + s * 11, ty, o.size, col, side === 'l' ? 'right' : 'left');
    }
  });
  if (o.edge !== false) line(c, col, 1.2, ex, y, ex, y + h);
  const bh = o.box + 8; const bx = side === 'l' ? x - 1 : x + 5; const bw = w - 4;
  poly(c, C.box, ...(side === 'l' ? [bx, mid - bh / 2, bx + bw - 2, mid - bh / 2, bx + bw - 2, mid - 4, x + w + 1, mid, bx + bw - 2, mid + 4, bx + bw - 2, mid + bh / 2, bx, mid + bh / 2] : [bx + bw, mid - bh / 2, bx, mid - bh / 2, bx, mid - 4, x - 1, mid, bx, mid + 4, bx, mid + bh / 2, bx + bw, mid + bh / 2]));
  const e = side === 'l' ? [bx, mid - bh / 2, bx + bw - 2, mid - bh / 2, bx + bw - 2, mid - 4, x + w + 1, mid, bx + bw - 2, mid + 4, bx + bw - 2, mid + bh / 2, bx, mid + bh / 2, bx, mid - bh / 2] : [bx + bw, mid - bh / 2, bx, mid - bh / 2, bx, mid - 4, x - 1, mid, bx, mid + 4, bx, mid + bh / 2, bx + bw, mid + bh / 2, bx + bw, mid - bh / 2];
  line(c, col, 1.2, ...e);
  text(c, String(Math.round(v)), side === 'l' ? bx + bw - 5 : bx + bw - 3, mid, o.box, col, 'right');
}
/** One pointer, its tip towards -y: triangle for the waypoint, ring for what the camera looks at, house for home. `s` is half its size. */
function bearingMark(c: Ctx, id: BearingId, s: number): void {
  const e = s + 1.5;
  if (id === 'wp') { poly(c, C.box, 0, -e * 1.25, e * 1.1, e, -e * 1.1, e); poly(c, C.magenta, 0, -s, s * 0.85, s * 0.8, -s * 0.85, s * 0.8); }
  else if (id === 'roi') { dot(c, C.box, 0, 0, e); ring(c, C.cyan, Math.max(1.3, s * 0.32), 0, 0, s * 0.8); dot(c, C.cyan, 0, 0, s * 0.32); }
  else { poly(c, C.box, 0, -e * 1.15, e, -e * 0.1, e, e, -e, e, -e, -e * 0.1); poly(c, C.green, 0, -s, s * 0.95, -s * 0.05, s * 0.65, -s * 0.05, s * 0.65, s * 0.85, -s * 0.65, s * 0.85, -s * 0.65, -s * 0.05, -s * 0.95, -s * 0.05); }
}
/** Pointers on the rim of a compass that has `up` at the top. The waypoint lies over the others. */
function bearingsOnRose(c: Ctx, f: Flight, x: number, y: number, r: number, up: number, s: number): void {
  for (const id of ['home', 'roi', 'wp'] as const) { const b = f.bearings?.[id]; if (marks.includes(id) && b != null) turn(c, x, y, b - up, () => { c.save(); c.translate(0, -r); bearingMark(c, id, s); c.restore(); }); }
}
/** On a tape the ones outside its range wait at the end that is the shorter way round, lying on their side. */
function bearingsOnTape(c: Ctx, f: Flight, x: number, y: number, w: number, px: number, s: number): void {
  for (const id of ['home', 'roi', 'wp'] as const) {
    const b = f.bearings?.[id]; if (!marks.includes(id) || b == null) continue; const off = wrap(b - f.hdg) * px; const most = w / 2 - s - 1;
    turn(c, x + w / 2 + Math.max(-most, Math.min(most, off)), y, Math.abs(off) > most ? Math.sign(off) * 90 : 0, () => bearingMark(c, id, s));
  }
}
function headingTape(c: Ctx, f: Flight, x: number, y: number, w: number, h: number, px: number, size: number, color = C.white, back?: string): void {
  if (back) rect(c, back, x, y, w, h);
  clip(c, x, y, w, h, () => {
    for (let d = Math.floor((f.hdg - w / 2 / px) / 5) * 5; d <= f.hdg + w / 2 / px + 5; d += 5) {
      const tx = x + w / 2 + (d - f.hdg) * px; const n = (d + 360) % 360;
      line(c, color, 1.2, tx, y + h, tx, y + h - (n % 10 === 0 ? 6 : 3.5));
      if (n % 30 === 0) text(c, CARD[n / 30]!, tx, y + h - 7 - size / 2, size, color); else if (n % 10 === 0 && px > 2.6) text(c, String(n / 10), tx, y + h - 7 - size / 2, size * 0.9, color);
    }
  });
  bearingsOnTape(c, f, x, y + h - size * 0.3, w, px, size * 0.55);
}
function aircraft(c: Ctx, x: number, y: number, s: number, color: string): void {
  poly(c, color, x, y - 9 * s, x + 1.6 * s, y - 3 * s, x + 9 * s, y + 2 * s, x + 9 * s, y + 4 * s, x + 1.6 * s, y + 2 * s, x + 1.2 * s, y + 6 * s, x + 4 * s, y + 8.5 * s, x - 4 * s, y + 8.5 * s, x - 1.2 * s, y + 6 * s, x - 1.6 * s, y + 2 * s, x - 9 * s, y + 4 * s, x - 9 * s, y + 2 * s, x - 1.6 * s, y - 3 * s);
}
const battColor = (f: Flight) => (f.batt < 20 ? C.red : f.batt < 35 ? C.amber : C.green);
const clock = (t: number) => `${pad(Math.floor(t / 60), 2)}:${pad(Math.floor(t % 60), 2)}`;

// ── Fighter PFD ─────────────────────────────────────────────────

function fighter(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  const tall = h > w; const u = Math.min(w, h) / 240;
  const cx = w / 2; const cy = round ? h * 0.5 : tall ? h * 0.43 : h * 0.49; const ppd = 4 * u;
  horizon(c, f, cx, cy, ppd, w + h, { color: C.white, w: 1.4, size: 10 * u, half: 68 * u, max: 60, reach: 62 * u });
  bankScale(c, f, cx, cy, (round ? 82 : 74) * u);
  // Waterline symbol and flight path marker.
  line(c, C.yellow, 3 * u, cx - 38 * u, cy, cx - 15 * u, cy, cx - 15 * u, cy + 6 * u); line(c, C.yellow, 3 * u, cx + 38 * u, cy, cx + 15 * u, cy, cx + 15 * u, cy + 6 * u); rect(c, C.yellow, cx - 2 * u, cy - 2 * u, 4 * u, 4 * u);
  const fy = cy + f.aoa * ppd * 0.8; const fx = cx + f.slip * 14 * u;
  ring(c, C.green, 1.8, fx, fy, 5 * u); line(c, C.green, 1.8, fx - 14 * u, fy, fx - 5 * u, fy); line(c, C.green, 1.8, fx + 5 * u, fy, fx + 14 * u, fy); line(c, C.green, 1.8, fx, fy - 5 * u, fx, fy - 11 * u);
  const back = 'rgba(0,0,0,.42)';
  if (round) {
    const r = w / 2;
    rect(c, back, 0, 0, w, 30 * u); headingTape(c, f, cx - 62 * u, 4 * u, 124 * u, 24 * u, 2.4 * u, 10 * u);
    for (const [v, s, l] of [[f.spd, -1, 'KM/H'], [f.alt, 1, 'M']] as const) { const x = cx + s * (r - 29 * u); rect(c, C.box, x - 21 * u, cy - 11 * u, 42 * u, 22 * u); c.strokeStyle = C.white; c.lineWidth = 1.2; c.strokeRect(x - 21 * u, cy - 11 * u, 42 * u, 22 * u); text(c, String(Math.round(v)), x, cy, 15 * u); text(c, l, x, cy + 18 * u, 9 * u, C.cyan); }
    rect(c, back, 0, h - 46 * u, w, 46 * u); text(c, f.mode, cx, h - 34 * u, 13 * u, C.green); text(c, `${f.volt.toFixed(1)}V`, cx, h - 17 * u, 13 * u, battColor(f));
    return;
  }
  const top = 22 * u; const foot = (tall ? 78 : 26) * u; const tw = 43 * u; const ty = top + 13 * u; const th = h - top - foot - 30 * u;
  tape(c, { x: 0, y: ty, w: tw, h: th, v: f.spd, step: 5, label: 20, px: 2.1 * u, side: 'l', size: 10 * u, box: 14 * u, min: 0, back });
  tape(c, { x: w - tw, y: ty, w: tw, h: th, v: f.alt, step: 10, label: 20, px: 1.5 * u, side: 'r', size: 10 * u, box: 14 * u, back });
  rect(c, back, 0, 0, w, top); headingTape(c, f, tw, 0, w - 2 * tw, top, 3 * u, 10 * u); poly(c, C.yellow, cx, top - 1, cx - 5 * u, top + 7 * u, cx + 5 * u, top + 7 * u);
  text(c, 'KM/H', 4 * u, 11 * u, 10 * u, C.cyan, 'left'); text(c, 'M', w - 5 * u, 11 * u, 10 * u, C.cyan, 'right');
  text(c, `${f.vs >= 0 ? '+' : '-'}${Math.abs(f.vs).toFixed(1)}`, w - 4 * u, ty + th + 8 * u, 10 * u, C.cyan, 'right'); text(c, `G ${f.g.toFixed(1)}`, 4 * u, ty + th + 8 * u, 10 * u, C.cyan, 'left');
  rect(c, C.box, 0, h - foot, w, foot); line(c, C.grey, 1, 0, h - foot, w, h - foot);
  const cells: [string, string, string][] = [['MODE', f.mode, C.green], ['THR', `${Math.round(f.thr)}%`, C.white], ['BATT', `${f.volt.toFixed(1)}V`, battColor(f)], ['HOME', `${Math.round(Math.hypot(f.x, f.y))}M`, C.magenta]];
  if (tall) cells.push(['TIME', clock(f.t), C.white], ['SATS', String(f.sats), C.green]);
  const cols = tall ? 2 : w >= 300 ? 4 : 3; const rows = Math.ceil(Math.min(cells.length, tall ? 6 : cols) / cols); const cw = w / cols; const ch = foot / rows;
  cells.slice(0, cols * rows).forEach(([l, v, col], i) => {
    const x = (i % cols) * cw; const y = h - foot + Math.floor(i / cols) * ch + ch / 2;
    if (cw < 78 * u) { text(c, v, x + cw / 2, y, 13 * u, col); } else { text(c, l, x + 6 * u, y, 9 * u, C.grey, 'left'); text(c, v, x + cw - 6 * u, y, 13 * u, col, 'right'); }
    if (i % cols) line(c, C.track, 1, x, y - ch / 2 + 4, x, y + ch / 2 - 4);
  });
}

// ── Map and radar ───────────────────────────────────────────────

function toScreen(f: Flight, cx: number, cy: number, ppm: number, up = f.hdg) {
  const s = Math.sin(up * D); const k = Math.cos(up * D);
  return (x: number, y: number): [number, number] => { const dx = x - f.x; const dy = y - f.y; return [cx + (dx * k - dy * s) * ppm, cy - (dx * s + dy * k) * ppm]; };
}
function homeMark(c: Ctx, x: number, y: number, u: number): void { dot(c, C.box, x, y, 8 * u); ring(c, C.green, 1.8, x, y, 8 * u); text(c, 'H', x, y, 10 * u, C.green); }

const metres = (m: number) => (m >= 1000 ? `${Number((m / 1000).toFixed(1))}KM` : `${Math.round(m)}M`);

/** Ground, route and traffic in a window, and a compass rose of radius `r` around the aircraft. */
function mapPicture(c: Ctx, left: number, top: number, w: number, h: number, f: Flight, range: number, cx: number, cy: number, r: number, ppm: number, u: number, m: NonNullable<FaceOptions['map']> = {}): void {
  const up = m.northUp ? 0 : f.hdg; const to = toScreen({ ...f, hdg: up }, cx, cy, ppm); const haveWp = f.wps.length > 0 && !m.hideRoute;
  rect(c, C.map, left, top, w - left, h - top);
  // Ground grid, turning with the aircraft. 100 m at the default range, wider when zoomed out.
  const grid = range <= 250 ? 100 : range <= 500 ? 200 : range <= 1000 ? 250 : range <= 2000 ? 500 : 1000; const R = (w - left + h - top) / ppm / 1.6;
  for (let g = Math.floor((f.x - R) / grid) * grid; g < f.x + R; g += grid) line(c, C.grid, 1, ...to(g, f.y - R), ...to(g, f.y + R));
  for (let g = Math.floor((f.y - R) / grid) * grid; g < f.y + R; g += grid) line(c, C.grid, 1, ...to(f.x - R, g), ...to(f.x + R, g));
  for (const ringPts of m.fence ?? []) { if (ringPts.length < 2) continue; c.setLineDash([6 * u, 4 * u]); line(c, C.red, 1.6, ...[...ringPts, ringPts[0]!].flatMap(([x, y]) => to(x, y))); c.setLineDash([]); }
  if (haveWp) {
    line(c, C.route, 2, ...[...f.wps, f.wps[0]!].flatMap(([x, y]) => to(x, y)));
    line(c, C.magenta, 2.6, cx, cy, ...to(...f.wps[f.wp]!));
  }
  if (!m.hideRoute && f.trail.length > 1) line(c, C.cyan, 1.5, ...f.trail.flatMap(([x, y]) => to(x, y)));
  if (haveWp) f.wps.forEach(([x, y], i) => { const [px, py] = to(x, y); const on = i === f.wp; poly(c, on ? C.magenta : C.box, px, py - 7 * u, px + 7 * u, py, px, py + 7 * u, px - 7 * u, py); line(c, C.magenta, 1.6, px, py - 7 * u, px + 7 * u, py, px, py + 7 * u, px - 7 * u, py, px, py - 7 * u); text(c, String(i + 1), px, py, 9 * u, on ? C.black : C.magenta); });
  if (!m.hideHome) { const [hx, hy] = to(0, 0); homeMark(c, hx, hy, u); }
  if (!m.hideTraffic) for (const a of f.traffic) { const [ax, ay] = to(a.x, a.y); turn(c, ax, ay, a.hdg - up, () => poly(c, C.amber, 0, -8 * u, 5 * u, 6 * u, 0, 3 * u, -5 * u, 6 * u)); text(c, `${a.dAlt >= 0 ? '+' : ''}${a.dAlt}`, ax + 9 * u, ay, 9 * u, C.amber, 'left'); }
  // Compass rose around the aircraft.
  ring(c, C.rose, 1.2, cx, cy, r);
  for (let d = 0; d < 360; d += 10) turn(c, cx, cy, d - up, () => { const big = d % 30 === 0; line(c, C.white, 1.2, 0, -r, 0, -r + (big ? 8 : 4) * u); if (big) text(c, CARD[d / 30]!, 0, -r + 15 * u, 10 * u, d % 90 === 0 ? C.white : C.roseDim); });
  bearingsOnRose(c, f, cx, cy, r, up, 7 * u);
  turn(c, cx, cy, f.hdg - up, () => aircraft(c, 0, 0, 1.15 * u, C.white));
}
function map(c: Ctx, w: number, h: number, f: Flight, round: boolean, m: NonNullable<FaceOptions['map']> = {}): void {
  const range = m.rangeM ?? 250; const u = Math.min(w, h) / 240; const cx = w / 2; const cy = round ? h * 0.53 : h * 0.62;
  const rangeLabel = range >= 1000 ? `${Math.round(range / 100) / 10}KM` : `${Math.round(range / 10) * 10}M`; const haveWp = f.wps.length > 0 && !m.hideRoute;
  mapPicture(c, 0, 0, w, h, f, range, cx, cy, (round ? 0.4 : 0.46) * 240 * u, (0.46 * 240 * u) / (range * 1.04), u, m);
  const bh = 19 * u; rect(c, C.box, cx - 22 * u, round ? 8 * u : 2 * u, 44 * u, bh); c.strokeStyle = C.white; c.lineWidth = 1.2; c.strokeRect(cx - 22 * u, round ? 8 * u : 2 * u, 44 * u, bh); text(c, pad(f.hdg % 360, 3), cx, (round ? 8 * u : 2 * u) + bh / 2, 14 * u);
  const homeDist = m.hideHome ? '---' : `${Math.round(Math.hypot(f.x, f.y))}M`;
  if (round) { rect(c, C.box, cx - 30 * u, h - 27 * u, 60 * u, 17 * u); text(c, `H ${homeDist}`, cx, h - 18.5 * u, 11 * u, C.green); return; }
  const [tx, ty] = [5 * u, 12 * u];
  if (haveWp) rect(c, 'rgba(3,10,14,.8)', w - 48 * u, 0, 48 * u, 36 * u); rect(c, 'rgba(3,10,14,.8)', 0, 0, 48 * u, 24 * u);
  text(c, 'GS', tx, ty, 9 * u, C.grey, 'left'); text(c, String(Math.round(f.spd)), tx + 16 * u, ty, 13 * u, C.white, 'left');
  if (haveWp) { const [wx, wy] = f.wps[f.wp]!; text(c, `WP${f.wp + 1}`, w - tx, ty, 11 * u, C.magenta, 'right'); text(c, `${Math.round(Math.hypot(wx - f.x, wy - f.y))}M`, w - tx, ty + 14 * u, 12 * u, C.magenta, 'right'); }
  rect(c, 'rgba(3,10,14,.8)', 0, h - 18 * u, w, 18 * u);
  text(c, `HOME ${homeDist}`, tx, h - 9 * u, 11 * u, C.green, 'left'); text(c, rangeLabel, w - tx, h - 9 * u, 11 * u, C.cyan, 'right');
}

function radarPicture(c: Ctx, f: Flight, cx: number, cy: number, r: number, u: number): void {
  const G = C.scope; const dim = C.scopeDim; const to = toScreen(f, cx, cy, r / 450);
  const sweep = (f.t * 110) % 360;
  for (let i = 0; i < 34; i++) { c.fillStyle = `rgba(${C.scopeSweep},${0.34 * (1 - i / 34) ** 2})`; c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, (sweep - 90 - i * 2 - 2.2) * D, (sweep - 90 - i * 2) * D); c.fill(); }
  for (const k of [1 / 3, 2 / 3, 1]) ring(c, k === 1 ? G : dim, 1.3, cx, cy, r * k);
  for (let d = 0; d < 360; d += 30) turn(c, cx, cy, d, () => line(c, dim, 1, 0, -r, 0, -r * (d % 90 === 0 ? 0 : 0.93)));
  turn(c, cx, cy, sweep, () => line(c, C.scopePale, 1.6, 0, 0, 0, -r));
  for (let d = 0; d < 360; d += 30) { const a = (d - f.hdg - 90) * D; text(c, CARD[d / 30]!, cx + Math.cos(a) * (r - 10 * u), cy + Math.sin(a) * (r - 10 * u), 9 * u, G); }
  const blip = (x: number, y: number, draw: (px: number, py: number) => void) => { const [px, py] = to(x, y); if (Math.hypot(px - cx, py - cy) > r - 4) return; const b = (Math.atan2(px - cx, cy - py) / D + 360) % 360; c.globalAlpha = 0.45 + 0.55 * (1 - ((sweep - b + 360) % 360) / 360); draw(px, py); c.globalAlpha = 1; };
  f.wps.forEach(([x, y], i) => blip(x, y, (px, py) => { c.strokeStyle = G; c.lineWidth = 1.5; c.strokeRect(px - 4 * u, py - 4 * u, 8 * u, 8 * u); text(c, String(i + 1), px + 11 * u, py, 9 * u, G); }));
  blip(0, 0, (px, py) => { ring(c, C.scopePale, 1.8, px, py, 8 * u); text(c, 'H', px, py, 10 * u, C.scopePale); });
  for (const a of f.traffic) blip(a.x, a.y, (px, py) => { poly(c, C.scopePale, px, py - 6 * u, px + 6 * u, py, px, py + 6 * u, px - 6 * u, py); text(c, `+${a.dAlt}`, px + 10 * u, py, 10 * u, C.scopePale, 'left'); });
  bearingsOnRose(c, f, cx, cy, r - 1, f.hdg, 6.5 * u);
  aircraft(c, cx, cy, 0.8 * u, C.scopePale);
}
function radar(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  const u = Math.min(w, h) / 240; const G = C.scope; rect(c, C.scopeBack, 0, 0, w, h); radarPicture(c, f, w / 2, h / 2, (round ? 112 : 104) * u, u);
  if (round) return;
  const e = 5 * u; const L = (l: string, v: string, x: number, y: number, al: CanvasTextAlign) => { text(c, l, x, y, 9 * u, C.scopeText, al); text(c, v, x, y + 13 * u, 13 * u, G, al); };
  L('HDG', pad(f.hdg % 360, 3), e, 9 * u, 'left'); L('RNG', '450M', w - e, 9 * u, 'right'); L('HOME', String(Math.round(Math.hypot(f.x, f.y))), e, h - 23 * u, 'left'); L('ALT', String(Math.round(f.alt)), w - e, h - 23 * u, 'right');
}

// ── Systems ─────────────────────────────────────────────────────

function gauge(c: Ctx, x: number, y: number, r: number, v: number, label: string, value: string, unit: string, color: string): void {
  if (C.aged) {
    r = agedRim(c, x, y, r); dot(c, C.dial, x, y, r); const size = Math.max(8, r * 0.24); const part = Math.max(0, Math.min(1, v));
    if (label === 'BATT') ring(c, C.red, r * 0.07, x, y, r * 0.9, 150, 198);
    for (let i = 0; i <= 10; i++) turn(c, x, y, -120 + i * 24, () => line(c, C.lume, i % 5 ? 1 : 1.8, 0, -r * 0.93, 0, -r * (i % 5 ? 0.82 : 0.74)));
    text(c, label, x, y - r * 0.34, size, C.lumeDim); text(c, `${value}${unit}`, x, y + r * 0.6, size * 1.25, color); needle(c, x, y, -120 + 240 * part, r * 0.8, r * 0.12); dot(c, C.cap, x, y, r * 0.1); return;
  }
  ring(c, C.track, r * 0.17, x, y, r, 150, 390); ring(c, color, r * 0.17, x, y, r, 150, 150 + 240 * Math.max(0.01, Math.min(1, v)));
  text(c, value, x, y - r * 0.02, r * 0.5, C.white); text(c, unit, x, y + r * 0.46, Math.max(9, r * 0.26), C.grey); text(c, label, x, y + r * 0.98, Math.max(9, r * 0.28), C.cyan);
}
function flag(c: Ctx, x: number, y: number, w: number, h: number, s: string, color: string, size: number): void {
  rect(c, '#070c0f', x, y, w, h); c.strokeStyle = color; c.lineWidth = 1.4; c.strokeRect(x + 0.7, y + 0.7, w - 1.4, h - 1.4); text(c, s, x + w / 2, y + h / 2, size, color);
}
function systems(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  const u = Math.min(w, h) / 240; const tall = h > w * 1.1; rect(c, '#030607', 0, 0, w, h); const bc = battColor(f);
  const flags: [string, string][] = [[`GPS ${f.sats}`, C.green], [f.ekf ? 'EKF OK' : 'EKF', f.ekf ? C.green : C.red], [f.armed ? 'ARMED' : 'SAFE', f.armed ? C.amber : C.green], [`HOME ${Math.round(Math.hypot(f.x, f.y))}`, C.magenta], [f.flaps ? `FLAP ${f.flaps}` : 'FLAP UP', C.white], [f.gear ? 'GEAR DN' : 'GEAR UP', f.gear ? C.green : C.white]];
  if (round) {
    gauge(c, w * 0.32, h * 0.33, 34 * u, f.batt / 100, 'BATT', `${Math.round(f.batt)}`, '%', bc); gauge(c, w * 0.68, h * 0.33, 34 * u, f.thr / 100, 'THR', String(Math.round(f.thr)), '%', C.cyan);
    text(c, `${f.volt.toFixed(1)}V`, w * 0.34, h * 0.585, 15 * u, bc); text(c, `${Math.round(f.amps)}A`, w * 0.66, h * 0.585, 15 * u);
    flag(c, w * 0.17, h * 0.66, 76 * u, 21 * u, flags[0]![0], C.green, 11 * u); flag(c, w * 0.51, h * 0.66, 76 * u, 21 * u, flags[2]![0], C.amber, 11 * u); flag(c, w * 0.29, h * 0.775, 100 * u, 21 * u, f.mode, C.green, 12 * u); return;
  }
  const m = 6 * u; const gr = tall ? 31 * u : Math.min(34 * u, w / 8.4); const gy = 12 * u + gr; const n = 3;
  const gs: [number, string, string, string, string][] = [[f.batt / 100, 'BATT', String(Math.round(f.batt)), '%', bc], [f.amps / 40, 'CURR', f.amps.toFixed(0), 'A', C.white], [f.thr / 100, 'THR', String(Math.round(f.thr)), '%', C.cyan]];
  gs.forEach((g, i) => gauge(c, (w * (i + 0.5)) / n, gy, gr, ...g));
  let y = gy + gr * 1.32 + 2 * u; const row = (l: string, v: string, col: string, frac?: number) => {
    text(c, l, m, y + 8 * u, 10 * u, C.grey, 'left'); text(c, v, w - m, y + 8 * u, 13 * u, col, 'right');
    if (frac !== undefined) { const x0 = m + 38 * u; const bw = w - m - 56 * u - x0; rect(c, C.track, x0, y + 4 * u, bw, 8 * u); for (let i = 0; i < 20; i++) if (i / 20 < frac) rect(c, col, x0 + (i * bw) / 20, y + 4 * u, bw / 20 - 1.5, 8 * u); }
    y += 18 * u;
  };
  line(c, C.track, 1, m, y - 1, w - m, y - 1); y += 2 * u;
  row('PACK', `${f.volt.toFixed(1)}V`, bc, (f.volt - 13.2) / 3.6); row('RC', `${f.link}%`, C.green, f.link / 100);
  row('MODE', f.mode, C.green); if (tall) { row('USED', `${Math.round(f.mah)}MAH`, C.white); row('TIME', clock(f.t), C.white); }
  const cols = tall ? 2 : 3; const rows = 6 / cols; const gap = 5 * u; const bw = (w - 2 * m - gap * (cols - 1)) / cols; const top = y + 3 * u; const bh = Math.min(36 * u, (h - m - top - gap * (rows - 1)) / rows);
  flags.forEach(([s, col], i) => flag(c, m + (i % cols) * (bw + gap), top + Math.floor(i / cols) * (bh + gap), bw, bh, s, col, Math.min(12 * u, (bw / s.length) * 1.5)));
}

/** Apache flight symbols: numbers where the pilot's monocle has them, velocity vector from the reticle. */
function heliSymbols(c: Ctx, w: number, h: number, f: Flight, G: string, round: boolean): void {
  const u = Math.min(w, h) / 240; const cx = w / 2; const cy = h * 0.47; const L = 1.8 * u; const sx = Math.min(w / 2 - 6 * u, 128 * u);
  /** Room beside the middle at a height. */ const edge = (y: number) => (round ? Math.sqrt(Math.max(0, (w / 2) ** 2 - (y - h / 2) ** 2)) - 9 * u : sx - 2 * u);
  const hw = Math.min(84 * u, edge(12 * u)); headingTape(c, f, cx - hw, 4 * u, 2 * hw, 22 * u, 1.9 * u, 11 * u, G); line(c, G, L * 1.2, cx, 27 * u, cx, 35 * u);
  for (const [x1, y1, x2, y2] of [[-26, 0, -9, 0], [9, 0, 26, 0], [0, -26, 0, -9], [0, 9, 0, 26]] as const) line(c, G, L * 1.2, cx + x1 * u, cy + y1 * u, cx + x2 * u, cy + y2 * u);
  turn(c, cx, cy, -f.roll, () => { const y0 = f.pitch * 3 * u; c.setLineDash([12 * u, 6 * u]); line(c, G, L, -96 * u, y0, -34 * u, y0); line(c, G, L, 34 * u, y0, 96 * u, y0); c.setLineDash([]); });
  const a = wrap(f.track - f.hdg) * D; const vl = Math.min(44, f.spd * 0.45) * u; const ex = cx + Math.sin(a) * vl + f.slip * 22 * u; const ey = cy - Math.cos(a) * vl; line(c, G, L * 1.3, cx, cy, ex, ey); ring(c, G, L * 1.2, ex, ey - 5 * u, 4.5 * u);
  text(c, `${Math.round(f.thr)}%`, cx - edge(52 * u), 52 * u, 17 * u, G, 'left'); text(c, String(Math.round(f.spd)), cx - edge(cy), cy, 19 * u, G, 'left');
  const rx = cx + (round ? edge(cy + 56 * u) : sx) - 12 * u; text(c, String(Math.round(f.alt)), rx - 12 * u, cy, 19 * u, G, 'right');
  for (let i = 0; i <= 4; i++) line(c, G, L, rx + 2 * u, cy + (54 - i * 27) * u, rx + 10 * u, cy + (54 - i * 27) * u); rect(c, G, rx + 4 * u, cy + (54 - Math.min(1, f.alt / 200) * 108) * u, 5 * u, Math.min(1, f.alt / 200) * 108 * u);
  const vv = cy - Math.max(-1, Math.min(1, f.vs / 5)) * 54 * u; poly(c, G, rx, vv, rx - 8 * u, vv - 5 * u, rx - 8 * u, vv + 5 * u);
  const sy = h - (round ? 60 : 46) * u; line(c, G, L, cx - 9 * u, sy - 7 * u, cx - 9 * u, sy + 7 * u); line(c, G, L, cx + 9 * u, sy - 7 * u, cx + 9 * u, sy + 7 * u); dot(c, G, cx + f.slip * 34 * u, sy, 5.5 * u); line(c, G, L, cx - 34 * u, sy + 9 * u, cx + 34 * u, sy + 9 * u);
  if (round) { text(c, f.mode, cx - 7 * u, h - 36 * u, 13 * u, G, 'right'); text(c, `${f.volt.toFixed(1)}V`, cx + 7 * u, h - 36 * u, 13 * u, G, 'left'); text(c, `H ${Math.round(Math.hypot(f.x, f.y))}`, cx, h - 18 * u, 12 * u, G); return; }
  text(c, f.mode, cx - sx + 2 * u, h - 14 * u, 13 * u, G, 'left'); text(c, `H ${Math.round(Math.hypot(f.x, f.y))}M`, cx, h - 14 * u, 13 * u, G); text(c, `${f.volt.toFixed(1)}V`, cx + sx - 2 * u, h - 14 * u, 13 * u, G, 'right');
}
/** The flight page of an attack helicopter: the same symbols over the heat camera's ground and sky. */
function heli(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  const u = Math.min(w, h) / 240; horizon(c, f, w / 2, h * 0.47, 3 * u, w + h, { color: C.white, w: 0, size: 0, half: 0, max: 0, reach: 0 }); heliSymbols(c, w, h, f, C.green, round);
}

// ── Glass cockpit (G1000 style) ─────────────────────────────────

const SPEED_BANDS: [number, number, string][] = [[0, 45, C.red], [45, 60, C.white], [60, 110, '#16b83c'], [110, 135, C.yellow], [135, 200, C.red]];

/** Compass with the course to the next waypoint, and the heading in a box over it. */
function rose(c: Ctx, f: Flight, cx: number, hy: number, r: number, u: number): void {
  const wp = target(f);
  dot(c, 'rgba(20,26,30,.72)', cx, hy, r); ring(c, '#cfd8dc', 1, cx, hy, r);
  for (let d = 0; d < 360; d += 10) turn(c, cx, hy, d - f.hdg, () => { const big = d % 30 === 0; line(c, C.white, 1.2, 0, -r, 0, -r + (big ? 7 : 4) * u); if (big) text(c, CARD[d / 30]!, 0, -r + 13.5 * u, 10 * u); });
  bearingsOnRose(c, f, cx, hy, r - 1.5 * u, f.hdg, 5.5 * u);
  if (wp) {
  const crs = Math.atan2(wp[0] - f.x, wp[1] - f.y) / D; const dev = Math.max(-1, Math.min(1, wrap(crs - f.track) / 30));
  turn(c, cx, hy, crs - f.hdg, () => { line(c, C.magenta, 2.6, 0, -r * 0.62, 0, -r * 0.3); poly(c, C.magenta, 0, -r * 0.7, -5 * u, -r * 0.52, 5 * u, -r * 0.52); line(c, C.magenta, 2.6, 0, r * 0.3, 0, r * 0.62); for (const k of [-2, -1, 1, 2]) ring(c, C.white, 1, k * 8 * u, 0, 1.7 * u); line(c, C.magenta, 2.6, dev * 16 * u, -r * 0.27, dev * 16 * u, r * 0.27); });
  }
  aircraft(c, cx, hy, 0.75 * u, C.white);
  const by = hy - r - 9 * u; rect(c, C.box, cx - 17 * u, by - 8 * u, 34 * u, 15 * u); c.strokeStyle = '#cfd8dc'; c.lineWidth = 1; c.strokeRect(cx - 17 * u, by - 8 * u, 34 * u, 15 * u); text(c, `${pad(f.hdg % 360, 3)}`, cx, by, 12 * u); poly(c, C.white, cx, hy - r + 1, cx - 4 * u, hy - r - 2, cx + 4 * u, hy - r - 2);
}
function glass(c: Ctx, w: number, h: number, f: Flight, round: boolean, o: NonNullable<FaceOptions['glass']> = {}): void {
  if (round) { fighter(c, w, h, f, true); return; }
  const fit = Math.min(w, h) / 240; const u = Math.min(fit, o.maxScale ?? fit); const capped = u < fit; const tall = h > w * 1.1; const cx = o.centered ? w / 2 : tall ? w * 0.49 : w * 0.47; const bar = 18 * u; const cy = o.centered ? h / 2 : bar + (h - bar) * (tall ? 0.31 : 0.35); const ppd = o.ppd ?? 3.6 * u; const wp = target(f);
  // The attitude in the middle may grow into the room that smaller tapes leave.
  const a = Math.min(fit, 1.6 * u);
  horizon(c, f, cx, cy, ppd, w + h, { color: C.white, w: 1.3, size: 9 * u, half: 58 * u, max: 40, reach: 46 * a }, o.overlay);
  bankScale(c, f, cx, cy, 60 * a);
  // Yellow wedges instead of the fighter's winglets.
  poly(c, C.yellow, cx, cy, cx - 26 * u, cy + 13 * u, cx - 10 * u, cy + 10 * u); poly(c, '#c79f00', cx, cy, cx - 10 * u, cy + 10 * u, cx - 5 * u, cy + 12 * u);
  poly(c, C.yellow, cx, cy, cx + 26 * u, cy + 13 * u, cx + 10 * u, cy + 10 * u); poly(c, '#c79f00', cx, cy, cx + 10 * u, cy + 10 * u, cx + 5 * u, cy + 12 * u);
  rect(c, C.yellow, cx - 52 * u, cy - 1.5 * u, 14 * u, 3 * u); rect(c, C.yellow, cx + 38 * u, cy - 1.5 * u, 14 * u, 3 * u);
  const back = 'rgba(38,46,52,.55)'; const foot = h - (tall ? 24 : 56) * u; const mid = o.centered ? cy : (bar + foot) / 2;
  const th = capped ? 2 * Math.min(mid - bar - 11 * u, foot - 8 * u - mid) : (tall ? 152 : 148) * u; const ty = capped ? mid - th / 2 : bar + 11 * u; const tw = 42 * u; const vw = 15 * u;
  tape(c, { x: 4 * u, y: ty, w: tw, h: th, v: f.spd, step: 5, label: 10, px: 2.6 * u, side: 'l', size: 10 * u, box: 14 * u, min: 0, back, edge: false, bands: o.speedBands ?? SPEED_BANDS });
  tape(c, { x: w - tw - vw - 4 * u, y: ty, w: tw, h: th, v: f.alt, step: 5, label: 20, px: 1.7 * u, side: 'r', size: 10 * u, box: 14 * u, back, edge: false });
  const vx = w - vw - 2 * u; const vm = ty + th / 2; const vh = (capped ? Math.min(th, 152 * u) : th) - 24 * u; rect(c, back, vx, vm - vh / 2, vw, vh);
  for (const v of [-4, -2, 2, 4]) { line(c, C.white, 1.2, vx, vm - v * 13 * u, vx + 5 * u, vm - v * 13 * u); text(c, String(Math.abs(v)), vx + 10.5 * u, vm - v * 13 * u, 9 * u); }
  const vy = vm - Math.max(-4.6, Math.min(4.6, f.vs)) * 13 * u; poly(c, C.box, vx, vy, vx + 5 * u, vy - 5 * u, vx + vw + 2 * u, vy - 5 * u, vx + vw + 2 * u, vy + 5 * u, vx + 5 * u, vy + 5 * u); line(c, C.white, 1.1, vx + vw, vy - 5 * u, vx + 5 * u, vy - 5 * u, vx, vy, vx + 5 * u, vy + 5 * u, vx + vw, vy + 5 * u);
  text(c, 'KM/H', 4 * u + tw / 2, ty - 5 * u, 9 * u, C.cyan); text(c, 'M', w - vw - 4 * u - tw / 2, ty - 5 * u, 9 * u, C.cyan);
  const r = capped ? Math.min(62 * u, (h - cy - 30 * u) / 2) : (o.centered ? 43 : tall ? 62 : 54) * u; const hy = tall ? h - r - 32 * u : h - r + 8 * u; clip(c, 0, 0, w, h, () => rose(c, f, cx, hy, r, u));
  // Data blocks left and right of the rose, like the engine and nav strips.
  const block = (x: number, al: CanvasTextAlign, rows: [string, string, string][]) => rows.forEach(([l, v, col], i) => { const yy = h - (11 + (rows.length - 1 - i) * 17) * u; if (w >= 290 * u) text(c, l, al === 'left' ? x : x - 46 * u, yy, 9 * u, '#d4dde1', 'left'); text(c, v, al === 'left' && w >= 290 * u ? x + 70 * u : x, yy, 12 * u, col, w >= 290 * u ? 'right' : al); });
  if (!tall) { const lw = capped ? 80 * u : cx - r - 8 * u; const rx = capped ? w - 58 * u : cx + r + 8 * u; rect(c, 'rgba(0,0,0,.6)', 0, h - 56 * u, lw, 56 * u); rect(c, 'rgba(0,0,0,.6)', rx, h - 56 * u, w, 56 * u); block(5 * u, 'left', [['BAT', `${f.volt.toFixed(1)}V`, battColor(f)], ['CUR', `${Math.round(f.amps)}A`, C.white], ['THR', `${Math.round(f.thr)}%`, C.white]]); block(w - 5 * u, 'right', [['RC', `${f.link}`, C.green], ['SAT', String(f.sats), C.green], ['G', f.g.toFixed(1), C.white]]); }
  else { rect(c, C.box, 0, h - 24 * u, w, 24 * u); text(c, `${f.volt.toFixed(1)}V`, 6 * u, h - 12 * u, 13 * u, battColor(f), 'left'); text(c, `${Math.round(f.thr)}%`, cx, h - 12 * u, 13 * u); text(c, `SAT ${f.sats}`, w - 6 * u, h - 12 * u, 13 * u, C.green, 'right'); }
  rect(c, C.box, 0, 0, w, bar); text(c, f.mode, 6 * u, bar / 2, 12 * u, C.green, 'left'); if (wp) text(c, `WP${f.wp + 1} ${Math.round(Math.hypot(wp[0] - f.x, wp[1] - f.y))}M`, w / 2, bar / 2, 11 * u, C.magenta); text(c, `H ${Math.round(Math.hypot(f.x, f.y))}M`, w - 6 * u, bar / 2, 11 * u, C.cyan, 'right');
}

// ── Warbird six-pack ────────────────────────────────────────────

const RIM = { low: '#1d1b16', body: '#4d483c', light: '#8d8571', dark: '#2a2720', worn: '#b3a98d' };
/** A painted metal rim with the paint worn off in places. Returns what is left for the dial. */
function agedRim(c: Ctx, x: number, y: number, r: number): number {
  const w = Math.max(3, r * 0.1); const m = r - w / 2; dot(c, RIM.low, x, y, r); ring(c, RIM.body, w * 0.8, x, y, m); ring(c, RIM.light, w * 0.3, x, y, m + w * 0.18, 185, 275); ring(c, RIM.dark, w * 0.4, x, y, m, 15, 100);
  for (const [a, n] of [[203, 9], [236, 5], [262, 14], [318, 6], [352, 8], [128, 7], [151, 4]] as const) ring(c, RIM.worn, w * 0.22, x, y, m + (a % 3 ? w * 0.25 : -w * 0.2), a, a + n);
  for (const a of [45, 135, 225, 315]) { const q = a * D; dot(c, RIM.low, x + Math.cos(q) * m, y + Math.sin(q) * m, w * 0.36); dot(c, RIM.light, x + Math.cos(q) * m, y + Math.sin(q) * m, w * 0.24); }
  return r - w;
}
function needle(c: Ctx, x: number, y: number, deg: number, len: number, wide: number, color = C.lume): void { turn(c, x, y, deg, () => poly(c, color, -wide * 0.35, len * 0.22, -wide / 2, 0, -wide / 2, -len * 0.6, 0, -len, wide / 2, -len * 0.6, wide / 2, 0, wide * 0.35, len * 0.22)); }
function dial(c: Ctx, x: number, y: number, r: number, from: number, sweep: number, n: number, labels: string[], size: number): void {
  for (let i = 0; i <= n; i++) { const big = i % Math.round(n / (labels.length - 1 || 1)) === 0; turn(c, x, y, from + (sweep * i) / n, () => line(c, C.lume, big ? 1.8 : 1, 0, -r * 0.93, 0, -r * (big ? 0.76 : 0.83))); }
  labels.forEach((l, i) => { const a = (from + (sweep * i) / (labels.length - 1 || 1) - 90) * D; if (l) text(c, l, x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, size, C.lume, 'center', SANS); });
}
/** Centres and radius of the dials, shared with the bezel that has holes over them. */
export function sixpackDials(w: number, h: number): { r: number; at: [number, number][] } {
  const four = w < h * 1.2 && h < w * 1.2; const cols = four || h > w ? 2 : 3; const rows = (four ? 4 : 6) / cols; const r = Math.min(w / cols, h / rows) / 2 - 2; const at: [number, number][] = [];
  for (let i = 0; i < cols * rows; i++) at.push([(w * ((i % cols) + 0.5)) / cols, (h * (Math.floor(i / cols) + 0.5)) / rows]);
  return { r, at };
}
function sixpack(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  rect(c, C.panel, 0, 0, w, h); const { r, at } = round ? { r: w * 0.2, at: [-135, -45, 135, 45].map((a): [number, number] => [w / 2 + Math.cos(a * D) * w * 0.293, h / 2 + Math.sin(a * D) * w * 0.293]) } : sixpackDials(w, h); const s = Math.max(9, r * 0.22);
  at.forEach(([x, y], i) => sixDial(c, (at.length === 6 ? DIALS : DIALS4)[i]!, x, y, r, s, f));
}
type DialId = 'asi' | 'adi' | 'alt' | 'turn' | 'hsi' | 'vsi';
const DIALS: DialId[] = ['asi', 'adi', 'alt', 'turn', 'hsi', 'vsi']; const DIALS4: DialId[] = ['asi', 'adi', 'alt', 'hsi'];
function sixDial(c: Ctx, id: DialId, x: number, y: number, r: number, s: number, f: Flight): void {
  if (C.aged) r = agedRim(c, x, y, r); dot(c, C.dial, x, y, r); ring(c, C.dialRing, 1.5, x, y, r - 0.5); const cap = (px: number, py: number) => { dot(c, C.cap, px, py, r * 0.1); };
  if (id === 'asi') { dial(c, x, y, r, 20, 320, 32, ['0', '20', '40', '60', '80', '100', '120', '140', '160'], Math.max(8, s * 0.88)); text(c, 'KM/H', x, y - r * 0.28, Math.max(8, s * 0.7), C.lumeDim, 'center', SANS); needle(c, x, y, 20 + (f.spd / 160) * 320, r * 0.82, r * 0.12); cap(x, y); }
  else if (id === 'adi') { c.save(); c.beginPath(); c.arc(x, y, r * 0.94, 0, 7); c.clip(); turn(c, x, y, -f.roll, () => { const y0 = f.pitch * r * 0.03; rect(c, C.dialSky, -r * 2, -r * 3, r * 4, r * 3 + y0); rect(c, C.dialGround, -r * 2, y0, r * 4, r * 3); line(c, C.lume, 1.6, -r, y0, r, y0); for (const d of [-20, -10, 10, 20]) line(c, C.lume, 1.2, -r * 0.2, y0 - d * r * 0.03, r * 0.2, y0 - d * r * 0.03); poly(c, C.lume, 0, -r * 0.9, -r * 0.07, -r * 0.74, r * 0.07, -r * 0.74); }); c.restore(); for (const b of [-60, -30, 0, 30, 60]) turn(c, x, y, b, () => line(c, C.lume, 1.6, 0, -r * 0.94, 0, -r * 0.84)); line(c, C.pointer, r * 0.055, x - r * 0.5, y, x - r * 0.16, y, x, y + r * 0.13, x + r * 0.16, y, x + r * 0.5, y); }
  else if (id === 'alt') { dial(c, x, y, r, 0, 360, 50, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ''], s); text(c, '×10 M', x, y + r * 0.3, Math.max(8, s * 0.68), C.lumeDim, 'center', SANS); needle(c, x, y, (f.alt / 1000) * 360, r * 0.5, r * 0.17); needle(c, x, y, ((f.alt % 100) / 100) * 360, r * 0.84, r * 0.1); cap(x, y); }
  else if (id === 'turn') { const b = Math.max(-28, Math.min(28, f.roll)); for (const a of [-28, 0, 28]) turn(c, x, y, a, () => line(c, C.lume, r * 0.06, 0, -r * 0.92, 0, -r * 0.76)); needle(c, x, y, b, r * 0.74, r * 0.12); text(c, 'L', x - r * 0.62, y - r * 0.28, s, C.lume, 'center', SANS); text(c, 'R', x + r * 0.62, y - r * 0.28, s, C.lume, 'center', SANS); c.strokeStyle = C.lume; c.lineWidth = r * 0.2; c.lineCap = 'round'; c.beginPath(); c.arc(x, y - r * 0.5, r * 1.05, 62 * D, 118 * D); c.stroke(); c.lineCap = 'butt'; const a = (90 - f.slip * 26) * D; dot(c, C.dial, x + Math.cos(a) * r * 1.05, y - r * 0.5 + Math.sin(a) * r * 1.05, r * 0.1); for (const k of [83, 97]) line(c, C.dial, 1.4, x + Math.cos(k * D) * r * 0.95, y - r * 0.5 + Math.sin(k * D) * r * 0.95, x + Math.cos(k * D) * r * 1.15, y - r * 0.5 + Math.sin(k * D) * r * 1.15); }
  else if (id === 'hsi') { for (let d = 0; d < 360; d += 10) turn(c, x, y, d - f.hdg, () => { const big = d % 30 === 0; line(c, C.lume, big ? 1.7 : 1, 0, -r * 0.94, 0, -r * (big ? 0.8 : 0.86)); if (big) text(c, CARD[d / 30]!, 0, -r * 0.64, s, d % 90 === 0 ? C.cardinal : C.lume, 'center', SANS); }); bearingsOnRose(c, f, x, y, r * 0.88, f.hdg, Math.max(3.5, r * 0.11)); aircraft(c, x, y, r * 0.036, C.lume); poly(c, C.pointer, x, y - r * 0.82, x - r * 0.07, y - r * 0.98, x + r * 0.07, y - r * 0.98); }
  else if (id === 'vsi') { for (let i = -5; i <= 5; i++) { turn(c, x, y, -90 + i * 32, () => line(c, C.lume, 1.8, 0, -r * 0.93, 0, -r * 0.76)); if (i % 2 || i === 0) { const a = (-180 + i * 32) * D; text(c, String(Math.abs(i)), x + Math.cos(a) * r * 0.58, y + Math.sin(a) * r * 0.58, s, C.lume, 'center', SANS); } } text(c, 'M/S', x + r * 0.28, y, Math.max(8, s * 0.7), C.lumeDim, 'center', SANS); needle(c, x, y, -90 + Math.max(-5, Math.min(5, f.vs)) * 32, r * 0.82, r * 0.11); cap(x, y); }
}

// ── Layouts that follow the glass ───────────────────────────────
// Drawn for the window itself, whatever part of a round display it is: scales bend along the rim, rows end where the glass ends.

class Glass {
  constructor(readonly x0: number, readonly y0: number, readonly x1: number, readonly y1: number, readonly cx: number, readonly cy: number, readonly R: number) {}
  get w(): number { return this.x1 - this.x0; }
  get h(): number { return this.y1 - this.y0; }
  private half(y: number): number { return Math.sqrt(Math.max(0, this.R ** 2 - (y - this.cy) ** 2)); }
  /** What is open at a height, or over the whole height of a row. */
  left(a: number, b = a): number { return Math.max(this.x0, this.cx - Math.min(this.half(a), this.half(b))); }
  right(a: number, b = a): number { return Math.min(this.x1, this.cx + Math.min(this.half(a), this.half(b))); }
  /** The rim itself is the upper edge, so a strip can bend along it. */
  get domed(): boolean { return this.cy - this.R >= this.y0 - 2 && Math.abs(this.cx - (this.x0 + this.x1) / 2) < 2; }
  get whole(): boolean { return this.domed && this.cy + this.R <= this.y1 + 2; }
  get mid(): number { const m = (this.left(this.cy) + this.right(this.cy)) / 2; return Math.abs(m - this.cx) < 2 ? this.cx : m; }
  scale(wide: number, high: number, k: number): number { return Math.min(this.w / wide, this.h / high, this.R / 120) * k; }
}
interface Row { x: number; w: number; y: number; n: number }
/** Rows of cells against the upper or lower edge, as flat as they fit; the first one lies outermost. */
function rowsIn(g: Glass, below: boolean, cells: number, wide: number, high: number): { of: Row[]; depth: number } {
  let of: Row[] = []; let depth = Infinity;
  for (; depth === Infinity && wide > 4; wide *= 0.8) for (let s = 1; s < Math.min(g.h / 2, high * 3); s += 1) {
    const rows: Row[] = []; let left = cells;
    while (left > 0 && rows.length < 6) {
      const a = s + rows.length * high; const y = below ? g.y1 - a - high : g.y0 + a; const x0 = g.left(y, y + high) + 2; const x1 = g.right(y, y + high) - 2;
      const n = Math.min(left, Math.floor((x1 - x0) / wide)); if (n < 1) break; rows.push({ x: x0, w: x1 - x0, y, n }); left -= n;
    }
    if (left || s + rows.length * high >= depth) continue; depth = s + rows.length * high; of = rows;
  }
  return { of, depth: of.length ? depth : 0 };
}
type Cell = [name: string, value: string, color: string];
/** Name and value side by side in the middle, or the value alone where there is no room for both. */
function cell(c: Ctx, [name, value, color]: Cell, x: number, w: number, y: number, size: number, u: number): void {
  const all = 0.7 * size * value.length + 5.9 * u * name.length + 4 * u;
  if (!name || all > w - 4 * u) { text(c, value, x + w / 2, y, fitting(value, size, w - 4 * u), color); return; }
  text(c, name, x + (w - all) / 2, y, 8.5 * u, C.grey, 'left'); text(c, value, x + (w + all) / 2, y, size, color, 'right');
}
const fitting = (s: string, size: number, room: number): number => Math.min(size, room / (0.65 * Math.max(1, s.length)));
/** Always read top to bottom. */
function cells(c: Ctx, rows: Row[], below: boolean, all: Cell[], high: number, size: number, u: number): void {
  let i = 0;
  for (const r of below ? [...rows].reverse() : rows) for (let n = 0; n < r.n; n++, i++) { const w = r.w / r.n; const x = r.x + n * w; cell(c, all[i]!, x, w, r.y + high / 2, size, u); if (n) line(c, C.track, 1, x, r.y + 3 * u, x, r.y + high - 3 * u); }
}
/** Where a straight strip of this width fits under the upper edge. */
function stripTop(g: Glass, mid: number, half: number): number { let y = g.y0; while (y < g.y1 && (g.left(y) > mid - half + 1 || g.right(y) < mid + half - 1)) y += 1; return y; }
/** The heading along the upper edge. */
function headingStrip(c: Ctx, g: Glass, f: Flight, mid: number, u: number, half: number): void {
  const bh = 22 * u; const px = 2.6 * u; const size = 10 * u; const r = g.R - bh; const bent = g.domed; const span = bent ? half / r / D : 0; const y = bent ? 0 : stripTop(g, mid, half); const b = bent ? -r : 0;
  if (bent) ring(c, 'rgba(0,0,0,.42)', bh + 2, g.cx, g.cy, g.R - bh / 2 + 1, -90 - span, -90 + span); else rect(c, 'rgba(0,0,0,.42)', mid - half, y, 2 * half, bh);
  const at = (off: number, fn: () => void) => turn(c, bent ? g.cx : mid + off, bent ? g.cy : y + bh, bent ? off / r / D : 0, fn);
  for (let d = Math.ceil((f.hdg - half / px) / 5) * 5; d <= f.hdg + half / px; d += 5) {
    const off = (d - f.hdg) * px; const n = (d + 360) % 360;
    at(off, () => { line(c, C.white, 1.2, 0, b, 0, b - (n % 10 === 0 ? 6 : 3.5) * u); if (Math.abs(off) > half - 6 * u) return; if (n % 30 === 0) text(c, CARD[n / 30]!, 0, b - 7 * u - size / 2, size); else if (n % 10 === 0) text(c, String(n / 10), 0, b - 7 * u - size / 2, size * 0.9); });
  }
  if (!bent) bearingsOnTape(c, f, mid - half, y + bh - size * 0.3, 2 * half, px, size * 0.55);
  else for (const id of ['home', 'roi', 'wp'] as const) { const to = f.bearings?.[id]; if (!marks.includes(id) || to == null) continue; const off = wrap(to - f.hdg) * px; const most = half - 5 * u; const o = Math.max(-most, Math.min(most, off)); at(o, () => turn(c, 0, b - size * 0.3, off === o ? 0 : Math.sign(off) * 90, () => bearingMark(c, id, size * 0.55))); }
  const top = bent ? g.cy - r : y + bh; poly(c, C.yellow, mid, top - 1, mid - 5 * u, top + 7 * u, mid + 5 * u, top + 7 * u);
}
interface SideScale { left: boolean; top: number; bottom: number; mid: number; w: number; /** Moved in from the edge. */ out: number; v: number; step: number; label: number; px: number; min: number; u: number; back: string; edge: boolean; bands?: [number, number, string][] }
/** A scrolling scale whose edge runs parallel to the glass. */
function sideScale(c: Ctx, g: Glass, o: SideScale): void {
  const { u, v, mid } = o; const s = o.left ? -1 : 1; const inner = (y: number) => (o.left ? g.left(y) + o.out + o.w : g.right(y) - o.out - o.w); const N = 8;
  const curve = (a: number, b: number, dx: number) => Array.from({ length: N + 1 }, (_, i) => { const y = a + ((b - a) * i) / N; return [inner(y) + dx, y]; });
  const out = s * (o.w + (o.out ? 0 : 2 * g.R)); poly(c, o.back, ...curve(o.top, o.bottom, 0).flat(), ...curve(o.bottom, o.top, out).flat());
  for (const [from, to, color] of o.bands ?? []) { const y1 = Math.max(mid - (to - v) * o.px, o.top); const y2 = Math.min(mid - (from - v) * o.px, o.bottom); if (y2 > y1) line(c, color, 4, ...curve(y1, y2, s * 2).flat()); }
  for (let n = Math.ceil((v - (o.bottom - mid) / o.px) / o.step) * o.step; n <= v + (mid - o.top) / o.px; n += o.step) {
    if (n < o.min) continue; const y = mid - (n - v) * o.px; const x = inner(y); const major = n % o.label === 0; line(c, C.white, 1.2, x, y, x + s * (major ? 8 : 4.5) * u, y);
    if (major && y > o.top + 4 * u && y < o.bottom - 4 * u) text(c, String(n), x + s * 10 * u, y, 10 * u, C.white, o.left ? 'right' : 'left');
  }
  if (o.edge) line(c, C.white, 1.2, ...curve(o.top, o.bottom, 0).flat());
  // The box points at the scale and ends at the glass.
  const x = inner(mid); const bh = 11 * u; const far = x + s * (o.w - 2); const near = x + s * 5 * u; const tip = x - s; const box = [tip, mid, near, mid - 4 * u, near, mid - bh, far, mid - bh, far, mid + bh, near, mid + bh, near, mid + 4 * u];
  poly(c, C.box, ...box); line(c, C.white, 1.2, ...box, tip, mid); const value = String(Math.round(v)); text(c, value, (near + far) / 2, mid, fitting(value, 14 * u, Math.abs(far - near) - 4 * u));
}
/** Scales end where the rim bends away too much. */
function scaleReach(g: Glass, top: number, bottom: number): [number, number] {
  const most = g.R * 0.24; const l = g.left(g.cy); const r = g.right(g.cy); const bends = (y: number) => g.left(y) - l > most || r - g.right(y) > most;
  while (top < bottom && bends(top)) top += 1; while (bottom > top && bends(bottom)) bottom -= 1; return [top, bottom];
}
const homeAway = (f: Flight) => `${Math.round(Math.hypot(f.x, f.y))}M`;
const toNext = (f: Flight): Cell | null => { const wp = target(f); return wp ? [`WP${f.wp + 1}`, metres(Math.hypot(wp[0] - f.x, wp[1] - f.y)), C.magenta] : null; };

function fighterFit(c: Ctx, g: Glass, f: Flight, k: number, more: boolean): void {
  const u = g.scale(190, 170, k); const tw = 40 * u; const high = 18 * u; const all: Cell[] = [['MODE', f.mode, C.green], ['THR', `${Math.round(f.thr)}%`, C.white], ['BATT', `${f.volt.toFixed(1)}V`, battColor(f)], ['HOME', homeAway(f), C.magenta], ['TIME', clock(f.t), C.white], ['SATS', String(f.sats), C.green]];
  const rows = rowsIn(g, true, more ? 6 : 4, 71 * u, high); const foot = g.y1 - rows.depth - 2 * u; const { mid } = g; const open = (g.right(g.cy) - g.left(g.cy)) / 2; const half = Math.min(66 * u, open - (g.domed ? 30 * u : tw)); const inside = open - tw; const r = g.R - 22 * u;
  const start = g.domed ? g.cy - r * Math.cos(half / r) + 12 * u : stripTop(g, mid, half) + 34 * u; const [top, bottom] = scaleReach(g, start, foot - 15 * u);
  const cy = (top + bottom) / 2; const bank = Math.min(72 * u, cy - top + 14 * u, inside - 5 * u); const reach = bank - 10 * u; const ppd = 4 * u;
  horizon(c, f, mid, cy, ppd, g.w + g.h + g.R, { color: C.white, w: 1.4, size: 10 * u, half: Math.min(68 * u, (inside - 26 * u) / 0.42), max: 60, reach }); bankScale(c, f, mid, cy, bank);
  const wing = Math.min(38 * u, inside - 6 * u); for (const s of [-1, 1]) line(c, C.yellow, 3 * u, mid + s * wing, cy, mid + s * 15 * u, cy, mid + s * 15 * u, cy + 6 * u); rect(c, C.yellow, mid - 2 * u, cy - 2 * u, 4 * u, 4 * u);
  const fy = cy + Math.max(-reach, Math.min(reach, f.aoa * ppd * 0.8)); const fx = mid + f.slip * 14 * u; ring(c, C.green, 1.8, fx, fy, 5 * u); line(c, C.green, 1.8, fx - 14 * u, fy, fx - 5 * u, fy); line(c, C.green, 1.8, fx + 5 * u, fy, fx + 14 * u, fy); line(c, C.green, 1.8, fx, fy - 5 * u, fx, fy - 11 * u);
  const scale = { top, bottom, mid: cy, w: tw, out: 0, label: 20, u, back: 'rgba(0,0,0,.42)', edge: true }; sideScale(c, g, { ...scale, left: true, v: f.spd, step: 5, px: 2.1 * u, min: 0 }); sideScale(c, g, { ...scale, left: false, v: f.alt, step: 10, px: 1.5 * u, min: -1e9 });
  headingStrip(c, g, f, mid, u, half);
  const uy = Math.max(start - 6 * u, top - 9 * u); const by = Math.min(bottom + 9 * u, foot - 7 * u); text(c, 'KM/H', g.left(uy - 5 * u, uy) + 5 * u, uy, 9 * u, C.cyan, 'left'); text(c, 'M', g.right(uy - 5 * u, uy) - 8 * u, uy, 9 * u, C.cyan, 'right');
  text(c, `${f.vs >= 0 ? '+' : '-'}${Math.abs(f.vs).toFixed(1)}`, g.right(by, by + 5 * u) - 5 * u, by, 10 * u, C.cyan, 'right'); text(c, `G ${f.g.toFixed(1)}`, g.left(by, by + 5 * u) + 5 * u, by, 10 * u, C.cyan, 'left');
  rect(c, C.box, g.x0, foot, g.w, g.y1 - foot); line(c, C.grey, 1, g.x0, foot, g.x1, foot); cells(c, rows.of, true, all, high, 12 * u, u);
}

function glassFit(c: Ctx, g: Glass, f: Flight, k: number, more: boolean): void {
  const u = g.scale(200, 200, k); const tw = 38 * u; const vw = 14 * u; const high = 16 * u; const { mid } = g; const next = toNext(f); const bar = rowsIn(g, false, next ? 3 : 2, 48 * u, high);
  const ends: Cell[] = [['', f.mode, C.green], ['', `H ${homeAway(f)}`, C.cyan]]; const wp: Cell[] = next ? [['', `${next[0]} ${next[1]}`, next[2]]] : []; const head = bar.of[0]?.n === 1 ? [...wp, ...ends] : [ends[0]!, ...wp, ends[1]!];
  const bartop = g.y0 + bar.depth + 2 * u; const r = (more ? 56 : 48) * u;
  // The rose lies as low as the glass lets it.
  let hy = g.y1 - r - 3 * u; while (hy > g.y0 && (g.left(hy + r * 0.7) > mid - r * 0.72 || g.right(hy + r * 0.7) < mid + r * 0.72 || Math.hypot(mid - g.cx, hy - g.cy) + r > g.R - 2 * u)) hy -= 1;
  const boxy = hy - r - 9 * u; const cy = (bartop + boxy) / 2 + 6 * u; const [top, bottom] = scaleReach(g, bartop + 11 * u, Math.max(cy + 30 * u, hy - r * 0.8));
  const room = Math.min(mid - g.left(cy) - tw, g.right(cy) - vw - tw - mid); const bank = Math.min(cy - bartop - 11 * u, room - 4 * u);
  horizon(c, f, mid, cy, 3.6 * u, g.w + g.h + g.R, { color: C.white, w: 1.3, size: 9 * u, half: Math.min(58 * u, (room - 22 * u) / 0.42), max: 40, reach: boxy - 12 * u - cy }); bankScale(c, f, mid, cy, bank);
  for (const s of [-1, 1]) { poly(c, C.yellow, mid, cy, mid + s * 26 * u, cy + 13 * u, mid + s * 10 * u, cy + 10 * u); poly(c, '#c79f00', mid, cy, mid + s * 10 * u, cy + 10 * u, mid + s * 5 * u, cy + 12 * u); rect(c, C.yellow, mid + (s < 0 ? -44 : 34) * u, cy - 1.5 * u, 10 * u, 3 * u); }
  const scale = { top, bottom, mid: cy, w: tw, step: 5, u, back: 'rgba(38,46,52,.55)', edge: false }; sideScale(c, g, { ...scale, left: true, out: 0, v: f.spd, label: 10, px: 2.6 * u, min: 0, bands: SPEED_BANDS }); sideScale(c, g, { ...scale, left: false, out: vw, v: f.alt, label: 20, px: 1.7 * u, min: -1e9 });
  // Climb, along the rim.
  const step = Math.min(13 * u, Math.min(cy - top, bottom - cy) / 4.6); for (const v of [-4, -2, 2, 4]) { const y = cy - v * step; const x = g.right(y) - vw + 2 * u; line(c, C.white, 1.2, x, y, x + 4 * u, y); text(c, String(Math.abs(v)), x + 8 * u, y, 9 * u); }
  const vy = cy - Math.max(-4.6, Math.min(4.6, f.vs)) * step; const vx = g.right(vy) - vw + u; poly(c, C.box, vx, vy, vx + 5 * u, vy - 5 * u, vx + vw + 2 * u, vy - 5 * u, vx + vw + 2 * u, vy + 5 * u, vx + 5 * u, vy + 5 * u); line(c, C.white, 1.1, vx + vw, vy - 5 * u, vx + 5 * u, vy - 5 * u, vx, vy, vx + 5 * u, vy + 5 * u, vx + vw, vy + 5 * u);
  const uy = top - 5 * u; text(c, 'KM/H', g.left(uy - 5 * u, uy) + 5 * u, uy, 9 * u, C.cyan, 'left'); text(c, 'M', g.right(uy - 5 * u, uy) - vw - 6 * u, uy, 9 * u, C.cyan, 'right');
  rose(c, f, mid, hy, r, u);
  // What is left beside the rose, between it and the rim.
  const left: Cell[] = [['THR', `${Math.round(f.thr)}%`, C.white], ['CUR', `${Math.round(f.amps)}A`, C.white], ['BAT', `${f.volt.toFixed(1)}V`, battColor(f)]]; const right: Cell[] = [['SAT', String(f.sats), C.green], ['RC', String(f.link), C.green], ['G', f.g.toFixed(1), C.white]];
  const put = ([name, value, color]: Cell, x: number, w: number, to: 'left' | 'right') => { if (w > 6 * u * name.length + 7.6 * u * value.length + 4 * u) { text(c, name, to === 'left' ? x : x - w, y, 9 * u, '#d4dde1', 'left'); text(c, value, to === 'left' ? x + w : x, y, 11.5 * u, color, 'right'); } else text(c, value, x, y, fitting(value, 11.5 * u, w), color, to); };
  let y = Math.max(bottom + 10 * u, cy + 20 * u);
  for (let i = 0; i < 3; i++, y += 15 * u) { const a = y - 6 * u; const b = y + 6 * u; const gone = Math.sqrt(Math.max(0, r * r - (y - hy) ** 2)); const l = g.left(a, b) + 3 * u; const e = g.right(a, b) - 3 * u; const wl = mid - gone - 3 * u - l; const wr = e - (mid + gone + 3 * u); if (b > g.y1 || Math.min(wl, wr) < 22 * u) break; put(left[i]!, l, Math.min(wl, 64 * u), 'left'); put(right[i]!, e, Math.min(wr, 56 * u), 'right'); }
  rect(c, C.box, g.x0, g.y0, g.w, bartop - g.y0); cells(c, bar.of, false, head, high, 12 * u, u);
}

/** How low a gauge has to go for the glass to leave it whole. */
function gaugeRow(g: Glass, x: number, out: number, gap: number): number {
  const e = out * 0.75; let y = g.y0 + out + gap; while (y < g.y1 && (g.left(y - e) > x - e || g.right(y - e) < x + e || g.left(y) > x - out || g.right(y) < x + out)) y += 1; return y;
}
function systemsFit(c: Ctx, g: Glass, f: Flight, k: number, more: boolean): void {
  const mid = (g.left(g.cy) + g.right(g.cy)) / 2; const bc = battColor(f); rect(c, '#030607', g.x0, g.y0, g.w, g.h);
  const flags: [string, string][] = [[`GPS ${f.sats}`, C.green], [f.ekf ? 'EKF OK' : 'EKF', f.ekf ? C.green : C.red], [f.armed ? 'ARMED' : 'SAFE', f.armed ? C.amber : C.green], [`HOME ${Math.round(Math.hypot(f.x, f.y))}`, C.magenta], [f.flaps ? `FLAP ${f.flaps}` : 'FLAP UP', C.white], [f.gear ? 'GEAR DN' : 'GEAR UP', f.gear ? C.green : C.white]];
  // As large as leaves room for the rows between the gauges and the flags.
  const count = more ? 5 : 3; let u = g.scale(200, 150, k); const apart = () => Math.min(64 * u, g.w / 3); const under = () => Math.max(gaugeRow(g, mid, 26 * u, 3 * u), gaugeRow(g, mid - apart(), 26 * u, 3 * u)) + 31 * u;
  while (u > 0.3 && g.y1 - rowsIn(g, true, flags.length, 56 * u, 22 * u).depth - under() < count * 15 * u) u *= 0.95;
  const high = 22 * u; const rows = rowsIn(g, true, flags.length, 56 * u, high); let at = 0;
  for (const r of [...rows.of].reverse()) for (let j = 0; j < r.n; j++, at++) { const w = Math.min(r.w / r.n, 76 * u); const x = r.x + (r.w - w * r.n) / 2 + j * w; const [s, color] = flags[at]!; flag(c, x + 2 * u, r.y + 2 * u, w - 4 * u, high - 4 * u, s, color, fitting(s, 11 * u, w - 10 * u)); }
  // Each gauge as high as the glass lets it.
  const gr = 23 * u; let y = 0;
  const gauges: [number, string, string, string, string][] = [[f.batt / 100, 'BATT', String(Math.round(f.batt)), '%', bc], [f.amps / 40, 'CURR', f.amps.toFixed(0), 'A', C.white], [f.thr / 100, 'THR', String(Math.round(f.thr)), '%', C.cyan]];
  gauges.forEach((q, i) => { const x = mid + (i - 1) * apart(); const gy = gaugeRow(g, x, gr * 1.12, 3 * u); gauge(c, x, gy, gr, ...q); y = Math.max(y, gy + gr * 1.36); });
  const room = g.y1 - rows.depth - y; const step = Math.min(18 * u, room / count); y += (room - step * count) / 2;
  const row = (name: string, value: string, color: string, share?: number) => {
    const m = y + step / 2; const l = g.left(y, y + step) + 7 * u; const e = g.right(y, y + step) - 7 * u; text(c, name, l, m, Math.min(10 * u, step * 0.8), C.grey, 'left'); text(c, value, e, m, Math.min(13 * u, step), color, 'right');
    if (share !== undefined) { const x0 = l + 34 * u; const bw = e - 48 * u - x0; const bh = Math.min(8 * u, step * 0.55); rect(c, C.track, x0, m - bh / 2, bw, bh); for (let i = 0; i < 20; i++) if (i / 20 < share) rect(c, color, x0 + (i * bw) / 20, m - bh / 2, bw / 20 - 1.5 * u, bh); }
    y += step;
  };
  row('PACK', `${f.volt.toFixed(1)}V`, bc, (f.volt - 13.2) / 3.6); row('RC', `${f.link}%`, C.green, f.link / 100); row('MODE', f.mode, C.green); if (more) { row('USED', `${Math.round(f.mah)}MAH`, C.white); row('TIME', clock(f.t), C.white); }
}

/** The largest circle between two rows. */
function roundRoom(g: Glass, top: number, bottom: number): [cy: number, r: number] {
  const { mid } = g; let cy = g.cy; let best = 0;
  for (let y = top; y <= bottom; y += 1) { const r = Math.min(y - top, bottom - y, mid - g.x0, g.x1 - mid, g.R - Math.hypot(mid - g.cx, y - g.cy)); if (r > best) { best = r; cy = y; } }
  return [cy, best];
}
function mapFit(c: Ctx, g: Glass, f: Flight, k: number): void {
  const u = g.scale(190, 190, k); const high = 16 * u; const next = toNext(f); const head = rowsIn(g, false, next ? 3 : 2, 62 * u, high); const foot = rowsIn(g, true, 2, 56 * u, high);
  const top = g.y0 + head.depth + 2 * u; const bottom = g.y1 - foot.depth - 2 * u; const [cy, room] = roundRoom(g, top, bottom); const r = room - 4 * u;
  mapPicture(c, g.x0, g.y0, g.x1, g.y1, f, 250, g.mid, cy, r, r / 260, Math.min(u, r / 90)); rect(c, 'rgba(3,10,14,.8)', g.x0, g.y0, g.w, top - g.y0); rect(c, 'rgba(3,10,14,.8)', g.x0, bottom, g.w, g.y1 - bottom);
  const hdg: Cell = ['', pad(f.hdg % 360, 3), C.white]; const gs: Cell = ['GS', String(Math.round(f.spd)), C.white]; cells(c, head.of, false, [...(head.of[0]?.n === 1 ? [hdg, gs] : [gs, hdg]), ...(next ? [next] : [])], high, 12 * u, u);
  cells(c, foot.of, true, [['H', homeAway(f), C.green], ['', '250M', C.cyan]], high, 11.5 * u, u);
}
function radarFit(c: Ctx, g: Glass, f: Flight, k: number): void {
  const u = g.scale(190, 190, k); const high = 16 * u; const head = rowsIn(g, false, 2, 64 * u, high); const foot = rowsIn(g, true, 2, 64 * u, high); const [cy, room] = roundRoom(g, g.y0 + head.depth + u, g.y1 - foot.depth - u); const r = room - u;
  rect(c, C.scopeBack, g.x0, g.y0, g.w, g.h); radarPicture(c, f, g.mid, cy, r, Math.min(u, r / 90));
  cells(c, head.of, false, [['HDG', pad(f.hdg % 360, 3), C.scope], ['RNG', '450M', C.scope]], high, 12 * u, u); cells(c, foot.of, true, [['HOME', String(Math.round(Math.hypot(f.x, f.y))), C.scope], ['ALT', String(Math.round(f.alt)), C.scope]], high, 12 * u, u);
}
/** Six dials in rows, each row as long as the glass is wide there. */
const SIX_IN_ROWS = [[6], [3, 3], [2, 4], [4, 2], [2, 2, 2], [1, 2, 3], [3, 2, 1], [1, 2, 2, 1], [1, 3, 2], [2, 3, 1]];
function sixpackFit(c: Ctx, g: Glass, f: Flight, k: number): void {
  rect(c, C.panel, g.x0, g.y0, g.w, g.h); const put = (i: number, x: number, y: number, r: number) => sixDial(c, DIALS[i]!, x, y, r, Math.max(r * 0.22, Math.min(9, r * 0.26)), f);
  if (g.whole) { // Attitude in the middle, the other five around it.
    const r = g.R * 0.33; [-36, 0, 36, -108, 180, 108].forEach((a, i) => (i === 1 ? put(i, g.cx, g.cy, (g.R - 2 * r - 3) * k) : put(i, g.cx + Math.sin(a * D) * (g.R - r - 1), g.cy - Math.cos(a * D) * (g.R - r - 1), r * k))); return;
  }
  let r = 0; let at: [number, number][] = [];
  for (const way of SIX_IN_ROWS) for (let s = g.h / 2; s > r; s -= 0.5) {
    const n = way.length; if (2 * s * n > g.h) continue; const gap = (g.h - 2 * s * n) / (n + 1); const p: [number, number][] = [];
    const ok = way.every((count, j) => { const y = g.y0 + gap + s + j * (2 * s + gap); const x0 = Math.max(g.left(y - s * 0.7, y + s * 0.7) - s * 0.28, g.left(y)); const x1 = Math.min(g.right(y - s * 0.7, y + s * 0.7) + s * 0.28, g.right(y)); if (x1 - x0 < 2 * s * count) return false; for (let q = 0; q < count; q++) p.push([x0 + ((x1 - x0) * (q + 0.5)) / count, y]); return true; });
    if (ok) { r = s; at = p; break; }
  }
  at.forEach(([x, y], i) => put(i, x, y, (r - 1) * k));
}
const FITS: Record<FittedPage, (c: Ctx, g: Glass, f: Flight, k: number, more: boolean) => void> = { fighter: fighterFit, glass: glassFit, systems: systemsFit, map: mapFit, radar: radarFit, sixpack: sixpackFit };
/** A page makes its text this much larger; beyond that the whole picture is enlarged. */
const roomy = (p: FittedPage): number => (p === 'sixpack' ? 1 : 1.15);
/** A page shaped to its window, seen from the display's corner. */
function drawFitted(c: Ctx, s: Fitted, f: Flight): void {
  c.save(); c.beginPath(); c.rect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0); c.clip(); c.beginPath(); c.arc(s.cx, s.cy, s.R, 0, 7); c.clip(); rect(c, C.panel, s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
  const k = Math.min(s.zoom, roomy(s.page)); const mx = (s.x0 + s.x1) / 2; const my = (s.y0 + s.y1) / 2; c.translate(s.dx + mx, s.dy + my); c.scale(s.zoom / k, s.zoom / k); c.translate(-mx, -my); FITS[s.page](c, new Glass(s.x0, s.y0, s.x1, s.y1, s.cx, s.cy, s.R), f, k, s.more); c.restore();
}

// ── One instrument on its own ───────────────────────────────────

const one = (id: DialId) => (c: Ctx, w: number, h: number, f: Flight): void => { rect(c, C.panel, 0, 0, w, h); const r = Math.min(w, h) / 2 - 2; sixDial(c, id, w / 2, h / 2, r, Math.max(9, r * 0.22), f); };
const oneGauge = (of: (f: Flight) => [number, string, string, string, string]) => (c: Ctx, w: number, h: number, f: Flight, round: boolean): void => { rect(c, C.panel, 0, 0, w, h); const r = C.aged ? Math.min(w, h) / 2 - 2 : round ? w * 0.32 : Math.min(w * 0.42, (h - 6) / 2.3); gauge(c, w / 2, h / 2 - (C.aged ? 0 : r * 0.02), r, ...of(f)); };
function boxes(c: Ctx, w: number, h: number, f: Flight, round: boolean): void {
  rect(c, C.black, 0, 0, w, h); const m = round ? w * 0.15 : 4; const g = 4; const cols = w > h * 3 ? 4 : w < h * 0.6 ? 1 : 2; const rows = 4 / cols; const bw = (w - 2 * m - g * (cols - 1)) / cols; const bh = Math.min(bw * 0.6, (h - 2 * m - g * (rows - 1)) / rows); const top = (h - bh * rows - g * (rows - 1)) / 2;
  const of: [string, string][] = [[`GPS ${f.sats}`, C.green], [f.ekf ? 'EKF OK' : 'EKF', f.ekf ? C.green : C.red], [f.armed ? 'ARMED' : 'SAFE', f.armed ? C.amber : C.green], [f.mode, C.green]];
  of.forEach(([s, col], i) => flag(c, m + (i % cols) * (bw + g), top + Math.floor(i / cols) * (bh + g), bw, bh, s, col, Math.min(bh * 0.6, 26, (bw - 8) / (Math.max(6, s.length) * 0.7))));
}

const panelDial = (id: PanelDialId) => (c: Ctx, w: number, h: number, f: Flight): void => { rect(c, C.panel, 0, 0, w, h); drawDial(c, id, w, h, f, C, (s, x, y, size, color, align, font) => text(c, s, x, y, size, color, align, font === 'letters' ? undefined : font === 'sans' ? SANS : MONO)); };
const FACES: Record<Exclude<BaseFace, 'map' | 'glass' | ArcId | PanelDialId>, (c: Ctx, w: number, h: number, f: Flight, round: boolean) => void> = {
  fighter, heli, radar, systems, sixpack, boxes, asi: one('asi'), adi: one('adi'), alt: one('alt'), turn: one('turn'), hsi: one('hsi'), vsi: one('vsi'),
  'gauge-batt': oneGauge((f) => [f.batt / 100, 'BATT', String(Math.round(f.batt)), '%', battColor(f)]), 'gauge-curr': oneGauge((f) => [f.amps / 40, 'CURR', f.amps.toFixed(0), 'A', C.white]), 'gauge-thr': oneGauge((f) => [f.thr / 100, 'THR', String(Math.round(f.thr)), '%', C.cyan]), 'gauge-rc': oneGauge((f) => [f.link / 100, 'RC', String(Math.round(f.link)), '%', C.green]),
};

const ARCS: Record<ArcId, (f: Flight) => [number, string, string, string]> = {
  'arc-batt': (f) => [f.batt / 100, 'BAT', `${Math.round(f.batt)}%`, battColor(f)], 'arc-curr': (f) => [f.amps / 40, 'CUR', `${Math.round(f.amps)}A`, C.white],
  'arc-thr': (f) => [f.thr / 100, 'THR', `${Math.round(f.thr)}%`, C.cyan], 'arc-rc': (f) => [f.link / 100, 'RC', `${f.link}%`, C.green],
};
/** Fills from the bottom up along the rim; name above it, value below. The box is one half of the glass. */
function sideArc(c: Ctx, id: ArcId, w: number, h: number, f: Flight, right: boolean, k = 1): void {
  const [v, name, value, color] = ARCS[id](f); const R = h / 2; const u = R / 120; const x = right ? 0 : w; const s = right ? 1 : -1; const wide = 10 * k * u; const r = 113 * u - wide / 2; const SPAN = 80; const part = Math.max(0.01, Math.min(1, v));
  ring(c, C.track, wide, x, R, r, right ? -40 : 140, right ? 40 : 220); ring(c, color, wide, x, R, r, right ? 40 - SPAN * part : 140, right ? 40 : 140 + SPAN * part);
  text(c, value, x + s * 49 * u, R + 90 * u, 13 * k * u, color); text(c, name, x + s * 49 * u, R - 90 * u, 11 * k * u, C.grey);
}

/** What one display shows: a single instrument over everything, or one in each area. */
export interface Picture { /** Only this window of a round display. */ fitted?: Fitted; face: FaceId; areas?: Area[]; look?: LookId; colors?: Colors; bearings?: readonly BearingId[] }
export function drawPicture(c: Ctx, p: Picture, w: number, h: number, f: Flight, round: boolean): void { C = paint(p.look ?? 'plain', p.colors).look; marks = p.bearings ?? []; try { picture(c, p, w, h, f, round); } finally { C = LOOKS.plain; marks = []; } }
function picture(c: Ctx, p: Picture, w: number, h: number, f: Flight, round: boolean): void {
  if (p.fitted) { c.save(); c.translate(-p.fitted.x0, -p.fitted.y0); drawFitted(c, p.fitted, f); c.restore(); return; }
  const areas = areasOf(p, w, h, round); if (!areas) { drawFace(c, p.face, w, h, f, round); return; }
  c.save(); if (round) { c.beginPath(); c.arc(w / 2, h / 2, w / 2, 0, 7); c.clip(); } rect(c, C.panel, 0, 0, w, h);
  const boxed = areas.map((a) => ({ ...spotOf(a, w, h, round), face: a.face, disc: asDisc(a, w, round) }));
  for (const b of boxed) {
    if (b.fitted) { drawFitted(c, b.fitted, f); continue; }
    const { cell, zoom: z } = b; const lw = b.w / z; const lh = b.h / z; c.save(); c.beginPath(); if (cell.round) c.arc(cell.x + cell.w / 2, cell.y + cell.h / 2, cell.w / 2, 0, 7); else c.rect(cell.x, cell.y, cell.w, cell.h); c.clip(); if (cell.round) rect(c, C.panel, cell.x, cell.y, cell.w, cell.h);
    c.translate(b.x, b.y); c.scale(z, z);
    if (b.face.startsWith('arc-')) sideArc(c, b.face as ArcId, b.cell.w, b.cell.h, f, b.cell.x > 0, b.arc);
    else if (b.disc) drawFace(c, b.face, lw, lh, f, true);
    else { const row = b.y + valueRow(lw, lh) * z; const [from, to] = openAcross(cell, w, round, row - 12 * z, row + 12 * z); const inset = round ? 2 : 0; drawFace(c, b.face, lw, lh, f, false, { around: { x: (cell.x - b.x) / z, y: (cell.y - b.y) / z, r: (cell.x + cell.w - b.x) / z, b: (cell.y + cell.h - b.y) / z, left: Math.min(0, (from + inset - b.x) / z), right: Math.max(lw, (to - inset - b.x) / z) } }); }
    c.restore();
  }
  // A seam of two pixels, so neighbours do not run into each other.
  if (!round) for (const { cell: b } of boxed) { if (b.x + b.w < w) rect(c, '#2c353b', b.x + b.w - 1, b.y, 2, b.h); if (b.y + b.h < h) rect(c, '#2c353b', b.x, b.y + b.h - 1, b.w, 2); }
  c.restore();
}

export function drawFace(c: Ctx, face: FaceId, w: number, h: number, f: Flight, onRound: boolean, opts: FaceOptions = {}): void {
  const id = baseOf(face); const round = onRound || formOf(face) === 'round';
  c.save(); if (round) { c.beginPath(); c.arc(w / 2, h / 2, w / 2, 0, 7); c.clip(); }
  if (!(id === 'glass' && opts.glass?.overlay) && !opts.around) rect(c, C.black, 0, 0, w, h);
  if (!round && Math.min(w, h) < 170 && !opts.map && !opts.glass && HAS_MINI.includes(id)) { const k = Math.max(1, Math.min(w, h) / 128); const o = opts.around; c.scale(k, k); mini(c, id, w / k, h / k, f, o ? { x: o.x / k, y: o.y / k, r: o.r / k, b: o.b / k, left: o.left / k, right: o.right / k } : undefined); c.restore(); return; }
  if (id.startsWith('arc-')) sideArc(c, id as ArcId, w, h, f, false); else if (id === 'map') map(c, w, h, f, round, opts.map); else if (id === 'glass') glass(c, w, h, f, round, opts.glass); else if (isDial(id)) panelDial(id)(c, w, h, f); else FACES[id as keyof typeof FACES](c, w, h, f, round);
  c.restore();
}

// ── Compact layouts, for screens under 170 pixels ───────────────

/** Height of the speed and altitude boxes in a compact layout `w` by `h`. */
const valueRow = (w: number, h: number): number => { const k = Math.max(1, Math.min(w, h) / 128); const tall = h > w; return k * ((h / k - (tall ? 36 : 18) + 17) / 2 - (tall ? 4.5 : 1.5)); };
const HAS_MINI: FaceId[] = ['fighter', 'heli', 'glass', 'map', 'radar', 'systems'];
/** Nothing under 9 px: fewer things, each still readable. Drawn for 128 px and enlarged from there. */
function mini(c: Ctx, id: FaceId, w: number, h: number, f: Flight, o: Around = { x: 0, y: 0, r: w, b: h, left: 0, right: w }): boolean {
  const tall = h > w; const cx = w / 2; const back = 'rgba(0,0,0,.55)'; const wp = target(f); const away = `${metres(Math.hypot(f.x, f.y))}`;
  const value = (s: string, x: number, y: number, bw: number) => { rect(c, C.box, x, y - 9, bw, 18); c.strokeStyle = C.white; c.lineWidth = 1; c.strokeRect(x + 0.5, y - 8.5, bw - 1, 17); text(c, s, x + bw / 2, y, 13); };
  if (id === 'fighter' || id === 'glass') {
    const glassy = id === 'glass'; const foot = tall ? 36 : 18; const cy = (h - foot + 17) / 2 - (tall ? 4.5 : 1.5);
    horizon(c, f, cx, cy, 2.4, o.r - o.x + o.b - o.y, { color: C.white, w: 1.2, size: 9, half: 42, max: 30, reach: 30 }); if (cy >= 56) bankScale(c, f, cx, cy, 39, C.white, 1.2);
    if (glassy) { poly(c, C.yellow, cx, cy, cx - 15, cy + 8, cx - 5, cy + 6); poly(c, C.yellow, cx, cy, cx + 15, cy + 8, cx + 5, cy + 6); } else { line(c, C.yellow, 2.4, cx - 22, cy, cx - 8, cy, cx - 8, cy + 4); line(c, C.yellow, 2.4, cx + 22, cy, cx + 8, cy, cx + 8, cy + 4); rect(c, C.yellow, cx - 1.5, cy - 1.5, 3, 3); }
    rect(c, back, o.x, o.y, o.r - o.x, 17 - o.y); text(c, pad(f.hdg % 360, 3), cx, 8.5, 13, C.white); text(c, 'KM/H', 2, 8.5, 9, C.cyan, 'left'); text(c, 'M', w - 3, 8.5, 9, C.cyan, 'right');
    value(String(Math.round(f.spd)), o.left, cy, 31); value(String(Math.round(f.alt)), o.right - 31, cy, 31);
    rect(c, C.box, o.x, h - foot, o.r - o.x, o.b - h + foot); const y2 = h - 9; const y1 = tall ? h - 27 : y2;
    text(c, f.mode, 4, y1, 12, C.green, 'left'); text(c, `${f.volt.toFixed(1)}V`, w - 4, y1, 12, battColor(f), 'right');
    const roomy = tall || w >= 140;
    if (glassy && wp && roomy) text(c, `WP${f.wp + 1} ${metres(Math.hypot(wp[0] - f.x, wp[1] - f.y))}`, tall ? 4 : cx, y2, 11, C.magenta, tall ? 'left' : 'center');
    else if (tall) { text(c, `H ${away}`, 4, y2, 11, C.magenta, 'left'); text(c, `${Math.round(f.thr)}%`, w - 4, y2, 12, C.white, 'right'); } else if (roomy) text(c, `${Math.round(f.thr)}%`, cx, y2, 12);
    if (glassy && wp) turn(c, cx, tall ? cy + 45 : cy + 41, wrap(Math.atan2(wp[0] - f.x, wp[1] - f.y) / D - f.hdg), () => { line(c, C.magenta, 2, 0, 7, 0, -4); poly(c, C.magenta, 0, -9, -4.5, -2, 4.5, -2); });
    return true;
  }
  if (id === 'heli') {
    const G = C.green; const cy = h / 2; horizon(c, f, cx, cy, 1.8, o.r - o.x + o.b - o.y, { color: C.white, w: 0, size: 0, half: 0, max: 0, reach: 0 });
    rect(c, back, o.x, o.y, o.r - o.x, 17 - o.y); rect(c, back, o.x, h - 17, o.r - o.x, o.b - h + 17); text(c, pad(f.hdg % 360, 3), cx, 8.5, 13, G); text(c, `${Math.round(f.thr)}%`, 3, 8.5, 12, G, 'left'); text(c, `${f.vs >= 0 ? '+' : '-'}${Math.abs(f.vs).toFixed(1)}`, w - 3, 8.5, 12, G, 'right');
    for (const [x1, y1, x2, y2] of [[-15, 0, -5, 0], [5, 0, 15, 0], [0, -15, 0, -5], [0, 5, 0, 15]] as const) line(c, G, 1.6, cx + x1, cy + y1, cx + x2, cy + y2);
    const a = wrap(f.track - f.hdg) * D; const vl = Math.min(24, f.spd * 0.25); const ex = cx + Math.sin(a) * vl + f.slip * 10; const ey = cy - Math.cos(a) * vl; line(c, C.yellow, 1.8, cx, cy, ex, ey); ring(c, C.yellow, 1.5, ex, ey, 3);
    text(c, String(Math.round(f.spd)), o.left + 3, cy, 15, G, 'left'); text(c, String(Math.round(f.alt)), o.right - 3, cy, 15, G, 'right');
    text(c, f.mode, 4, h - 8.5, 12, G, 'left'); text(c, `${f.volt.toFixed(1)}V`, w - 4, h - 8.5, 12, battColor(f), 'right'); return true;
  }
  if (id === 'map') {
    const r = Math.min(w, h) * 0.44; const cy = tall ? h * 0.55 : h * 0.54; const to = toScreen(f, cx, cy, r / 250); rect(c, C.map, o.x, o.y, o.r - o.x, o.b - o.y);
    if (wp) { line(c, C.route, 1.6, ...[...f.wps, f.wps[0]!].flatMap(([x, y]) => to(x, y))); line(c, C.magenta, 2.2, cx, cy, ...to(...wp)); }
    if (f.trail.length > 1) line(c, C.cyan, 1.3, ...f.trail.flatMap(([x, y]) => to(x, y)));
    f.wps.forEach(([x, y], i) => { const [px, py] = to(x, y); poly(c, i === f.wp ? C.magenta : C.routeDim, px, py - 5, px + 5, py, px, py + 5, px - 5, py); });
    { const [hx, hy] = to(0, 0); homeMark(c, hx, hy, 0.95); }
    for (const a of f.traffic) { const [ax, ay] = to(a.x, a.y); turn(c, ax, ay, a.hdg - f.hdg, () => poly(c, C.amber, 0, -6, 4, 5, 0, 2, -4, 5)); }
    ring(c, C.rose, 1, cx, cy, r); for (let d = 0; d < 360; d += 30) turn(c, cx, cy, d - f.hdg, () => { line(c, C.white, 1.1, 0, -r, 0, -r + 4); if (d % 90 === 0) text(c, CARD[d / 30]!, 0, -r + 10, 10); });
    bearingsOnRose(c, f, cx, cy, r, f.hdg, 5); aircraft(c, cx, cy, 0.75, C.white); value(pad(f.hdg % 360, 3), cx - 16, 10, 32);
    rect(c, back, o.x, h - 15, o.r - o.x, o.b - h + 15); text(c, `H ${away}`, 3, h - 7.5, 11, C.green, 'left'); text(c, '250M', w - 3, h - 7.5, 10, C.cyan, 'right'); return true;
  }
  if (id === 'radar') {
    const G = C.scope; const dim = C.scopeDim; const pale = C.scopePale; const r = Math.min(w, h) / 2 - 8; const cy = h / 2; const to = toScreen(f, cx, cy, r / 450); rect(c, C.scopeBack, o.x, o.y, o.r - o.x, o.b - o.y);
    const sweep = (f.t * 110) % 360; for (let i = 0; i < 24; i++) { c.fillStyle = `rgba(${C.scopeSweep},${0.32 * (1 - i / 24) ** 2})`; c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, (sweep - 90 - i * 3 - 3.2) * D, (sweep - 90 - i * 3) * D); c.fill(); }
    ring(c, dim, 1, cx, cy, r / 2); ring(c, G, 1.2, cx, cy, r); line(c, dim, 1, cx - r, cy, cx + r, cy); line(c, dim, 1, cx, cy - r, cx, cy + r);
    for (let d = 0; d < 360; d += 90) { const a = (d - f.hdg - 90) * D; text(c, CARD[d / 30]!, cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7), 10, G); }
    const blip = (x: number, y: number, draw: (px: number, py: number) => void) => { const [px, py] = to(x, y); if (Math.hypot(px - cx, py - cy) < r - 4) draw(px, py); };
    f.wps.forEach(([x, y], i) => blip(x, y, (px, py) => { if (i === f.wp) rect(c, G, px - 3.5, py - 3.5, 7, 7); else { c.strokeStyle = G; c.lineWidth = 1.2; c.strokeRect(px - 3, py - 3, 6, 6); } }));
    blip(0, 0, (px, py) => { ring(c, pale, 1.4, px, py, 6); text(c, 'H', px, py, 9, pale); }); for (const a of f.traffic) blip(a.x, a.y, (px, py) => poly(c, pale, px, py - 5, px + 5, py, px, py + 5, px - 5, py)); bearingsOnRose(c, f, cx, cy, r, f.hdg, 5); aircraft(c, cx, cy, 0.6, pale);
    text(c, pad(f.hdg % 360, 3), 3, 8, 12, G, 'left'); text(c, '450M', w - 3, 8, 10, G, 'right'); text(c, `H${Math.round(Math.hypot(f.x, f.y))}`, 3, h - 8, 11, G, 'left'); text(c, String(Math.round(f.alt)), w - 3, h - 8, 12, G, 'right'); return true;
  }
  if (id === 'systems') {
    rect(c, '#030607', 0, 0, w, h); const bc = battColor(f); const bar = (y: number, l: string, v: string, part: number, col: string) => { text(c, l, 4, y, 10, C.grey, 'left'); text(c, v, w - 4, y, 13, col, 'right'); rect(c, C.track, 4, y + 8, w - 8, 5); rect(c, col, 4, y + 8, (w - 8) * Math.max(0, Math.min(1, part)), 5); };
    const step = tall ? 24 : 21; bar(9, 'BATT', `${Math.round(f.batt)}%`, f.batt / 100, bc); bar(9 + step, 'RC', `${f.link}%`, f.link / 100, C.green); const y = 9 + step * 2; text(c, `${f.volt.toFixed(1)}V`, 4, y, 13, bc, 'left'); text(c, `${Math.round(f.amps)}A`, w - 4, y, 13, C.white, 'right');
    const top = y + 12; const bw = (w - 12) / 2; const bh = Math.min(42, (h - top - 8) / 2); ([[`GPS ${f.sats}`, C.green], [f.ekf ? 'EKF OK' : 'EKF', f.ekf ? C.green : C.red], [f.armed ? 'ARMED' : 'SAFE', f.armed ? C.amber : C.green], [f.mode, C.green]] as const).forEach(([s, col], i) => flag(c, 4 + (i % 2) * (bw + 4), top + Math.floor(i / 2) * (bh + 4), bw, bh, s, col, 11)); return true;
  }
  return false;
}

// ── HUD ─────────────────────────────────────────────────────────

/** One colour on black: black stays clear on the glass. */
export function drawHud(c: Ctx, id: HudId, w: number, h: number, f: Flight, G = HUD_GREEN): void {
  const u = Math.min(w, h) / 240; const cx = w / 2; const cy = h * 0.47; const L = 1.8 * u; rect(c, C.black, 0, 0, w, h);
  const sx = Math.min(w / 2 - 6 * u, 128 * u);
  if (id === 'fighterHud') {
    const ppd = 7 * u; const fx = cx + f.slip * 12 * u; const fy = cy + f.aoa * ppd * 0.35;
    clip(c, cx - 72 * u, 48 * u, 144 * u, h - 112 * u, () => turn(c, fx, fy, -f.roll, () => {
      const y0 = (f.pitch - f.aoa * 0.35) * ppd; line(c, G, L, -300, y0, -15 * u, y0); line(c, G, L, 15 * u, y0, 300, y0);
      for (let d = -60; d <= 60; d += 5) { if (!d) continue; const y = y0 - d * ppd; const a = 20 * u; const b = 46 * u; c.setLineDash(d < 0 ? [6 * u, 4 * u] : []); line(c, G, L, -a, y, -b, y); line(c, G, L, a, y, b, y); c.setLineDash([]); const t = (d > 0 ? 6 : -6) * u; line(c, G, L, -a, y, -a, y + t); line(c, G, L, a, y, a, y + t); text(c, String(Math.abs(d)), -b - 3 * u, y, 10 * u, G, 'right'); text(c, String(Math.abs(d)), b + 3 * u, y, 10 * u, G, 'left'); }
    }));
    ring(c, G, L * 1.15, fx, fy, 6 * u); line(c, G, L * 1.15, fx - 17 * u, fy, fx - 6 * u, fy); line(c, G, L * 1.15, fx + 6 * u, fy, fx + 17 * u, fy); line(c, G, L * 1.15, fx, fy - 6 * u, fx, fy - 13 * u);
    line(c, G, L, cx - 5 * u, 41 * u, cx + 5 * u, 41 * u); line(c, G, L, cx, 36 * u, cx, 46 * u);
    const scale = (x: number, v: number, step: number, lab: number, px: number, s: 1 | -1) => {
      const y1 = cy - 56 * u; clip(c, x - 44 * u, y1, 88 * u, 112 * u, () => { for (let n = Math.floor((v - 60 / px) / step) * step; n < v + 60 / px + step; n += step) { if (n < 0) continue; const y = cy - (n - v) * px * u; const big = Math.round(n) % lab === 0; line(c, G, L, x, y, x + s * (big ? 8 : 5) * u, y); if (big && Math.abs(y - cy) > 13 * u) text(c, String(Math.round(n)), x + s * 11 * u, y, 10 * u, G, s < 0 ? 'right' : 'left'); } });
      const bx = s < 0 ? x - 42 * u : x + 6 * u; rect(c, C.black, bx, cy - 9.5 * u, 36 * u, 19 * u); c.strokeStyle = G; c.lineWidth = L; c.strokeRect(bx, cy - 9.5 * u, 36 * u, 19 * u); text(c, String(Math.round(v)), bx + 33 * u, cy, 15 * u, G, 'right'); line(c, G, L, x + s * 5 * u, cy, x - s * 3 * u, cy);
    };
    const tx = sx - 44 * u; scale(cx - tx, f.spd, 5, 20, 1.5, -1); scale(cx + tx, f.alt, 10, 20, 1.25, 1);
    headingTape(c, f, cx - 60 * u, 4 * u, 120 * u, 21 * u, 2.5 * u, 11 * u, G); poly(c, G, cx, 26 * u, cx - 4 * u, 32 * u, cx + 4 * u, 32 * u);
    const by = cy + 4 * u; const br = 92 * u; for (const b of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) turn(c, cx, by, b, () => line(c, G, L, 0, br, 0, br + (b % 30 ? 5 : 8) * u)); turn(c, cx, by, Math.max(-45, Math.min(45, f.roll)), () => poly(c, G, 0, br - 2 * u, -4 * u, br - 9 * u, 4 * u, br - 9 * u));
    const ly = h - 33 * u; text(c, `${f.g.toFixed(1)}G`, cx - sx + 2 * u, 34 * u, 12 * u, G, 'left'); text(c, f.mode, cx - sx + 2 * u, ly, 12 * u, G, 'left'); text(c, f.armed ? 'ARM' : 'SAFE', cx - sx + 2 * u, ly + 16 * u, 12 * u, G, 'left');
    text(c, `${f.volt.toFixed(1)}V`, cx + sx - 2 * u, ly, 12 * u, G, 'right'); text(c, `H${Math.round(Math.hypot(f.x, f.y))}`, cx + sx - 2 * u, ly + 16 * u, 12 * u, G, 'right'); text(c, `${f.vs >= 0 ? '+' : '-'}${Math.abs(f.vs).toFixed(1)}`, cx + sx - 2 * u, 34 * u, 12 * u, G, 'right');
    return;
  }
  heliSymbols(c, w, h, f, G, false);
}
