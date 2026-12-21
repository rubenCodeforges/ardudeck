import { calibrateAxis, RC_CHANNEL_COUNT, RC_MID, shapeAxis, toPwm, type ChannelSource, type RcFunctionMap } from '../utils/pseudo-tx';
import { configOf, drawingOf, PRIMARY_FNS, questionsFor, type ControllerProfile, type PartConfig, type PrimaryFn } from './controller-config';
import type { PartBind, PartKind } from './controllers/types';
import { isCockpitPart, isRadio, type LayoutId } from './input-catalog';

export interface LiveDevice {
  key: string;
  name: string;
  layout: LayoutId;
  typical: boolean;
  /** False while only the USB bus knows it: no input arrives until the first button press. */
  awake: boolean;
  origin: 'gamepad' | 'hid' | 'usb';
  axes: readonly number[];
  /** Analog value of each button, 0 to 1. */
  buttons: readonly number[];
}

export type RawInput = Pick<LiveDevice, 'axes' | 'buttons'>;

const PRESSED = 0.5;
// A hat reports a value outside -1..1 while nothing is pressed.
const HAT_IDLE = 1.05;
const HAT_DIRS = [[7, 0, 1], [1, 2, 3], [3, 4, 5], [5, 6, 7]];
const GEARS = 7;

/** Which end each pedal rests at, learned from the first end it was seen at. */
const pedalRest = new Map<string, number>();
export const forgetPedals = (key: string): void => {
  for (const k of pedalRest.keys()) if (k.startsWith(`${key}/`)) pedalRest.delete(k);
};

function readPedal(key: string, axis: number, v: number, known: PartConfig['rest']): number {
  const id = `${key}/${axis}`;
  let rest = pedalRest.get(id);
  if (rest === undefined) {
    // Chromium reports 0 until the first report arrives, which would read as half pressed.
    if (known === 0 ? Math.abs(v) < 0.9 : v === 0) return 0;
    rest = known || Math.sign(v);
    pedalRest.set(id, rest);
  }
  return Math.max(0, Math.min(1, (1 - v * rest) / 2));
}

/** A control's value: -1..1 for axes and switches, 0..1 for buttons and pedals, 0..7 for a gear lever, null when the device has no such input. */
export function readControl(bind: PartBind, raw: RawInput, key = '', rest: PartConfig['rest'] = 0): number | null {
  switch (bind[0]) {
    case 'x':
      return null;
    case 'a':
      return raw.axes[bind[1]] ?? null;
    case 'b':
    case 't':
      return raw.buttons[bind[1]] ?? null;
    case 'p': {
      const v = raw.axes[bind[1]];
      return v === undefined ? null : readPedal(key, bind[1], v, rest);
    }
    case 'd': {
      const lo = raw.buttons[bind[1]];
      const hi = raw.buttons[bind[2]];
      return lo === undefined || hi === undefined ? null : lo > PRESSED ? -1 : hi > PRESSED ? 1 : 0;
    }
    case 'g': {
      if (raw.buttons.length < bind[1] + GEARS) return null;
      for (let i = 0; i < GEARS; i++) if (raw.buttons[bind[1] + i]! > PRESSED) return i + 1;
      return 0;
    }
    case 'h': {
      const v = raw.axes[bind[1]];
      if (v === undefined) return null;
      if (Math.abs(v) > HAT_IDLE) return 0;
      return HAT_DIRS[bind[2]]!.includes(Math.round((v + 1) * 3.5)) ? 1 : 0;
    }
  }
}

export const isSwitch = (k: PartKind): boolean => k === 's2' || k === 's3' || k === 's6' || k === 'gr';

/** Discrete position of a switch, gear lever or button. */
export function positionOf(kind: PartKind, v: number): number {
  if (kind === 'gr') return v;
  if (kind === 's3') return v < -0.33 ? 0 : v > 0.33 ? 2 : 1;
  if (kind === 's6') return Math.max(0, Math.min(5, Math.round((v + 1) * 2.5)));
  return v > PRESSED ? 1 : 0;
}

/** An axis after calibration, deadband, expo and reverse. */
export function shaped(v: number, c: Pick<PartConfig, 'db' | 'ex' | 'rev'>): number {
  return shapeAxis(v, { source: { kind: 'none' }, reverse: c.rev, trim: 0, deadband: c.db / 100, expo: c.ex / 100 });
}

/** The controllers that fly together right now: the one in charge, plus the rest of its cockpit. */
export function flyingTogether(devices: readonly LiveDevice[], profiles: Record<string, ControllerProfile>, active: string | null): LiveDevice[] {
  const lead = devices.find((d) => d.key === active);
  if (!lead) return [];
  if (!isCockpitPart(lead.layout)) return [lead];
  return [lead, ...devices.filter((d) => d !== lead && isCockpitPart(d.layout) && profiles[d.key]?.use !== false)];
}

export interface ChannelDrive {
  device: string;
  /** Control ids feeding this channel, the first one being the main one. */
  parts: string[];
  source: ChannelSource;
  reverse: boolean;
}

