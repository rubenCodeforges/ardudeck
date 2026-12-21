import type { ApproachProfile, GuideLatLng, MapGuide } from '../../../../shared/guide-types';
import type { ArduPilotVehicleClass } from '../../../../shared/telemetry-types';
import { computeGeomagneticField } from '../../../utils/wmm';

/** QuadPlane hover point above the landing spot when Q_RTL_ALT is unknown, metres. */
export const DEFAULT_HOVER_M = 30;
/** Inside this ground distance of the landing spot a vertical approach shows the hover cue. */
export const VERTICAL_CUE_M = 150;

export interface ApproachContext {
  profile: ApproachProfile;
  /** Height above the landing spot where the glide path ends (0 for a plane). */
  hoverM: number;
}

export function autoProfile(cls: ArduPilotVehicleClass | undefined): ApproachProfile {
  if (cls === 'vtol') return 'vtol';
  if (cls === 'copter') return 'vertical';
  return 'glide';
}

export function approachContext(g: Pick<MapGuide, 'approachProfile'>, cls: ArduPilotVehicleClass | undefined, qRtlAltM?: number): ApproachContext {
  const profile = g.approachProfile ?? autoProfile(cls);
  const hover = qRtlAltM != null && Number.isFinite(qRtlAltM) && qRtlAltM > 0 ? qRtlAltM : DEFAULT_HOVER_M;
  return { profile, hoverM: profile === 'glide' ? 0 : hover };
}

/** Default glide path for a runway guide, degrees. */
export const DEFAULT_GLIDE_PATH_DEG = 3;
export const GLIDE_PATH_OPTIONS = [3, 6, 10, 15] as const;
/** Localizer and glide path full-scale deflection (two dots), degrees, as on an ILS. */
export const LOC_FULL_SCALE_DEG = 2.5;
export const GP_FULL_SCALE_DEG = 0.7;
/** A line guide's cross-track needle hits full scale at this many metres. */
export const XTK_FULL_SCALE_M = 50;
/** Area edge: amber within this, red when closer than the crossing band. */
export const AREA_CAUTION_M = 50;
export const AREA_CROSSING_M = 5;

const R = 6_371_000;
const RAD = Math.PI / 180;

interface Xy {
  x: number;
  y: number;
}

/** East/north metres of `p` from `o`; good to well under 1 % over tens of km. */
function toXy(o: { lat: number; lon: number }, p: GuideLatLng): Xy {
  return { x: (p.lng - o.lon) * RAD * R * Math.cos(o.lat * RAD), y: (p.lat - o.lat) * RAD * R };
}

function bearingOf(v: Xy): number {
  return (Math.atan2(v.x, v.y) / RAD + 360) % 360;
}

