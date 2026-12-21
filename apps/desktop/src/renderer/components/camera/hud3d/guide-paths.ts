import { isMarker, type MapGuide } from '../../../../shared/guide-types';
import { bearingDeg, haversineMeters } from '../../../utils/osd/live-telemetry';
import type { WorldPath, WorldPathPoint } from './world-paths';
import { DEFAULT_GLIDE_PATH_DEG, glidePathPoint, runwayEnds, type ApproachContext } from './guide-nav';

/** Avionics magenta: the active navigation source. */
export const ACTIVE_NAV_COLOR = '#ff4dff';
/** Glide path boxes: every this many metres out to this distance, this size. */
const GP_BOX_STEP_M = 300;
const GP_BOX_MAX_M = 3_000;
/** Glide path boxes stop at this height above the threshold; steep drone paths get there early. */
const GP_BOX_MAX_H_M = 300;

/** Guides further than this from the vehicle (nearest vertex) are not drawn. */
export const MAX_GUIDE_DIST_M = 15_000;
/** Cap on guides drawn at once, nearest first. */
export const MAX_OVERLAY_GUIDES = 12;
/** Default strip width: a paved light-aircraft runway; drone fields pick a narrower one. */
export const RUNWAY_WIDTH_M = 25;
export const RUNWAY_WIDTH_OPTIONS = [5, 10, 20, 25, 30] as const;
/** Boxes drawn at once, nearest ahead first, fading further out. */
const GP_BOX_MAX_SHOWN = 6;
/** Glide path boxes only show within this angle of the approach course: from abeam they flatten into bars. */
const GP_BOX_VIEW_DEG = 35;
/** Extended centreline beyond each runway end, the approach aid. */
export const RUNWAY_EXTENSION_M = 1_000;
/** Dash and gap length of the extended centreline. */
const CENTERLINE_DASH_M = 50;
/** Cross ticks on the extended centreline, every this many metres from the threshold. */
const CENTERLINE_TICK_M = 500;
const CENTERLINE_TICK_HALF_M = 20;

const EARTH_R = 6_371_000;

function offset(lat: number, lon: number, bearing: number, distM: number): WorldPathPoint {
  const b = (bearing * Math.PI) / 180;
  const dLat = (distM * Math.cos(b)) / EARTH_R;
  const dLon = (distM * Math.sin(b)) / (EARTH_R * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + (dLat * 180) / Math.PI, lon: lon + (dLon * 180) / Math.PI };
}

/** Dashed extended centreline out of a runway end, with a cross tick every 500 m. */
function centerline(id: string, from: WorldPathPoint, bearing: number, color: string, bold = false): WorldPath[] {
  const out: WorldPath[] = [];
  for (let d = CENTERLINE_DASH_M, i = 0; d < RUNWAY_EXTENSION_M; d += 2 * CENTERLINE_DASH_M, i++) {
    const end = Math.min(RUNWAY_EXTENSION_M, d + CENTERLINE_DASH_M);
    out.push({ id: `${id}:d${i}`, kind: 'line', color, bold, points: [offset(from.lat, from.lon, bearing, d), offset(from.lat, from.lon, bearing, end)] });
  }
  for (let d = CENTERLINE_TICK_M, i = 0; d <= RUNWAY_EXTENSION_M; d += CENTERLINE_TICK_M, i++) {
    const c = offset(from.lat, from.lon, bearing, d);
    out.push({
      id: `${id}:t${i}`,
      kind: 'line',
      color,
      bold,
      points: [offset(c.lat, c.lon, bearing - 90, CENTERLINE_TICK_HALF_M), offset(c.lat, c.lon, bearing + 90, CENTERLINE_TICK_HALF_M)],
    });
  }
  return out;
}

/** Boxes along the glide path into the landing threshold, heights from the threshold's ground. */
function glidePathBoxes(g: MapGuide, ctx: ApproachContext, from: { lat: number; lon: number }): WorldPath[] {
  const out = ctx.profile === 'vertical' ? [] : glideBoxes(g, ctx.hoverM, from);
  if (ctx.profile !== 'glide') out.push(...descentColumn(g, ctx.hoverM));
  return out;
}

/** Squares stacked over the landing spot from the hover point down, plus the column line. */
function descentColumn(g: MapGuide, hoverM: number): WorldPath[] {
  const ends = runwayEnds(g);
  const c = ends.threshold;
  const base = { lat: c.lat, lon: c.lng };
  const half = Math.max(5, (g.runwayWidthM ?? RUNWAY_WIDTH_M) / 2);
  const out: WorldPath[] = [{ id: `guide:${g.id}:vcol`, kind: 'line', color: ACTIVE_NAV_COLOR, bold: true, base, points: [{ lat: c.lat, lon: c.lng, aglM: 0.5 }, { lat: c.lat, lon: c.lng, aglM: hoverM }] }];
  const levels = 5;
  for (let i = 0; i <= levels; i++) {
    const h = Math.max(0.5, (hoverM * i) / levels);
    const corners = [45, 135, 225, 315].map((b) => ({ ...offset(c.lat, c.lng, ends.courseDeg + b, half * Math.SQRT2), aglM: h }));
    out.push({ id: `guide:${g.id}:vsq${i}`, kind: 'line', color: ACTIVE_NAV_COLOR, bold: true, base, points: [...corners, corners[0]!] });
  }
  return out;
}

