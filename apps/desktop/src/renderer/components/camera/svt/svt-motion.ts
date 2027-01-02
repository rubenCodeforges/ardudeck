/**
 * Turns uneven telemetry into continuous camera motion.
 *
 * A radio link delivers samples late and in bunches, so the moment a sample
 * arrives says little about when it was true. Every sample is placed on the
 * vehicle's own clock instead, attitude and position on the same one, and
 * carried forward to the frame being drawn. When a new sample disagrees with
 * what is on screen only the difference fades out, in speed as well as in
 * place: steady motion never lags and a correction is never a jerk.
 *
 * A slow link leaves up to a second to fill. Speed alone overshoots every stop
 * and cuts every turn then, so the lean of the aircraft, which arrives more
 * often, says how the speed is changing.
 */
import { angleDelta, eulerRatesFromBody, type EulerRates } from './svt-pose-buffer';
import { M_PER_DEG_LAT, metersPerDegLon } from './svt-terrain';

/** Offset growth allowed per second, far above any crystal drift, so one early packet does not rule forever. */
const OFFSET_RISE_MS_PER_S = 5;
/** Lateness past this is a paused or restarted source, not a slow link. */
const MAX_LATE_MS = 1000;

/** Maps the vehicle's boot clock to local time, using the least delayed packets as the reference. */
export class VehicleClock {
  private offset: number | null = null;
  private lastBoot = 0;
  private lastArrival = 0;

  /** Local instant (ms) at which a sample stamped `bootMs` was true. */
  toLocal(bootMs: number | undefined, arrivedAt: number): number {
    if (bootMs === undefined || bootMs <= 0) return arrivedAt;
    const measured = arrivedAt - bootMs;
    if (this.offset === null || bootMs < this.lastBoot - MAX_LATE_MS) {
      this.offset = measured;
    } else {
      const risen = this.offset + ((arrivedAt - this.lastArrival) / 1000) * OFFSET_RISE_MS_PER_S;
      this.offset = Math.max(Math.min(measured, risen), measured - MAX_LATE_MS);
    }
    this.lastBoot = bootMs;
    this.lastArrival = arrivedAt;
    return bootMs + this.offset;
  }
}

/** Typical spacing of recent samples, ms; NaN until there are enough. */
export class RateMeter {
  private times: number[] = [];

  add(arrivedAt: number): void {
    this.times.push(arrivedAt);
    if (this.times.length > 40) this.times.shift();
  }

  /** Samples per second over the recent past, or NaN when there is too little to tell. */
  hz(now: number): number {
    const recent = this.times.filter((t) => now - t < 5000);
    if (recent.length < 4) return NaN;
    const span = recent[recent.length - 1]! - recent[0]!;
    return span > 1500 ? ((recent.length - 1) * 1000) / span : NaN;
  }
}

export interface AttitudeInput {
  rollDeg: number;
  pitchDeg: number;
  headingDeg: number;
  /** Body rates, deg/s. */
  rollRate: number;
  pitchRate: number;
  yawRate: number;
}

/** A difference that dies out without a step in value or in speed. */
class Fade {
  private e = 0;
  private v = 0;
  private from = 0;

  constructor(private readonly perS: number) {}

  start(now: number, e: number, v: number): void {
    this.from = now;
    this.e = e;
    this.v = v;
  }

  at(now: number): { e: number; v: number } {
    const t = Math.max(0, now - this.from) / 1000;
    const k = Math.exp(-this.perS * t);
    const b = this.v + this.perS * this.e;
    return { e: (this.e + b * t) * k, v: (b - this.perS * (this.e + b * t)) * k };
  }
}

/** Value and slope between two samples that carry their own slopes; `h` seconds apart. */
function between(a: number, va: number, b: number, vb: number, h: number, u: number): { x: number; v: number } {
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    x: (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * h * va + (3 * u2 - 2 * u3) * b + (u3 - u2) * h * vb,
    v: ((6 * u2 - 6 * u) * (a - b)) / h + (3 * u2 - 4 * u + 1) * va + (3 * u2 - 2 * u) * vb,
  };
}

/** Longest stretch a sample is carried forward, seconds. */
const ATT_CARRY_S = 0.8;
/** Roll and pitch rates reverse quickly, so their effect tapers off; a turn holds longer. */
const TILT_RATE_FADE_S = 0.2;
const YAW_RATE_FADE_S = 1.5;
const ATT_FADE_PER_S = 20;

interface AttSample { t: number; v: AttitudeInput; rates: EulerRates }
interface Angles { roll: number; pitch: number; heading: number }

export class AttitudeTrack {
  private samples: AttSample[] = [];
  private fades = { roll: new Fade(ATT_FADE_PER_S), pitch: new Fade(ATT_FADE_PER_S), heading: new Fade(ATT_FADE_PER_S) };
  private aim: { now: number; x: Angles; v: Angles } | null = null;
  private fresh = false;

