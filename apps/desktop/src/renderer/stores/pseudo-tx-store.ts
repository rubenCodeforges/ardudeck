// Every connected controller merged into one transmitter feeding SITL, the RC screens and, once taken, the vehicle.

import { useEffect } from 'react';
import { create } from 'zustand';
import { t as i18nT } from '../../shared/i18n/index.js';
import {
  RC_CHANNEL_COUNT,
  RC_MID,
  type AxisCalibration,
  type ChannelMap,
  type ChannelSource,
  type RawDevice,
  defaultMapping,
  virtualChannels,
  mappingFromRcFunctions,
  DEFAULT_RC_FUNCTIONS,
  type RcFunctionMap,
} from '../utils/pseudo-tx';
import { packDrivenChannels, packStickChannels } from '../utils/rc-vehicle-override';
import {
  claimRcOverride,
  releaseRcOverride,
  isTrainerActive,
  onTrainerActive,
  setTrainerActive,
} from '../utils/rc-source-arbiter';
import { useConnectionStore } from './connection-store';
import { useParameterStore } from './parameter-store';
import { useActiveVehicleStore } from './active-vehicle-store';
import { useSwarmSitlStore } from './swarm-sitl-store';
import { isSimVehicle } from '../lib/sim-vehicles';
import { identityFromGamepadId, matchController, isRoverController } from '../input/input-catalog';
import {
  BLANK_CONTROL, configOf, drawingOf, isChanged, newProfile, questionsFor, withBind, withConfig, withFunction,
  type ControllerProfile, type PrimaryFn,
} from '../input/controller-config';
import type { PartBind } from '../input/controllers/types';
import {
  driveChannels, flyingTogether, forgetPedals, HIGH_WHEN_ASKED, movedAxis, positionOf, readControl,
  type ChannelDrive, type LiveDevice, type RawInput,
} from '../input/input-engine';
import { hidSnapshots, startHid } from '../input/hid-source';
import { startUsbPresence, usbControllers } from '../input/usb-presence';
import { INPUT_SETTINGS_KEY, readInputSettings, writeInputSettings, type InputSettings } from '../input/input-settings';
import { runInputCommand, type InputCommand } from '../input/input-actions';
import { reversibleThrottle, type SafeAt } from '../utils/joystick-safety';
import { getVehicleClass } from '../../shared/telemetry-types';

const POLL_MS = 20;
/** While nobody looks at the sticks or flies with them, only plugging in and out matters. */
const IDLE_POLL_MS = 250;
const DISARM_HOLD_MS = 1000;

let vehicleFrameCount = 0;
let vehicleFpsWindowStart = 0;

const EMPTY_DEVICE: RawDevice = { axes: [], buttons: [] };
export const VIRTUAL_DEVICE_KEY = 'virtual';
const VIRTUAL_DEVICE_NAME = 'On-screen sticks'; // i18n-exempt: internal device id shown only as a fallback

export function rcFunctionsFromParams(): RcFunctionMap {
  const p = useParameterStore.getState().parameters;
  const read = (name: string, fallback: number) => {
    const v = p.get(name)?.value;
    return typeof v === 'number' && v >= 1 ? v : fallback;
  };
  return {
    roll: read('RCMAP_ROLL', DEFAULT_RC_FUNCTIONS.roll),
    pitch: read('RCMAP_PITCH', DEFAULT_RC_FUNCTIONS.pitch),
    throttle: read('RCMAP_THROTTLE', DEFAULT_RC_FUNCTIONS.throttle),
    yaw: read('RCMAP_YAW', DEFAULT_RC_FUNCTIONS.yaw),
  };
}

// Every pop-out is its own renderer, so on/off and the mapping travel through localStorage.
const ENABLED_KEY = 'ardudeck.pseudoTx.enabled';
const MAPPING_KEY = 'ardudeck.pseudoTx.mapping';

function readEnabledFlag(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeEnabledFlag(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  } catch {
    // Storage disabled: the switch still works in this window.
  }
}

