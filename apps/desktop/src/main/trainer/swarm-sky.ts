/**
 * What stands in the Trainer's field. The simulators know flat open ground only, so without this the
 * drones fly through barns and trees. The page sends it once: the height of the highest solid thing per cell.
 */
import type { Vec3 } from './swarm-formation.js';

export interface Sky { north0: number; east0: number; step: number; rows: number; cols: number; cells: Uint8Array }

const MAGIC = 'SKY1';
const HEAD_BYTES = 20;
/** Cells hold half metres. */
const CELL_M = 0.5;
/** Room above whatever they fly over. */
const CLEAR_M = 3;
/** With less than this above the next obstacle a drone waits and climbs first. */
const TIGHT_M = 1.5;
/** To each side. Tree crowns are wider than their solid part, which is all the page sends. */
const WIDTH_M = 4;
const LOOK_S = 5;
const LOOK_MIN_M = 12;
/** How hard a copter in GUIDED brakes, on the careful side, and what it covers before it starts to. */
const BRAKE = 2;
const REACT_S = 0.5;
/** Up and down ArduPilot is far more sluggish: a full descent needs five metres to end. */
const LIFT_BRAKE = 0.8;
const LIFT_REACT_S = 0.8;

/** How far it still sinks once it is told to stop. */
export function sinks(climb: number): number {
  const down = Math.max(0, -climb);
  return down * LIFT_REACT_S + (down * down) / (2 * LIFT_BRAKE);
}

/** The fastest descent that still ends within this many metres. */
export function descent(room: number): number {
  if (room <= 0) return 0;
  return LIFT_BRAKE * (Math.sqrt(LIFT_REACT_S ** 2 + (2 * room) / LIFT_BRAKE) - LIFT_REACT_S);
}

export function readSky(raw: Buffer): Sky | null {
  if (raw.length < HEAD_BYTES || raw.toString('latin1', 0, 4) !== MAGIC) return null;
  const [north0, east0, step] = [raw.readFloatLE(4), raw.readFloatLE(8), raw.readFloatLE(12)];
  const [rows, cols] = [raw.readUInt16LE(16), raw.readUInt16LE(18)];
  if (![north0, east0, step].every(Number.isFinite) || !(step >= 0.5) || raw.length !== HEAD_BYTES + rows * cols) return null;
  return { north0, east0, step, rows, cols, cells: Uint8Array.from(raw.subarray(HEAD_BYTES)) };
}

function height(sky: Sky, north: number, east: number): number {
  let top = 0;
  const cell = (v: number, from: number): number => Math.floor((v - from) / sky.step);
  for (let r = cell(north - WIDTH_M, sky.north0); r <= cell(north + WIDTH_M, sky.north0); r++) {
    if (r < 0 || r >= sky.rows) continue;
    for (let c = cell(east - WIDTH_M, sky.east0); c <= cell(east + WIDTH_M, sky.east0); c++) {
      if (c >= 0 && c < sky.cols) top = Math.max(top, sky.cells[r * sky.cols + c]!);
    }
  }
  return top * CELL_M;
}

/** Where to go now to get from `at` to `goal` over everything in between; `wait` when it has to climb before it moves on, `least` the height it must not go below. */
export function over(sky: Sky, at: Vec3, vel: Vec3, goal: Vec3): { pos: Vec3; wait: boolean; least: number } {
  const speed = Math.hypot(vel[0], vel[1]);
  const stop = speed * REACT_S + (speed * speed) / (2 * BRAKE) + sky.step;
  const lowest = at[2] - sinks(vel[2]);
  let need = 0;
  let wait = false;
  const look = (dir: [number, number], far: number): void => {
    for (let s = 0; ; s = Math.min(far, s + sky.step)) {
      const h = height(sky, at[0] + dir[0] * s, at[1] + dir[1] * s);
      if (h > 0) need = Math.max(need, h + CLEAR_M);
      if (h > 0 && s <= stop && lowest < h + TIGHT_M) wait = true;
      if (s >= far) return;
    }
  };
  const reach = Math.max(LOOK_MIN_M, speed * LOOK_S);
  const away = Math.hypot(goal[0] - at[0], goal[1] - at[1]);
  look(away > 0.1 ? [(goal[0] - at[0]) / away, (goal[1] - at[1]) / away] : [0, 0], Math.min(away, reach));
  // Where it is drifting to can differ from where it should go, in a turn for one.
  if (speed > 1) look([vel[0] / speed, vel[1] / speed], reach);
  return wait ? { pos: [at[0], at[1], Math.max(need, at[2])], wait, least: need } : { pos: [goal[0], goal[1], Math.max(goal[2], need)], wait, least: need };
}
