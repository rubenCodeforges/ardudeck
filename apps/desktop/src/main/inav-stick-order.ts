// iNav hides its channel map over MAVLink, so the pilot states it and the vehicle's own
// RC_CHANNELS (always roll, pitch, yaw, throttle) prove it before sticks are sent.
import { overrideChannels, RC_OVERRIDE_IGNORE, type StickChannelMap, type StickValues } from '../shared/rc-map.js';
import type { InavStickCheck, InavStickEvent } from '../shared/inav-stick-order.js';

const AXES = ['roll', 'pitch', 'throttle', 'yaw'] as const;
/** Four clearly different pulses, throttle at its lowest. */
const PROBE: StickValues = { roll: 1400, pitch: 1600, throttle: 1000, yaw: 1500 };
const READBACK_INDEX = { roll: 0, pitch: 1, yaw: 2, throttle: 3 } as const;
const PROBE_MS = 2500;
const PROBE_PERIOD_MS = 100;
const SETTLE_MS = 700;
const MISMATCHES_TO_BLOCK = 3;
const STREAM_GAP_MS = 1000;
const READBACK_FRESH_MS = 2000;

export interface StickOrderDeps {
  link(): object | null;
  readback(): { channels: number[]; at: number } | null;
  /** null while no heartbeat has said either way */
  armed(): boolean | null;
  send(channels: number[]): Promise<void>;
  notify(event: InavStickEvent): void;
}

export type StickGate = { ok: true; map: StickChannelMap } | { ok: false; reason: 'order' | 'throttle' };

export class InavStickOrder {
  private verified: { map: StickChannelMap; link: object } | null = null;
  private buttonsLink: object | null = null;
  private lastFrameAt = 0;
  private lastNeededAt = 0;
  private still: { sticks: StickValues; since: number } | null = null;
  private mismatches = 0;
  private comparedAt = 0;
  private warned = false;
  private checking = false;
  private streaming = false;
  /** Action button channels. They ride inside stick frames and never travel on their own. */
  private readonly held = new Map<number, number>();
  /** Released channels, handed back wherever the joystick itself sends nothing. */
  private readonly restore = new Map<number, number>();
  /** What iNav reported on a channel before a button first took it: the value to hand back. */
  private readonly before = new Map<number, number>();

  constructor(private readonly deps: StickOrderDeps) {}

  /** The confirmed map for the current link, null until checked. */
  map(): StickChannelMap | null {
    return this.verified && this.verified.link === this.deps.link() ? this.verified.map : null;
  }

  /** A joystick stream is running; when it ends the held buttons go with it. */
  setStreaming(on: boolean): void {
    this.streaming = on;
    // iNav keeps the last value of an ignored channel, so the next stream hands the old ones back
    if (on) return;
    this.held.clear();
    for (const [channel, value] of this.before) this.restore.set(channel, value);
  }

  /**
   * Hold (or drop) an action button channel. Refused without a verified live stream: any frame
   * counts to iNav as a live radio, and before the first one its sticks read full deflection.
   */
  hold(channel: number, pwm: number | null): boolean {
    if (pwm === null) {
      // "Ignore" would leave the channel where the button put it, so send the old value back
      const value = this.before.get(channel);
      this.held.delete(channel);
      if (value !== undefined) this.restore.set(channel, value);
      return true;
    }
    if (!this.streaming || !this.map() || channel <= 4) return false;
    if (!this.before.has(channel)) {
      const rc = this.deps.readback();
      const value = rc && Date.now() - rc.at < READBACK_FRESH_MS ? rc.channels[channel - 1] : undefined;
      if (value === undefined || value < 800 || value > 2200) return false;
      this.before.set(channel, value);
    }
    this.restore.delete(channel);
    this.held.set(channel, pwm);
    return true;
  }

  /** The stick frame with the held buttons on it. */
  withHeld(frame: number[]): number[] {
    return frame.map((v, i) => this.held.get(i + 1) ?? (v === RC_OVERRIDE_IGNORE ? this.restore.get(i + 1) ?? v : v));
  }