function readStoredMapping(): ChannelMap[] | null {
  try {
    const raw = localStorage.getItem(MAPPING_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return defaultMapping().map((def, i) => {
      const m = parsed[i];
      if (!m || typeof m !== 'object') return def;
      return { ...def, ...(m as Partial<ChannelMap>) };
    });
  } catch {
    return null;
  }
}

/** Started by ArduDeck, or any other ArduPilot simulator: only simulator builds have this parameter. */
function vehicleIsSimulated(): boolean {
  const { connectionState } = useConnectionStore.getState();
  if (!connectionState.isConnected) return false;
  return connectionState.isSitl === true || isSimVehicle(useActiveVehicleStore.getState().activeVehicleKey) || useParameterStore.getState().parameters.has('SIM_SPEEDUP');
}

function api(): Window['electronAPI'] | undefined {
  return typeof window === 'undefined' ? undefined : window.electronAPI;
}

let appInFront = false;
let awake = false;
/** Covered windows are slowed down and stop seeing gamepads; not while a vehicle is flown from behind another window. */
function keepAwake(on: boolean): void {
  if (awake === on) return;
  awake = on;
  void api()?.joystickKeepAwake?.(on).catch(() => {});
}

/** Gamepads, HID devices and what USB reports, as one list with each controller once. */
function readDevices(): LiveDevice[] {
  const out: LiveDevice[] = [];
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads
    ? Array.from(navigator.getGamepads()).filter((p): p is Gamepad => p != null)
    : [];
  const ids = new Set<string>();
  for (const pad of pads) {
    const ident = identityFromGamepadId(pad.id);
    if (out.some((d) => d.key === ident.key)) continue;
    const standard = pad.mapping === 'standard';
    // The HID descriptor says more about what it is than the Gamepad API does.
    const match = (!standard && ident.id && hidSnapshots().find((h) => h.id === ident.id)?.match) || matchController(ident, standard);
    if (ident.id) ids.add(ident.id);
    out.push({
      key: ident.key, name: match.name, layout: match.layout, typical: match.typical, awake: true, origin: 'gamepad',
      axes: pad.axes, buttons: pad.buttons.map((b) => b.value || (b.pressed ? 1 : 0)),
    });
  }
  for (const h of hidSnapshots()) {
    if (out.some((d) => d.key === h.key) || ids.has(h.id)) continue;
    ids.add(h.id);
    out.push({ key: h.key, name: h.match.name, layout: h.match.layout, typical: h.match.typical, awake: true, origin: 'hid', axes: [...h.axes], buttons: [...h.buttons] });
  }
  for (const u of usbControllers()) {
    if (out.some((d) => d.key === u.key) || ids.has(u.id)) continue;
    out.push({ key: u.key, name: u.match.name, layout: u.match.layout, typical: u.match.typical, awake: false, origin: 'usb', axes: [], buttons: [] });
  }
  return out;
}

const sameInput = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const sameDevices = (a: readonly LiveDevice[], b: readonly LiveDevice[]): boolean =>
  a.length === b.length && a.every((d, i) => d.key === b[i]!.key && d.awake === b[i]!.awake && sameInput(d.axes, b[i]!.axes) && sameInput(d.buttons, b[i]!.buttons));

/** The old single mapping becomes the changes of the first controller that shows up. */
function adoptStoredMapping(p: ControllerProfile, mapping: ChannelMap[], key: string): ControllerProfile {
  const cfg = { ...configOf(p) };
  const roles = DEFAULT_RC_FUNCTIONS;
  for (const [id, c] of Object.entries(cfg)) if (isChannelFn(c.fn)) cfg[id] = { ...c, fn: '' };
  mapping.forEach((m, i) => {
    const src = m.source;
    if (src.kind === 'none' || (src.device && src.device !== key)) return;
    const bind: PartBind = src.kind === 'axis' ? ['a', src.index] : src.kind === 'button' ? ['b', src.index] : ['d', src.low, src.high];
    const id = Object.keys(cfg).find((k) => cfg[k]!.bind.join() === bind.join()) ?? rawId(bind);
    const role = (Object.keys(roles) as (keyof RcFunctionMap)[]).find((r) => roles[r] === i + 1);
    const cur = cfg[id] ?? { ...BLANK_CONTROL, bind };
    cfg[id] = { ...cur, fn: role ?? `ch${i + 1}`, rev: m.reverse, db: Math.round(m.deadband * 100), ex: Math.round(m.expo * 100) };
  });
  return withConfig({ ...p, taught: true }, cfg);
}

const rawId = (b: PartBind): string => `raw:${b[0]}${b.slice(1).join('-')}`;
const isChannelFn = (fn: string): boolean => fn.startsWith('ch') || ['roll', 'pitch', 'throttle', 'yaw', 'steer', 'gas', 'brake'].includes(fn);

/** What a 0-based channel is called in a controller's setup on this vehicle. */
function functionOfChannel(channel: number, rover: boolean): string {
  const roles = rcFunctionsFromParams();
  const role = (Object.keys(roles) as (keyof RcFunctionMap)[]).find((r) => roles[r] === channel + 1);
  return role ? (rover && role === 'roll' ? 'steer' : role) : `ch${channel + 1}`;
}

/** The notice shown when a controller turns up. */
export interface ControllerNotice { key: string; kind: 'ready' | 'saved' | 'unknown'; at: number }

interface PseudoTxState {
  /** The controller or on-screen sticks feed SITL and the RC screens. On while flying, or for on-screen sticks. */
  enabled: boolean;
  /** Something is there to fly with right now. */
  connected: boolean;
  /** Names of the controllers flying together, joined. */
  deviceName: string;
  /** Every controller plugged in, used or not. */
  devices: LiveDevice[];
  /** The controller in charge. */
  activeKey: string | null;
  settings: InputSettings;
  notice: ControllerNotice | null;

  channels: number[];
  /** Who drives each channel; null ones stay with the vehicle's own radio. */
  drives: Array<ChannelDrive | null>;
  virtualAxes: number[] | null;

  sendError: string | null;
  sentFrames: number;

  // Session-only by design (commands real aircraft): never persisted, never auto re-engaged.
  vehicleControl: boolean;
  /** The vehicle had a live radio of its own when control was taken, so letting go hands it back to that. */
  ownRadio: boolean;
  /** Controllers the pilot took control with; losing any of them releases the vehicle. */
  controlKeys: string[];
  setVirtualAxes: (axes: number[] | null) => void;
  vehicleSendError: string | null;
  vehicleFps: number;
  /** Last button command fired, for on-screen feedback. */
  lastAction: { kind: InputCommand | 'release'; mode?: string; ok: boolean; at: number } | null;

  /** 0-based channel waiting for a control to be moved. */
  learning: number | null;

  pollTimer: ReturnType<typeof setInterval> | null;

  enable: () => void;
  disable: () => void;
  enableVehicleControl: () => { ok: boolean; reason?: string };
  disableVehicleControl: (reason?: string, keepOutput?: boolean) => void;
  poll: () => void;
  startLearn: (channel: number) => void;
  cancelLearn: () => void;
  clearChannel: (channel: number) => void;
  reverseChannel: (channel: number) => void;
  setSafeAt: (channel: number, at: SafeAt) => void;
  updateSettings: (patch: Partial<InputSettings>) => void;

  /** Put this controller in charge and stop ignoring it. */
  pickController: (key: string) => void;
  ignoreController: (key: string) => void;
  dismissNotice: () => void;
  editController: (key: string, edit: (p: ControllerProfile) => ControllerProfile) => void;
}

const RC_OWNER_KEY = 'ardudeck.rcStickOwner';
const WINDOW_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random());

