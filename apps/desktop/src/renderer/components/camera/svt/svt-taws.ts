/**
 * Forward-looking terrain alerting for the synthetic vision view, in the
 * spirit of TAWS: project the current velocity ahead and compare the flight
 * path with the DEM, so a climb that cannot clear a ridge or a descent into
 * rising ground is called out before the clearance under the aircraft says so.
 */
import { lonLatToLocal, metersPerDegLon, sampleElevation, type ElevationGrid } from './svt-terrain';

export type TerrainAlertLevel = 'none' | 'caution' | 'warning';

export interface TerrainAlert {
  level: TerrainAlertLevel;
  /** Seconds until the path first comes within the alert margin; NaN with no alert. */
  seconds: number;
}

/** Look-ahead window for the amber caution and the clearance it wants kept. */
export const TAWS_CAUTION_S = 30;
export const TAWS_CAUTION_M = 30;
/** Look-ahead window for the red warning and its margin above the surface. */
export const TAWS_WARNING_S = 15;
export const TAWS_WARNING_M = 5;
/** Below this ground speed the path is a hover or a vertical landing, not a closure on terrain. */
export const TAWS_MIN_GROUNDSPEED = 3;
/** Clearance the path must lose before it counts as closing on terrain: a fixed floor for
    DEM noise, and a share of the current height so a drone skimming flat land stays quiet. */
export const TAWS_MIN_CLOSURE_M = 8;
export const TAWS_CLOSURE_SHARE = 0.4;

const M_PER_DEG_LAT = 111_320;

/**
 * vN/vE: ground velocity north/east (m/s); vUp: climb rate (m/s).
 * Points that leave the loaded terrain patch are not judged: the DEM edge is
 * clamped, so beyond it the answer would be invented.
 */
export function assessTerrain(
  grid: ElevationGrid,
  lat: number,
  lon: number,
  eyeMsl: number,
  vN: number,
  vE: number,
  vUp: number,
): TerrainAlert {
  const none: TerrainAlert = { level: 'none', seconds: NaN };
  if (![lat, lon, eyeMsl, vN, vE, vUp].every(Number.isFinite)) return none;
  if (Math.hypot(vN, vE) < TAWS_MIN_GROUNDSPEED) return none;
  const here = eyeMsl - sampleElevation(grid, lat, lon);
  const minClosure = Math.max(TAWS_MIN_CLOSURE_M, TAWS_CLOSURE_SHARE * here);
  const mLon = metersPerDegLon(lat);
  let caution = NaN;
  for (let t = 1; t <= TAWS_CAUTION_S; t++) {
    const n = vN * t;
    const e = vE * t;
    const pLat = lat + n / M_PER_DEG_LAT;
    const pLon = lon + e / mLon;
    const local = lonLatToLocal(grid, pLat, pLon);
    if (Math.abs(local.x) > grid.halfSizeM || Math.abs(local.z) > grid.halfSizeM) break;
    const ground = sampleElevation(grid, pLat, pLon);
    const clearance = eyeMsl + vUp * t - ground;
    if (here - clearance < minClosure) continue;
    if (t <= TAWS_WARNING_S && clearance < TAWS_WARNING_M) return { level: 'warning', seconds: t };
    if (!Number.isFinite(caution) && clearance < TAWS_CAUTION_M) caution = t;
  }
  return Number.isFinite(caution) ? { level: 'caution', seconds: caution } : none;
}