  /** Call for every stick frame before sending it. */
  gate(sticks: StickValues, now = Date.now()): StickGate {
    const map = this.map();
    if (!map || this.checking) {
      this.needed(now);
      return { ok: false, reason: 'order' };
    }
    const armed = this.deps.armed();
    // A new stream on the ground starts with the throttle down
    if (armed !== true && now - this.lastFrameAt > STREAM_GAP_MS && sticks.throttle !== RC_OVERRIDE_IGNORE && sticks.throttle > 1100) {
      return { ok: false, reason: 'throttle' };
    }
    this.lastFrameAt = now;
    if (this.stillMatches(sticks, now)) return { ok: true, map };
    if (armed === false) {
      this.verified = null;
      this.needed(now);
      return { ok: false, reason: 'order' };
    }
    // Armed: stopping the stream would start failsafe, so warn and keep sending
    if (!this.warned) {
      this.warned = true;
      this.deps.notify({ kind: 'mismatch' });
    }
    return { ok: true, map };
  }

  async check(map: StickChannelMap): Promise<InavStickCheck> {
    const link = this.deps.link();
    if (this.deps.armed() !== false) return { ok: false, reason: 'armed' };
    const channels = AXES.map((a) => map[a]);
    if (!link || new Set(channels).size !== 4 || channels.some((c) => c < 1 || c > 4)) return { ok: false, reason: 'silent' };

    this.verified = null;
    this.checking = true;
    try {
      const startedAt = Date.now();
      const frame = overrideChannels(PROBE, map);
      while (Date.now() - startedAt < PROBE_MS) {
        if (this.deps.armed() !== false) return { ok: false, reason: 'armed' };
        await this.deps.send(frame);
        await new Promise((r) => setTimeout(r, PROBE_PERIOD_MS));
      }
      const rc = this.deps.readback();
      if (!rc || rc.at < startedAt + SETTLE_MS) return { ok: false, reason: 'silent' };
      const seen = (axis: keyof StickValues) => rc.channels[READBACK_INDEX[axis]] ?? 0;
      if (AXES.every((a) => Math.abs(seen(a) - PROBE[a]) <= 10)) {
        // Old button values belong to the link they were read on
      if (this.buttonsLink !== link) {
        this.held.clear();
        this.restore.clear();
        this.before.clear();
        this.buttonsLink = link;
      }
      this.verified = { map, link };
        this.still = null;
        this.mismatches = 0;
        this.warned = false;
        this.lastFrameAt = 0;
        return { ok: true };
      }
      // Each raw channel got a different pulse, so where it turns up names what the channel drives
      const reported: Partial<StickChannelMap> = {};
      for (const sent of AXES) {
        const drives = AXES.find((a) => Math.abs(seen(a) - PROBE[sent]) <= 10);
        if (drives) reported[drives] = map[sent];
      }
      return AXES.every((a) => reported[a] !== undefined)
        ? { ok: false, reason: 'mismatch', reported: reported as StickChannelMap }
        : { ok: false, reason: 'silent' };
    } finally {
      this.checking = false;
    }
  }

  private needed(now: number): void {
    if (this.checking || now - this.lastNeededAt < 2000) return;
    this.lastNeededAt = now;
    this.deps.notify({ kind: 'needed' });
  }

  /** Compares only sticks that have been still long enough for the vehicle to echo them. */
  private stillMatches(sticks: StickValues, now: number): boolean {
    const moved = !this.still || AXES.some((a) => Math.abs(sticks[a] - this.still!.sticks[a]) > 10);
    if (moved) {
      this.still = { sticks, since: now };
      return true;
    }
    const rc = this.deps.readback();
    if (!rc || rc.at <= this.comparedAt || rc.at < this.still!.since + SETTLE_MS) return true;
    this.comparedAt = rc.at;
    const off = AXES.some((a) => {
      const want = this.still!.sticks[a];
      return want !== RC_OVERRIDE_IGNORE && Math.abs((rc.channels[READBACK_INDEX[a]] ?? 0) - want) > 25;
    });
    this.mismatches = off ? this.mismatches + 1 : 0;
    return this.mismatches < MISMATCHES_TO_BLOCK;
  }
}
