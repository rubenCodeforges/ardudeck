/**
 * Shows a running SITL swarm in the Trainer in the browser. Every drone gets a connection of its own
 * on the simulator's second MAVLink port, so the fleet link on the first one is not touched and its
 * rates stay as they are. It can also make the drones take off, land and follow the pilot of the page:
 * these connections only ever lead to ArduDeck's own simulators, so no real vehicle can hear them.
 *
 * Message layouts: docs/trainer-swarm-link.md in the trainer.
 */
import { connect, type Socket } from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';
import {
  ATTITUDE_ID,
  COMMAND_LONG_CRC_EXTRA,
  COMMAND_LONG_ID,
  GLOBAL_POSITION_INT_ID,
  HEARTBEAT_ID,
  MESSAGE_REGISTRY,
  PARAM_REQUEST_READ_CRC_EXTRA,
  PARAM_REQUEST_READ_ID,
  PARAM_VALUE_ID,
  SET_POSITION_TARGET_GLOBAL_INT_CRC_EXTRA,
  SET_POSITION_TARGET_GLOBAL_INT_ID,
  STATUSTEXT_ID,
  VFR_HUD_ID,
  createParser,
  deserializeAttitude,
  deserializeGlobalPositionInt,
  deserializeHeartbeat,
  deserializeParamValue,
  deserializeStatustext,
  deserializeVfrHud,
  serializeCommandLong,
  serializeParamRequestRead,
  serializeSetPositionTargetGlobalInt,
  serializeV2,
  type MAVLinkPacket,
} from '@ardudeck/mavlink-ts';
import type { TrainerSwarmState } from '../../shared/trainer-types.js';
import { openPageSocket } from './page-socket.js';
import { SENSE_PARAMS, Senses, brake, readSeen, type Seen } from './swarm-sense.js';
import { descent, over, readSky, type Sky } from './swarm-sky.js';
import { FLOOR_M, FOLLOW_SHAPES, SPACING_M, steer, target, type FollowShape, type Pilot, type Vec3 } from './swarm-formation.js';

export interface TrainerSwarmDrone {
  /** MAVLink system id. */
  id: number;
  name: string;
  tcpPort: number;
}
export interface TrainerSwarmFormation {
  drones: TrainerSwarmDrone[];
  /** Centre of the formation. Positions are metres from here. */
  home: { lat: number; lng: number; alt: number };
  /** How much faster than real time the simulators run. */
  speedup: number;
}
export interface TrainerSwarmWorkerData {
  token: string;
  origins: string[];
  allowLocalPages: boolean;
}
export type TrainerSwarmWorkerIn = { t: 'swarm'; formation: TrainerSwarmFormation | null } | { t: 'follow' | 'form'; shape: string; spacing: number } | { t: 'stopFollow' } | { t: 'close' };
export type TrainerSwarmWorkerOut =
  | { t: 'listening'; port: number }
  | { t: 'page'; connected: boolean }
  | { t: 'following'; on: boolean }
  | { t: 'status'; pilot: boolean; follow: TrainerSwarmState['follow']; waiting: TrainerSwarmState['waiting']; lifting: boolean; sensors: TrainerSwarmState['sensors'] }
  | { t: 'refused'; why: string; text?: string }
  | { t: 'failed'; reason: 'version' | 'network' };