function glideBoxes(g: MapGuide, hoverM: number, from: { lat: number; lon: number }): WorldPath[] {
  const ends = runwayEnds(g);
  const tan = Math.tan(((g.glidePathDeg ?? DEFAULT_GLIDE_PATH_DEG) * Math.PI) / 180);
  const base = { lat: ends.threshold.lat, lon: ends.threshold.lng };
  const out: WorldPath[] = [];
  const boxW = Math.max(20, (g.runwayWidthM ?? RUNWAY_WIDTH_M) * 2.5);
  const boxH = boxW * 0.6;
  const outbound = (ends.courseDeg + 180) % 360;
  const brg = bearingDeg(ends.threshold.lat, ends.threshold.lng, from.lat, from.lon);
  const off = Math.abs(((brg - outbound + 540) % 360) - 180);
  if (off > GP_BOX_VIEW_DEG) return out;
  // Along-course distance of the vehicle from the threshold: boxes are shown ahead of it only.
  const along = haversineMeters(ends.threshold.lat, ends.threshold.lng, from.lat, from.lon) * Math.cos((off * Math.PI) / 180);
  const step = Math.min(GP_BOX_STEP_M, GP_BOX_MAX_H_M / tan / 6);
  const ahead: number[] = [];
  for (let d = step; d <= GP_BOX_MAX_M && d * tan <= GP_BOX_MAX_H_M; d += step) if (d < along) ahead.push(d);
  const shown = ahead.slice(-GP_BOX_MAX_SHOWN).reverse();
  shown.forEach((d, i) => {
    const c = glidePathPoint(ends, d);
    const h = hoverM + d * tan;
    const l = offset(c.lat, c.lng, ends.courseDeg - 90, boxW / 2);
    const rt = offset(c.lat, c.lng, ends.courseDeg + 90, boxW / 2);
    const lo = Math.max(1, h - boxH / 2);
    const hi = h + boxH / 2;
    out.push({
      id: `guide:${g.id}:gp${Math.round(d)}`,
      kind: 'line',
      color: ACTIVE_NAV_COLOR,
      bold: true,
      opacity: 1 - i * 0.13,
      base,
      points: [
        { ...l, aglM: lo },
        { ...l, aglM: hi },
        { ...rt, aglM: hi },
        { ...rt, aglM: lo },
        { ...l, aglM: lo },
      ],
    });
  });
  return out;
}

function nearestM(g: MapGuide, lat: number, lon: number): number {
  let best = Infinity;
  for (const p of g.polygon) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    best = Math.min(best, haversineMeters(lat, lon, p.lat, p.lng));
  }
  return best;
}

/** Turns visible line and area guides near the vehicle into ground-draped world paths; `showAll` false keeps only those pinned with Show in Vision. */
export function guideWorldPaths(guides: MapGuide[], lat: number, lon: number, showAll = true, approach?: (g: MapGuide) => ApproachContext): WorldPath[] {
  const near: Array<{ g: MapGuide; d: number }> = [];
  for (const g of guides) {
    if (!g.visible || isMarker(g)) continue;
    if (!showAll && !g.showInVision && !g.activeGuide) continue;
    const kind = g.kind ?? 'polygon';
    if (kind === 'points') continue;
    if (g.polygon.length < (kind === 'line' ? 2 : 3)) continue;
    const d = nearestM(g, lat, lon);
    if (d > MAX_GUIDE_DIST_M) continue;
    near.push({ g, d });
  }
  near.sort((a, b) => a.d - b.d);

  const out: WorldPath[] = [];
  const active = near.find((n) => n.g.activeGuide);
  const shown = near.slice(0, MAX_OVERLAY_GUIDES);
  if (active && !shown.includes(active)) shown.push(active);
  for (const { g: raw } of shown) {
    const g = raw.activeGuide ? { ...raw, color: ACTIVE_NAV_COLOR } : raw;
    const pts: WorldPathPoint[] = g.polygon
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({ lat: p.lat, lon: p.lng }));
    const kind = g.kind ?? 'polygon';
    if (kind === 'line' && g.role === 'takeoff') {
      out.push({ id: `guide:${g.id}`, kind: 'ribbon', color: g.color, widthM: g.runwayWidthM ?? RUNWAY_WIDTH_M, opacity: g.activeGuide ? 0.5 : 0.35, bold: true, points: pts });
      const a = pts[0]!;
      const a2 = pts[1]!;
      const z = pts[pts.length - 1]!;
      const z2 = pts[pts.length - 2]!;
      if (g.activeGuide) out.push(...glidePathBoxes(g, approach?.(g) ?? { profile: 'glide', hoverM: 0 }, { lat, lon }));
      if (!g.hideCenterline) {
        out.push(...centerline(`guide:${g.id}:ext-a`, a, bearingDeg(a2.lat, a2.lon, a.lat, a.lon), g.color));
        out.push(...centerline(`guide:${g.id}:ext-z`, z, bearingDeg(z2.lat, z2.lon, z.lat, z.lon), g.color));
      }
    } else if (kind === 'line') {
      out.push({ id: `guide:${g.id}`, kind: 'line', color: g.color, points: pts });
    } else {
      out.push({ id: `guide:${g.id}`, kind: 'ribbon', color: g.color, widthM: 3, opacity: 0.3, points: [...pts, pts[0]!] });
    }
  }
  return out;
}
