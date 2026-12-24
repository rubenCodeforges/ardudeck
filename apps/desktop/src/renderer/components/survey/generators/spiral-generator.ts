/**
 * Spiral Pattern Generator — polygon-aware concentric offsets.
 *
 * Unlike the circular generator (which emits actual circles regardless of the
 * polygon shape), spiral generates successive *offsets* of the polygon itself.
 * Each ring is a one-line mowing pass that hugs the polygon's outline at a
 * constant distance from the previous ring. Result fits trapezoidal /
 * irregular yards much better than concentric circles.
 *
 * Two modes:
 *  - inward: start at the outermost ring (polygon boundary), spiral toward
 *    the center. Each ring is one line spacing inside the previous.
 *  - outward: emit rings inner-to-outer for surveys that want to start at the
 *    center and finish on the perimeter (rare in mowing but useful for
 *    inspection patterns).
 *
 * Laps are joined by a short link that never leaves the area. When a narrow waist splits
 * the area, each part is finished before the next one starts.
 */
import type { LatLng, SurveyConfig, SurveyResult } from '../survey-types';
import {
  latLngToLocal,
  localToLatLng,
  polygonCentroid,
  distance2D,
} from '../geo-math';
import { walkInward } from '../polygon-inset';
import { computeSurveyStats, getEffectiveFootprint, getEffectiveSpacing } from '../survey-stats';

function emptyStats(config: SurveyConfig) {
  return {
    gsd: 0, flightDistance: 0, flightTime: 0, photoCount: 0,
    lineCount: 0, areaCovered: 0, footprintWidth: 0, footprintHeight: 0,
    lineSpacing: 0, photoSpacing: 0,
  };
}

export function generateSpiral(config: SurveyConfig): SurveyResult {
  const { polygon, camera, altitude, frontOverlap, sideOverlap } = config;
  const direction = config.spiralDirection ?? 'inward';

  if (polygon.length < 3) {
    return { waypoints: [], photoPositions: [], footprints: [], stats: emptyStats(config) };
  }

  const origin = polygonCentroid(polygon);
  const localPoly = polygon.map((v) => latLngToLocal(origin, v));

  // Spacing math reuses the same helpers as the grid generator so manual /
  // camera mode behave consistently. lineSpacing drives the ring step.
  const { width: footprintW, height: footprintH } = getEffectiveFootprint(camera, altitude);
  const { lineSpacing, photoSpacing } = getEffectiveSpacing(
    camera, footprintW, footprintH, frontOverlap, sideOverlap,
  );

  if (lineSpacing <= 0) {
    return { waypoints: [], photoPositions: [], footprints: [], stats: emptyStats(config) };
  }

  const walk = walkInward(localPoly, lineSpacing);
  if (walk.path.length === 0) {
    return { waypoints: [], photoPositions: [], footprints: [], stats: emptyStats(config) };
  }
  const waypointsLocal = direction === 'inward' ? walk.path : [...walk.path].reverse();

  // Convert back to lat/lng.
  const waypoints: LatLng[] = waypointsLocal.map((p) => localToLatLng(origin, p.x, p.y));

  // Photo positions / footprints — camera mode only (mower skips both since
  // they're meaningless without optics).
  const isManual = !!(camera.manualCorridorWidth && camera.manualCorridorWidth > 0);
  const photoLocal: { x: number; y: number }[] = [];
  if (!isManual && photoSpacing > 0) {
    // Sample evenly along the path at photoSpacing intervals.
    let accum = 0;
    for (let i = 1; i < waypointsLocal.length; i++) {
      const a = waypointsLocal[i - 1]!;
      const b = waypointsLocal[i]!;
      const segLen = distance2D(a, b);
      if (segLen <= 0) continue;
      const dx = (b.x - a.x) / segLen;
      const dy = (b.y - a.y) / segLen;
      let walked = 0;
      // First photo placement: respect remaining accumulator from previous segment.
      let nextTrigger = photoSpacing - accum;
      while (nextTrigger <= segLen) {
        photoLocal.push({ x: a.x + dx * nextTrigger, y: a.y + dy * nextTrigger });
        walked = nextTrigger;
        nextTrigger += photoSpacing;
      }
      accum = segLen - walked;
    }
  }
  const photoPositions: LatLng[] = photoLocal.map((p) => localToLatLng(origin, p.x, p.y));

  // Footprint rectangles around each photo (axis-aligned in local frame — we
  // don't know the camera yaw for a spiral path, so picking world-aligned is
  // a sensible default that downstream renderers can rotate if desired).
  const halfW = footprintW / 2;
  const halfH = footprintH / 2;
  const footprints: LatLng[][] = isManual
    ? []
    : photoLocal.map((p) => [
        localToLatLng(origin, p.x - halfW, p.y - halfH),
        localToLatLng(origin, p.x + halfW, p.y - halfH),
        localToLatLng(origin, p.x + halfW, p.y + halfH),
        localToLatLng(origin, p.x - halfW, p.y + halfH),
      ]);

  const stats = computeSurveyStats(config, waypoints, photoPositions, walk.rings);

  return { waypoints, photoPositions, footprints, stats };
}