const PROTOCOL = 1;
const FIX_BYTES = 44;
const FLAG_ARMED = 1;
const FLAG_CRASHED = 2;
const FLAG_JUMP = 4;
const REPORT_HZ = 20;
const THROTTLE_HZ = 5;
/** Twice as often as a drone reports, so a new position waits 25 ms at most. */
const FLUSH_MS = 25;
/** More than this unsent means the page is slow: newer positions replace older ones instead of queueing. */
const MAX_UNSENT = 32_768;
const ASK_EVERY_MS = 2000;
const REDIAL_MS = 1000;
/** The clock offset is the smallest one in the last one or two of these. */
const CLOCK_WINDOW_MS = 10_000;
const METERS_PER_DEG_LAT = 111_320;
/** Farther than this in one step is not flying. */
const JUMP_M = 10;
const JUMP_SPEED = 100;
const MAV_CMD_SET_MESSAGE_INTERVAL = 511;
const MAV_CMD_DO_SET_MODE = 176;
const MAV_CMD_ARM = 400;
const MAV_CMD_TAKEOFF = 22;
const MAV_MODE_FLAG_SAFETY_ARMED = 128;
/** Copters of every kind, as MAV_TYPE. */
const COPTERS = new Set([2, 3, 4, 13, 14, 15, 29, 35]);
const GUIDED = 4;
const LAND = 9;
/** Absolute height, degrees times 1e7. */
const FRAME_GLOBAL_INT = 5;
/** Position, speed and yaw count; acceleration and yaw rate do not. */
const POSITION_SPEED_YAW = 0b100111000000;
const SPEED_YAW = 0b100111000111;
const TAKE_OFF_M = 10;
const AIRBORNE_M = 2;
const ALOFT_M = 0.5;
const FOLLOW_HZ = 10;
/** Without news from the pilot for this long, everybody stops and hovers. */
const PILOT_GONE_MS = 1000;
/** A fresh simulator refuses to arm until it has its position. */
const ARM_WAIT_MS = 60_000;
const CLIMB_WAIT_MS = 45_000;
/** A take-off that was accepted climbs by then. */
const NO_CLIMB_MS = 5000;
const ASK_ARM_MS = 2000;
/** This close to its place, in spacings, counts as in formation. */
const NEAR = 0.75;
/** Steering by speed: metres per second for each metre away from the place, and the most of it. */
const PULL = 0.8;
/** Slows down early enough to stop at its place. */
const EASE = 2;
/** Drones that would pass each other closer than this within LOOK_S give way, that much faster for each metre. */
const APART_M = 5;
const APART_PUSH = 1.2;
const LOOK_S = 2.5;
/** Sideways only when it is this close already: there may be a wall there, and nothing is above. */
const TOO_CLOSE_M = 3;
/** Distances older than this say nothing. */
const SEEN_MS = 1000;
const TOWARDS_MAX = 12;
const CLIMB_MAX = 2.5;
/** ArduPilot's code for stopping the motors in flight. */
const EVEN_IN_THE_AIR = 21196;
/** The page's map of what stands in the field is the one large thing it sends. */
const MAX_FROM_PAGE = 2_097_152;
/** ArduPilot listens for its second MAVLink link two ports after the first. */
const SECOND_LINK = 2;
/** A ground station id of its own, so no drone confuses this link with the fleet's. */
const OWN_SYSID = 254;
const OWN_COMPID = 190;
const HEARD = [HEARTBEAT_ID, ATTITUDE_ID, GLOBAL_POSITION_INT_ID, VFR_HUD_ID, STATUSTEXT_ID, PARAM_VALUE_ID].map((id) => MESSAGE_REGISTRY.get(id)!);

const data = workerData as TrainerSwarmWorkerData;
const port = parentPort!;
const tell = (msg: TrainerSwarmWorkerOut): void => port.postMessage(msg);

let formation: TrainerSwarmFormation | null = null;
let greeted = false;

/** One drone: its connection, and its newest state until the page has it. */
class Drone {
  fix: Buffer | null = null;
  private socket: Socket | null = null;
  private redial: ReturnType<typeof setTimeout> | null = null;
  private readonly ask: ReturnType<typeof setInterval>;
  private closed = false;
  private seq = 0;
  private heard = 0;
  armed = false;
  copter = false;
  mode = -1;
  /** What ArduPilot last gave as a reason not to arm. */
  refusal: string | null = null;
  readonly senses = new Senses();
  private seen: { what: Seen; at: number } | null = null;
  private crashed = false;
  private jumped = false;
  private throttle = 0;
  private attitude: [number, number, number] = [0, 0, 0];
  last: { boot: number; at: number; pos: Vec3; vel: Vec3 } | null = null;
  private offset = { now: Infinity, before: Infinity, since: 0 };