export interface DriveContext {
  roles: RcFunctionMap;
  /** Throttle runs backwards below centre on this vehicle. */
  reversible: boolean;
  /** RCn_REVERSED, 1-based. */
  isReversed: (channel: number) => boolean;
}

export interface DriveResult {
  channels: number[];
  /** Who drives each channel; null channels belong to the vehicle's own radio. */
  drives: Array<ChannelDrive | null>;
}

interface Source { device: LiveDevice; profile: ControllerProfile; cfg: Record<string, PartConfig>; kinds: Map<string, PartKind>; primaries: number }

const toggles = new Map<string, boolean>();
const wasPressed = new Map<string, boolean>();

const asSource = (b: PartBind, device: string): ChannelSource => {
  if (b[0] === 'd') return { kind: 'button3', low: b[1], high: b[2], device };
  if (b[0] === 'a' || b[0] === 'p' || b[0] === 'h') return { kind: 'axis', index: b[1], device };
  return { kind: 'button', index: b[1], device };
};

/** Every controller in use merged into one 16-channel transmitter. Channels nobody drives hold mid and are never sent. */
export function driveChannels(devices: readonly LiveDevice[], profiles: Record<string, ControllerProfile>, ctx: DriveContext): DriveResult {
  const channels = new Array<number>(RC_CHANNEL_COUNT).fill(RC_MID);
  const drives = new Array<ChannelDrive | null>(RC_CHANNEL_COUNT).fill(null);
  const sources: Source[] = devices.flatMap((device) => {
    const profile = profiles[device.key];
    if (!profile || !device.awake) return [];
    const cfg = configOf(profile);
    const kinds = new Map(drawingOf(profile).parts.map((p) => [p.id, p.kind]));
    return [{ device, profile, cfg, kinds, primaries: Object.values(cfg).filter((c) => PRIMARY_FNS.includes(c.fn) && c.bind[0] !== 'x').length }];
  });
  // Dedicated pedals or a throttle win over the twist grip and slider of a stick.
  sources.sort((a, b) => a.primaries - b.primaries);

  const valueOf = (s: Source, id: string, c: PartConfig): number | null => {
    const v = readControl(c.bind, s.device, s.device.key, c.rest);
    return v !== null && c.bind[0] === 'a' ? calibrateAxis(v, s.profile.calibration[String(c.bind[1])]) : v;
  };
  const find = (fn: string): { s: Source; id: string; c: PartConfig; v: number } | null => {
    for (const s of sources) {
      for (const [id, c] of Object.entries(s.cfg)) {
        if (c.fn !== fn) continue;
        const v = valueOf(s, id, c);
        if (v !== null) return { s, id, c, v };
      }
    }
    return null;
  };
  const put = (channel: number, value: number, s: Source, parts: string[], c: PartConfig, primary: boolean): void => {
    const i = Math.round(channel) - 1;
    if (i < 0 || i >= RC_CHANNEL_COUNT || drives[i]) return;
    // A radio already sends what this vehicle expects; anything else has to follow the vehicle's reversed channels.
    const flip = primary && !isRadio(s.device.layout) && ctx.isReversed(i + 1);
    channels[i] = toPwm(flip ? -value : value);
    drives[i] = { device: s.device.key, parts, source: asSource(c.bind, s.device.key), reverse: c.rev };
  };
  const level = (s: Source, id: string, c: PartConfig, v: number): number => {
    const kind = s.kinds.get(id) ?? (c.bind[0] === 'a' ? 'ax' : 'bt');
    if (c.bind[0] === 'p' || kind === 'tr') return v * 2 - 1;
    if (kind === 'ax') return shaped(v, c);
    if (kind === 's3') return (positionOf(kind, v) - 1) * (c.rev ? -1 : 1);
    if (kind === 's6') return positionOf(kind, v) / 2.5 - 1;
    if (kind === 'gr') return (v / GEARS) * 2 - 1;
    const down = positionOf(kind, v) === 1;
    if (kind !== 'bt' || !c.toggle) return (down ? 1 : -1) * (c.rev ? -1 : 1);
    const key = `${s.device.key}/${id}`;
    if (down && !wasPressed.get(key)) toggles.set(key, !toggles.get(key));
    wasPressed.set(key, down);
    return (toggles.get(key) ? 1 : -1) * (c.rev ? -1 : 1);
  };

  for (const fn of ['roll', 'pitch', 'throttle', 'yaw', 'steer'] as const) {
    const hit = find(fn);
    if (hit) put(ctx.roles[fn === 'steer' ? 'roll' : fn], level(hit.s, hit.id, hit.c, hit.v), hit.s, [hit.id], hit.c, true);
  }
  const gas = find('gas');
  const brake = find('brake');
  const pedal = gas ?? brake;
  if (pedal) {
    const push = (h: typeof gas): number => (!h ? 0 : h.c.bind[0] === 'p' ? h.v : (shaped(h.v, h.c) + 1) / 2);
    const net = push(gas) - push(brake);
    put(ctx.roles.throttle, ctx.reversible ? net : Math.max(0, net) * 2 - 1, pedal.s, [gas, brake].flatMap((h) => (h ? [h.id] : [])), pedal.c, true);
  }
  for (let ch = 5; ch <= RC_CHANNEL_COUNT; ch++) {
    const hit = find(`ch${ch}`);
    if (hit) put(ch, level(hit.s, hit.id, hit.c, hit.v), hit.s, [hit.id], hit.c, false);
  }
  // A radio streams its channels in order, so switches nobody identified still arrive on channels 5 to 8.
  for (const s of sources) {
    if (!isRadio(s.device.layout)) continue;
    const bound = new Set(Object.values(s.cfg).flatMap((c) => (c.bind[0] === 'a' ? [c.bind[1]] : [])));
    for (let axis = 4; axis < 8; axis++) {
      const v = s.device.axes[axis];
      if (v === undefined || bound.has(axis)) continue;
      const i = axis;
      if (drives[i]) continue;
      channels[i] = toPwm(v);
      drives[i] = { device: s.device.key, parts: [], source: { kind: 'axis', index: axis, device: s.device.key }, reverse: false };
    }
  }
  return { channels, drives };
}

