import { arcPath, attr, clamp, show, text as setText, type DepthData } from '../instrument-displays/depth/bind';
import { artFor, binderFor } from '../instrument-displays/depth/pages';
import dialColors from './dial-colors.json';
import type { Flight } from './flight';
import type { Look } from './looks';

/** The instruments of the instrument displays, in the order of hardware/esp32-cockpit/src/dials.inc, which comes from the same art. */
const MODERN = ['attitude', 'heading', 'speed', 'altitude', 'vsi', 'battery-pack', 'gps', 'home', 'wind', 'flight-mode', 'link', 'ekf', 'mission', 'flight-data', 'flight-timer', 'annunciator', 'rtk', 'messages', 'rangefinder', 'proximity', 'tilt', 'steer', 'xtrack', 'survey'] as const;
const GAUGES = ['asi', 'attitude', 'altimeter', 'vsi', 'heading', 'power', 'fuel'] as const;
export const DIAL_STYLES = ['warbird', 'sixpack', 'jet'] as const;
type DialStyle = (typeof DIAL_STYLES)[number];
export type DialId = `d-${(typeof MODERN)[number]}` | `d-${DialStyle}-${(typeof GAUGES)[number]}`;
export const DIALS: DialId[] = MODERN.map((p) => `d-${p}` as const);
export const dialsOf = (style: DialStyle): DialId[] => GAUGES.map((g) => `d-${style}-${g}` as const);
export const isDial = (face: string): face is DialId => face.startsWith('d-');

/** What only these dials show, next to the rest of the flight. */
export interface DialFlight {
  altMsl: number; hasHome: boolean; fix: number; fix2: number; sats2: number; hasGps2: boolean; windSpd: number; windDir: number; hbMs: number | null; ekf: number[] | null;
  missionCur: number; missionTotal: number; wpDist: number | null; wpBrg: number; xtrack: number | null;
  range: DepthData['range']; prox: DepthData['prox']; steer: number | null; photos: number; cameraOn: boolean; message: string; sev: number; /** What is left in every other battery, percent. */ otherPacks: number[];
}
const SAMPLE: DialFlight = {
  altMsl: 412, hasHome: true, fix: 6, fix2: 3, sats2: 12, hasGps2: true, windSpd: 5.4, windDir: 250, hbMs: 180, ekf: [0.12, 0.2, 0.08, 0.31, 0],
  missionCur: 2, missionTotal: 6, wpDist: 75, wpBrg: 162, xtrack: 2.4, range: { d: 3.2, min: 0.2, max: 12 }, prox: [420, 900, null, 260, 1200, null, 140, 800],
  // i18n-exempt: sample ArduPilot STATUSTEXT (firmware text) for the dial preview
  steer: 22, photos: 214, cameraOn: true, message: 'EKF3 IMU0 is using GPS', sev: 6, otherPacks: [64, 48],
};

function dialData(f: Flight, m: DialFlight): DepthData {
  const spd = f.spd / 3.6;
  return {
    live: true, roll: f.roll, pitch: f.pitch, hdg: f.hdg, spd, gspd: spd, climb: f.vs, rel: f.alt, alt: m.altMsl, batt: f.batt, volt: f.volt, amps: f.amps,
    fix: m.fix, sats: f.sats, hdop: f.hdop, fix2: m.fix2, sats2: m.sats2, hasGps2: m.hasGps2, homeDist: m.hasHome ? Math.hypot(f.x, f.y) : null, homeBrg: (Math.atan2(-f.x, -f.y) * 180) / Math.PI,
    windSpd: m.windSpd, windDir: m.windDir, mode: f.mode.toUpperCase(), armed: f.armed, rssi: f.link || null, hbMs: m.hbMs, ekf: m.ekf, missionCur: m.missionCur, missionTotal: m.missionTotal,
    wpDist: m.wpDist, wpBrg: m.wpBrg, xtrack: m.xtrack, flightS: Math.floor(f.t), range: m.range, prox: m.prox, steer: m.steer, thr: f.thr, photos: m.photos, message: m.message, sev: m.sev,
  };
}

