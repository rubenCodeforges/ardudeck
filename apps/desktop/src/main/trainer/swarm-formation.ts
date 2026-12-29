/** Places around the pilot, and where the formation points. Metres, north/east/up from the centre of the swarm. */
export const FOLLOW_SHAPES = ['line', 'vee', 'column', 'echelonRight', 'echelonLeft', 'diamond', 'box', 'ahead'] as const;
export type FollowShape = (typeof FOLLOW_SHAPES)[number];
export type Vec3 = [number, number, number];
export const SPACING_M: [number, number] = [4, 50];

export interface Pilot { pos: Vec3; vel: Vec3; yaw: number; at: number }

/** Never lower than this, also when the pilot lands: nobody is pushed into the ground. */
export const FLOOR_M = 3;
/** Neighbours fly at different heights, so two that swap sides pass over each other. */
const STAGGER_M = 1.5;
const STAGGER_STEPS = 4;
/** Slower than this a direction of flight means nothing. */
const HEADING_SPEED = 2;
const TURN_RATE = 0.8;
/** In front of the pilot: never closer than this, a little higher because the camera looks up.
 * Farther and higher the faster it goes: a racing quad gains on them, and passes underneath. */
const AHEAD_MIN_M = 8;
const AHEAD_UP_M = 1.5;
const AHEAD_LEAD_S = 1.2;
const AHEAD_UP_S = 0.4;
/** How fast a drone in front moves round to a new front. Slow enough to stay on the curve and not cut through the pilot. */
const SWING_SPEED = 9;

/** Forward and right of the pilot for the n-th follower, counted from 0, in units of the spacing. */
function place(shape: FollowShape, n: number): [number, number] {
  const row = Math.floor(n / 2) + 1;
  const side = n % 2 === 0 ? 1 : -1;
  switch (shape) {
    case 'vee': return [-row, side * row];
    case 'line': return [0, side * row];
    case 'column': return [-(n + 1), 0];
    case 'echelonRight': return [-(n + 1), n + 1];
    case 'echelonLeft': return [-(n + 1), -(n + 1)];
    case 'diamond': {
      const [f, r] = ([[-1, 1], [-1, -1], [-2, 0]] as const)[n % 3]!;
      return [f - 2 * Math.floor(n / 3), r];
    }
    // How far in front the first one is comes from ahead(): that does not shrink with the spacing.
    case 'ahead': {
      const wing = Math.ceil(n / 2);
      return [wing * 0.5, n === 0 ? 0 : (n % 2 === 0 ? -1 : 1) * wing];
    }
    // Two abreast with a gap in the middle, so nobody sits right behind the pilot.
    case 'box': return [-(row - 0.5) - 0.5, side * 0.5];
  }
}

/** The direction the n-th place points: where the pilot flies, or for `ahead` where it looks, turning no faster than the drone there can swing around. */
export function steer(heading: number, shape: FollowShape, spacing: number, n: number, pilot: Pilot, dt: number): number {
  const slow = Math.hypot(pilot.vel[0], pilot.vel[1]) < HEADING_SPEED;
  if (slow && shape !== 'ahead') return heading;
  const wanted = shape === 'ahead' ? pilot.yaw : Math.atan2(pilot.vel[1], pilot.vel[0]);
  const turn = Math.atan2(Math.sin(wanted - heading), Math.cos(wanted - heading));
  const rate = shape === 'ahead' ? Math.min(TURN_RATE, SWING_SPEED / Math.hypot(...ahead(spacing, n, pilot))) : TURN_RATE;
  return heading + Math.max(-rate * dt, Math.min(rate * dt, turn));
}

/** Forward and right in metres. */
function ahead(spacing: number, n: number, pilot: Pilot): [number, number] {
  const [f, r] = place('ahead', n);
  return [Math.max(AHEAD_MIN_M, spacing) + f * spacing + Math.hypot(pilot.vel[0], pilot.vel[1]) * AHEAD_LEAD_S, r * spacing];
}

export function target(shape: FollowShape, spacing: number, n: number, pilot: Pilot, heading: number): Vec3 {
  const [f, r] = shape === 'ahead' ? ahead(spacing, n, pilot) : place(shape, n).map((v) => v * spacing) as [number, number];
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  return [
    pilot.pos[0] + f * cos - r * sin,
    pilot.pos[1] + f * sin + r * cos,
    Math.max(FLOOR_M, pilot.pos[2]) + (shape === 'ahead' ? AHEAD_UP_M + Math.hypot(pilot.vel[0], pilot.vel[1]) * AHEAD_UP_S : 0) + (n % STAGGER_STEPS) * STAGGER_M,
  ];
}
