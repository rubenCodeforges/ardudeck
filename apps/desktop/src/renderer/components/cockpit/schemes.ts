import { LOOKS, type Look, type LookId } from './looks';

/** What a colour is for. Amber and red warnings are no choice. */
export type Role = 'text' | 'label' | 'info' | 'nav' | 'ok' | 'symbol' | 'sky' | 'skyTop' | 'ground' | 'groundLow' | 'panel' | 'map' | 'grid' | 'scope' | 'hud';
export type Roles = Record<Role, string>;
export type SchemeId = 'displays' | 'arctic' | 'desert' | 'dusk' | 'naval' | 'stealth';
/** Without a scheme, the colours of the style; `own` replaces single ones. */
export interface Colors { scheme?: SchemeId; own?: Partial<Roles> }
/** The ones to pick; the others follow them. */
export const PICKS = ['sky', 'ground', 'text', 'label', 'info', 'nav', 'ok', 'symbol', 'map', 'scope', 'hud'] as const satisfies readonly Role[];
export type Pick = (typeof PICKS)[number];
export const HUD_GREEN = '#37ff5e';

const scheme = (...v: string[]): Roles => { const [text, label, info, nav, ok, symbol, sky, skyTop, ground, groundLow, panel, map, grid, scope, hud] = v.map((x) => `#${x}`) as [string, string, string, string, string, string, string, string, string, string, string, string, string, string, string]; return { text, label, info, nav, ok, symbol, sky, skyTop, ground, groundLow, panel, map, grid, scope, hud }; };
export const SCHEMES: Record<SchemeId, Roles> = {
  // The artwork of the instrument displays (instrument-displays/depth/art).
  displays: scheme('f6f9ff', '94a3b8', '38bdf8', 'e879f9', '22c55e', 'ffd23c', '2878cd', '2878cd', '8c5a28', '8c5a28', '070a10', '0f131a', '27344a', '34d399', '43f08a'),
  arctic: scheme('eef6ff', '8fa9bd', '6fd3ff', 'ff7ad9', '5ff0a8', 'ffdc5e', '4a9be0', '1a4f96', '5f6f7c', '36424c', '05090d', '0a1620', '1f3a4e', '6fd3ff', '6fe8ff'),
  desert: scheme('fff3dc', 'bda887', '7fdccf', 'ff7eb0', 'b7e36b', 'ffe04a', '4fa3c9', '1f5f86', 'b27c40', '6b4520', '0b0805', '1b140c', '40311f', 'f0b35a', '37ff5e'),
  dusk: scheme('f5edff', 'a495c2', '8fbcff', 'ff8ac6', '6fe3c0', 'ffd76a', '6a5cc4', '231d5c', '6a4356', '351f2c', '08060e', '110d1e', '30274a', 'a994ff', 'c8b8ff'),
  naval: scheme('e9fbff', '86aeb3', '3fe0d0', 'ffa0ea', '8af08a', 'ffe85a', '2596b8', '0a4660', '34535c', '182a30', '020a0c', '04171c', '144049', '3fe0d0', '58ffd8'),
  stealth: scheme('f2f4ef', '959c94', '62d0ff', 'e08bff', '6ee787', 'ffe27a', '3d4953', '171d23', '211e1a', '0f0d0b', '060707', '0b0c0c', '2c3030', '6ee787', '37ff5e'),
};
export const SCHEME_IDS = Object.keys(SCHEMES) as SchemeId[];

const rgb = (hex: string): number[] => { const s = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };
export const hex6 = (hex: string): string => `#${rgb(hex).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const mix = (a: string, b: string, t: number): string => { const q = rgb(b); return `#${rgb(a).map((v, i) => Math.floor(v * (1 - t) + q[i]! * t + 0.5).toString(16).padStart(2, '0')).join('')}`; };