function announceStickOwner(): void {
  try { localStorage.setItem(RC_OWNER_KEY, `${WINDOW_ID}:${Date.now()}`); } catch { /* single window */ }
}

/** Last position of every control that fires commands, so only a change after taking control counts. */
const lastPosition = new Map<string, number>();
const pressStart = new Map<string, number>();
const holdFired = new Set<string>();
let learnBase: Map<string, RawInput> | null = null;
let fastTimer = false;
let watchers = 0;

const startedAt = Date.now();
const STARTUP_MS = 8000;

function vehicleContext(): { roles: RcFunctionMap; reversible: boolean; isReversed: (ch: number) => boolean } {
  const params = useParameterStore.getState().parameters;
  const param = (n: string): number | undefined => {
    const v = params.get(n)?.value;
    return typeof v === 'number' ? v : undefined;
  };
  const cs = useConnectionStore.getState().connectionState;
  const st = usePseudoTxStore.getState();
  const lead = st.devices.find((d) => d.key === st.activeKey);
  const reversible = cs.isConnected ? reversibleThrottle(getVehicleClass(cs.mavType, { qEnable: param('Q_ENABLE') }), param) : !!lead && isRoverController(lead.layout);
  return { roles: rcFunctionsFromParams(), reversible, isReversed: (ch) => param(`RC${ch}_REVERSED`) === 1 };
}

const NO_DRIVES = (): Array<ChannelDrive | null> => new Array<ChannelDrive | null>(RC_CHANNEL_COUNT).fill(null);
const sameDrives = (a: Array<ChannelDrive | null>, b: Array<ChannelDrive | null>): boolean =>
  a.every((d, i) => d === b[i] || (!!d && !!b[i] && d.device === b[i]!.device && d.reverse === b[i]!.reverse && d.parts.join() === b[i]!.parts.join()));

