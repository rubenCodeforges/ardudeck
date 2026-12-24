/**
 * The fighter HUD's SVG projection geometry, extracted so both FighterHud and
 * the module host API (host.hud) share one source of truth. A `cameraOverlay`
 * module draws its own SVG in this same viewBox (with preserveAspectRatio
 * 'xMidYMid meet' and the `scale` group) so its symbology lines up with the
 * pitch ladder.
 */

export const HUD_VIEWBOX_W = 1600;
export const HUD_VIEWBOX_H = 900;
export const HUD_CENTER_X = HUD_VIEWBOX_W / 2;
export const HUD_CENTER_Y = HUD_VIEWBOX_H / 2;

const PITCH_HALF_SPAN = 18;
const PITCH_BAND = 250;
/** viewBox units per degree of pitch / azimuth. */
export const HUD_PX_PER_DEG = PITCH_BAND / PITCH_HALF_SPAN;

const RAD = Math.PI / 180;

/** Vertical FOV the world overlay renders with: the background camera's, widened
 *  when an object-contain video fills the width of a taller view. */
export function effectiveVfovDeg(vfovDeg: number, hfovDeg: number | undefined, aspect: number): number {
  if (hfovDeg == null || !(hfovDeg > 0) || !(aspect > 0)) return vfovDeg;
  return Math.max(vfovDeg, (2 * Math.atan(Math.tan((hfovDeg * RAD) / 2) / aspect)) / RAD);
}

/** Screen pixels per degree at the middle of a perspective view of this vertical FOV. */
export function conformalScreenPxPerDeg(viewW: number, viewH: number, vfovDeg: number, hfovDeg?: number): number | null {
  if (!(viewW > 0) || !(viewH > 0) || !(vfovDeg > 0) || vfovDeg >= 179) return null;
  const vfov = effectiveVfovDeg(vfovDeg, hfovDeg, viewW / viewH);
  return (viewH / 2 / Math.tan((vfov * RAD) / 2)) * RAD;
}

/** viewBox units per degree that make the HUD conformal with a perspective camera of
 *  this vertical FOV filling a viewW x viewH view (SVG fitted with xMidYMid meet). */
export function conformalPxPerDeg(viewW: number, viewH: number, vfovDeg: number, hfovDeg?: number): number | null {
  const screenPxPerDeg = conformalScreenPxPerDeg(viewW, viewH, vfovDeg, hfovDeg);
  if (screenPxPerDeg == null) return null;
  const screenPxPerUnit = Math.min(viewW / HUD_VIEWBOX_W, viewH / HUD_VIEWBOX_H);
  return screenPxPerDeg / screenPxPerUnit;
}

import type { HudProjection } from '@ardudeck/module-sdk';
import type { HudConfig } from './hud-config';
import { HUD_COLORS } from './hud-config';

/** Build the HUD projection (geometry + resolved style) from a HUD config. The
 *  single source of truth for both the live host.hud projection and the
 *  module-instrument renderer, so module symbology matches the built-in HUD. */
export function buildHudProjection(config: HudConfig, pxPerDeg: number = HUD_PX_PER_DEG): HudProjection {
  return {
    viewBoxW: HUD_VIEWBOX_W,
    viewBoxH: HUD_VIEWBOX_H,
    centerX: HUD_CENTER_X,
    centerY: HUD_CENTER_Y,
    pxPerDeg,
    scale: config.scale,
    color: HUD_COLORS[config.color],
    lineWeight: config.lineWeight,
  };
}