type Key = Exclude<keyof Look, 'letters' | 'aged' | 'red' | 'amber' | 'black'>;
/** Every colour of a look: the roles it comes from, and how. */
const MADE: Record<Key, [Role[], (r: Roles) => string]> = {
  white: [['text'], (r) => r.text], rose: [['text'], (r) => r.text], lume: [['text'], (r) => r.text], cardinal: [['text'], (r) => r.text], scopePale: [['text'], (r) => r.text],
  grey: [['label'], (r) => r.label], scopeText: [['label'], (r) => r.label], roseDim: [['text', 'label'], (r) => mix(r.text, r.label, 0.5)], lumeDim: [['text', 'label'], (r) => mix(r.text, r.label, 0.5)],
  cyan: [['info'], (r) => r.info], magenta: [['nav'], (r) => r.nav], route: [['nav', 'map'], (r) => mix(r.nav, r.map, 0.25)], routeDim: [['nav', 'map'], (r) => mix(r.nav, r.map, 0.55)],
  green: [['ok'], (r) => r.ok], yellow: [['symbol'], (r) => r.symbol], pointer: [['symbol'], (r) => r.symbol],
  sky: [['sky'], (r) => r.sky], dialSky: [['sky'], (r) => r.sky], skyTop: [['skyTop'], (r) => r.skyTop], ground: [['ground'], (r) => r.ground], dialGround: [['ground'], (r) => r.ground], groundLow: [['groundLow'], (r) => r.groundLow],
  panel: [['panel'], (r) => r.panel], box: [['panel'], (r) => r.panel], map: [['map'], (r) => r.map], grid: [['grid'], (r) => r.grid],
  scope: [['scope'], (r) => r.scope], scopeSweep: [['scope'], (r) => rgb(r.scope).join(',')], scopeDim: [['panel', 'scope'], (r) => mix(r.panel, r.scope, 0.35)], scopeBack: [['panel'], (r) => r.panel],
  track: [['panel', 'label'], (r) => mix(r.panel, r.label, 0.28)], dial: [['panel', 'label'], (r) => mix(r.panel, r.label, 0.08)], dialRing: [['panel', 'label'], (r) => mix(r.panel, r.label, 0.5)], cap: [['panel', 'label'], (r) => mix(r.panel, r.label, 0.32)],
};
const KEYS = Object.keys(MADE) as Key[];
const ofLook = (l: Look): Roles => ({ text: l.white, label: l.grey, info: l.cyan, nav: l.magenta, ok: l.green, symbol: l.yellow, sky: l.sky, skyTop: l.skyTop, ground: l.ground, groundLow: l.groundLow, panel: l.panel, map: l.map, grid: l.grid, scope: l.scope, hud: HUD_GREEN });
/** What follows a picked colour. */
const FOLLOW: Partial<Record<Role, (color: string) => Partial<Roles>>> = { sky: (c) => ({ skyTop: mix(c, '#000000', 0.5) }), ground: (c) => ({ groundLow: mix(c, '#000000', 0.45) }), map: (c) => ({ grid: mix(c, '#ffffff', 0.15) }) };

const baseRoles = (look: LookId, c?: Colors): Roles => (c?.scheme && SCHEMES[c.scheme]) || ofLook(LOOKS[look]);
function changed(c?: Colors): Partial<Roles> { const own: Partial<Roles> = { ...c?.own }; for (const [role, follow] of Object.entries(FOLLOW)) { const v = c?.own?.[role as Role]; if (v) Object.assign(own, follow(v)); } return own; }
export const rolesOf = (look: LookId, c?: Colors): Roles => { const r = { ...baseRoles(look, c), ...changed(c) }; return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, hex6(v)])) as Roles; };

export interface Paint { look: Look; hud: string }
const painted = new WeakMap<Colors, Map<LookId, Paint>>();
/** The look in these colours. Without a scheme, only what a picked colour touches moves. */
export function paint(look: LookId, c?: Colors): Paint {
  if (!c) return { look: LOOKS[look], hud: HUD_GREEN };
  const was = painted.get(c)?.get(look); if (was) return was;
  const own = changed(c); const roles = rolesOf(look, c); const next: Look = { ...LOOKS[look] };
  for (const k of KEYS) { const [from, make] = MADE[k]; if ((c.scheme && SCHEMES[c.scheme]) || from.some((r) => own[r])) next[k] = make(roles); }
  const p = { look: next, hud: roles.hud }; const by = painted.get(c) ?? new Map<LookId, Paint>(); by.set(look, p); painted.set(c, by); return p;
}
/** For the board: only what differs from its look, always in six digits. Null brings the look back. */
export function boardColors(look: LookId, c?: Colors): Record<string, string> | null {
  const p = paint(look, c); const was = LOOKS[look]; const out: Record<string, string> = {};
  const hex = (l: Look, k: Key) => (k === 'scopeSweep' ? `#${l[k].split(',').map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : hex6(l[k]));
  for (const k of KEYS) { const v = hex(p.look, k); if (v !== hex(was, k)) out[k] = v; }
  if (p.hud !== HUD_GREEN) out.hud = p.hud;
  return Object.keys(out).length ? out : null;
}
export function pickColor(c: Colors | undefined, role: Pick, color: string | null): Colors | undefined {
  const own = { ...c?.own }; if (color) own[role] = hex6(color); else delete own[role];
  const next: Colors = { ...(c?.scheme ? { scheme: c.scheme } : {}), ...(Object.keys(own).length ? { own } : {}) }; return Object.keys(next).length ? next : undefined;
}

const light = (hex: string): number => { const [r, g, b] = rgb(hex).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string): number => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };
/** Picked colours that are hard to tell from what they are drawn on. */
export function hardToRead(look: LookId, c?: Colors): Pick[] {
  const r = rolesOf(look, c); const low = (a: Role, on: string, min = 3) => contrast(r[a], on) < min; const bad = new Set<Pick>();
  for (const p of ['text', 'label', 'info', 'nav', 'ok', 'symbol', 'scope'] as const) if (low(p, r.panel)) bad.add(p);
  for (const p of ['text', 'nav', 'info'] as const) if (low(p, r.map)) bad.add(p);
  if (!bad.has('text')) for (const p of ['sky', 'ground'] as const) if (low('text', r[p], 2)) bad.add(p);
  if (contrast(r.sky, r.ground) < 1.15) bad.add('ground');
  if (low('hud', '#000000')) bad.add('hud');
  return PICKS.filter((p) => bad.has(p));
}
