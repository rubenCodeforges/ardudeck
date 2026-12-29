/**
 * Distance sensors for simulated drones. The Trainer measures in its 3D world what a sensor on the drone
 * would see, and ArduPilot gets it over MAVLink and does the avoiding itself. The drone's own parameters
 * decide: no sensor configured, nothing measured.
 */
import {
  DISTANCE_SENSOR_ID,
  MESSAGE_REGISTRY,
  OBSTACLE_DISTANCE_ID,
  serializeDistanceSensor,
  serializeObstacleDistance,
} from '@ardudeck/mavlink-ts';

/** Asked for now and then, because the user can change them any time. Firmware skips those it does not have. */
export const SENSE_PARAMS = ['PRX1_TYPE', 'RNGFND1_TYPE', 'RNGFND1_MAX', 'AVOID_ENABLE'] as const;
/** From the registry: the generated constants of messages with extension fields are wrong, and ArduPilot drops those without a word. */
const crcExtraOf = (id: number): number => MESSAGE_REGISTRY.get(id)!.crcExtra;

const PRX_MAVLINK = 2;
const RNGFND_MAVLINK = 10;
const AVOID_USE_PROXIMITY = 2;

const DIRECTIONS = 72;
const STEP_DEG = 5;
const AROUND_MAX_M = 40;
/** As far as the Trainer measures. */
const FARTHEST_M = 100;
const MIN_CM = 20;
const LASER = 0;
const BODY_FRD = 12;
const FACING_UP = 24;
const FACING_DOWN = 25;

export interface Seen { d: number[]; down: number; up: number }

export class Senses {
  private readonly params = new Map<string, number>();

  learn(name: string, value: number): void {
    if ((SENSE_PARAMS as readonly string[]).includes(name)) this.params.set(name, value);
  }

  get around(): boolean { return this.params.get('PRX1_TYPE') === PRX_MAVLINK; }
  get below(): boolean { return this.params.get('RNGFND1_TYPE') === RNGFND_MAVLINK; }
  get any(): boolean { return this.around || this.below; }
  /** ArduPilot keeps its distance by itself, but only while it is steered by speed. */
  get avoids(): boolean { return this.around && ((this.params.get('AVOID_ENABLE') ?? 0) & AVOID_USE_PROXIMITY) !== 0; }
  get max(): number { return Math.max(this.around ? AROUND_MAX_M : 0, this.below ? this.belowMax : 0); }
  private get belowMax(): number { return Math.min(FARTHEST_M, this.params.get('RNGFND1_MAX') || AROUND_MAX_M); }

  /** The messages a sensor of this kind would have sent. */
  messages(seen: Seen, bootMs: number): Array<[number, Uint8Array, number]> {
    const out: Array<[number, Uint8Array, number]> = [];
    // One more than the maximum is MAVLink's "nothing there".
    const cm = (v: number, max: number): number => (v < 0 || v > max ? max + 1 : Math.max(MIN_CM, Math.round(v)));
    const one = (v: number, maxM: number, orientation: number): void => {
      const maxDistance = Math.round(maxM * 100);
      out.push([DISTANCE_SENSOR_ID, serializeDistanceSensor({
        timeBootMs: bootMs, minDistance: MIN_CM, maxDistance, currentDistance: cm(v, maxDistance), type: LASER, id: 0, orientation,
        covariance: 255, horizontalFov: 0, verticalFov: 0, quaternion: [0, 0, 0, 0], signalQuality: 0,
      }), crcExtraOf(DISTANCE_SENSOR_ID)]);
    };
    if (this.around) {
      const max = AROUND_MAX_M * 100;
      out.push([OBSTACLE_DISTANCE_ID, serializeObstacleDistance({
        timeUsec: BigInt(bootMs) * 1000n, sensorType: LASER, distances: seen.d.map((v) => cm(v, max)), increment: STEP_DEG,
        minDistance: MIN_CM, maxDistance: max, incrementF: 0, angleOffset: 0, frame: BODY_FRD,
      }), crcExtraOf(OBSTACLE_DISTANCE_ID)]);
      one(seen.up, AROUND_MAX_M, FACING_UP);
    }
    if (this.below) one(seen.down, this.belowMax, FACING_DOWN);
    return out;
  }
}

/** Kept free around a drone that is led, more than ArduPilot's own two metres. */
const KEEP_M = 3;
/** Braking it can count on, in metres per second squared, and how it backs off when something is closer. */
const BRAKE = 1.5;
const BACK_OFF = 0.6;

/** The wanted speed, north and east, with as much taken away towards each obstacle as is needed to stop in front of it. */
export function brake(want: [number, number], seen: Seen, yaw: number): [number, number] {
  let [n, e] = want;
  // Twice, because giving way to one wall can lead into the next.
  for (let pass = 0; pass < 2; pass++) {
    seen.d.forEach((cm, i) => {
      if (cm < 0) return;
      const room = cm / 100 - KEEP_M;
      const most = room > 0 ? Math.sqrt(2 * BRAKE * room) : room * BACK_OFF;
      const angle = yaw + (i * 2 * Math.PI) / DIRECTIONS;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const excess = n * cos + e * sin - most;
      if (excess > 0) [n, e] = [n - excess * cos, e - excess * sin];
    });
  }
  return [n, e];
}

export function readSeen(msg: Record<string, unknown>): Seen | null {
  const { d, down, up } = msg;
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  return Array.isArray(d) && d.length === DIRECTIONS && d.every(ok) && ok(down) && ok(up) ? { d, down, up } : null;
}
