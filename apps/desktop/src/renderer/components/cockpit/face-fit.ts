import type { Area } from './areas';
import { mounted, type Mounted } from './display-modules';
import { areasOf, drawFace, drawPicture, spotOf, type FaceId, type Fitted } from './faces';
import { isDial } from './dials';
import { flightAt } from './flight';

const cache = new Map<string, number>();
/** Size in pixels of the smallest text a layout draws on a screen. Found by drawing it on a canvas that only listens. */
export function smallestText(face: FaceId, w: number, h: number, round: boolean, fitted?: Fitted): number {
  const key = fitted ? JSON.stringify(fitted) : `${face} ${w} ${h} ${round}`; const known = cache.get(key); if (known) return known;
  let min = Infinity; const own: Record<string | symbol, unknown> = {}; const nothing = () => ({ addColorStop: () => undefined });
  const c = new Proxy(own, { get: (o, k) => (k === 'fillText' ? () => { const px = /([\d.]+)px/.exec(String(o.font))?.[1]; if (px) min = Math.min(min, Number(px)); } : k in o ? o[k] : nothing), set: (o, k, v) => { o[k] = v; return true; } });
  if (fitted) drawPicture(c as unknown as CanvasRenderingContext2D, { face, fitted }, w, h, flightAt(17), round); else drawFace(c as unknown as CanvasRenderingContext2D, face, w, h, flightAt(17), round);
  if (isDial(face)) min *= Math.min(w, h) / 240;
  cache.set(key, min); return min;
}
/** Below 8 px letters lose their shape. Under 9 px, or 0.9 mm on the glass, the camera has to be close. */
const TINY_PX = 8; const SMALL_PX = 9; const SMALL_MM = 0.9;
export type Surface = Pick<Mounted, 'w' | 'h' | 'mmW' | 'round'> & { /** Enlargement on top; `w` and `h` are before it. */ zoom?: number; cut?: boolean; fitted?: Fitted };
/** Never a reason to refuse an instrument; ArduDeck's own suggestions leave out the tiny ones. */
export interface Fit { level: 'ok' | 'small' | 'tiny'; px: number; mm: number }
/** One area of a mounted display. */
export const surfaceOf = (on: Mounted, a?: Area): Surface => { if (!a) return on; const p = spotOf(a, on.w, on.h, on.round); if (p.fitted) return { w: p.w, h: p.h, mmW: (on.mmW * p.w) / on.w, round: false, cut: p.cut, fitted: p.fitted }; return { w: Math.round(p.w / p.zoom), h: Math.round(p.h / p.zoom), mmW: (on.mmW * p.w) / on.w, round: false, zoom: p.zoom, cut: p.cut }; };
/** The whole display for one instrument, or the part of it that instrument gets. */
export const wholeFor = (face: FaceId, on: Mounted): Surface => surfaceOf(on, areasOf({ face }, on.w, on.h, on.round)?.[0]);
export function fitOf(face: FaceId, on: Surface): Fit {
  const own = smallestText(face, on.w, on.h, on.round, on.fitted); const px = own * (on.zoom ?? 1); const mm = (own * on.mmW) / on.w;
  return { level: px < TINY_PX - 0.01 ? 'tiny' : px < SMALL_PX - 0.01 || mm < SMALL_MM - 0.005 ? 'small' : 'ok', px, mm };
}
export const fits = (face: FaceId, s: { type: string; rot?: number }): boolean => fitOf(face, wholeFor(face, mounted(s))).level !== 'tiny';
/** The smallest text of a display, over all its areas. */
export function smallestOf(s: { face: FaceId; areas?: Area[] }, on: Mounted): Fit | undefined {
  return (s.areas ? s.areas.map((a) => fitOf(a.face, surfaceOf(on, a))) : [fitOf(s.face, wholeFor(s.face, on))]).sort((a, b) => a.mm - b.mm)[0];
}