export const usePseudoTxStore = create<PseudoTxState>((set, get) => ({
  enabled: false,
  connected: false,
  deviceName: '',
  devices: [],
  activeKey: null,
  settings: readInputSettings(),
  notice: null,
  channels: Array(RC_CHANNEL_COUNT).fill(RC_MID),
  drives: NO_DRIVES(),
  virtualAxes: null,
  sendError: null,
  sentFrames: 0,
  vehicleControl: false,
  ownRadio: true,
  controlKeys: [],
  vehicleSendError: null,
  vehicleFps: 0,
  lastAction: null,
  learning: null,
  pollTimer: null,

  enable: () => {
    writeEnabledFlag(true);
    if (get().enabled) return;
    set({ enabled: true });
    retime();
    // Fed from the store's timer, not a panel effect, so SITL keeps getting sticks whatever screen is open.
    // Not with a swarm: that radio port belongs to its first drone, whoever is being flown.
    if (!useSwarmSitlStore.getState().isRunning) void api()?.ardupilotSitlRcStart?.().catch(() => {});
  },

  disable: () => {
    get().disableVehicleControl(undefined, true);
    writeEnabledFlag(false);
    if (!get().enabled) return;
    void api()?.ardupilotSitlRcStop?.().catch(() => {});
    set({ enabled: false, learning: null });
    retime();
  },

  enableVehicleControl: () => {
    if (get().vehicleControl) return { ok: true };
    const { connectionState } = useConnectionStore.getState();
    if (!get().enabled) return { ok: false, reason: i18nT('stores:pseudoTxStore.enableFirst') };
    if (!connectionState.isConnected || connectionState.protocol !== 'mavlink') {
      return { ok: false, reason: i18nT('stores:pseudoTxStore.needsMavlink') };
    }
    if (!get().connected) return { ok: false, reason: i18nT('input:release.noDevice') };
    const virtual = get().virtualAxes !== null;
    const together = virtual ? [] : flyingTogether(get().devices, get().settings.controllers, get().activeKey);
    const open = together.find((d) => d.key === get().activeKey && needsTeaching(get().settings.controllers[d.key]));
    if (open) return { ok: false, reason: i18nT('input:control.questionsFirst', { name: open.name }) };
    const claim = claimRcOverride('joystick');
    if (!claim.ok) return { ok: false, reason: claim.reason };
    vehicleFrameCount = 0;
    vehicleFpsWindowStart = 0;
    lastPosition.clear();
    pressStart.clear();
    holdFired.clear();
    const keys = virtual ? [VIRTUAL_DEVICE_KEY] : Array.from(new Set(get().drives.flatMap((d) => (d ? [d.device] : []))));
    set({ vehicleControl: true, controlKeys: keys, vehicleSendError: null, vehicleFps: 0, notice: null });
    announceStickOwner();
    if (!virtual || vehicleIsSimulated()) keepAwake(true);
    return { ok: true };
  },

  disableVehicleControl: (reason, keepOutput = false) => {
    if (!get().vehicleControl) return;
    releaseRcOverride('joystick');
    keepAwake(false);
    set({ vehicleControl: false, vehicleFps: 0, controlKeys: [], ...(reason ? { vehicleSendError: reason } : {}) });
    // Explicit release so the vehicle returns to its own radio instead of holding the last frame.
    void api()?.rcOverrideRelease?.('joystick').catch(() => {});
    // Nothing is being flown any more, so the RC screens go back to the vehicle's own radio too.
    if (!keepOutput && !get().virtualAxes) get().disable();
  },

  setVirtualAxes: (axes) => {
    if (axes === null) {
      if (get().vehicleControl && get().virtualAxes) get().disableVehicleControl(undefined, true);
      set({ virtualAxes: null });
      get().poll();
      return;
    }
    set({ virtualAxes: axes });
  },

  poll: () => {
    const { virtualAxes } = get();
    const devices = noteArrivals(readDevices());

    const st = get();
    const profiles = st.settings.controllers;
    const together = flyingTogether(devices, profiles, st.activeKey);
    const awake = together.filter((d) => d.awake);

    // Safety: the vehicle is only flown by the controllers the pilot took control with.
    if (st.vehicleControl && !virtualAxes) {
      const lost = st.controlKeys.find((k) => !devices.some((d) => d.key === k && d.awake));
      if (lost) st.disableVehicleControl(i18nT(st.ownRadio ? 'input:release.deviceLostNamed' : 'input:release.deviceLost', { name: profiles[lost]?.name ?? lost }));
    }

    if (st.learning != null && learnBase) learnChannel(st.learning, awake);

    const roles = rcFunctionsFromParams();
    const drive = virtualAxes
      ? { channels: virtualChannels(virtualAxes, roles), drives: NO_DRIVES() }
      : driveChannels(together, get().settings.controllers, vehicleContext());
    const ch = drive.channels;

    const patch: Partial<PseudoTxState> = {};
    const connected = virtualAxes !== null || awake.length > 0;
    const deviceName = virtualAxes ? VIRTUAL_DEVICE_NAME : together.map((d) => profiles[d.key]?.name ?? d.name).join(' + ');
    if (!sameDevices(devices, st.devices)) patch.devices = devices;
    if (connected !== st.connected) patch.connected = connected;
    if (deviceName !== st.deviceName) patch.deviceName = deviceName;
    if (!sameInput(ch, st.channels)) patch.channels = ch;
    if (!sameDrives(drive.drives, st.drives)) patch.drives = drive.drives;
    if (Object.keys(patch).length) set(patch);
    if (!connected || !get().enabled) return;

    // A real vehicle is flown while any ArduDeck window is in front, pop-outs included; a simulator also from behind its own window (#194),
    // and behind any program when the pilot chose that.
    // Only the window that holds the sticks goes on without focus.
    const behind = typeof document === 'undefined' || (!document.hidden && (vehicleIsSimulated() || (get().vehicleControl && (appInFront || get().settings.flyBehind))));
    if (!virtualAxes && !behind && !document.hasFocus()) {
      if (get().vehicleControl) get().disableVehicleControl(i18nT('input:release.focusLost'));
      return;
    }

    if (isTrainerActive()) return;

    if (!virtualAxes && get().vehicleControl) {
      runCommands(awake);
      if (!get().vehicleControl) return;
    }

    const n = (pwm: number) => Math.min(1, Math.max(-1, (pwm - 1500) / 500));
    const bridge = api();
    if (!bridge?.ardupilotSitlRcSend) {
      if (!get().sendError) set({ sendError: i18nT('stores:pseudoTxStore.noBridge') });
      return;
    }
    set({ sentFrames: get().sentFrames + 1, sendError: null });
    if (!useSwarmSitlStore.getState().isRunning) void bridge.ardupilotSitlRcSend({
      roll: n(ch[0] ?? 1500),
      pitch: n(ch[1] ?? 1500),
      throttle: n(ch[2] ?? 1000),
      yaw: n(ch[3] ?? 1500),
      aux1: n(ch[4] ?? 1500),
      aux2: n(ch[5] ?? 1500),
      aux3: n(ch[6] ?? 1500),
      aux4: n(ch[7] ?? 1500),
    }).catch((e: unknown) => {
      set({ sendError: `SITL rejected RC: ${String(e)}` });
    });

    if (get().vehicleControl) {
      const { connectionState } = useConnectionStore.getState();
      if (!connectionState.isConnected || connectionState.protocol !== 'mavlink') {
        get().disableVehicleControl(i18nT('stores:pseudoTxStore.linkLost'));
        return;
      }
      const packed = virtualAxes ? packStickChannels(ch, roles) : packDrivenChannels(ch, drive.drives.map((d) => d !== null));
      const t0 = Date.now();
      if (vehicleFpsWindowStart === 0) vehicleFpsWindowStart = t0;
      void bridge.rcOverrideSetChannels?.(packed).then((r) => {
        if (r && r.success === false) {
          set({ vehicleSendError: r.error ?? i18nT('stores:pseudoTxStore.overrideRejected') });
          return;
        }
        vehicleFrameCount++;
        if (t0 - vehicleFpsWindowStart >= 1000) {
          set({ vehicleFps: vehicleFrameCount, vehicleSendError: null });
          vehicleFrameCount = 0;
          vehicleFpsWindowStart = t0;
        } else if (get().vehicleSendError) {
          set({ vehicleSendError: null });
        }
      }).catch((e: unknown) => {
        set({ vehicleSendError: String(e) });
      });
    }
  },

  startLearn: (channel) => {
    const st = get();
    const together = flyingTogether(st.devices, st.settings.controllers, st.activeKey);
    learnBase = new Map(together.map((d) => [d.key, { axes: [...d.axes], buttons: [...d.buttons] }]));
    set({ learning: channel });
  },

  cancelLearn: () => {
    learnBase = null;
    set({ learning: null });
  },

  clearChannel: (channel) => {
    const drive = get().drives[channel];
    if (!drive) return;
    get().editController(drive.device, (p) => {
      const cfg = { ...configOf(p) };
      for (const id of drive.parts) if (cfg[id]) cfg[id] = { ...cfg[id]!, fn: '' };
      return withConfig(p, cfg);
    });
  },

  reverseChannel: (channel) => {
    const drive = get().drives[channel];
    const id = drive?.parts[0];
    if (!drive || !id) return;
    get().editController(drive.device, (p) => {
      const cfg = { ...configOf(p) };
      if (cfg[id]) cfg[id] = { ...cfg[id]!, rev: !cfg[id]!.rev };
      return withConfig(p, cfg);
    });
  },

  setSafeAt: (channel, at) => get().updateSettings({ safeAt: { ...get().settings.safeAt, [String(channel)]: at } }),

  updateSettings: (patch) => {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    writeInputSettings(settings);
  },

  pickController: (key) => {
    const p = get().settings.controllers[key];
    if (!p) return;
    if (!p.use || !p.seen) get().editController(key, (c) => ({ ...c, use: true, seen: true }));
    // Flying: the sticks in charge never change under the pilot.
    if (get().vehicleControl || get().activeKey === key || !get().devices.some((d) => d.key === key)) return;
    get().updateSettings({ lastKey: key });
    set({ activeKey: key });
  },

  ignoreController: (key) => {
    if (get().controlKeys.includes(key)) return;
    get().editController(key, (p) => ({ ...p, use: false }));
    if (get().notice?.key === key) set({ notice: null });
    if (get().activeKey === key) set({ activeKey: nextInCharge(get().devices, get().settings.controllers, key) });
  },

  dismissNotice: () => {
    const n = get().notice;
    if (!n) return;
    set({ notice: null });
    if (n.kind === 'ready') get().editController(n.key, (p) => ({ ...p, seen: true }));
  },

  editController: (key, edit) => {
    const s = get().settings;
    const cur = s.controllers[key];
    if (!cur) return;
    const next = edit(cur);
    if (next !== cur) get().updateSettings({ controllers: { ...s.controllers, [key]: next } });
  },
}));

