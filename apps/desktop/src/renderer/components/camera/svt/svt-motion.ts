/**
 * Turns uneven telemetry into continuous camera motion.
 *
 * A radio link delivers samples late and in bunches, so the moment a sample
 * arrives says little about when it was true. Every sample is placed on the
 * vehicle's own clock instead, attitude and position on the same one, and
 * carried forward to the frame being drawn. When a new sample disagrees with
 * what is on screen only the difference fades out: steady motion never lags.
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

/** Longest stretch a sample is carried forward, seconds. */
const ATT_CARRY_S = 0.8;
/** Roll and pitch rates reverse quickly, so their effect tapers off; a turn holds. */
const TILT_RATE_FADE_S = 0.3;
const ATT_FADE_S = 0.15;

export class AttitudeTrack {
  private sample: { t: number; v: AttitudeInput; rates: EulerRates } | null = null;
  private residual = { roll: 0, pitch: 0, heading: 0 };
  private shown: { roll: number; pitch: number; heading: number } | null = null;
  private frameAt = 0;
  private fresh = false;

  push(t: number, v: AttitudeInput): void {
    if (this.sample && t < this.sample.t) return;
    this.sample = { t, v, rates: eulerRatesFromBody(v.rollDeg, v.pitchDeg, { p: v.rollRate, q: v.pitchRate, r: v.yawRate }) };
    this.fresh = true;
  }

  clear(): void {
    this.sample = null;
    this.shown = null;
  }

  at(now: number): AttitudeInput | null {
    const s = this.sample;
    if (!s) return null;
    const dt = Math.min(ATT_CARRY_S, Math.max(0, (now - s.t) / 1000));
    const tilt = TILT_RATE_FADE_S * (1 - Math.exp(-dt / TILT_RATE_FADE_S));
    const roll = s.v.rollDeg + s.rates.rollRate * tilt;
    const pitch = s.v.pitchDeg + s.rates.pitchRate * tilt;
    const heading = s.v.headingDeg + s.rates.yawRate * dt;
    const keep = Math.exp(-Math.min(0.1, Math.max(0, (now - this.frameAt) / 1000)) / ATT_FADE_S);
    if (!this.shown) this.residual = { roll: 0, pitch: 0, heading: 0 };
    else if (this.fresh) {
      this.residual = {
        roll: angleDelta(this.shown.roll, roll) * keep,
        pitch: angleDelta(this.shown.pitch, pitch) * keep,
        heading: angleDelta(this.shown.heading, heading) * keep,
      };
    } else {
      this.residual = { roll: this.residual.roll * keep, pitch: this.residual.pitch * keep, heading: this.residual.heading * keep };
    }
    this.fresh = false;
    this.frameAt = now;
    this.shown = { roll: roll + this.residual.roll, pitch: pitch + this.residual.pitch, heading: heading + this.residual.heading };
    return { ...s.v, rollDeg: this.shown.roll, pitchDeg: this.shown.pitch, headingDeg: ((this.shown.heading % 360) + 360) % 360 };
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

const POS_CARRY_S = 2;
/** A correction is spread so that it takes at most this share of the forward speed: the view slows down, it never backs up. */
const CORRECTION_SPEED_SHARE = 0.6;
const POS_FADE_MIN_S = 0.15;
const POS_FADE_MAX_S = 1;

export class PositionTrack {
  private sample: { t: number; v: PositionInput } | null = null;
  private residual = { n: 0, e: 0, alt: 0, agl: 0 };
  private fadeS = POS_FADE_MIN_S;
  private shown: PositionInput | null = null;
  private frameAt = 0;
  private fresh = false;

  constructor(private readonly snapM: number) {}

  push(t: number, v: PositionInput): void {
    if (this.sample && t < this.sample.t) return;
    this.sample = { t, v };
    this.fresh = true;
  }

  clear(): void {
    this.sample = null;
    this.shown = null;
  }

  at(now: number): PositionInput | null {
    const s = this.sample;
    if (!s) return null;
    const dt = Math.min(POS_CARRY_S, Math.max(0, (now - s.t) / 1000));
    const mLon = metersPerDegLon(s.v.lat);
    const climb = -s.v.vD * dt;
    const target = {
      ...s.v,
      lat: s.v.lat + (s.v.vN * dt) / M_PER_DEG_LAT,
      lon: s.v.lon + (s.v.vE * dt) / mLon,
      altMsl: s.v.altMsl + climb,
      agl: s.v.agl + climb,
    };
    const frameS = Math.min(0.1, Math.max(0, (now - this.frameAt) / 1000));
    if (!this.shown) this.residual = { n: 0, e: 0, alt: 0, agl: 0 };
    else if (this.fresh) {
      const n = (this.shown.lat - target.lat) * M_PER_DEG_LAT + s.v.vN * frameS;
      const e = (this.shown.lon - target.lon) * mLon + s.v.vE * frameS;
      const off = Math.hypot(n, e);
      const speed = Math.hypot(s.v.vN, s.v.vE);
      const ahead = speed > 0.5 ? (n * s.v.vN + e * s.v.vE) / speed : 0;
      this.fadeS = Math.min(POS_FADE_MAX_S, Math.max(POS_FADE_MIN_S, ahead / (CORRECTION_SPEED_SHARE * Math.max(speed, 0.5))));
      this.residual = off > this.snapM
        ? { n: 0, e: 0, alt: 0, agl: 0 }
        : { n, e, alt: this.shown.altMsl - target.altMsl, agl: this.shown.agl - target.agl };
    } else {
      const keep = Math.exp(-frameS / this.fadeS);
      const r = this.residual;
      this.residual = { n: r.n * keep, e: r.e * keep, alt: r.alt * keep, agl: r.agl * keep };
    }
    this.fresh = false;
    this.frameAt = now;
    this.shown = {
      ...target,
      lat: target.lat + this.residual.n / M_PER_DEG_LAT,
      lon: target.lon + this.residual.e / mLon,
      altMsl: target.altMsl + this.residual.alt,
      agl: target.agl + this.residual.agl,
    };
    return this.shown;
  }
}
