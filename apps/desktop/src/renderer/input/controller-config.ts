import type { AxisCalibration } from '../utils/pseudo-tx';
import { genericDrawing } from './controllers/generic';
import type { DeviceShape, DrawnController, GenericId, Part, PartBind } from './controllers/types';
import { drawnController, GENERIC_IDS, isRadio, isRoverController, type LayoutId } from './input-catalog';

export type StickMode = 1 | 2;
export type PrimaryFn = 'roll' | 'pitch' | 'throttle' | 'yaw' | 'steer' | 'gas' | 'brake';
export const PRIMARY_FNS: readonly string[] = ['roll', 'pitch', 'throttle', 'yaw', 'steer', 'gas', 'brake'];

/** What one control on one controller does. */
export interface PartConfig {
  bind: PartBind;
  /** '' or a PrimaryFn, 'chN', 'arm', 'disarm', 'mode', 'modes', 'rtl', 'land', 'release'. */
  fn: string;
  rev: boolean;
  /** Deadband and expo in percent. */
  db: number;
  ex: number;
  mode: string;
  modes: string[];
  /** A button on a channel flips it on each press instead of only while held. */
  toggle: boolean;
  /** Pedals: which end the axis rests at. 0 learns it from the first end seen. */
  rest: -1 | 0 | 1;
}

export interface ControllerProfile {
  name: string;
  layout: LayoutId;
  typical: boolean;
  /** False once the pilot pressed Ignore. */
  use: boolean;
  /** The pilot has seen this controller's notice, so the next one is short. */
  seen: boolean;
  /** The sticks questions were answered. */
  taught: boolean;
  stickMode: StickMode;
  /** Only what differs from the standard layout. */
  changes: Record<string, Partial<PartConfig>>;
  calibration: Record<string, AxisCalibration>;
  shape: DeviceShape | null;
}

export function newProfile(name: string, layout: LayoutId, typical: boolean): ControllerProfile {
  return { name, layout, typical, use: true, seen: false, taught: false, stickMode: 2, changes: {}, calibration: {}, shape: null };
}

export interface ControllerDrawing extends DrawnController { art: string | null }

const drawings = new WeakMap<ControllerProfile, ControllerDrawing>();

/** The controller's parts; `art` is null for the drawn models, whose picture loads separately. */
export function drawingOf(p: ControllerProfile): ControllerDrawing {
  let d = drawings.get(p);
  if (!d) {
    const drawn = drawnController(p.layout);
    d = drawn ? { ...drawn, name: p.name, art: null } : genericDrawing(p.layout as GenericId, p.name, p.shape);
    drawings.set(p, d);
  }
  return d;
}

const DEFAULT_MODES = ['Loiter', 'AltHold', 'Stabilize'];
const DEFAULT_ROVER_MODES = ['Manual', 'Steering', 'Auto'];

function presetOf(part: Part, rover: boolean, generic: boolean): PartConfig {
  return {
    bind: part.u ? ['x', 0] : part.bind,
    fn: part.fn,
    rev: part.rev === 1,
    db: part.kind === 'ax' ? (part.fn === 'steer' ? 2 : 4) : 0,
    ex: 0,
    mode: part.mode ?? (rover ? 'Manual' : 'Loiter'),
    modes: part.modes ?? (rover ? DEFAULT_ROVER_MODES : DEFAULT_MODES),
    toggle: false,
    rest: part.kind === 'pd' && !part.u && !generic ? 1 : 0,
  };
}

type ConfigMap = Record<string, PartConfig>;

/** Swap the two vertical sticks; on a radio the axes stay with the function, so the binding moves along. */
function swapVerticals(cfg: ConfigMap, radio: boolean): void {
  const a = cfg['ly'];
  const b = cfg['ry'];
  if (!a || !b) return;
  cfg['ly'] = { ...a, fn: b.fn, rev: b.rev, ...(radio ? { bind: b.bind } : {}) };
  cfg['ry'] = { ...b, fn: a.fn, rev: a.rev, ...(radio ? { bind: a.bind } : {}) };
}

function standardConfig(p: ControllerProfile): ConfigMap {
  const rover = isRoverController(p.layout);
  const cfg: ConfigMap = {};
  for (const part of drawingOf(p).parts) cfg[part.id] = presetOf(part, rover, GENERIC_IDS.has(p.layout));
  if (p.stickMode === 1) swapVerticals(cfg, isRadio(p.layout));
  return cfg;
}

export const BLANK_CONTROL: PartConfig = { bind: ['x', 0], fn: '', rev: false, db: 0, ex: 0, mode: 'Loiter', modes: DEFAULT_MODES, toggle: false, rest: 0 };