export const needsTeaching = (p: ControllerProfile | undefined): boolean => !!p && questionsFor(p).length > 0;

function nextInCharge(devices: readonly LiveDevice[], profiles: Record<string, ControllerProfile>, not: string | null = null): string | null {
  const usable = devices.filter((d) => d.key !== not && profiles[d.key]?.use !== false);
  // A 3D mouse usually lives on the desk for other work, so it only leads when it is the only one.
  return (usable.filter((d) => d.layout !== 'mo').at(-1) ?? usable.at(-1))?.key ?? null;
}

let present = new Set<string>();

/** Give a newly seen controller its setup, decide who is in charge, and raise the notice. */
function noteArrivals(found: LiveDevice[]): LiveDevice[] {
  const store = usePseudoTxStore;
  const here = new Set(found.map((d) => d.key));
  for (const d of found) {
    const cur = store.getState().settings.controllers[d.key];
    const hat = d.axes.findIndex((v) => Math.abs(v) > 1.05);
    const shape = d.awake ? { axes: d.axes.length, hat: hat >= 0 ? hat : cur?.shape?.hat ?? -1, buttons: d.buttons.length } : cur?.shape ?? null;
    if (!cur) {
      let p = { ...newProfile(d.name, d.layout, d.typical), shape };
      if (d.awake && Object.keys(store.getState().settings.controllers).length === 0) {
        const old = readStoredMapping();
        if (old) p = { ...adoptStoredMapping(p, old, d.key), shape };
      }
      store.getState().updateSettings({ controllers: { ...store.getState().settings.controllers, [d.key]: p } });
    } else if ((d.awake && cur.layout !== d.layout && !cur.taught && !isChanged(cur)) || JSON.stringify(cur.shape) !== JSON.stringify(shape)) {
      // Seen on USB first and recognised better now, or it reports more than last time. A setup the pilot made is never replaced.
      const better = d.awake && cur.layout !== d.layout && !cur.taught && !isChanged(cur);
      store.getState().editController(d.key, (p) => (better ? { ...newProfile(d.name, d.layout, d.typical), shape, use: p.use, seen: p.seen } : { ...p, shape }));
    }
  }

  const st = store.getState();
  const profiles = st.settings.controllers;
  const devices = found.map((d) => ({ ...d, name: profiles[d.key]!.name, layout: profiles[d.key]!.layout, typical: profiles[d.key]!.typical }));
  const arrived = devices.filter((d) => !present.has(d.key) && profiles[d.key]?.use !== false);
  present = here;
  if (st.vehicleControl) {
    // Keep flying with what the pilot took control with; a lost one is handled by the caller.
    return devices;
  }
  const late = Date.now() - startedAt > STARTUP_MS;
  const last = st.settings.lastKey;
  const newest = arrived.filter((d) => d.layout !== 'mo').at(-1) ?? (st.activeKey ? undefined : arrived.at(-1));
  const current = st.activeKey && here.has(st.activeKey) && profiles[st.activeKey]?.use !== false ? st.activeKey : null;
  const remembered = !late && last && arrived.some((d) => d.key === last) ? last : null;
  const active = remembered ?? (newest && (late || !current) ? newest.key : current) ?? nextInCharge(devices, profiles);
  if (active !== st.activeKey) store.setState({ activeKey: active });

  if (st.notice && !here.has(st.notice.key)) store.setState({ notice: null });
  const announce = arrived.find((d) => d.key === active) ?? arrived.at(-1);
  if (announce) {
    const p = profiles[announce.key]!;
    const kind = needsTeaching(p) ? 'unknown' : p.seen ? 'saved' : 'ready';
    store.setState({ notice: { key: announce.key, kind, at: Date.now() } });
  }
  return devices;
}

