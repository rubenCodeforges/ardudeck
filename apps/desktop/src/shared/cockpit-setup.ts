/**
 * A cockpit's whole setup in a link, the same in the Trainer, on the website and in ArduDeck:
 * `?setup=` with the JSON of CockpitSetup in base64url. One file without imports, so each of them carries a copy of it.
 * The names of instruments, looks and schemes are only checked for their form here: who shows it knows which exist.
 */

/** A part of the picture with its own instrument; the box is in parts of the whole picture. */
export interface SetupArea { x: number; y: number; w: number; h: number; face: string; /** Over the whole area, even where the edge cuts it off. */ fill?: boolean; /** 0.5 to 3. */ zoom?: number; /** Moved, in parts of the whole picture. */ dx?: number; dy?: number }
/** `face` counts where there are no areas. */
export interface SetupScreen { face: string; areas?: SetupArea[] }
export interface CockpitSetup {
  /** Every opening for a display, left to right and top to bottom; null where it stays empty. At least one holds a display. */
  screens: (SetupScreen | null)[];
  look?: string;
  /** Ready-made colours, and single ones replaced, as #rrggbb by role. */
  colors?: { scheme?: string; own?: Record<string, string> };
  /** Pointers on every compass; left out, all of them. */
  bearings?: string[];
}

const MAX_CHARS = 8000; const MAX_SCREENS = 6; const MAX_AREAS = 6; const MAX_OWN = 20; const MAX_BEARINGS = 3;
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i; const HEX = /^#[0-9a-f]{6}$/;
type Loose = Record<string, unknown>;
const object = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const name = (v: unknown): v is string => typeof v === 'string' && NAME.test(v);
const within = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
const round = (v: number): number => Math.round(v * 1e5) / 1e5;

function areaOf(v: unknown): SetupArea | null {
  if (!object(v) || !name(v.face) || !within(v.x, 0, 1) || !within(v.y, 0, 1) || !within(v.w, 0.02, 1) || !within(v.h, 0.02, 1) || v.x + v.w > 1.001 || v.y + v.h > 1.001) return null;
  if ((v.fill !== undefined && typeof v.fill !== 'boolean') || (v.zoom !== undefined && !within(v.zoom, 0.5, 3)) || (v.dx !== undefined && !within(v.dx, -1, 1)) || (v.dy !== undefined && !within(v.dy, -1, 1))) return null;
  return { x: round(v.x), y: round(v.y), w: round(v.w), h: round(v.h), face: v.face, ...(v.fill ? { fill: true } : {}), ...(v.zoom !== undefined ? { zoom: round(v.zoom) } : {}), ...(v.dx !== undefined ? { dx: round(v.dx) } : {}), ...(v.dy !== undefined ? { dy: round(v.dy) } : {}) };
}
function screenOf(v: unknown): SetupScreen | null {
  if (!object(v) || !name(v.face)) return null; if (v.areas === undefined) return { face: v.face };
  if (!Array.isArray(v.areas) || v.areas.length < 1 || v.areas.length > MAX_AREAS) return null;
  const areas = v.areas.map(areaOf); return areas.every((a) => a !== null) ? { face: v.face, areas } : null;
}
/** Only what belongs to a setup, or null when any of it is out of form. */
export function checkSetup(v: unknown): CockpitSetup | null {
  if (!object(v) || !Array.isArray(v.screens) || v.screens.length < 1 || v.screens.length > MAX_SCREENS) return null;
  const screens = v.screens.map(screenOf); if (!screens.every((s, i) => s !== null || (v.screens as unknown[])[i] === null) || screens.every((s) => s === null)) return null;
  const out: CockpitSetup = { screens };
  if (v.look !== undefined) { if (!name(v.look)) return null; out.look = v.look; }
  if (v.colors !== undefined) {
    if (!object(v.colors)) return null; const { scheme, own } = v.colors; out.colors = {};
    if (scheme !== undefined) { if (!name(scheme)) return null; out.colors.scheme = scheme; }
    if (own !== undefined) {
      if (!object(own)) return null; const list = Object.entries(own); if (list.length > MAX_OWN || !list.every(([role, color]) => name(role) && typeof color === 'string' && HEX.test(color))) return null;
      out.colors.own = Object.fromEntries(list) as Record<string, string>;
    }
  }
  if (v.bearings !== undefined) { if (!Array.isArray(v.bearings) || v.bearings.length > MAX_BEARINGS || !v.bearings.every(name)) return null; out.bearings = [...v.bearings]; }
  return out;
}

/** The value of `setup=`; it needs no further escaping. */
export function encodeSetup(setup: CockpitSetup): string {
  const clean = checkSetup(setup); if (!clean) throw new Error('not a cockpit setup'); // i18n-exempt: for developers
  return btoa(JSON.stringify(clean)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** Null for anything that is not a setup. */
export function decodeSetup(text: string): CockpitSetup | null {
  if (!text || text.length > MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try { return checkSetup(JSON.parse(atob(text.replace(/-/g, '+').replace(/_/g, '/')))); } catch { return null; }
}