const configs = new WeakMap<ControllerProfile, ConfigMap>();

/** Every control of a controller, standard layout plus the pilot's changes. Controls that are not drawn have ids like "raw:a5". */
export function configOf(p: ControllerProfile): ConfigMap {
  let cfg = configs.get(p);
  if (!cfg) {
    cfg = standardConfig(p);
    for (const [id, change] of Object.entries(p.changes)) cfg[id] = { ...(cfg[id] ?? BLANK_CONTROL), ...change };
    configs.set(p, cfg);
  }
  return cfg;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function withConfig(p: ControllerProfile, cfg: ConfigMap): ControllerProfile {
  const base = standardConfig(p);
  const changes: ControllerProfile['changes'] = {};
  for (const [id, c] of Object.entries(cfg)) {
    const from = base[id] ?? BLANK_CONTROL;
    const diff = Object.fromEntries(Object.entries(c).filter(([k, v]) => !same(v, from[k as keyof PartConfig]))) as Partial<PartConfig>;
    if (Object.keys(diff).length) changes[id] = diff;
  }
  return { ...p, changes };
}

export function withStickMode(p: ControllerProfile, mode: StickMode): ControllerProfile {
  if (p.stickMode === mode) return p;
  const cfg = { ...configOf(p) };
  swapVerticals(cfg, isRadio(p.layout));
  return withConfig({ ...p, stickMode: mode }, cfg);
}

/** Only one control may hold a channel; giving it away clears the previous holder, whose id is returned. */
export function withFunction(p: ControllerProfile, id: string, fn: string): { profile: ControllerProfile; from: string | null } {
  const cfg = { ...configOf(p) };
  const cur = cfg[id] ?? BLANK_CONTROL;
  let from: string | null = null;
  if (PRIMARY_FNS.includes(fn) || fn.startsWith('ch')) {
    for (const [other, c] of Object.entries(cfg)) {
      if (other !== id && c.fn === fn) {
        cfg[other] = { ...c, fn: '' };
        from = other;
      }
    }
  }
  cfg[id] = { ...cur, fn };
  return { profile: withConfig(p, cfg), from };
}

/** A pedal and a plain axis can read the same input, as can a trigger and a button. */
const inputOf = (b: PartBind): string => `${b[0] === 'p' ? 'a' : b[0] === 't' ? 'b' : b[0]}${b.slice(1).join()}`;
const sameBind = (a: PartBind, b: PartBind): boolean => inputOf(a) === inputOf(b);

/** Point a control at the input that just moved. A control that held that input takes the old one, so none is read twice. */
export function withBind(p: ControllerProfile, id: string, bind: PartBind, extra: Partial<PartConfig> = {}): ControllerProfile {
  const cfg = { ...configOf(p) };
  const cur = cfg[id] ?? BLANK_CONTROL;
  for (const [other, c] of Object.entries(cfg)) {
    if (other === id || !sameBind(c.bind, bind)) continue;
    if (other.startsWith('raw:')) {
      delete cfg[other];
      if (c.fn && !extra.fn) extra = { ...extra, fn: c.fn };
    } else {
      cfg[other] = { ...c, bind: c.bind[0] === 'p' && cur.bind[0] === 'a' ? ['p', cur.bind[1]] : cur.bind };
    }
  }
  cfg[id] = { ...cur, ...extra, bind };
  return withConfig(p, cfg);
}

export const isIdentified = (c: PartConfig | undefined): boolean => !!c && c.bind[0] !== 'x';

/** Sticks this controller still has to be asked about before it can fly, in the order they are asked. */
export function questionsFor(p: ControllerProfile): PrimaryFn[] {
  if (p.taught) return [];
  if (p.layout === 'wheel') return ['steer', 'gas', 'brake'];
  if (GENERIC_IDS.has(p.layout)) return ['throttle', 'yaw', 'pitch', 'roll'];
  const cfg = configOf(p);
  const open = drawingOf(p).parts.filter((part) => PRIMARY_FNS.includes(part.fn) && cfg[part.id]?.fn === part.fn && !isIdentified(cfg[part.id])).map((part) => part.fn);
  return (['steer', 'throttle', 'yaw', 'pitch', 'roll', 'gas', 'brake'] as PrimaryFn[]).filter((f) => open.includes(f));
}

export const isChanged = (p: ControllerProfile): boolean => Object.keys(p.changes).length > 0 || p.stickMode !== 2;

/** Back to how the model comes: no changes, questions or calibration. */
export const standardLayout = (p: ControllerProfile): ControllerProfile => ({ ...newProfile(p.name, p.layout, p.typical), shape: p.shape, use: p.use, seen: true });
