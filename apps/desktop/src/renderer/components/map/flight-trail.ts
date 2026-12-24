/** Flight trail kept by time, shared by the 2D and 3D telemetry maps. */

/** Trail lengths offered in the Vehicle lines menu, in minutes. 0 keeps the whole flight. */
export const TRAIL_MINUTES = [1, 5, 15, 0] as const;
export const DEFAULT_TRAIL_MINUTES = 5;
/** Safety cap for the whole-flight setting. */
export const TRAIL_MAX_POINTS = 20000;
/** Hovering or loitering in place adds nothing until the vehicle has moved this far. */
export const TRAIL_MIN_STEP_M = 2;
export const TRAIL_MIN_INTERVAL_MS = 500;

export interface FlightTrail {
  /** [lat, lon] per point. */
  points: [number, number][];
  /** Time each point was added, ms. */
  times: number[];
}

export const EMPTY_TRAIL: FlightTrail = { points: [], times: [] };

function metresBetween(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad);
  const y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * 6371000;
}

/** Returns the same object when nothing changed, so a React setter skips the render. */
export function updateTrail(trail: FlightTrail, lat: number, lon: number, now: number, minutes: number): FlightTrail {
  let start = 0;
  if (minutes > 0) {
    const cutoff = now - minutes * 60000;
    while (start < trail.times.length && trail.times[start]! < cutoff) start++;
  }
  const last = trail.points[trail.points.length - 1];
  const add = !last || (now - trail.times[trail.times.length - 1]! >= TRAIL_MIN_INTERVAL_MS
    && metresBetween(last, [lat, lon]) >= TRAIL_MIN_STEP_M);
  if (!add && start === 0) return trail;
  const points = trail.points.slice(start);
  const times = trail.times.slice(start);
  if (add) {
    points.push([lat, lon]);
    times.push(now);
  }
  const over = points.length - TRAIL_MAX_POINTS;
  return over > 0 ? { points: points.slice(over), times: times.slice(over) } : { points, times };
}