  constructor(readonly info: TrainerSwarmDrone, private readonly home: TrainerSwarmFormation['home'], private readonly speedup: number) {
    this.dial();
    this.ask = setInterval(() => {
      // Asked again until it reports often enough: a drone that is still starting ignores the first ones.
      const enough = (REPORT_HZ * ASK_EVERY_MS) / 1000 / 2;
      if (this.heard < enough) this.askForReports();
      for (const paramId of SENSE_PARAMS) this.write(PARAM_REQUEST_READ_ID, serializeParamRequestRead({ targetSystem: this.info.id, targetComponent: 1, paramId, paramIndex: -1 }), PARAM_REQUEST_READ_CRC_EXTRA);
      this.heard = 0;
    }, ASK_EVERY_MS);
  }

  close(): void {
    this.closed = true;
    clearInterval(this.ask);
    if (this.redial) clearTimeout(this.redial);
    this.socket?.destroy();
  }

  private dial(): void {
    const socket = connect(this.info.tcpPort + SECOND_LINK, '127.0.0.1');
    const parser = createParser(HEARD);
    this.socket = socket;
    socket.setNoDelay(true);
    socket.on('connect', () => this.askForReports());
    socket.on('data', (bytes: Buffer) => {
      parser.feed(bytes);
      for (let p = parser.parseNext(); p; p = parser.parseNext()) this.hear(p);
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      if (!this.closed) this.redial = setTimeout(() => this.dial(), REDIAL_MS);
    });
  }

  get flying(): boolean {
    return this.armed && (this.last?.pos[2] ?? 0) > AIRBORNE_M;
  }

  /** Off the ground, however little: ArduPilot refuses to take off from there. */
  get aloft(): boolean {
    return this.armed && (this.last?.pos[2] ?? 0) > ALOFT_M;
  }

  private write(id: number, payload: Uint8Array, crcExtra: number): void {
    if (this.socket?.writable) this.socket.write(serializeV2(id, payload, crcExtra, { sysid: OWN_SYSID, compid: OWN_COMPID, sequence: this.seq++ & 255 }));
  }

  command(command: number, params: number[]): void {
    const [param1 = 0, param2 = 0, param3 = 0, param4 = 0, param5 = 0, param6 = 0, param7 = 0] = params;
    this.write(COMMAND_LONG_ID, serializeCommandLong({ targetSystem: this.info.id, targetComponent: 1, command, confirmation: 0, param1, param2, param3, param4, param5, param6, param7 }), COMMAND_LONG_CRC_EXTRA);
  }

  setMode(mode: number): void {
    this.command(MAV_CMD_DO_SET_MODE, [1, mode]);
  }

  /** Led by speed: ArduPilot's own avoidance looks at nothing else, and its descents need ending early. */
  goTowards(pos: Vec3, vel: Vec3, yaw: number, least: number, away: Vec3): void {
    if (!this.last) return;
    const at = this.last.pos;
    const far = Math.hypot(pos[0] - at[0], pos[1] - at[1]);
    const pull = far > 0 ? Math.min(PULL, Math.sqrt(2 * EASE * far) / far) : 0;
    const want = [0, 1].map((i) => vel[i]! + (pos[i]! - at[i]!) * pull);
    const slower = Math.min(1, TOWARDS_MAX / Math.max(1e-6, Math.hypot(want[0]!, want[1]!)));
    let level: [number, number] = [want[0]! * slower + away[0], want[1]! * slower + away[1]];
    if (this.seen && performance.now() - this.seen.at < SEEN_MS) level = brake(level, this.seen.what, this.attitude[2]);
    // The pilot's dive is not followed below the lowest height that is safe here, and it ends in time.
    const room = at[2] - least;
    const climb = Math.max(vel[2] + (pos[2] - at[2]) * PULL + away[2], room > 0 ? -descent(room) : -room * PULL);
    this.goTo(pos, [...level, Math.max(-CLIMB_MAX, Math.min(CLIMB_MAX, climb))], yaw, SPEED_YAW);
  }

  sense(seen: Seen): void {
    this.seen = { what: seen, at: performance.now() };
    for (const [id, payload, crcExtra] of this.senses.messages(seen, Math.round(performance.now()))) this.write(id, payload, crcExtra);
  }

  /** It hit something in the Trainer's world, which its own simulator knows nothing about. */
  crash(): void {
    if (!this.armed) return;
    this.crashed = true;
    this.command(MAV_CMD_ARM, [0, EVEN_IN_THE_AIR]);
  }