export const needsQuestions = (p: ControllerProfile | undefined): boolean => !!p && questionsFor(p).length > 0;

/**
 * Browsers report zeros until a controller sends its first report, and then every axis jumps to its real position at once.
 * That jump is nobody moving a stick, so the baseline starts over from it.
 */
export function afterFirstReport(base: RawInput, now: RawInput): RawInput {
  const silent = base.axes.every((v) => v === 0 || Math.abs(v) > HAT_IDLE);
  const woke = now.axes.filter((v) => v !== 0 && Math.abs(v) <= HAT_IDLE).length;
  return silent && woke >= 2 ? { axes: [...now.axes], buttons: [...base.buttons] } : base;
}

/** The stick, slider or pedal that moved furthest since the baseline; hats are skipped. */
export function movedAxis(base: RawInput, now: RawInput, skip: ReadonlySet<number>, threshold = 0.5): { axis: number; delta: number } | null {
  let best: { axis: number; delta: number } | null = null;
  now.axes.forEach((v, axis) => {
    const b = base.axes[axis] ?? 0;
    if (skip.has(axis) || Math.abs(v) > HAT_IDLE || Math.abs(b) > HAT_IDLE) return;
    const delta = v - b;
    if (Math.abs(delta) > Math.abs(best?.delta ?? threshold)) best = { axis, delta };
  });
  return best;
}

export interface LearnState { base: RawInput; first: number | null }

const NONE: ReadonlySet<string> = new Set();

/** Inputs that already belong to a control, as "a5" or "b3". */
export function inputsOf(binds: readonly PartBind[]): Set<string> {
  return new Set(binds.flatMap((b) => {
    if (b[0] === 'x') return [];
    if (b[0] === 'd') return [`b${b[1]}`, `b${b[2]}`];
    if (b[0] === 'g') return Array.from({ length: GEARS }, (_, i) => `b${b[1] + i}`);
    return [`${b[0] === 'b' || b[0] === 't' ? 'b' : 'a'}${b[1]}`];
  }));
}

/** Watches for the input behind a control the pilot is asked to move. A three-way switch made of two buttons needs both ends. */
export function learnControl(kind: PartKind, pair: boolean, st: LearnState, now: RawInput, taken: ReadonlySet<string> = NONE): { bind: PartBind; rest?: -1 | 1 } | 'otherWay' | null {
  const pressed = (i: number): boolean => !taken.has(`b${i}`) && (now.buttons[i] ?? 0) > PRESSED && !((st.base.buttons[i] ?? 0) > PRESSED);
  const button = now.buttons.findIndex((_, i) => i !== st.first && pressed(i));
  if (pair) {
    if (button < 0) return null;
    if (st.first === null) {
      st.first = button;
      st.base = { axes: st.base.axes, buttons: now.buttons.map(() => 0) };
      return 'otherWay';
    }
    return { bind: ['d', st.first, button] };
  }
  if (kind === 'gr') return button >= 0 ? { bind: ['g', button] } : null;
  for (let i = 0; i < now.axes.length; i++) {
    const v = now.axes[i]!;
    const b = st.base.axes[i] ?? 0;
    if (taken.has(`a${i}`) || Math.abs(v - b) <= 0.5) continue;
    if (Math.abs(v) > HAT_IDLE || Math.abs(b) > HAT_IDLE) {
      if (kind === 'bt' && Math.abs(v) <= HAT_IDLE) {
        const dir = Math.round((v + 1) * 3.5);
        if (dir % 2 === 0) return { bind: ['h', i, dir / 2] };
      }
      continue;
    }
    return kind === 'pd' ? { bind: ['p', i], rest: b < 0 ? -1 : 1 } : { bind: ['a', i] };
  }
  return button >= 0 ? { bind: [kind === 'tr' ? 't' : 'b', button] } : null;
}

/** Which function a question is answered for, and whether moving that way should read high. */
export const HIGH_WHEN_ASKED: Record<PrimaryFn, boolean> = { throttle: true, yaw: true, pitch: false, roll: true, steer: true, gas: true, brake: true };