/** Fixed in the art, but the board has data for it: the other battery packs and the camera. */
const BATTERY_FROM = -145; const BATTERY_SPAN = 2.9; const RINGS = [103, 90]; const TRACK = '#1b2434';
function markExtras(page: string, svg: SVGSVGElement): void {
  const texts = Array.from(svg.querySelectorAll('text')); const named = (s: string) => texts.find((e) => e.textContent?.trim() === s);
  if (page === 'survey') named('CAMERA ON')?.setAttribute('data-bind', 'camera');
  if (page !== 'battery-pack') return;
  named('3 PACKS')?.setAttribute('data-bind', 'packs');
  for (const e of Array.from(svg.querySelectorAll('path'))) RINGS.forEach((r, i) => { if (e.getAttribute('d')?.includes(`A ${r}.00`)) e.setAttribute('data-bind', `${e.getAttribute('stroke') === TRACK ? 't' : 'r'}${i + 1}`); });
}
function bindExtras(page: string, svg: SVGSVGElement, m: DialFlight): void {
  if (page === 'survey' && !m.cameraOn) setText(svg, 'camera', 'CAMERA OFF'); // i18n-exempt: as the board shows it
  if (page !== 'battery-pack') return;
  const packs = m.otherPacks.length + 1; setText(svg, 'label', 'PACK 1'); setText(svg, 'packs', packs === 1 ? '1 PACK' : `${packs} PACKS`); // i18n-exempt: as the board shows it
  RINGS.forEach((r, i) => { const left = m.otherPacks[i]; show(svg, `t${i + 1}`, left !== undefined); show(svg, `r${i + 1}`, !!left); if (left) attr(svg, `r${i + 1}`, 'd', arcPath(r, BATTERY_FROM, BATTERY_FROM + BATTERY_SPAN * clamp(left, 0, 100))); });
}