function wrap180(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

export function isRunway(g: Pick<MapGuide, 'kind' | 'role' | 'polygon'>): boolean {
  return g.kind === 'line' && g.role === 'takeoff' && g.polygon.length >= 2;
}

/** Runway number for a heading: 1..36, 0 degrees reads 36. */
export function runwayNumber(headingDeg: number): number {
  const n = Math.round((((headingDeg % 360) + 360) % 360) / 10);
  return n === 0 ? 36 : n;
}

export interface RunwayEnds {
  threshold: GuideLatLng;
  far: GuideLatLng;
  /** Landing course, true degrees, threshold toward the far end. */
  courseDeg: number;
  /** Magnetic course rounded, as runways are numbered. */
  number: number;
  /** Published designator when known, else the magnetic number: "09", "27L". */
  designator: string;
  lengthM: number;
}

/** East-positive magnetic declination at a point, WMM. */
export function declinationDeg(lat: number, lon: number, date = new Date()): number {
  try {
    const d = computeGeomagneticField(lat, lon, date).declinationDeg;
    return Number.isFinite(d) ? d : 0;
  } catch {
    return 0;
  }
}

/** Landing threshold is the first point unless the guide lands the other way. */
export function runwayEnds(g: Pick<MapGuide, 'polygon' | 'landingReverse' | 'runwayIdents'>, declDeg?: number): RunwayEnds {
  const a = g.polygon[0]!;
  const z = g.polygon[g.polygon.length - 1]!;
  const [threshold, far] = g.landingReverse ? [z, a] : [a, z];
  const v = toXy({ lat: threshold.lat, lon: threshold.lng }, far);
  const courseDeg = bearingOf(v);
  const number = runwayNumber(courseDeg - (declDeg ?? declinationDeg(threshold.lat, threshold.lng)));
  const published = g.runwayIdents?.[g.landingReverse ? 1 : 0];
  return { threshold, far, courseDeg, number, designator: published || String(number).padStart(2, '0'), lengthM: Math.hypot(v.x, v.y) };
}

export interface ApproachNav {
  designator: string;
  /** Ground distance to the threshold, metres. */
  distM: number;
  /** Positive: the vehicle is right of the extended centreline (fly left). */
  locDevDeg: number;
  /** Positive: above the glide path (fly down). */
  gpDevDeg: number;
  /** Height above (+) or below (-) the glide path at this distance, metres. */
  heightDevM: number;
  glidePathDeg: number;
  /** On the approach side of the threshold, within 35 degrees of the centreline. */
  onApproach: boolean;
  /** Height above the landing spot, metres. */
  heightAboveM: number;
  /** Landing spot offset from the vehicle: forward / right of its heading, metres. */
  spotFwdM: number;
  spotRightM: number;
  bearingToSpotDeg: number;
}

export function approachNav(
  g: Pick<MapGuide, 'polygon' | 'landingReverse' | 'glidePathDeg' | 'runwayIdents'>,
  veh: { lat: number; lon: number; altMsl: number; headingDeg?: number },
  thresholdMsl: number,
  hoverM = 0,
): ApproachNav {
  const ends = runwayEnds(g);
  const glidePathDeg = g.glidePathDeg ?? DEFAULT_GLIDE_PATH_DEG;
  const v = toXy({ lat: ends.threshold.lat, lon: ends.threshold.lng }, { lat: veh.lat, lng: veh.lon });
  const distM = Math.hypot(v.x, v.y);
  // The approach comes in along the reciprocal of the landing course.
  const fromThr = bearingOf(v);
  const off = wrap180(fromThr - (ends.courseDeg + 180));
  // Seen from the threshold looking out the approach, a positive offset is to the vehicle's left when landing.
  const locDevDeg = -off;
  const heightAbove = veh.altMsl - thresholdMsl;
  // The glide path ends hoverM above the spot (QuadPlane transition point), at the ground for a plane.
  const elevDeg = distM > 1 ? Math.atan2(heightAbove - hoverM, distM) / RAD : 90;
  const gpHeight = hoverM + distM * Math.tan(glidePathDeg * RAD);
  const toSpot = bearingOf({ x: -v.x, y: -v.y });
  const rel = (toSpot - (veh.headingDeg ?? 0)) * RAD;
  return {
    designator: ends.designator,
    distM,
    locDevDeg,
    gpDevDeg: elevDeg - glidePathDeg,
    heightDevM: heightAbove - gpHeight,
    glidePathDeg,
    onApproach: Math.abs(off) <= 35,
    heightAboveM: heightAbove,
    spotFwdM: distM * Math.cos(rel),
    spotRightM: distM * Math.sin(rel),
    bearingToSpotDeg: toSpot,
  };
}

export interface LineNav {
  /** Signed cross-track, metres: positive = right of the line's direction. */
  xtkM: number;
  /** Along the line from the nearest point to its last point, metres. */
  toGoM: number;
  /** Bearing from the vehicle to the line's last point, true degrees. */
  bearingToEndDeg: number;
  /** Direction of the line at the nearest segment, true degrees. */
  trackDeg: number;
}

export function lineNav(g: Pick<MapGuide, 'polygon'>, veh: { lat: number; lon: number }): LineNav {
  const o = { lat: veh.lat, lon: veh.lon };
  const pts = g.polygon.map((p) => toXy(o, p));
  let best = { d: Infinity, seg: 0, t: 0, xtk: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, (-a.x * dx - a.y * dy) / len2));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const d = Math.hypot(px, py);
    if (d < best.d) {
      // Vehicle is at the origin: cross product of the segment and segment->vehicle.
      const cross = dx * (0 - a.y) - dy * (0 - a.x);
      best = { d, seg: i, t, xtk: cross > 0 ? -d : d };
    }
  }
  let toGo = 0;
  const s = pts[best.seg]!;
  const e = pts[best.seg + 1]!;
  toGo += Math.hypot(e.x - s.x, e.y - s.y) * (1 - best.t);
  for (let i = best.seg + 1; i < pts.length - 1; i++) toGo += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
  const end = pts[pts.length - 1]!;
  return { xtkM: best.xtk, toGoM: toGo, bearingToEndDeg: bearingOf(end), trackDeg: bearingOf({ x: e.x - s.x, y: e.y - s.y }) };
}

export interface AreaNav {
  inside: boolean;
  /** Distance to the nearest edge, metres. */
  edgeM: number;
  /** Bearing from the vehicle to the nearest edge point, true degrees. */
  edgeBearingDeg: number;
}

export function areaNav(g: Pick<MapGuide, 'polygon'>, veh: { lat: number; lon: number }): AreaNav {
  const pts = g.polygon.map((p) => toXy({ lat: veh.lat, lon: veh.lon }, p));
  let inside = false;
  let best = { d: Infinity, x: 0, y: 0 };
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!;
    const b = pts[i]!;
    if (a.y > 0 !== b.y > 0 && 0 < ((b.x - a.x) * (0 - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, (-a.x * dx - a.y * dy) / (dx * dx + dy * dy || 1)));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const d = Math.hypot(px, py);
    if (d < best.d) best = { d, x: px, y: py };
  }
  return { inside, edgeM: best.d, edgeBearingDeg: bearingOf({ x: best.x, y: best.y }) };
}

export type AreaLevel = 'normal' | 'caution' | 'warning';

/** No-fly: inside is a warning. Any area: crossing the edge is a warning, close to it a caution. */
export function areaLevel(nav: AreaNav, nofly: boolean): AreaLevel {
  if (nav.edgeM < AREA_CROSSING_M || (nofly && nav.inside)) return 'warning';
  if (nav.edgeM < AREA_CAUTION_M) return 'caution';
  return 'normal';
}

export function glidePathPoint(ends: RunwayEnds, distM: number): GuideLatLng {
  const b = (ends.courseDeg + 180) * RAD;
  const lat = ends.threshold.lat + ((distM * Math.cos(b)) / R) / RAD;
  const lng = ends.threshold.lng + ((distM * Math.sin(b)) / (R * Math.cos(ends.threshold.lat * RAD))) / RAD;
  return { lat, lng };
}