  goTo(pos: Vec3, vel: Vec3, yaw: number, typeMask = POSITION_SPEED_YAW): void {
    const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(Math.cos((this.home.lat * Math.PI) / 180), 1e-6);
    this.write(SET_POSITION_TARGET_GLOBAL_INT_ID, serializeSetPositionTargetGlobalInt({
      timeBootMs: 0,
      targetSystem: this.info.id,
      targetComponent: 1,
      coordinateFrame: FRAME_GLOBAL_INT,
      typeMask,
      latInt: Math.round((this.home.lat + pos[0] / METERS_PER_DEG_LAT) * 1e7),
      lonInt: Math.round((this.home.lng + pos[1] / metersPerDegLng) * 1e7),
      alt: this.home.alt + pos[2],
      // The drone's own clock runs faster with a speedup, so its metres per second are fewer.
      vx: vel[0] / this.speedup,
      vy: vel[1] / this.speedup,
      vz: -vel[2] / this.speedup,
      afx: 0,
      afy: 0,
      afz: 0,
      yaw,
      yawRate: 0,
    }), SET_POSITION_TARGET_GLOBAL_INT_CRC_EXTRA);
  }

  private askForReports(): void {
    for (const [msgid, hz] of [[GLOBAL_POSITION_INT_ID, REPORT_HZ], [ATTITUDE_ID, REPORT_HZ], [VFR_HUD_ID, THROTTLE_HZ]] as const) {
      // On the drone's own clock, which runs faster with a speedup.
      this.command(MAV_CMD_SET_MESSAGE_INTERVAL, [msgid, (1e6 / hz) * this.speedup]);
    }
  }

  private hear(p: MAVLinkPacket): void {
    // ArduPilot also passes on what others say.
    if (p.sysid !== this.info.id || p.compid !== 1) return;
    if (p.msgid === HEARTBEAT_ID) {
      const beat = deserializeHeartbeat(p.payload);
      const armed = (beat.baseMode & MAV_MODE_FLAG_SAFETY_ARMED) !== 0;
      if (armed && !this.armed) this.crashed = false;
      this.copter = COPTERS.has(beat.type);
      this.mode = beat.customMode;
      this.armed = armed;
    } else if (p.msgid === ATTITUDE_ID) {
      const a = deserializeAttitude(p.payload);
      this.attitude = [a.roll, a.pitch, a.yaw];
    } else if (p.msgid === VFR_HUD_ID) {
      this.throttle = deserializeVfrHud(p.payload).throttle;
    } else if (p.msgid === PARAM_VALUE_ID) {
      const v = deserializeParamValue(p.payload);
      this.senses.learn(v.paramId.replace(/\0.*$/, ''), v.paramValue);
    } else if (p.msgid === STATUSTEXT_ID) {
      const { text } = deserializeStatustext(p.payload);
      if (text.startsWith('Crash:')) this.crashed = true;
      if (/^(PreArm|Arm):/.test(text)) this.refusal = text;
    } else if (p.msgid === GLOBAL_POSITION_INT_ID) {
      this.place(p.payload);
    }
  }

  private place(payload: Uint8Array): void {
    const g = deserializeGlobalPositionInt(payload);
    this.heard++;
    // No position yet.
    if (g.lat === 0 && g.lon === 0) return;
    const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(Math.cos((this.home.lat * Math.PI) / 180), 1e-6);
    const pos: [number, number, number] = [
      (g.lat / 1e7 - this.home.lat) * METERS_PER_DEG_LAT,
      (g.lon / 1e7 - this.home.lng) * metersPerDegLng,
      g.alt / 1000 - this.home.alt,
    ];
    if (this.last && g.timeBootMs < this.last.boot) {
      // Restarted.
      this.offset = { now: Infinity, before: Infinity, since: 0 };
      this.jumped = true;
    }
    const at = Math.max(this.clock(g.timeBootMs), (this.last?.at ?? 0) + 1);
    if (this.last) {
      const [a, b] = [this.last.pos, pos];
      const reach = JUMP_M + (JUMP_SPEED * this.speedup * (at - this.last.at)) / 1000;
      if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > reach) this.jumped = true;
    }
    this.last = { boot: g.timeBootMs, at, pos, vel: [g.vx, g.vy, -g.vz].map((v) => (v / 100) * this.speedup) as Vec3 };