/** Joystick panel: the control that just moved takes over a channel. */
function learnChannel(channel: number, awake: readonly LiveDevice[]): void {
  for (const d of awake) {
    const base = learnBase?.get(d.key);
    if (!base) continue;
    const moved = movedAxis(base, d, new Set(), 0.35);
    const button = moved ? -1 : d.buttons.findIndex((b, i) => b > 0.5 && !((base.buttons[i] ?? 0) > 0.5));
    if (!moved && button < 0) continue;
    const index = moved ? moved.axis : button;
    const st = usePseudoTxStore.getState();
    const profile = st.settings.controllers[d.key];
    if (!profile) return;
    const reads = (b: PartBind): boolean => (moved ? b[0] === 'a' || b[0] === 'p' : b[0] === 'b' || b[0] === 't') && b[1] === index;
    const id = Object.entries(configOf(profile)).find(([, c]) => reads(c.bind))?.[0];
    const bind: PartBind = [moved ? 'a' : 'b', index];
    const fn = functionOfChannel(channel, isRoverController(d.layout));
    for (const other of awake) {
      if (other.key === d.key) continue;
      st.editController(other.key, (p) => {
        const holder = Object.entries(configOf(p)).find(([, c]) => c.fn === fn)?.[0];
        return holder ? withFunction(p, holder, '').profile : p;
      });
    }
    st.editController(d.key, (p) => withFunction(id ? p : withBind(p, rawId(bind), bind), id ?? rawId(bind), fn).profile);
    st.cancelLearn();
    return;
  }
}