  push(t: number, v: AttitudeInput): void {
    const last = this.samples[this.samples.length - 1];
    if (last && t <= last.t) return;
    this.samples.push({ t, v, rates: eulerRatesFromBody(v.rollDeg, v.pitchDeg, { p: v.rollRate, q: v.pitchRate, r: v.yawRate }) });
    if (this.samples.length > 60) this.samples.shift();
    this.fresh = true;
  }

  clear(): void {
    this.samples = [];
    this.aim = null;
  }

  /** When the newest sample was true, or NaN. */
  newestAt(): number {
    return this.samples[this.samples.length - 1]?.t ?? NaN;
  }

  /** Best knowledge of the attitude at an instant, without the fading. */
  known(at: number): { x: Angles; v: Angles } | null {
    const list = this.samples;
    const s = list[list.length - 1];
    if (!s) return null;
    if (at < s.t && list.length > 1) {
      let i = list.length - 1;
      while (i > 1 && list[i - 1]!.t > at) i--;
      const a = list[i - 1]!;
      const b = list[i]!;
      const h = (b.t - a.t) / 1000;
      const u = Math.max(0, (at - a.t) / 1000 / h);
      const roll = between(a.v.rollDeg, a.rates.rollRate, a.v.rollDeg + angleDelta(b.v.rollDeg, a.v.rollDeg), b.rates.rollRate, h, u);
      const pitch = between(a.v.pitchDeg, a.rates.pitchRate, b.v.pitchDeg, b.rates.pitchRate, h, u);
      const heading = between(a.v.headingDeg, a.rates.yawRate, a.v.headingDeg + angleDelta(b.v.headingDeg, a.v.headingDeg), b.rates.yawRate, h, u);
      return { x: { roll: roll.x, pitch: pitch.x, heading: heading.x }, v: { roll: roll.v, pitch: pitch.v, heading: heading.v } };
    }
    const dt = Math.min(ATT_CARRY_S, Math.max(0, (at - s.t) / 1000));
    const tilt = Math.exp(-dt / TILT_RATE_FADE_S);
    const yaw = Math.exp(-dt / YAW_RATE_FADE_S);
    return {
      x: {
        roll: s.v.rollDeg + s.rates.rollRate * TILT_RATE_FADE_S * (1 - tilt),
        pitch: s.v.pitchDeg + s.rates.pitchRate * TILT_RATE_FADE_S * (1 - tilt),
        heading: s.v.headingDeg + s.rates.yawRate * YAW_RATE_FADE_S * (1 - yaw),
      },
      v: { roll: s.rates.rollRate * tilt, pitch: s.rates.pitchRate * tilt, heading: s.rates.yawRate * yaw },
    };
  }

  /** What to show at `now`. */
  at(now: number): AttitudeInput | null {
    const k = this.known(now);
    const s = this.samples[this.samples.length - 1];
    if (!k || !s) return null;
    const was = this.aim;
    if (!was) for (const f of Object.values(this.fades)) f.start(now, 0, 0);
    else if (this.fresh) {
      const dt = Math.min(0.1, Math.max(0, now - was.now) / 1000);
      for (const a of ['roll', 'pitch', 'heading'] as const) {
        const left = this.fades[a].at(now);
        this.fades[a].start(now, angleDelta(was.x[a] + was.v[a] * dt + left.e, k.x[a]), was.v[a] + left.v - k.v[a]);
      }
    }
    this.fresh = false;
    const f = { roll: this.fades.roll.at(now), pitch: this.fades.pitch.at(now), heading: this.fades.heading.at(now) };
    const x = { roll: k.x.roll + f.roll.e, pitch: k.x.pitch + f.pitch.e, heading: k.x.heading + f.heading.e };
    this.aim = { now, ...k };
    return { ...s.v, rollDeg: x.roll, pitchDeg: x.pitch, headingDeg: ((x.heading % 360) + 360) % 360 };
  }
}

export interface PositionInput {
  lat: number;
  lon: number;
  altMsl: number;
  agl: number;
  /** NED velocity, m/s. */
  vN: number;
  vE: number;
  vD: number;
}

/** What the lean of the aircraft says about its acceleration: a copter's both ways, a wing's only sideways. */
export type LeanKind = 'copter' | 'wing' | 'none';

const POS_CARRY_S = 2;
const LEAN_STEP_S = 0.05;
const MAX_LEAN_DEG = 50;
const G = 9.81;
/** Wind, drag and trim: whatever the speed did that the lean did not explain, averaged over a few fixes. */
const LEAN_BIAS_SHARE = 1;
const POS_FADE_PER_S = 7;
const CLIMB_FADE_S = 1;

interface PosSample { t: number; v: PositionInput }
interface Carried { n: number; e: number; up: number; vN: number; vE: number; vUp: number }

export class PositionTrack {
  private sample: PosSample | null = null;
  private bias = { n: 0, e: 0 };
  private fades = { n: new Fade(POS_FADE_PER_S), e: new Fade(POS_FADE_PER_S), alt: new Fade(POS_FADE_PER_S), agl: new Fade(POS_FADE_PER_S) };
  private aim: { now: number; p: PositionInput; c: Carried } | null = null;
  private fresh = false;
  private leanAt = NaN;

  constructor(private readonly snapM: number, private readonly lean: AttitudeTrack | null = null, private readonly kind: () => LeanKind = () => 'none') {}