    const b = Buffer.alloc(FIX_BYTES);
    b.writeUInt8(this.info.id, 0);
    b.writeUInt8((this.armed ? FLAG_ARMED : 0) | (this.crashed ? FLAG_CRASHED : 0) | (this.jumped ? FLAG_JUMP : 0), 1);
    b.writeUInt16LE(this.armed ? Math.min(100, Math.max(0, this.throttle)) * 10 : 0, 2);
    b.writeUInt32LE(at, 4);
    // Metres per second of the clock above, not of the drone's.
    const speed = [g.vx, g.vy, -g.vz].map((v) => (v / 100) * this.speedup);
    [...pos, ...speed, ...this.attitude].forEach((v, i) => b.writeFloatLE(v, 8 + i * 4));
    this.fix = b;
  }

  /** The drone's time on this computer's clock. The arrival itself jitters, so the quickest arrival of late sets the difference. */
  private clock(boot: number): number {
    const now = performance.now();
    const own = boot / this.speedup;
    const o = this.offset;
    if (now - o.since > CLOCK_WINDOW_MS) this.offset = { now: now - own, before: o.now, since: now };
    else o.now = Math.min(o.now, now - own);
    return Math.max(0, Math.round(own + Math.min(this.offset.now, this.offset.before)));
  }

  sent(): void {
    this.fix = null;
    this.jumped = false;
  }
}

const drones = new Map<number, Drone>();

let sky: Sky | null = null;

const socket = openPageSocket({
  path: '/trainer-swarm',
  token: data.token,
  origins: data.origins,
  allowLocalPages: data.allowLocalPages,
  maxPayload: MAX_FROM_PAGE,
  onListening: (listening) => tell({ t: 'listening', port: listening }),
  onFailed: () => tell({ t: 'failed', reason: 'network' }),
  onPage: () => {
    greeted = false;
    sky = null;
    tell({ t: 'page', connected: true });
  },
  onMessage: (page, raw, binary) => {
    if (binary) {
      if (greeted) sky = readSky(raw as Buffer) ?? sky;
      return;
    }
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString('utf8')) as typeof msg;
    } catch {
      return;
    }
    if (msg?.t === 'me' && greeted) return hearPilot(msg);
    if (msg?.t === 'do' && greeted) return obey(msg);
    if ((msg?.t === 'seen' || msg?.t === 'hit') && greeted) {
      const drone = drones.get(msg.id as number);
      if (msg.t === 'hit') {
        if (drone) lifts.delete(drone.info.id);
        return drone?.crash();
      }
      const seen = readSeen(msg);
      if (seen) drone?.sense(seen);
      return;
    }
    if (msg?.t !== 'hello') return;
    page.send(JSON.stringify({ t: 'hello', v: PROTOCOL }));
    if (msg.v !== PROTOCOL) return tell({ t: 'failed', reason: 'version' });
    greeted = true;
    // Older pages do not know the question and send nothing: then the field counts as flat.
    page.send(JSON.stringify({ t: 'solid?' }));
    said.clear();
    announce();
    report();
  },
  onGone: () => {
    greeted = false;
    tell({ t: 'page', connected: false });
  },
});

function announce(): void {
  const page = socket.page();
  if (!greeted || page?.readyState !== 1) return;
  page.send(JSON.stringify({ t: 'swarm', drones: (formation?.drones ?? []).map(({ id, name }) => ({ id, name })) }));
}

const said = new Map<string, string>();
function say(msg: { t: string } & Record<string, unknown>, onlyNews = false): void {
  const page = socket.page();
  if (!greeted || page?.readyState !== 1) return;
  const text = JSON.stringify(msg);
  if (onlyNews && said.get(msg.t) === text) return;
  said.set(msg.t, text);
  page.send(text);
}

let pilot: Pilot | null = null;
/** `headings`: where each place points, in the order of the drones. */
let follow: { shape: FollowShape; spacing: number; headings: number[] } | null = null;
/** What the page shows while nobody follows, too. */
let last: { shape: FollowShape; spacing: number } = { shape: 'line', spacing: 10 };
/** Drones told to stop, so it is said once and not ten times a second. */
let holding = false;
/** Take-offs under way. A newer order for the same drone replaces the older one. */
const lifts = new Map<number, symbol>();

const isVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e5);
const pilotHere = (): boolean => pilot !== null && performance.now() - pilot.at < PILOT_GONE_MS;
const all = (): Drone[] => [...drones.values()].sort((a, b) => a.info.id - b.info.id);

function hearPilot(msg: Record<string, unknown>): void {
  if (!isVec(msg.p) || !isVec(msg.v) || typeof msg.yaw !== 'number' || !Number.isFinite(msg.yaw)) return;
  pilot = { pos: msg.p, vel: msg.v, yaw: msg.yaw, at: performance.now() };
}

function endFollow(): void {
  if (!follow) return;
  follow = null;
  hold();
  tell({ t: 'following', on: false });
}

/** Everybody who is following stays where it is. */
function hold(): void {
  if (!holding) for (const d of all()) if (d.flying && d.mode === GUIDED && d.last && !lifts.has(d.info.id)) d.goTo(d.last.pos, [0, 0, 0], follow?.headings[0] ?? 0);
  holding = true;
}

async function lift(d: Drone, id: number): Promise<void> {
  if (d.flying) return d.setMode(GUIDED);
  const mine = Symbol('lift');
  lifts.set(d.info.id, mine);
  const wanted = (): boolean => lifts.get(d.info.id) === mine && drones.get(d.info.id) === d;
  const until = async (met: () => boolean, ms: number): Promise<boolean> => {
    const end = performance.now() + ms;
    while (!met()) {
      if (performance.now() > end || !wanted()) return false;
      await new Promise((done) => setTimeout(done, 100));
    }
    return true;
  };
  const failed = (why: 'arm' | 'climb'): void => {
    const told = { why, ...(d.refusal ? { text: d.refusal } : {}) };
    say({ t: 'did', id, ok: false, ...told });
    tell({ t: 'refused', ...told });
  };
  try {
    const end = performance.now() + ARM_WAIT_MS;
    d.refusal = null;
    while (!d.armed) {
      if (!wanted()) return;
      if (performance.now() > end) return failed('arm');
      d.setMode(GUIDED);
      d.command(MAV_CMD_ARM, [1]);
      await until(() => d.armed, ASK_ARM_MS);
    }
    d.refusal = null;
    d.setMode(GUIDED);
    if (!(await until(() => d.mode === GUIDED, 3000)) && wanted()) return failed('climb');
    if (!wanted()) return;
    const from = d.last?.pos;
    const up = (): boolean => (d.last?.pos[2] ?? 0) > TAKE_OFF_M * 0.7;
    if (d.aloft && from) {
      d.goTo([from[0], from[1], TAKE_OFF_M], [0, 0, 0], 0);
      if (!(await until(up, CLIMB_WAIT_MS)) && wanted()) failed('climb');
      return;
    }
    d.command(MAV_CMD_TAKEOFF, [0, 0, 0, 0, 0, 0, TAKE_OFF_M]);
    if (await until(() => up() || (d.last?.pos[2] ?? 0) > (from?.[2] ?? 0) + 1, NO_CLIMB_MS)) {
      if (!(await until(up, CLIMB_WAIT_MS)) && wanted()) failed('climb');
      return;
    }
    // It was still landing, and ArduPilot takes off from the ground only: up from where it is.
    if (!wanted() || !from) return;
    d.goTo([from[0], from[1], TAKE_OFF_M], [0, 0, 0], 0);
    if (!(await until(up, CLIMB_WAIT_MS)) && wanted()) failed('climb');
  } finally {
    if (lifts.get(d.info.id) === mine) lifts.delete(d.info.id);
  }
}