/** Answer one of the setup questions with the stick that moved. Returns the control it landed on. */
export function teach(key: string, fn: PrimaryFn, axis: number, delta: number, restValue: number): string | null {
  const st = usePseudoTxStore.getState();
  const profile = st.settings.controllers[key];
  if (!profile) return null;
  const cfg = configOf(profile);
  const pedal = fn === 'gas' || fn === 'brake';
  const drawn = drawingOf(profile).parts;
  // A drawn control that is only missing its input gets it; otherwise whichever control reads that axis takes the job.
  const open = drawn.find((p) => p.fn === fn && cfg[p.id]?.bind[0] === 'x')?.id;
  const reader = Object.keys(cfg).find((id) => ['a', 'p'].includes(cfg[id]!.bind[0]) && cfg[id]!.bind[1] === axis);
  const id = open ?? (fn === 'steer' && cfg['st'] ? 'st' : reader) ?? `raw:a${axis}`;
  const bind: PartBind = [pedal ? 'p' : 'a', axis];
  const rising = HIGH_WHEN_ASKED[fn];
  const rest = pedal ? (Math.abs(restValue) > 0.5 ? (Math.sign(restValue) as 1 | -1) : delta > 0 ? -1 : 1) : 0;
  forgetPedals(key);
  st.editController(key, (p) => withBind(withFunction(p, id, fn).profile, id, bind, { fn, rest, rev: pedal ? false : rising ? delta < 0 : delta > 0 }));
  return id;
}

const COMMAND_HOLD = 0.5;

function report(kind: InputCommand | 'release', mode?: string): void {
  const done = (ok: boolean) => usePseudoTxStore.setState({ lastAction: { kind, mode, ok, at: Date.now() } });
  if (kind === 'release') {
    usePseudoTxStore.getState().disableVehicleControl(i18nT('input:release.byButton'));
    done(true);
    return;
  }
  void runInputCommand(kind, mode).then(done, () => done(false));
}

/** Fire what buttons and switches are set to do. Only called while flying, and only for changes made since taking control. */
function runCommands(devices: readonly LiveDevice[]): void {
  const now = Date.now();
  for (const d of devices) {
    const profile = usePseudoTxStore.getState().settings.controllers[d.key];
    if (!profile) continue;
    const cfg = configOf(profile);
    for (const part of drawingOf(profile).parts) {
      const c = cfg[part.id];
      if (!c || !['arm', 'disarm', 'mode', 'modes', 'rtl', 'land', 'release'].includes(c.fn)) continue;
      const v = readControl(c.bind, d, d.key, c.rest);
      if (v === null) continue;
      const id = `${d.key}/${part.id}`;
      const pos = positionOf(part.kind, v);
      const before = lastPosition.get(id);
      lastPosition.set(id, pos);
      if (c.fn === 'disarm') {
        // A bump must not stop the motors; a button already held when taking control does not count either.
        if (v <= COMMAND_HOLD) {
          pressStart.delete(id);
          holdFired.delete(id);
        } else if (before === 0) pressStart.set(id, now);
        else if (pressStart.has(id) && !holdFired.has(id) && now - pressStart.get(id)! >= DISARM_HOLD_MS) {
          holdFired.add(id);
          report('disarm');
        }
        continue;
      }
      if (before === undefined || before === pos) continue;
      if (c.fn === 'modes') {
        const mode = c.modes[part.kind === 'gr' ? pos - 1 : pos];
        if (mode) report('mode', mode);
      } else if (c.fn === 'arm' && (part.kind === 's2' || part.kind === 's3')) {
        const on = part.kind === 's2' ? 1 : 2;
        if (pos === on) report('arm');
        else if (before === on) report('disarm');
      } else if (pos === 1) {
        report(c.fn as InputCommand | 'release', c.fn === 'mode' ? c.mode : undefined);
        if (c.fn === 'release') return;
      }
    }
  }
}

