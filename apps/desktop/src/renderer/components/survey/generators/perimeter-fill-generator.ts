/**
 * Perimeter + Fill Generator — N edge passes around the polygon boundary,
 * then a standard grid pass to cover the interior.
 *
 * Standard professional lawn-care pattern: 1-2 perimeter passes leave a clean
 * cut edge, then the inside is mowed in straight rows. The perimeter rings
 * also handle the corners that a pure grid pattern would miss.
 *
 * Implementation: offset the input polygon inward by `perimeterPasses ×
 * lineSpacing` to find the inner region that grid should fill, run the
 * existing grid generator on that smaller polygon, then prepend the perimeter
 * rings to its waypoint list.
 */
import type { LatLng, SurveyConfig, SurveyResult } from '../survey-types';
import {
  latLngToLocal,
  localToLatLng,
  polygonCentroid,
} from '../geo-math';
import { cleanRings, connectInside, distanceToRing, pointInRing, walkInward, type Pt } from '../polygon-inset';
import { computeSurveyStats, getEffectiveFootprint, getEffectiveSpacing } from '../survey-stats';
import { generateGrid } from './grid-generator';

function emptyStats(config: SurveyConfig) {
  return {
    gsd: 0, flightDistance: 0, flightTime: 0, photoCount: 0,
    lineCount: 0, areaCovered: 0, footprintWidth: 0, footprintHeight: 0,
    lineSpacing: 0, photoSpacing: 0,
  };
}

/** A straight way to the next row or piece may cut across the outside of a narrow or bent area; go around inside instead. */
function joinInside(waypoints: LatLng[], origin: LatLng, localPoly: Pt[]): LatLng[] {
  const rings = cleanRings(localPoly);
  if (rings.length !== 1) return waypoints;
  const area = rings[0]!;
  const inArea = (p: Pt): boolean => pointInRing(p, area) || distanceToRing(p, area) < 0.01;
  const out: LatLng[] = [];
  let prev: Pt | null = null;
  for (const w of waypoints) {
    const p = latLngToLocal(origin, w);
    if (prev && inArea(prev) && inArea(p)) out.push(...connectInside(prev, p, area).map((q) => localToLatLng(origin, q.x, q.y)));
    out.push(w);
    prev = p;
  }
  return out;
}

export function generatePerimeterFill(config: SurveyConfig): SurveyResult {
  const { polygon, camera, altitude, frontOverlap, sideOverlap } = config;
  const passes = Math.max(1, Math.min(5, config.perimeterPasses ?? 2));

  if (polygon.length < 3) {
    return { waypoints: [], photoPositions: [], footprints: [], stats: emptyStats(config) };
  }

  const origin = polygonCentroid(polygon);
  const localPoly = polygon.map((v) => latLngToLocal(origin, v));

  const { width: footprintW, height: footprintH } = getEffectiveFootprint(camera, altitude);
  const { lineSpacing } = getEffectiveSpacing(
    camera, footprintW, footprintH, frontOverlap, sideOverlap,
  );
  if (lineSpacing <= 0) {
    return { waypoints: [], photoPositions: [], footprints: [], stats: emptyStats(config) };
  }

  // Laps along the boundary first; what they leave in the middle is filled with a grid.
  const walk = walkInward(localPoly, lineSpacing, passes);
  if (walk.path.length === 0) return generateGrid(config);
  const perimeterWaypoints: LatLng[] = walk.path.map((p) => localToLatLng(origin, p.x, p.y));
  const interior = walk.rest.map((ring) => generateGrid({
    ...config, polygon: ring.map((p) => localToLatLng(origin, p.x, p.y)), pattern: 'grid',
  }));

  // Concatenate the two phases' waypoints. Photo positions and footprints only
  // come from the interior grid (perimeter passes don't snap photos in this
  // simplified model — the use case is mowing, not photogrammetry).
  const waypoints = joinInside([...perimeterWaypoints, ...interior.flatMap((r) => r.waypoints)], origin, localPoly);
  const photoPositions: LatLng[] = interior.flatMap((r) => r.photoPositions);
  const footprints: LatLng[][] = interior.flatMap((r) => r.footprints);

  const lineCount = walk.rings + interior.reduce((n, r) => n + r.stats.lineCount, 0);
  const stats = computeSurveyStats(config, waypoints, photoPositions, lineCount);

  return { waypoints, photoPositions, footprints, stats };
}