/** From the page, or without an id from ArduDeck's own buttons. */
function obey(msg: Record<string, unknown>): void {
  const id = typeof msg.id === 'number' ? msg.id : -1;
  const answer = (why?: 'unknown' | 'cannot' | 'noSwarm' | 'noPilot'): void => {
    if (id >= 0) say({ t: 'did', id, ok: !why, ...(why ? { why } : {}) });
    else if (why) tell({ t: 'refused', why });
  };
  const swarm = all();
  if (!swarm.length) return answer('noSwarm');
  if (msg.cmd === 'stop') {
    endFollow();
    return answer();
  }
  if (msg.cmd !== 'follow' && msg.cmd !== 'form' && msg.cmd !== 'takeOff' && msg.cmd !== 'land') return answer('unknown');
  if (!swarm.every((d) => d.copter)) return answer('cannot');
  if (msg.cmd === 'land') {
    lifts.clear();
    endFollow();
    for (const d of swarm) d.setMode(LAND);
    return answer();
  }
  if (msg.cmd === 'follow' || msg.cmd === 'form') {
    const { shape, spacing } = msg;
    if (!FOLLOW_SHAPES.includes(shape as FollowShape) || typeof spacing !== 'number' || !(spacing >= SPACING_M[0] && spacing <= SPACING_M[1])) return answer('unknown');
    // Another shape or distance starts nobody: whoever is on the ground was landed on purpose.
    if (msg.cmd === 'form') {
      if (follow) follow = { ...follow, shape: shape as FollowShape, spacing };
      return answer(follow ? undefined : 'unknown');
    }
    if (!pilotHere()) return answer('noPilot');
    follow = { shape: shape as FollowShape, spacing, headings: follow?.headings ?? swarm.map(() => pilot!.yaw) };
    answer();
    tell({ t: 'following', on: true });
  } else answer();
  for (const d of swarm) void lift(d, id);
}

/** Away from every other drone it is about to meet: one of the two goes over the other. */
function givingWay(d: Drone): Vec3 {
  const push: Vec3 = [0, 0, 0];
  if (!d.last) return push;
  for (const other of drones.values()) {
    if (other === d || !other.aloft || !other.last) continue;
    const { pos, vel } = other.last;
    const gap = d.last.pos.map((p, i) => p - pos[i]!);
    const speed = d.last.vel.map((v, i) => v - vel[i]!);
    const closing = speed.reduce((sum, v) => sum + v * v, 0);
    const meet = closing > 0.01 ? Math.max(0, Math.min(LOOK_S, -gap.reduce((sum, g, i) => sum + g * speed[i]!, 0) / closing)) : 0;
    const miss = gap.map((g, i) => g + speed[i]! * meet);
    const far = Math.hypot(...miss);
    if (far >= APART_M) continue;
    const hard = (APART_M - far) * APART_PUSH;
    const flat = Math.hypot(gap[0]!, gap[1]!);
    const near = TOO_CLOSE_M - Math.hypot(flat, gap[2]!);
    if (near > 0 && flat > 0.3) for (const i of [0, 1] as const) push[i] += (gap[i]! / flat) * near * APART_PUSH;
    // The one that is higher now stays on top; at the same height the later one goes up.
    const over = Math.abs(gap[2]!) > 0.5 ? gap[2]! > 0 : d.info.id > other.info.id;
    push[2] += over ? hard : -hard;
  }
  return push;
}

function lead(): void {
  if (!follow) return;
  if (!pilotHere()) return hold();
  holding = false;
  const { shape, spacing, headings } = follow;
  all().forEach((d, n) => {
    const heading = headings[n] = steer(headings[n] ?? pilot!.yaw, shape, spacing, n, pilot!, 1 / FOLLOW_HZ);
    // One that is climbing, or that somebody flies or lands from ArduDeck, is left alone.
    if (!d.armed || d.mode !== GUIDED || lifts.has(d.info.id)) return;
    // Motors on but down on the ground: up again first.
    if (!d.aloft) return void lift(d, -1);
    const place = target(shape, spacing, n, pilot!, heading);
    const way = sky && d.last ? over(sky, d.last.pos, d.last.vel, place) : { pos: place, wait: false, least: 0 };
    // The pilot's own climb rate would pull it off the height it needs here, or into the ground after a pilot who lands.
    const vz = way.pos[2] > place[2] || pilot!.pos[2] < FLOOR_M ? 0 : pilot!.vel[2];
    const vel: Vec3 = way.wait ? [0, 0, 0] : [pilot!.vel[0], pilot!.vel[1], vz];
    d.goTowards(way.pos, vel, heading, Math.max(FLOOR_M, way.least), givingWay(d));
  });
}