/** Poll fast while someone is watching the sticks or flying with them, otherwise only look for controllers. */
function retime(): void {
  const st = usePseudoTxStore.getState();
  const fast = st.enabled || watchers > 0;
  if (st.pollTimer && fast === fastTimer) return;
  if (st.pollTimer) clearInterval(st.pollTimer);
  fastTimer = fast;
  usePseudoTxStore.setState({ pollTimer: setInterval(() => usePseudoTxStore.getState().poll(), fast ? POLL_MS : IDLE_POLL_MS) });
}

/** Keep the sticks live while a screen shows them. Call the result when it closes. */
export function watchInput(): () => void {
  watchers++;
  retime();
  usePseudoTxStore.getState().poll();
  return () => {
    watchers--;
    retime();
  };
}

/** Live sticks for as long as the calling component is on screen. */
export function useInputWatch(on = true): void {
  useEffect(() => (on ? watchInput() : undefined), [on]);
}

onTrainerActive((active) => {
  if (active) usePseudoTxStore.getState().disableVehicleControl(i18nT('input:release.trainer'));
});

/** Join the input to this window and start looking for controllers; call once per renderer. `main` marks the first window. */
export function initPseudoTx({ main = false }: { main?: boolean } = {}): void {
  if (typeof window === 'undefined') return;

  // A flag left by a crash must not switch the sticks on at the next start; pop-outs join what is already on.
  if (main) writeEnabledFlag(false);
  else if (readEnabledFlag()) usePseudoTxStore.getState().enable();

  startUsbPresence();
  void startHid().catch(() => {});
  retime();

  void window.electronAPI?.trainerSessionActive?.().then((active) => setTrainerActive(active));
  window.electronAPI?.onTrainerSession?.((active) => setTrainerActive(active));
  window.electronAPI?.onAppInFront?.((inFront) => { appInFront = inFront; });

  window.addEventListener('beforeunload', () => {
    if (usePseudoTxStore.getState().vehicleControl) {
      void window.electronAPI?.rcOverrideRelease?.('joystick').catch(() => {});
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === INPUT_SETTINGS_KEY) {
      usePseudoTxStore.setState({ settings: readInputSettings() });
      return;
    }
    if (e.key === RC_OWNER_KEY) {
      if (!e.newValue || e.newValue.startsWith(`${WINDOW_ID}:`)) return;
      const s = usePseudoTxStore.getState();
      if (!s.vehicleControl) return;
      s.disableVehicleControl(i18nT('stores:pseudoTxStore.takenElsewhere'), true);
      if (s.virtualAxes) s.setVirtualAxes(null);
      return;
    }
    if (e.key !== ENABLED_KEY) return;
    const s = usePseudoTxStore.getState();
    const on = e.newValue === '1';
    if (on && !s.enabled) s.enable();
    else if (!on && s.enabled) s.disable();
  });
}

/** RC in the shape telemetry screens consume; the switch wins when it is on. rssi is 0 because there is no radio. */
export function useEffectiveRc(fc: { channels: number[]; chancount: number; rssi: number }): {
  channels: number[];
  chancount: number;
  rssi: number;
  source: 'fc' | 'pseudo' | 'none';
} {
  const enabled = usePseudoTxStore((s) => s.enabled);
  const connected = usePseudoTxStore((s) => s.connected);
  const channels = usePseudoTxStore((s) => s.channels);
  // With no vehicle there is no receiver to read, so a plugged-in controller fills these screens by itself.
  const offline = useConnectionStore((s) => !s.connectionState.isConnected) && connected;
  useInputWatch(offline);

  if ((enabled || offline) && connected) {
    return { channels, chancount: channels.length, rssi: 0, source: 'pseudo' };
  }
  const live = fc.channels.length > 0 && fc.channels.some((c) => c > 0);
  return { ...fc, source: live ? 'fc' : 'none' };
}

/** RC channels to display; the switch wins when it is on, or SITL's own RC_CHANNELS would shadow it. */
export function preferredRcChannels(fcChannels: number[] | undefined): {
  channels: number[];
  source: 'fc' | 'pseudo' | 'none';
} {
  const { enabled, connected, channels } = usePseudoTxStore.getState();
  if ((enabled || !useConnectionStore.getState().connectionState.isConnected) && connected) return { channels, source: 'pseudo' };

  const live = fcChannels && fcChannels.length > 0 && fcChannels.some((c) => c > 0);
  if (live) return { channels: fcChannels!, source: 'fc' };

  return { channels: fcChannels ?? [], source: 'none' };
}

// A hot update would leave the old interval writing sticks from a dead module.
import.meta.hot?.dispose(() => {
  const t = usePseudoTxStore.getState().pollTimer;
  if (t) clearInterval(t);
});