const templates = new Map<string, SVGSVGElement>();
function templateOf(page: string): SVGSVGElement | null {
  const known = templates.get(page); if (known) return known;
  const art = artFor(page); if (!art) return null;
  const svg = new DOMParser().parseFromString(art, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
  svg.querySelectorAll('defs linearGradient, defs radialGradient').forEach((e) => e.remove()); markExtras(page, svg); templates.set(page, svg); return svg;
}

type Role = keyof typeof dialColors.as;
const AS = dialColors.as; const ROLE = new Map(Object.entries(dialColors.roles).flatMap(([role, list]) => list.map((c) => [c, role as Role] as const)));
const six = (hex: string) => (hex.length === 4 ? `#${hex.slice(1).replace(/./g, '$&$&')}` : hex).toLowerCase();
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** A colour of the art in this look: the same one where the look is the displays' own. */
function tinted(art: string, look: Look | null): string {
  const role = look && ROLE.get(six(art)); if (!look || !role) return art;
  const to = six(look[role]); if (to === AS[role]) return art;
  const part = Math.min(256, Math.floor((Math.max(...rgb(six(art))) * 256) / Math.max(...rgb(AS[role])))); return `#${rgb(to).map((v) => ((v * part) >> 8).toString(16).padStart(2, '0')).join('')}`;
}

export type DialText = (s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign, font: 'letters' | 'mono' | 'sans') => void;
/** B612 is wider than the letters the art is drawn with. */
const MONO_SIZE = 0.94; const SANS_SIZE = 0.9;
/** The last of the art a canvas inherits down the tree. */
interface Style { fill: string; stroke: string; width: number; cap: string; size: number; anchor: string; family: string; fillA: number; strokeA: number; alpha: number; turned: number }
const START: Style = { fill: '#000', stroke: 'none', width: 1, cap: 'butt', size: 16, anchor: 'start', family: '', fillA: 1, strokeA: 1, alpha: 1, turned: 0 };
const shapes = new Map<string, Path2D>();

/** The dial in the middle of w by h, as large as fits. The board draws the same shapes. */
export function drawDial(c: CanvasRenderingContext2D, id: DialId, w: number, h: number, f: Flight, colors: Look, write: DialText): void {
  const page = id.slice(2); const template = templateOf(page); if (!template) return;
  const more = f.dial ?? SAMPLE; const svg = template.cloneNode(true) as SVGSVGElement; binderFor(page)?.(svg, dialData(f, more)); bindExtras(page, svg, more);
  const own = DIAL_STYLES.some((s) => page.startsWith(`${s}-`)); const look = own ? null : colors; const size = Math.min(w, h);
  c.save(); c.translate((w - size) / 2, (h - size) / 2); c.scale(size / 240, size / 240); c.beginPath(); c.arc(120, 120, 120, 0, 7); c.clip();
  const walk = (e: Element, from: Style): void => {
    const is = (k: string) => e.getAttribute(k); if (is('display') === 'none') return;
    const num = (k: string, or = 0) => { const v = is(k); return v === null ? or : Number.parseFloat(v); };
    const s: Style = { ...from, fill: is('fill') ?? from.fill, stroke: is('stroke') ?? from.stroke, width: num('stroke-width', from.width), cap: is('stroke-linecap') ?? from.cap, size: num('font-size', from.size), anchor: is('text-anchor') ?? from.anchor, family: is('font-family') ?? from.family, fillA: num('fill-opacity', from.fillA), strokeA: num('stroke-opacity', from.strokeA) };
    const tag = e.tagName;
    if (tag === 'g' || tag === 'svg') {
      c.save(); s.alpha *= num('opacity', 1);
      const move = /(rotate|translate)\((-?[\d.]+)[ ,]+(-?[\d.]+)(?:[ ,]+(-?[\d.]+))?\)/.exec(is('transform') ?? '');
      if (move?.[1] === 'translate') c.translate(Number(move[2]), Number(move[3]));
      else if (move) { const deg = Number(move[2]); const x = Number(move[3]); const y = Number(move[4]); c.translate(x, y); c.rotate((deg * Math.PI) / 180); c.translate(-x, -y); s.turned += deg; }
      const clip = /url\(#(.+)\)/.exec(is('clip-path') ?? '')?.[1]; const circle = clip && svg.querySelector(`[id="${clip}"] circle`);
      if (circle) { c.beginPath(); c.arc(Number(circle.getAttribute('cx')), Number(circle.getAttribute('cy')), Number(circle.getAttribute('r')), 0, 7); c.clip(); }
      for (const child of Array.from(e.children)) walk(child, s); c.restore(); return;
    }
    const alpha = s.alpha * num('opacity', 1);
    if (tag === 'text') {
      if (!e.textContent?.trim()) return; const x = num('x'); const y = num('y'); const sans = s.family.includes('Inter'); c.save(); c.globalAlpha = alpha * s.fillA; c.translate(x, y); if (is('data-bind') === 'card-letter') c.rotate((-s.turned * Math.PI) / 180);
      write(e.textContent.trim(), 0, 0, s.size * (sans ? SANS_SIZE : MONO_SIZE), tinted(s.fill, look), s.anchor === 'middle' ? 'center' : s.anchor === 'end' ? 'right' : 'left', sans ? 'sans' : own ? 'mono' : 'letters'); c.restore(); return;
    }
    let path: Path2D | undefined;
    if (tag === 'path') { const d = is('d') ?? ''; path = shapes.get(d); if (!path) { path = new Path2D(d); if (is('data-bind') === null) shapes.set(d, path); } }
    else if (tag === 'line' || tag === 'circle' || tag === 'rect' || tag === 'polygon') {
      c.beginPath();
      if (tag === 'line') { c.moveTo(num('x1'), num('y1')); c.lineTo(num('x2'), num('y2')); }
      else if (tag === 'circle') c.arc(num('cx'), num('cy'), num('r'), 0, 2 * Math.PI);
      else if (tag === 'rect') c.roundRect(num('x'), num('y'), num('width'), num('height'), Math.min(num('rx'), num('width') / 2, num('height') / 2));
      else { (is('points') ?? '').trim().split(/\s+/).forEach((p, i) => { const [x, y] = p.split(',').map(Number) as [number, number]; if (i) c.lineTo(x, y); else c.moveTo(x, y); }); c.closePath(); }
    } else return;
    if (s.fill !== 'none' && tag !== 'line') { c.globalAlpha = alpha * s.fillA; c.fillStyle = tinted(s.fill, look); if (path) c.fill(path); else c.fill(); }
    if (s.stroke === 'none') return;
    const dash = is('stroke-dasharray'); c.globalAlpha = alpha * s.strokeA; c.strokeStyle = tinted(s.stroke, look); c.lineWidth = s.width; c.lineCap = s.cap === 'round' ? 'round' : 'butt'; if (dash) c.setLineDash(dash.split(/[ ,]+/).map(Number)); if (path) c.stroke(path); else c.stroke(); if (dash) c.setLineDash([]);
  };
  walk(svg, START); c.restore();
}