/** Refusals that pass by themselves once the drone knows where it is. */
const NO_POSITION = /GPS|position|home|EKF|AHRS/i;
let lastStatus = '';

/** What works now and what is really going on; only news is sent. */
function report(): void {
  if (follow) last = { shape: follow.shape, spacing: follow.spacing };
  const swarm = all();
  const can = swarm.length > 0 && swarm.every((d) => d.copter);
  say({ t: 'can', follow: can ? { shapes: FOLLOW_SHAPES, spacing: SPACING_M } : null, takeOff: can, land: can, sense: can }, true);
  say({ t: 'sense', drones: swarm.filter((d) => d.senses.any).map((d) => ({ id: d.info.id, max: d.senses.max })) }, true);
  const joined = follow && pilot ? swarm.filter((d, n) => {
    if (!d.flying || d.mode !== GUIDED || !d.last) return false;
    const to = target(follow!.shape, follow!.spacing, n, pilot!, follow!.headings[n] ?? pilot!.yaw);
    // Higher than its place is fine: it is flying over something.
    return Math.hypot(to[0] - d.last.pos[0], to[1] - d.last.pos[1], Math.min(0, d.last.pos[2] - to[2])) < follow!.spacing * NEAR;
  }).length : 0;
  const now = { shape: last.shape, spacing: last.spacing, joined, total: swarm.length, flying: swarm.filter((d) => d.flying).length };
  // Told to take off but not armed yet: the firmware's latest reason, or empty while it has given none.
  const held = swarm.filter((d) => lifts.has(d.info.id) && !d.armed);
  const waiting = held.length ? { ready: swarm.length - held.length, total: swarm.length, text: held.find((d) => d.refusal)?.refusal ?? '' } : undefined;
  const lifting = lifts.size > 0 && !waiting;
  const wait = held.filter((d) => NO_POSITION.test(d.refusal ?? '')).length;
  say({ t: 'formation', on: follow !== null, ...now, ...(wait ? { wait } : {}) }, true);
  const status: TrainerSwarmWorkerOut = { t: 'status', pilot: pilotHere(), follow: follow ? now : undefined, waiting, lifting, sensors: { on: swarm.filter((d) => d.senses.any).length, idle: swarm.filter((d) => d.senses.around && !d.senses.avoids).length } };
  const text = JSON.stringify(status);
  if (text === lastStatus) return;
  lastStatus = text;
  tell(status);
}

setInterval(lead, 1000 / FOLLOW_HZ);
setInterval(report, 500);

function setFormation(next: TrainerSwarmFormation | null): void {
  const moved = JSON.stringify([next?.home, next?.speedup]) !== JSON.stringify([formation?.home, formation?.speedup]);
  const wanted = new Map((next?.drones ?? []).map((d) => [d.id, d]));
  for (const [id, drone] of drones) {
    if (!moved && wanted.get(id)?.tcpPort === drone.info.tcpPort) continue;
    drone.close();
    drones.delete(id);
  }
  const before = JSON.stringify(formation?.drones ?? []);
  formation = next;
  if (next) for (const d of next.drones) if (!drones.has(d.id)) drones.set(d.id, new Drone(d, next.home, next.speedup));
  if (!next) endFollow();
  if (JSON.stringify(next?.drones ?? []) !== before) announce();
}

setInterval(() => {
  const page = socket.page();
  if (!greeted || page?.readyState !== 1 || page.bufferedAmount > MAX_UNSENT) return;
  const fresh = [...drones.values()].filter((d) => d.fix);
  if (!fresh.length) return;
  page.send(Buffer.concat(fresh.map((d) => d.fix!)));
  for (const d of fresh) d.sent();
}, FLUSH_MS);

port.on('message', (msg: TrainerSwarmWorkerIn) => {
  if (msg.t === 'swarm') return setFormation(msg.formation);
  if (msg.t === 'follow' || msg.t === 'form') return obey({ cmd: msg.t, shape: msg.shape, spacing: msg.spacing });
  if (msg.t === 'stopFollow') {
    // Also those still waiting to arm: whoever takes over decides who starts.
    lifts.clear();
    return endFollow();
  }
  setFormation(null);
  socket.close();
  setTimeout(() => process.exit(0), 200);
});
