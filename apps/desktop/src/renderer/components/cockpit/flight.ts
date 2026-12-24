import type { DialFlight } from './dials';

/** Directions a compass can point out. */
export const BEARINGS = ['wp', 'roi', 'home'] as const;
export type BearingId = (typeof BEARINGS)[number];

/** What the panel shows. On the board every value comes from MAVLink; here a made-up flight fills it. */
export interface Flight {
  t: number; roll: number; pitch: number; hdg: number; track: number; spd: number; alt: number; vs: number; g: number; aoa: number; slip: number;
  thr: number; volt: number; amps: number; mah: number; batt: number; sats: number; hdop: number; link: number;
  mode: string; armed: boolean; flaps: number; gear: boolean; ekf: boolean; warn: string | null;
  /** Metres east and north of home. */
  x: number; y: number; trail: [number, number][]; wps: [number, number][]; wp: number; traffic: { x: number; y: number; hdg: number; dAlt: number }[];
  /** Degrees from north. Left out or null: not known, so no pointer. */
  bearings?: Partial<Record<BearingId, number | null>>;
  /** Left out: made up, for the sample flight. */
  dial?: DialFlight;
}

const A = 330; const B = 210; const V = 24; const D = Math.PI / 180;
const at = (a: number): [number, number] => [A * Math.sin(a), B * Math.sin(2 * a)];
/** What the camera of the sample flight looks at. */
const ROI: [number, number] = [150, -60];
const path = (a: number) => {
  const dx = A * Math.cos(a), dy = 2 * B * Math.cos(2 * a), ddx = -A * Math.sin(a), ddy = -4 * B * Math.sin(2 * a);
  const v = Math.hypot(dx, dy);
  return { hdg: (Math.atan2(dx, dy) / D + 360) % 360, k: (dy * ddx - dx * ddy) / v ** 3, v };
};
// Equal steps along the figure eight, so the speed stays even.
const STEPS: number[] = [0];
for (let a = 0, d = 0, next = 2; a < 2 * Math.PI; a += 0.0005) { d += path(a).v * 0.0005; if (d >= next) { STEPS.push(a); next += 2; } }

export function flightAt(t: number): Flight {
  const i = (t * V) / 2; const n = STEPS.length;
  const a0 = STEPS[Math.floor(i) % n]!; const a1 = STEPS[(Math.floor(i) + 1) % n]!;
  const a = a0 + (a1 > a0 ? (a1 - a0) * (i % 1) : 0);
  // Bank follows the turn with a little lead, like a pilot.
  let k = 0; for (let j = -5; j <= 5; j++) k += path(STEPS[(Math.floor(i) + j + n) % n]!).k / 11;
  const roll = Math.atan((V * V * k) / 9.81) / D + 1.2 * Math.sin(t * 1.7);
  const p = path(a); const [x, y] = at(a);
  const alt = 118 + 22 * Math.sin(t / 9); const vs = (22 / 9) * Math.cos(t / 9);
  const trail: [number, number][] = []; for (let j = 60; j >= 0; j--) trail.push(at(STEPS[(Math.floor(i) - j * 4 + n * 4) % n]!));
  const used = Math.min(0.9, 0.24 + ((t / 420) % 0.6));
  const wps = [at(0.55), at(1.35), at(2.4), at(3.7), at(4.6), at(5.7)]; const wp = Math.floor((i % n) / n * 6 + 0.5) % 6; const to = ([tx, ty]: [number, number]) => (Math.atan2(tx - x, ty - y) / D + 360) % 360;
  return {
    t, roll, hdg: p.hdg, track: p.hdg, pitch: 3.2 + vs * 1.9 + 0.5 * Math.sin(t * 1.1), slip: 0.35 * Math.sin(t * 0.8), aoa: 4.1 + Math.abs(roll) * 0.06,
    spd: V * 3.6 + 5 * Math.sin(t / 7), alt, vs, g: 1 / Math.cos(roll * D), thr: 52 + 14 * Math.cos(t / 9), volt: 16.6 - used * 2.1, amps: 14 + 5 * Math.cos(t / 9), mah: used * 4000, batt: 100 - used * 100,
    sats: 17, hdop: 0.7, link: 96 + Math.round(3 * Math.sin(t / 5)), mode: 'AUTO', armed: true, flaps: 0, gear: false, ekf: true, warn: null, x, y, trail,
    wps, wp, bearings: { wp: to(wps[wp]!), roi: to(ROI), home: to([0, 0]) },
    traffic: [{ x: 40 + 60 * Math.sin(t / 20), y: -260, hdg: 305, dAlt: 40 }],
  };
}