  push(t: number, v: PositionInput): void {
    const last = this.sample;
    if (last && t <= last.t) return;
    const h = last ? (t - last.t) / 1000 : 0;
    if (last && h < POS_CARRY_S && h > 0.05) {
      const expected = this.carry(last, h);
      const share = Math.min(1, LEAN_BIAS_SHARE * h);
      this.bias.n = clamp(this.bias.n + ((v.vN - expected.vN) / h) * share, 4);
      this.bias.e = clamp(this.bias.e + ((v.vE - expected.vE) / h) * share, 4);
    } else this.bias = { n: 0, e: 0 };
    this.sample = { t, v };
    this.fresh = true;
  }

  clear(): void {
    this.sample = null;
    this.aim = null;
    this.bias = { n: 0, e: 0 };
  }

  newestAt(): number {
    return this.sample?.t ?? NaN;
  }

  private leanAccel(at: number): { n: number; e: number } | null {
    const kind = this.kind();
    const a = kind === 'none' ? null : this.lean?.known(at)?.x;
    if (!a) return null;
    const side = G * Math.tan((clamp(a.roll, MAX_LEAN_DEG) * Math.PI) / 180);
    const ahead = kind === 'copter' ? -G * Math.tan((clamp(a.pitch, MAX_LEAN_DEG) * Math.PI) / 180) : 0;
    const h = (a.heading * Math.PI) / 180;
    return { n: ahead * Math.cos(h) - side * Math.sin(h), e: ahead * Math.sin(h) + side * Math.cos(h) };
  }

  /** Metres moved and speed reached `dt` seconds after a fix. */
  private carry(s: PosSample, dt: number): Carried {
    const c: Carried = { n: 0, e: 0, up: -s.v.vD * CLIMB_FADE_S * (1 - Math.exp(-dt / CLIMB_FADE_S)), vN: s.v.vN, vE: s.v.vE, vUp: -s.v.vD * Math.exp(-dt / CLIMB_FADE_S) };
    for (let t = 0; t < dt; t += LEAN_STEP_S) {
      const d = Math.min(LEAN_STEP_S, dt - t);
      const a = this.leanAccel(s.t + (t + d / 2) * 1000);
      const aN = a ? a.n + this.bias.n : 0;
      const aE = a ? a.e + this.bias.e : 0;
      c.n += (c.vN + (aN * d) / 2) * d;
      c.e += (c.vE + (aE * d) / 2) * d;
      c.vN += aN * d;
      c.vE += aE * d;
    }
    return c;
  }

  at(now: number): PositionInput | null {
    const s = this.sample;
    if (!s) return null;
    const mLon = metersPerDegLon(s.v.lat);
    const c = this.carry(s, Math.min(POS_CARRY_S, Math.max(0, (now - s.t) / 1000)));
    const target = { ...s.v, lat: s.v.lat + c.n / M_PER_DEG_LAT, lon: s.v.lon + c.e / mLon, altMsl: s.v.altMsl + c.up, agl: s.v.agl + c.up };
    // A new attitude changes the carried path too, and has to come in just as gently as a new fix.
    const leanAt = this.lean?.newestAt() ?? NaN;
    if (leanAt !== this.leanAt && this.kind() !== 'none') this.fresh = true;
    this.leanAt = leanAt;
    const was = this.aim;
    const still = (): void => { for (const f of Object.values(this.fades)) f.start(now, 0, 0); };
    if (!was) still();
    else if (this.fresh) {
      const dt = Math.min(0.1, Math.max(0, now - was.now) / 1000);
      const left = { n: this.fades.n.at(now), e: this.fades.e.at(now), alt: this.fades.alt.at(now), agl: this.fades.agl.at(now) };
      const n = (was.p.lat - target.lat) * M_PER_DEG_LAT + was.c.vN * dt + left.n.e;
      const e = (was.p.lon - target.lon) * mLon + was.c.vE * dt + left.e.e;
      if (Math.hypot(n, e) > this.snapM) still();
      else {
        const up = was.c.vUp - c.vUp;
        this.fades.n.start(now, n, was.c.vN + left.n.v - c.vN);
        this.fades.e.start(now, e, was.c.vE + left.e.v - c.vE);
        this.fades.alt.start(now, was.p.altMsl - target.altMsl + was.c.vUp * dt + left.alt.e, up + left.alt.v);
        this.fades.agl.start(now, was.p.agl - target.agl + was.c.vUp * dt + left.agl.e, up + left.agl.v);
      }
    }
    this.fresh = false;
    const f = { n: this.fades.n.at(now), e: this.fades.e.at(now), alt: this.fades.alt.at(now), agl: this.fades.agl.at(now) };
    this.aim = { now, p: target, c };
    return { ...target, lat: target.lat + f.n.e / M_PER_DEG_LAT, lon: target.lon + f.e.e / mLon, altMsl: target.altMsl + f.alt.e, agl: target.agl + f.agl.e };
  }
}

function clamp(v: number, max: number): number {
  return Math.max(-max, Math.min(max, v));
}
