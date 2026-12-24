import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { offerTourOnAppear } from '../../../stores/tours-store';
import { useSettingsStore } from '../../../stores/settings-store';
import { create } from 'zustand';
import {
  ArrowDown, ArrowUp, Bell, Camera, DoorOpen, Fan, HandGrab, Lightbulb, Magnet, PackageOpen, Pencil, Plus, Power,
  SlidersHorizontal, SprayCan, Umbrella, X, type LucideIcon,
} from 'lucide-react';
import { useActiveVehicleStore } from '../../../stores/active-vehicle-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { GAUGE_COLORS } from './RoundGauge';
import { MspNoCommands, useIsMspLink } from './MspNoCommands';
import { useInDock } from './dock-context';
import { useLinkUp } from './useLinkUp';
import { STRIP_HEIGHT } from './stripMetrics';
import { instanceStorageKey, knownInstanceIds } from './instrument-instances';
import { vehicleModes } from '../../../input/input-actions';
import type { VehicleCommand } from '../../../../shared/ipc-channels';

export const ACTION_ICONS = ['servo', 'grip', 'light', 'camera', 'drop', 'parachute', 'bay', 'magnet', 'spray', 'fan', 'bell', 'power'] as const;
export type ActionIcon = typeof ACTION_ICONS[number];

const ICON: Record<ActionIcon, LucideIcon> = {
  servo: SlidersHorizontal, grip: HandGrab, light: Lightbulb, camera: Camera, drop: PackageOpen, parachute: Umbrella,
  bay: DoorOpen, magnet: Magnet, spray: SprayCan, fan: Fan, bell: Bell, power: Power,
};

/** Mid tones that read on both gauge faces; the three status colours follow the gauge theme. */
const ACCENT: Record<ActionIcon, string> = {
  servo: '#3b82f6', grip: GAUGE_COLORS.green, light: GAUGE_COLORS.amber, camera: '#0ea5e9', drop: GAUGE_COLORS.red,
  parachute: GAUGE_COLORS.red, bay: '#8b5cf6', magnet: '#6366f1', spray: '#06b6d4', fan: '#14b8a6', bell: GAUGE_COLORS.amber, power: GAUGE_COLORS.green,
};

export type ActionTarget =
  | { kind: 'servo'; channel: number }
  | { kind: 'relay'; relay: number }
  /** Any COMMAND_LONG; each position carries its own params. */
  | { kind: 'command'; command: number }
  /** A flight mode per position, by name, resolved for the vehicle at press time. */
  | { kind: 'mode' }
  /** An RC channel held through RC_CHANNELS_OVERRIDE; a position of 0 hands it back to the radio. */
  | { kind: 'channel'; channel: number };
export type ActionKind = ActionTarget['kind'];
export const ACTION_KINDS: readonly ActionKind[] = ['servo', 'relay', 'channel', 'mode', 'command'];
/** value: PWM for servo/channel, 0/1 for a relay, the position's index for command and mode. */
export interface ActionPosition { label: string; value: number; params?: number[]; mode?: string }
/** Colours that read on both gauge faces; a button without one takes its icon's. */
export const ACTION_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#94a3b8'] as const;
const HEX = /^#[0-9a-f]{6}$/i;

/** One pilot-made control on one output: a servo with up to four positions, or a relay. */
export interface ActionButton {
  id: string;
  label: string;
  icon: ActionIcon;
  /** Risky: the pilot holds the control for HOLD_MS before anything is sent. */
  hold: boolean;
  target: ActionTarget;
  positions: ActionPosition[];
  /** #rrggbb; unset follows the icon. */
  color?: string;
  /** Servo, relay and channel only: goes back to the previous value on release. Unset = latched. */
  momentary?: boolean;
  /** Servo, relay and channel only: index of the position sent once when the vehicle connects disarmed. */
  start?: number;
}

export const canBeMomentary = (k: ActionKind): boolean => k === 'servo' || k === 'relay' || k === 'channel';

export const accentOf = (b: { icon: ActionIcon; color?: string }): string => (b.color && HEX.test(b.color) ? b.color : ACCENT[b.icon]);

function parseTarget(tg: Record<string, unknown> | undefined): ActionTarget | null {
  switch (tg?.kind) {
    case 'servo': return isInt(tg.channel, 1, 32) ? { kind: 'servo', channel: tg.channel } : null;
    case 'relay': return isInt(tg.relay, 0, 15) ? { kind: 'relay', relay: tg.relay } : null;
    case 'channel': return isInt(tg.channel, 1, 18) ? { kind: 'channel', channel: tg.channel } : null;
    case 'command': return isInt(tg.command, 1, 65535) ? { kind: 'command', command: tg.command } : null;
    case 'mode': return { kind: 'mode' };
    default: return null;
  }
}

function parsePosition(target: ActionTarget, raw: unknown, i: number): ActionPosition | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.label !== 'string') return null;
  switch (target.kind) {
    case 'servo': return isInt(p.value, 500, 2500) ? { label: p.label, value: p.value } : null;
    case 'relay': return isInt(p.value, 0, 1) ? { label: p.label, value: p.value } : null;
    case 'channel': return p.value === 0 || isInt(p.value, 800, 2200) ? { label: p.label, value: p.value as number } : null;
    case 'mode': return typeof p.mode === 'string' && p.mode.trim() !== '' ? { label: p.label, value: i, mode: p.mode.trim() } : null;
    case 'command': {
      const params = p.params === undefined ? [] : p.params;
      if (!Array.isArray(params) || params.length > 7 || !params.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
      return { label: p.label, value: i, params: params as number[] };
    }
  }
}

export const MAX_ACTION_BUTTONS = 12;
export const MAX_POSITIONS = 4;
const STORAGE_KEY = 'ardudeck.instrument.actionButtons';
const FLASH_MS = 1200;
/** A refusal stays up long enough to read. */
const FAIL_MS = 4000;
const HOLD_MS = 900;
/** A servo counts as at a position within this many µs. */
const AT_POSITION_US = 25;
/** SERVO_OUTPUT_RAW older than this is no longer the output's state. */
const LIVE_STALE_MS = 3000;
const BAR_MIN = 800;
const BAR_MAX = 2200;

const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** Reads a stored control, including the one-position buttons saved before positions existed. */
export function parseButton(b: unknown): ActionButton | null {
  if (!b || typeof b !== 'object') return null;
  const o = b as Record<string, unknown>;
  if (typeof o.id !== 'string' || typeof o.label !== 'string') return null;
  if (o.kind === 'servo' && isInt(o.channel, 1, 32) && isInt(o.pwm, 500, 2500)) {
    return { id: o.id, label: o.label, icon: 'servo', hold: false, target: { kind: 'servo', channel: o.channel }, positions: [{ label: '', value: o.pwm }] };
  }
  if (o.kind === 'relay' && isInt(o.relay, 0, 15) && typeof o.on === 'boolean') {
    return { id: o.id, label: o.label, icon: 'power', hold: false, target: { kind: 'relay', relay: o.relay }, positions: [{ label: '', value: o.on ? 1 : 0 }] };
  }
  const target = parseTarget(o.target as Record<string, unknown> | undefined);
  if (!target || !Array.isArray(o.positions) || o.positions.length === 0 || o.positions.length > MAX_POSITIONS) return null;
  const positions = o.positions.map((p, i) => parsePosition(target, p, i));
  if (positions.some((p) => p === null)) return null;
  const icon = (ACTION_ICONS as readonly string[]).includes(o.icon as string) ? (o.icon as ActionIcon) : 'servo';
  const color = typeof o.color === 'string' && HEX.test(o.color) ? o.color.toLowerCase() : undefined;
  const momentary = o.momentary === true && canBeMomentary(target.kind);
  const start = canBeMomentary(target.kind) && isInt(o.start, 0, positions.length - 1) ? o.start : undefined;
  return {
    id: o.id, label: o.label, icon, hold: o.hold === true, target, positions: positions as ActionPosition[],
    ...(color ? { color } : {}), ...(momentary ? { momentary } : {}), ...(start !== undefined ? { start } : {}),
  };
}

const BASE_ID = 'actions';
const NO_BUTTONS: ActionButton[] = [];

function load(id: string): ActionButton[] {
  try {
    const raw = JSON.parse(localStorage.getItem(instanceStorageKey(STORAGE_KEY, BASE_ID, id)) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.map(parseButton).filter((b): b is ActionButton => b !== null).slice(0, MAX_ACTION_BUTTONS) : [];
  } catch {
    return [];
  }
}

function save(id: string, buttons: ActionButton[] | null): void {
  try {
    const key = instanceStorageKey(STORAGE_KEY, BASE_ID, id);
    if (buttons === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(buttons));
  } catch {
    // storage blocked: the buttons live for this session only
  }
}

interface ActionButtonsState {
  /** Controls per window of the instrument. */
  byId: Record<string, ActionButton[]>;
  add: (id: string, b: ActionButton) => void;
  update: (id: string, b: ActionButton) => void;
  remove: (id: string, buttonId: string) => void;
  move: (id: string, buttonId: string, dir: -1 | 1) => void;
  forget: (id: string) => void;
}

export const useActionButtonsStore = create<ActionButtonsState>((set, get) => {
  const commit = (id: string, buttons: ActionButton[]) => { save(id, buttons); set({ byId: { ...get().byId, [id]: buttons } }); };
  const of = (id: string) => get().byId[id] ?? NO_BUTTONS;
  return {
    byId: Object.fromEntries(knownInstanceIds(BASE_ID).map((id) => [id, load(id)])),
    add: (id, b) => { const cur = of(id); if (cur.length < MAX_ACTION_BUTTONS) commit(id, [...cur, b]); },
    update: (id, b) => commit(id, of(id).map((x) => (x.id === b.id ? b : x))),
    remove: (id, buttonId) => commit(id, of(id).filter((b) => b.id !== buttonId)),
    move: (id, buttonId, dir) => {
      const cur = [...of(id)];
      const i = cur.findIndex((b) => b.id === buttonId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cur.length) return;
      [cur[i], cur[j]] = [cur[j]!, cur[i]!];
      commit(id, cur);
    },
    forget: (id) => {
      save(id, null);
      const next = { ...get().byId };
      delete next[id];
      set({ byId: next });
    },
  };
});

/** What each output was last told, per vehicle: the only state a relay has, and a servo's until telemetry arrives. */
const useSentStore = create<{ sent: Record<string, number>; mark: (key: string, value: number) => void; forget: (key: string) => void }>((set, get) => ({
  sent: {},
  mark: (key, value) => set({ sent: { ...get().sent, [key]: value } }),
  forget: (key) => { const sent = { ...get().sent }; delete sent[key]; set({ sent }); },
}));

function outputKey(vehicle: string, b: ActionButton): string {
  const t = b.target;
  switch (t.kind) {
    case 'servo': return `${vehicle}:s${t.channel}`;
    case 'relay': return `${vehicle}:r${t.relay}`;
    case 'channel': return `${vehicle}:rc${t.channel}`;
    default: return `${vehicle}:b${b.id}`;
  }
}

function modeNumber(name: string | undefined): number | null {
  const want = name?.toLowerCase();
  return vehicleModes().find((m) => m.name.toLowerCase() === want)?.modeNum ?? null;
}

/** The command a position sends, or null when the vehicle has no such mode. */
export function commandFor(b: ActionButton, p: ActionPosition): VehicleCommand | null {
  const t = b.target;
  switch (t.kind) {
    case 'servo': return { kind: 'set-servo', channel: t.channel, pwm: p.value };
    case 'relay': return { kind: 'set-relay', relay: t.relay, on: p.value === 1 };
    case 'channel': return { kind: 'rc-channel', channel: t.channel, pwm: p.value === 0 ? null : p.value };
    case 'command': return { kind: 'command-long', command: t.command, params: p.params ?? [] };
    case 'mode': {
      const n = modeNumber(p.mode);
      return n === null ? null : { kind: 'setmode', customMode: n };
    }
  }
}

interface ControlState {
  /** The output's value now: live PWM for a servo, last sent for a relay. null = unknown. */
  value: number | null;
  /** True when `value` comes from the vehicle's SERVO_OUTPUT_RAW. */
  live: boolean;
  /** Index of the position the output is at, or -1. */
  at: number;
}

function useControlState(b: ActionButton): ControlState {
  const vehicle = useActiveVehicleStore((s) => s.activeVehicleKey) ?? '';
  const sent = useSentStore((s) => s.sent[outputKey(vehicle, b)]);
  const servo = useTelemetryStore((s) => s.servoOutput);
  const liveMode = useTelemetryStore((s) => (b.target.kind === 'mode' ? s.flight.mode.toLowerCase() : null));
  let value: number | null = sent ?? null;
  let live = false;
  if (b.target.kind === 'servo' && servo && Date.now() - servo.timestamp < LIVE_STALE_MS) {
    const v = servo.outputs[b.target.channel - 1];
    if (typeof v === 'number' && v > 0) { value = v; live = true; }
  }
  if (liveMode !== null) {
    const i = b.positions.findIndex((p) => p.mode?.toLowerCase() === liveMode);
    value = i >= 0 ? i : null;
    live = true;
  }
  const pwm = b.target.kind === 'servo' || b.target.kind === 'channel';
  const at = value === null ? -1 : b.positions.findIndex((p) => (pwm ? Math.abs(p.value - value!) <= AT_POSITION_US && (p.value === 0) === (value === 0) : p.value === value));
  return { value, live, at };
}

/** Telemetry needs a heartbeat or two before `armed` can be trusted. */
const START_DELAY_MS = 2500;
const started = new Set<string>();

/** Sends every button's start position once per connection, and only while the vehicle is disarmed. */
function sendStartPositions(vehicle: string): void {
  if (started.has(vehicle)) return;
  started.add(vehicle);
  window.setTimeout(() => {
    const cs = useConnectionStore.getState().connectionState;
    if (!cs.isConnected || (useActiveVehicleStore.getState().activeVehicleKey ?? '') !== vehicle) { started.delete(vehicle); return; }
    if (useTelemetryStore.getState().flight.armed) return;
    for (const buttons of Object.values(useActionButtonsStore.getState().byId)) {
      for (const b of buttons) {
        const p = b.start === undefined ? undefined : b.positions[b.start];
        const cmd = p ? commandFor(b, p) : null;
        if (!p || !cmd) continue;
        void window.electronAPI?.vehicleCommand(vehicle, cmd).then((ok) => { if (ok) useSentStore.getState().mark(outputKey(vehicle, b), p.value); }).catch(() => undefined);
      }
    }
  }, START_DELAY_MS);
}

if (typeof window !== 'undefined') {
  const check = () => {
    const connected = useConnectionStore.getState().connectionState.isConnected;
    if (!connected) { started.clear(); return; }
    sendStartPositions(useActiveVehicleStore.getState().activeVehicleKey ?? '');
  };
  useConnectionStore.subscribe(check);
  useActiveVehicleStore.subscribe(check);
}

type Flash = { key: string; ok: boolean } | null;

/** Sending, press feedback and hold-to-confirm for every look of the instrument. */
function useActionRunner() {
  const vehicle = useActiveVehicleStore((s) => s.activeVehicleKey);
  const linked = useLinkUp();
  const mark = useSentStore((s) => s.mark);
  const [flash, setFlash] = useState<Flash>(null);
  const [hold, setHold] = useState<{ key: string; p: number } | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearInterval(timer.current); }, []);

  /** The press a momentary control reverts when let go: the send in flight and the value before it. */
  const press = useRef<{ b: ActionButton; prev: number | null; sent: Promise<boolean> } | null>(null);

  const valueNow = (b: ActionButton): number | null => {
    const key = outputKey(vehicle ?? '', b);
    const servo = useTelemetryStore.getState().servoOutput;
    if (b.target.kind === 'servo' && servo && Date.now() - servo.timestamp < LIVE_STALE_MS) {
      const v = servo.outputs[b.target.channel - 1];
      if (typeof v === 'number' && v > 0) return v;
    }
    return useSentStore.getState().sent[key] ?? null;
  };

  const fire = (b: ActionButton, pos: number) => {
    const prev = b.momentary ? valueNow(b) : null;
    const sent = send(b, pos);
    if (b.momentary) press.current = { b, prev, sent };
  };

  const revert = async () => {
    const pr = press.current;
    press.current = null;
    if (!pr || !(await pr.sent)) return;
    const t = pr.b.target;
    const pressed = valueNow(pr.b);
    const cmd: VehicleCommand | null = t.kind === 'servo' ? { kind: 'set-servo', channel: t.channel, pwm: pr.prev ?? 0 }
      : t.kind === 'channel' ? { kind: 'rc-channel', channel: t.channel, pwm: pr.prev ? pr.prev : null }
      : t.kind === 'relay' ? { kind: 'set-relay', relay: t.relay, on: pr.prev === null ? pressed !== 1 : pr.prev === 1 }
      : null;
    if (!cmd) return;
    const ok = await window.electronAPI.vehicleCommand(vehicle ?? '', cmd).catch(() => false);
    if (!ok) return;
    const key = outputKey(vehicle ?? '', pr.b);
    if (pr.prev !== null) mark(key, pr.prev);
    else useSentStore.getState().forget(key);
  };

  const send = async (b: ActionButton, pos: number): Promise<boolean> => {
    const p = b.positions[pos];
    if (!p) return false;
    const key = `${b.id}:${pos}`;
    const cmd = commandFor(b, p);
    const ok = cmd ? await window.electronAPI.vehicleCommand(vehicle ?? '', cmd).catch(() => false) : false;
    if (ok) mark(outputKey(vehicle ?? '', b), p.value);
    setFlash({ key, ok });
    window.setTimeout(() => setFlash((f) => (f?.key === key ? null : f)), ok ? FLASH_MS : FAIL_MS);
    return ok;
  };

  const cancel = () => {
    if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null; }
    setHold(null);
  };

  /** Pointer handlers for the control that sends position `pos` of `b`. */
  const bind = (b: ActionButton, pos: number) => ({
    disabled: !linked,
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      if (!linked || e.button !== 0) return;
      if (b.momentary) (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      if (!b.hold) { fire(b, pos); return; }
      const key = `${b.id}:${pos}`;
      const t0 = performance.now();
      cancel();
      setHold({ key, p: 0 });
      timer.current = window.setInterval(() => {
        const p = Math.min(1, (performance.now() - t0) / HOLD_MS);
        setHold({ key, p });
        if (p >= 1) { cancel(); fire(b, pos); }
      }, 30);
    },
    onPointerUp: () => { cancel(); void revert(); },
    onPointerLeave: () => { cancel(); void revert(); },
    onPointerCancel: () => { cancel(); void revert(); },
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  });

  const holdOf = (b: ActionButton, pos: number) => (hold?.key === `${b.id}:${pos}` ? hold.p : 0);
  const flashOf = (b: ActionButton, pos?: number) => {
    if (!flash || !flash.key.startsWith(`${b.id}:`)) return null;
    if (pos !== undefined && flash.key !== `${b.id}:${pos}`) return null;
    return flash.ok ? 'ok' : 'fail';
  };
  return { linked, bind, holdOf, flashOf, failed: flash !== null && !flash.ok };
}

type Runner = ReturnType<typeof useActionRunner>;

/** The position a one-tap control sends next: the one after where the output is, or the first. */
function nextPosition(b: ActionButton, at: number): number {
  return b.positions.length === 1 ? 0 : (at + 1) % b.positions.length;
}

function usePositionLabel(): (b: ActionButton, i: number) => string {
  const { t } = useTranslation();
  return (b, i) => {
    const p = b.positions[i];
    if (!p) return '';
    if (p.label) return p.label;
    switch (b.target.kind) {
      case 'relay': return t(p.value === 1 ? 'map:actionButtons.on' : 'map:actionButtons.off');
      case 'mode': return p.mode ?? '';
      case 'command': return b.positions.length === 1 ? t('map:actionButtons.send') : String(i + 1);
      case 'channel': return p.value === 0 ? t('map:actionButtons.release') : String(p.value);
      default: return String(p.value);
    }
  };
}

function useOutputName(): (b: ActionButton) => string {
  const { t } = useTranslation();
  return (b) => {
    const tg = b.target;
    switch (tg.kind) {
      case 'servo': return t('map:actionButtons.servoShort', { n: tg.channel });
      case 'relay': return t('map:actionButtons.relayShort', { n: tg.relay + 1 });
      case 'channel': return t('map:actionButtons.rcShort', { n: tg.channel });
      case 'command': return t('map:actionButtons.commandShort', { n: tg.command });
      case 'mode': return t('map:actionButtons.modeShort');
    }
  };
}

/** Small line under a control's name: where the output is now. */
function useStatusLine(): (b: ActionButton, s: ControlState) => string {
  const posLabel = usePositionLabel();
  const outputName = useOutputName();
  return (b, s) => {
    const out = outputName(b);
    if (s.value === null || (s.at >= 0 && b.target.kind === 'relay')) return out;
    if (s.at >= 0 && b.positions[s.at]?.label) return out;
    const pwm = b.target.kind === 'servo' || b.target.kind === 'channel';
    const where = pwm && s.at < 0 ? `${s.value}` : posLabel(b, Math.max(0, s.at));
    return `${out} · ${where}`;
  };
}

function edgeColor(flash: string | null, hot: boolean, accent: string): string {
  if (flash === 'ok') return GAUGE_COLORS.green;
  if (flash === 'fail') return GAUGE_COLORS.red;
  return hot ? `color-mix(in srgb, ${accent} 60%, ${GAUGE_COLORS.bezelEdge})` : GAUGE_COLORS.bezelEdge;
}

function Lamp({ on, accent, size = 8 }: { on: boolean; accent: string; size?: number }): JSX.Element {
  return (
    <span
      className="block shrink-0 rounded-full"
      style={{ width: size, height: size, background: on ? accent : 'var(--gauge-lamp-off)', border: on ? 'none' : '1px solid var(--gauge-lamp-off-border)', boxShadow: on ? `0 0 6px ${accent}` : 'var(--gauge-lamp-off-shadow)' }}
    />
  );
}

/** Where the output is, as a lit pill: the accent when active, grey when off, an unlit lamp when unknown. */
function StatePill({ b, s, on, accent }: { b: ActionButton; s: ControlState; on: boolean; accent: string }): JSX.Element {
  const posLabel = usePositionLabel();
  if (s.at < 0) return <Lamp on={false} accent={accent} />;
  return (
    <span
      className="max-w-[64px] shrink-0 truncate rounded px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide"
      style={on ? { background: accent, color: 'var(--gauge-face)', boxShadow: `0 0 8px color-mix(in srgb, ${accent} 55%, transparent)` } : { background: 'color-mix(in srgb, var(--gauge-text) 14%, transparent)', color: GAUGE_COLORS.textDim }}
    >
      {posLabel(b, s.at)}
    </span>
  );
}

/** Red fill along the bottom edge while a risky control is held. */
function HoldBar({ p }: { p: number }): JSX.Element | null {
  if (p <= 0) return null;
  return <span className="absolute bottom-0 left-0 h-[3px]" style={{ width: `${p * 100}%`, background: GAUGE_COLORS.red }} />;
}

/** Servo travel with a tick per position and a dot where the output is. */
function TravelBar({ b, s, accent }: { b: ActionButton; s: ControlState; accent: string }): JSX.Element {
  const pct = (v: number) => `${Math.max(0, Math.min(100, ((v - BAR_MIN) / (BAR_MAX - BAR_MIN)) * 100))}%`;
  return (
    <div className="relative mt-2 h-1 rounded-full" style={{ background: 'color-mix(in srgb, var(--gauge-text) 12%, transparent)' }}>
      {b.positions.map((p, i) => (
        <span key={i} className="absolute -top-[3px] h-2.5 w-0.5" style={{ left: pct(p.value), background: GAUGE_COLORS.textDim }} />
      ))}
      {s.value !== null && (
        <span
          className="absolute -top-[2px] -ml-1 h-2 w-2 rounded-full transition-[left] duration-300"
          style={{ left: pct(s.value), background: s.live ? accent : 'transparent', border: `1.5px solid ${accent}` }}
        />
      )}
    </div>
  );
}

function Segments({ b, s, run, small, fill }: { b: ActionButton; s: ControlState; run: Runner; small?: boolean; fill?: boolean }): JSX.Element {
  const posLabel = usePositionLabel();
  const accent = accentOf(b);
  return (
    <span className={`flex ${fill ? 'w-full' : ''} ${small ? 'gap-px rounded-full p-px' : 'gap-0.5 rounded-md p-0.5'}`} style={{ background: 'color-mix(in srgb, var(--gauge-text) 8%, transparent)' }}>
      {b.positions.map((_, i) => {
        const here = s.at === i;
        const fl = run.flashOf(b, i);
        const risky = b.hold && !here;
        return (
          <button
            key={i}
            type="button"
            {...run.bind(b, i)}
            className={`pointer-events-auto relative overflow-hidden whitespace-nowrap font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.96] ${small ? 'h-[22px] rounded-full px-2.5 text-[10px]' : fill ? 'h-6 min-w-0 flex-1 truncate rounded px-1 text-[11px]' : 'h-6 min-w-[44px] rounded px-2 text-[11px]'}`}
            style={{
              background: here ? accent : 'transparent',
              color: here ? 'var(--gauge-face)' : risky ? GAUGE_COLORS.red : GAUGE_COLORS.textDim,
              boxShadow: fl ? `inset 0 0 0 1.5px ${fl === 'ok' ? GAUGE_COLORS.green : GAUGE_COLORS.red}` : 'none',
            }}
          >
            {posLabel(b, i)}
            <HoldBar p={run.holdOf(b, i)} />
          </button>
        );
      })}
    </span>
  );
}

function IconBox({ b, size = 26 }: { b: ActionButton; size?: number }): JSX.Element {
  const Icon = ICON[b.icon];
  const accent = accentOf(b);
  return (
    <span className="flex shrink-0 items-center justify-center rounded-md" style={{ width: size, height: size, background: `color-mix(in srgb, ${accent} 16%, transparent)`, color: accent }}>
      <Icon style={{ width: size * 0.6, height: size * 0.6 }} strokeWidth={2} />
    </span>
  );
}

/** Card look: one tile per control. One position = the tile is the button; more = position buttons in the tile. */
function Tile({ b, run }: { b: ActionButton; run: Runner }): JSX.Element {
  const s = useControlState(b);
  const status = useStatusLine();
  const accent = accentOf(b);
  const single = b.positions.length === 1;
  const on = s.at >= 0 && (b.target.kind !== 'relay' || b.positions[s.at]?.value === 1 || single);
  const fl = run.flashOf(b);
  const head = (
    <>
      <span className="flex items-center gap-2">
        <IconBox b={b} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-semibold leading-tight" style={{ color: GAUGE_COLORS.text }}>{b.label}</span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="min-w-0 truncate text-[9px] leading-tight tabular-nums" style={{ color: GAUGE_COLORS.textDim }}>{status(b, s)}</span>
            <span className="ml-auto flex shrink-0"><StatePill b={b} s={s} on={on} accent={accent} /></span>
          </span>
        </span>
      </span>
      {(b.target.kind === 'servo' || b.target.kind === 'channel') && <TravelBar b={b} s={s} accent={accent} />}
    </>
  );
  const frame = {
    background: on ? `color-mix(in srgb, ${accent} 10%, transparent)` : 'color-mix(in srgb, var(--gauge-text) 5%, transparent)',
    border: `1.5px solid ${b.hold && !fl ? `color-mix(in srgb, ${GAUGE_COLORS.red} 50%, ${GAUGE_COLORS.bezelEdge})` : edgeColor(fl, on, accent)}`,
  };
  if (single) {
    return (
      <button type="button" {...run.bind(b, 0)} className="pointer-events-auto relative min-w-0 overflow-hidden rounded-md px-2 pt-1.5 pb-2 text-left transition-transform hover:brightness-110 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40" style={frame}>
        {head}
        <HoldBar p={run.holdOf(b, 0)} />
      </button>
    );
  }
  return (
    <div className="relative flex min-w-0 flex-col rounded-md px-2 pt-1.5 pb-2" style={frame}>
      {head}
      <div className="mt-auto flex pt-2"><Segments b={b} s={s} run={run} fill /></div>
    </div>
  );
}

/** Strip look: icon plus a pill per position. */
function StripItem({ b, run }: { b: ActionButton; run: Runner }): JSX.Element {
  const s = useControlState(b);
  const posLabel = usePositionLabel();
  const Icon = ICON[b.icon];
  const accent = accentOf(b);
  if (b.positions.length === 1) {
    const fl = run.flashOf(b);
    const on = s.at === 0;
    return (
      <button
        type="button"
        {...run.bind(b, 0)}
        className="pointer-events-auto relative flex h-[24px] items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold transition-colors hover:brightness-110 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40"
        style={{ background: on ? `color-mix(in srgb, ${accent} 16%, transparent)` : 'color-mix(in srgb, var(--gauge-text) 6%, transparent)', border: `1.5px solid ${b.hold && !fl ? GAUGE_COLORS.red : edgeColor(fl, on, accent)}`, color: GAUGE_COLORS.text }}
        data-tip={b.positions[0]?.label ? `${b.label} · ${posLabel(b, 0)}` : undefined}
      >
        <Icon className="h-3.5 w-3.5" style={{ color: accent }} />
        {b.label}
        <HoldBar p={run.holdOf(b, 0)} />
      </button>
    );
  }
  return (
    <span className="flex items-center gap-1" data-tip={b.label}>
      <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
      <Segments b={b} s={s} run={run} small />
    </span>
  );
}

const KEY = 46;
const KEY_R = 19;
const KEY_ARC = 2 * Math.PI * KEY_R * 0.75;

/** Compact look: a round key per control. Tap sends the next position; the ring shows where a servo is. */
function RoundKey({ b, run }: { b: ActionButton; run: Runner }): JSX.Element {
  const s = useControlState(b);
  const status = useStatusLine();
  const Icon = ICON[b.icon];
  const accent = accentOf(b);
  const next = nextPosition(b, s.at);
  const on = s.at >= 0 && (b.target.kind !== 'relay' || b.positions[s.at]?.value === 1 || b.positions.length === 1);
  const fl = run.flashOf(b);
  const frac = b.target.kind !== 'servo' && b.target.kind !== 'channel' ? (on ? 1 : 0) : s.value === null ? 0 : Math.max(0, Math.min(1, (s.value - BAR_MIN) / (BAR_MAX - BAR_MIN)));
  const holdP = run.holdOf(b, next);
  const c = (KEY - 3) / 2;
  return (
    <button
      type="button"
      {...run.bind(b, next)}
      className="pointer-events-auto relative shrink-0 rounded-full transition-transform active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40"
      style={{
        width: KEY, height: KEY, background: GAUGE_COLORS.face,
        border: `1.5px solid ${fl ? edgeColor(fl, false, accent) : GAUGE_COLORS.bezelEdge}`,
        boxShadow: b.hold ? `inset 0 0 0 2px color-mix(in srgb, ${GAUGE_COLORS.red} 40%, transparent)` : 'none',
      }}
      data-tip={`${b.label} · ${status(b, s)}`}
      aria-label={b.label}
    >
      <svg className="absolute inset-0" width={KEY - 3} height={KEY - 3} viewBox={`0 0 ${KEY - 3} ${KEY - 3}`} aria-hidden="true">
        <g transform={`rotate(135 ${c} ${c})`}>
          <circle cx={c} cy={c} r={KEY_R} fill="none" strokeWidth={3} strokeLinecap="round" stroke="color-mix(in srgb, var(--gauge-text) 12%, transparent)" strokeDasharray={`${KEY_ARC} 999`} />
          {frac > 0 && <circle cx={c} cy={c} r={KEY_R} fill="none" strokeWidth={3} strokeLinecap="round" stroke={accent} strokeDasharray={`${frac * KEY_ARC} 999`} style={{ transition: 'stroke-dasharray .3s' }} />}
        </g>
        {holdP > 0 && (
          <circle cx={c} cy={c} r={KEY_R} fill="none" strokeWidth={3} stroke={GAUGE_COLORS.red} strokeDasharray={`${holdP * 2 * Math.PI * KEY_R} 999`} transform={`rotate(-90 ${c} ${c})`} />
        )}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center" style={{ color: on ? accent : GAUGE_COLORS.textDim }}>
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="absolute bottom-[5px] left-1/2 -translate-x-1/2"><Lamp on={on} accent={accent} size={5} /></span>
    </button>
  );
}

/** Switches look: a row per control. Two positions = a toggle switch, more = position buttons, one = a set button. */
function SwitchRow({ b, run }: { b: ActionButton; run: Runner }): JSX.Element {
  const s = useControlState(b);
  const posLabel = usePositionLabel();
  const accent = accentOf(b);
  const Icon = ICON[b.icon];
  const n = b.positions.length;
  let control: JSX.Element;
  if (n === 2) {
    const on = s.at === 1;
    const target = on ? 0 : 1;
    const fl = run.flashOf(b);
    control = (
      <span className="flex items-center gap-1.5">
        <span className="text-[10px] font-semibold tabular-nums" style={{ color: GAUGE_COLORS.textDim }}>{s.at >= 0 ? posLabel(b, s.at) : ''}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={b.label}
          {...run.bind(b, target)}
          className="pointer-events-auto relative h-[20px] w-[36px] shrink-0 overflow-hidden rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          style={{ background: on ? accent : 'color-mix(in srgb, var(--gauge-text) 16%, transparent)', boxShadow: fl ? `0 0 0 2px ${fl === 'ok' ? GAUGE_COLORS.green : GAUGE_COLORS.red}` : b.hold ? `0 0 0 1.5px ${GAUGE_COLORS.red}` : 'none' }}
          data-tip={posLabel(b, target)}
        >
          <span className="absolute top-[2px] h-4 w-4 rounded-full bg-white shadow transition-[left] duration-200" style={{ left: on ? 18 : 2 }} />
          <HoldBar p={run.holdOf(b, target)} />
        </button>
      </span>
    );
  } else if (n === 1) {
    const fl = run.flashOf(b);
    control = (
      <button
        type="button"
        {...run.bind(b, 0)}
        className="pointer-events-auto relative h-6 overflow-hidden rounded-md px-2.5 text-[11px] font-semibold active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40"
        style={{ background: s.at === 0 ? accent : 'color-mix(in srgb, var(--gauge-text) 8%, transparent)', color: s.at === 0 ? 'var(--gauge-face)' : b.hold ? GAUGE_COLORS.red : GAUGE_COLORS.text, boxShadow: fl ? `inset 0 0 0 1.5px ${fl === 'ok' ? GAUGE_COLORS.green : GAUGE_COLORS.red}` : 'none' }}
      >
        {posLabel(b, 0)}
        <HoldBar p={run.holdOf(b, 0)} />
      </button>
    );
  } else {
    control = <Segments b={b} s={s} run={run} small />;
  }
  return (
    <div className="flex items-center gap-2">
      <Icon className="h-4 w-4 shrink-0" style={{ color: accent }} />
      <span className="min-w-0 flex-1 truncate text-[12px] font-semibold" style={{ color: GAUGE_COLORS.text }}>{b.label}</span>
      {control}
    </div>
  );
}

/** The first look: one plain labelled button per position, with what it sends underneath. */
function SimpleButton({ b, pos, run, compact }: { b: ActionButton; pos: number; run: Runner; compact: boolean }): JSX.Element {
  const { t } = useTranslation();
  const s = useControlState(b);
  const posLabel = usePositionLabel();
  const outputName = useOutputName();
  const fl = run.flashOf(b, pos);
  const here = s.at === pos;
  const accent = accentOf(b);
  const name = b.positions.length > 1 ? `${b.label} · ${posLabel(b, pos)}` : b.label;
  const p = b.positions[pos]!;
  const detail = `${outputName(b)} · ${b.target.kind === 'servo' ? p.value : posLabel(b, pos)}`;
  const edge = fl === 'ok' ? GAUGE_COLORS.green : fl === 'fail' ? GAUGE_COLORS.red : here ? accent : b.hold ? `color-mix(in srgb, ${GAUGE_COLORS.red} 50%, ${GAUGE_COLORS.bezelEdge})` : GAUGE_COLORS.bezelEdge;
  return (
    <button
      type="button"
      {...run.bind(b, pos)}
      className={`pointer-events-auto relative min-w-0 overflow-hidden text-left transition-colors hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-40 ${compact ? 'whitespace-nowrap rounded-md px-3 py-2 text-[13px] font-semibold' : 'rounded-md px-2 py-1.5'}`}
      style={{ background: here ? `color-mix(in srgb, ${accent} 14%, transparent)` : 'rgba(255,255,255,0.06)', border: `1.5px solid ${edge}`, color: GAUGE_COLORS.text }}
      data-tip={compact ? detail : undefined}
    >
      {compact ? name : (
        <>
          <div className="truncate text-[12px] font-semibold leading-tight" style={{ color: GAUGE_COLORS.text }}>{name}</div>
          <div className="truncate text-[9px] leading-tight" style={{ color: GAUGE_COLORS.textDim }}>{detail}</div>
        </>
      )}
      <HoldBar p={run.holdOf(b, pos)} />
    </button>
  );
}

export type ActionButtonsVariant = 'card' | 'strip' | 'compact' | 'switches' | 'simple' | 'simple-compact';

/** Pilot-made controls on the flight screen that send DO_SET_SERVO / DO_SET_RELAY to the active vehicle. */
export function ActionButtonsInstrument({ id = BASE_ID, variant = 'card' }: { id?: string; variant?: ActionButtonsVariant }): JSX.Element {

  const tourPromptsOn = useSettingsStore((st) => st.tourPromptsEnabled);
  useEffect(() => {
    const timer = setTimeout(() => offerTourOnAppear('actions-instrument-v013', tourPromptsOn), 1200);
    return () => clearTimeout(timer);
  }, [tourPromptsOn]);
  const { t } = useTranslation();
  const inDock = useInDock();
  const mspLink = useIsMspLink();
  const buttons = useActionButtonsStore((s) => s.byId[id] ?? NO_BUTTONS);
  const run = useActionRunner();
  const chrome = inDock ? {} : { background: GAUGE_COLORS.face, border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` };
  const tip = run.linked ? undefined : t('map:actionButtons.noLink');
  // A refused or unanswered command says why for as long as the button flashes red.
  const note = run.failed ? (
    <div className="pointer-events-none absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-semibold shadow-lg" style={{ background: GAUGE_COLORS.face, border: `1.5px solid ${GAUGE_COLORS.red}`, color: GAUGE_COLORS.red }}>
      {t('map:actionButtons.failed')}
    </div>
  ) : null;
  const empty = (short: boolean) => (
    <span className={short ? 'px-1.5 text-[10px] whitespace-nowrap' : 'text-[12px] leading-snug'} style={{ color: GAUGE_COLORS.tickMinor }}>
      {t(short ? 'map:actionButtons.emptyShort' : 'map:actionButtons.empty')}
    </span>
  );

  if (mspLink) return <MspNoCommands bare={inDock} />;

  if (variant === 'strip') {
    return (
      <div className={`relative select-none flex items-center gap-2 px-1.5 ${inDock ? '' : 'rounded-[9px] shadow-xl'}`} style={{ ...chrome, height: STRIP_HEIGHT + 4 }} data-tip={tip} data-tour="actions-instrument">
        {buttons.length === 0 ? empty(true) : buttons.map((b) => <StripItem key={b.id} b={b} run={run} />)}
        {note}
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div className={`relative select-none flex flex-wrap items-center gap-1.5 p-1.5 ${inDock ? '' : 'rounded-[28px] shadow-xl'}`} style={{ ...chrome, maxWidth: 4 * (KEY + 6) + 12 }} data-tip={tip} data-tour="actions-instrument">
        {buttons.length === 0 ? empty(true) : buttons.map((b) => <RoundKey key={b.id} b={b} run={run} />)}
        {note}
      </div>
    );
  }

  if (variant === 'simple' || variant === 'simple-compact') {
    const compact = variant === 'simple-compact';
    const items = buttons.flatMap((b) => b.positions.map((_, pos) => ({ b, pos })));
    const cols = items.length <= 1 ? 1 : 2;
    return (
      <div
        className={`relative select-none ${compact ? 'flex flex-wrap items-center gap-1.5 p-1' : 'px-2.5 pt-2 pb-2.5'} ${inDock ? '' : 'rounded-lg shadow-xl'}`}
        style={{ ...chrome, ...(compact ? { maxWidth: 420 } : { width: cols === 1 ? 150 : 250 }) }}
        data-tip={tip} data-tour="actions-instrument"
      >
        {!compact && <div className="mb-1.5 text-[9px] font-semibold tracking-[0.14em] leading-none" style={{ color: GAUGE_COLORS.textDim }}>{t('map:actionButtons.title')}</div>}
        {items.length === 0 ? empty(compact) : compact
          ? items.map(({ b, pos }) => <SimpleButton key={`${b.id}:${pos}`} b={b} pos={pos} run={run} compact />)
          : (
            <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {items.map(({ b, pos }) => <SimpleButton key={`${b.id}:${pos}`} b={b} pos={pos} run={run} compact={false} />)}
            </div>
          )}
        {note}
      </div>
    );
  }

  if (variant === 'switches') {
    return (
      <div className={`relative select-none space-y-2 px-2.5 pt-2 pb-2.5 ${inDock ? '' : 'rounded-lg shadow-xl'}`} style={{ ...chrome, width: 264 }} data-tip={tip} data-tour="actions-instrument">
        <div className="text-[9px] font-semibold tracking-[0.14em] leading-none" style={{ color: GAUGE_COLORS.textDim }}>{t('map:actionButtons.title')}</div>
        {buttons.length === 0 ? empty(false) : buttons.map((b) => <SwitchRow key={b.id} b={b} run={run} />)}
        {note}
      </div>
    );
  }

  // One control stands alone; two or more pair up, so the card never shows an empty half.
  const cols = buttons.length <= 1 ? 1 : 2;
  return (
    <div className={`relative select-none px-2.5 pt-2 pb-2.5 ${inDock ? '' : 'rounded-lg shadow-xl'}`} style={{ ...chrome, width: cols === 1 ? 180 : 320 }} data-tip={tip} data-tour="actions-instrument">
      <div className="mb-1.5 text-[9px] font-semibold tracking-[0.14em] leading-none" style={{ color: GAUGE_COLORS.textDim }}>{t('map:actionButtons.title')}</div>
      {buttons.length === 0 ? empty(false) : (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {buttons.map((b) => <Tile key={b.id} b={b} run={run} />)}
        </div>
      )}
      {note}
    </div>
  );
}

/** ArduPilot overwrites DO_SET_SERVO on outputs that carry a vehicle function every loop. */
function servoFunctionBlocks(fn: number | undefined): boolean {
  return fn !== undefined && fn !== 0 && fn !== 1 && !(fn >= 51 && fn <= 66);
}

type DraftPos = { label: string; value: string; params?: string; mode?: string };

const DEFAULT_POSITIONS: Record<ActionKind, DraftPos[]> = {
  servo: [{ label: '', value: '1100' }, { label: '', value: '1900' }],
  channel: [{ label: '', value: '1000' }, { label: '', value: '2000' }],
  relay: [],
  mode: [{ label: '', value: '', mode: '' }],
  command: [{ label: '', value: '', params: '' }],
};

/** "1, 0, 5" -> [1, 0, 5]; null when a field is not a number or there are more than seven. */
function parseParams(text: string | undefined): number[] | null {
  const parts = (text ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');
  const nums = parts.map(Number);
  return nums.length > 7 || nums.some((n) => !Number.isFinite(n)) ? null : nums;
}

function draftValid(kind: ActionKind, p: DraftPos): boolean {
  const v = Number(p.value);
  switch (kind) {
    case 'servo': return p.value.trim() !== '' && isInt(v, 500, 2500);
    case 'channel': return p.value.trim() !== '' && (v === 0 || isInt(v, 800, 2200));
    case 'mode': return !!p.mode;
    case 'command': return parseParams(p.params) !== null;
    default: return true;
  }
}

/** Make, order and remove the controls. */
export function ActionButtonsSettings({ id = BASE_ID }: { id?: string }): JSX.Element {
  const { t } = useTranslation();
  const buttons = useActionButtonsStore((s) => s.byId[id] ?? NO_BUTTONS);
  const add = useActionButtonsStore((s) => s.add);
  const update = useActionButtonsStore((s) => s.update);
  const remove = useActionButtonsStore((s) => s.remove);
  const move = useActionButtonsStore((s) => s.move);
  const posLabel = usePositionLabel();
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState<ActionIcon>('grip');
  const [kind, setKindRaw] = useState<ActionKind>('servo');
  const [channel, setChannel] = useState('9');
  const [rcChannel, setRcChannel] = useState('7');
  const [relay, setRelay] = useState('1');
  const [command, setCommand] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [hold, setHold] = useState(false);
  const [momentary, setMomentary] = useState(false);
  const [start, setStart] = useState<number | null>(null);
  const [positions, setPositions] = useState<DraftPos[]>(DEFAULT_POSITIONS.servo);
  const modes = vehicleModes();
  const setKind = (k: ActionKind) => { setKindRaw(k); setPositions(DEFAULT_POSITIONS[k]); setStart(null); };
  const [editing, setEditing] = useState<string | null>(null);
  const servoFn = useParameterStore((s) => s.parameters.get(`SERVO${channel}_FUNCTION`)?.value);

  const ch = Number(channel);
  const rl = Number(relay);
  const rc = Number(rcChannel);
  const cmdId = Number(command);
  const posValid = kind === 'relay' || (positions.length > 0 && positions.every((p) => draftValid(kind, p)));
  const targetValid = kind === 'servo' ? isInt(ch, 1, 32) : kind === 'relay' ? isInt(rl, 1, 16) : kind === 'channel' ? isInt(rc, 1, 18) : kind === 'command' ? isInt(cmdId, 1, 65535) : true;
  const valid = label.trim() !== '' && targetValid && posValid;
  const full = !editing && buttons.length >= MAX_ACTION_BUTTONS;

  const startEdit = (b: ActionButton) => {
    setEditing(b.id);
    setLabel(b.label);
    setIcon(b.icon);
    setHold(b.hold);
    setMomentary(b.momentary === true);
    setStart(b.start ?? null);
    setColor(b.color ?? null);
    setKindRaw(b.target.kind);
    setPositions(b.positions.map((p) => ({ label: p.label, value: String(p.value), params: p.params?.join(', '), mode: p.mode })));
    const tg = b.target;
    if (tg.kind === 'servo') setChannel(String(tg.channel));
    else if (tg.kind === 'relay') setRelay(String(tg.relay + 1));
    else if (tg.kind === 'channel') setRcChannel(String(tg.channel));
    else if (tg.kind === 'command') setCommand(String(tg.command));
  };
  const endEdit = () => {
    setEditing(null);
    setLabel('');
    setHold(false);
    setMomentary(false);
    setStart(null);
    setColor(null);
  };

  const submit = () => {
    if (!valid || full) return;
    const target: ActionTarget = kind === 'servo' ? { kind, channel: ch } : kind === 'relay' ? { kind, relay: rl - 1 }
      : kind === 'channel' ? { kind, channel: rc } : kind === 'command' ? { kind, command: cmdId } : { kind };
    const pos: ActionPosition[] = kind === 'relay'
      ? [{ label: '', value: 0 }, { label: '', value: 1 }]
      : positions.map((p, i) => kind === 'mode' ? { label: p.label.trim(), value: i, mode: p.mode }
        : kind === 'command' ? { label: p.label.trim(), value: i, params: parseParams(p.params) ?? [] }
        : { label: p.label.trim(), value: Number(p.value) });
    const b: ActionButton = { id: editing ?? crypto.randomUUID(), label: label.trim(), icon, hold, target, positions: pos, ...(color ? { color } : {}), ...(momentary && canBeMomentary(kind) ? { momentary: true } : {}),
      ...(start !== null && canBeMomentary(kind) && start < pos.length ? { start } : {}) };
    if (editing) update(id, b);
    else add(id, b);
    endEdit();
  };

  const removePos = (i: number) => {
    setPositions((ps) => ps.filter((_, j) => j !== i));
    setStart((s) => (s === null || s === i ? null : s > i ? s - 1 : s));
  };
  const setPos = (i: number, patch: Partial<DraftPos>) => setPositions((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const input = 'w-full h-8 px-2 bg-surface-input border border-subtle rounded-md text-sm text-content focus:outline-none focus:border-blue-500';
  const chip = (active: boolean) => `h-8 px-3 rounded-md text-sm border ${active ? 'border-blue-500 bg-blue-500/15 text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`;
  const iconBtn = 'w-6 h-6 rounded flex items-center justify-center text-content-tertiary hover:text-content hover:bg-surface-raised disabled:opacity-30';
  const outputName = useOutputName();
  const describe = (b: ActionButton) => `${outputName(b)} · ${b.positions.map((_, i) => posLabel(b, i)).join(' / ')}`;
  const newPos = (): DraftPos => kind === 'mode' ? { label: '', value: '', mode: '' } : kind === 'command' ? { label: '', value: '', params: '' } : { label: '', value: '1500' };
  const KIND_LABEL: Record<ActionKind, string> = {
    servo: t('map:actionButtons.kindServo'), relay: t('map:actionButtons.kindRelay'), channel: t('map:actionButtons.kindChannel'),
    mode: t('map:actionButtons.kindMode'), command: t('map:actionButtons.kindCommand'),
  };
  const HINT: Record<ActionKind, string> = {
    servo: t('map:actionButtons.servoHint'), relay: t('map:actionButtons.relayHint'), channel: t('map:actionButtons.channelHint'),
    mode: t('map:actionButtons.modeHint'), command: t('map:actionButtons.commandHint'),
  };
  return (
    <div className="p-4 space-y-3">
      <div className="space-y-1.5">
        {buttons.length === 0 && <div className="text-xs text-content-tertiary">{t('map:actionButtons.empty')}</div>}
        {buttons.map((b, i) => {
          const Icon = ICON[b.icon];
          return (
            <div key={b.id} className={`-mx-1.5 flex items-center gap-2 rounded-md px-1.5 py-0.5 text-sm ${editing === b.id ? 'bg-blue-500/10 ring-1 ring-blue-500/40' : ''}`}>
              <Icon className="h-4 w-4 shrink-0" style={{ color: accentOf(b) }} />
              <span className="max-w-[45%] shrink-0 truncate font-medium text-content">{b.label}</span>
              <span className="min-w-0 truncate text-xs text-content-secondary">{describe(b)}</span>
              {b.momentary && <span className="shrink-0 rounded bg-blue-500/15 px-1.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400">{t('map:actionButtons.momentary')}</span>}
              {b.hold && <span className="shrink-0 rounded bg-red-500/15 px-1.5 text-[10px] font-semibold text-red-600 dark:text-red-400">{t('map:actionButtons.holdBadge')}</span>}
              <span className="ml-auto flex shrink-0 items-center">
                <button type="button" className={iconBtn} onClick={() => startEdit(b)} data-tip={t('map:actionButtons.edit')} aria-label={t('map:actionButtons.edit')}>
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button type="button" className={iconBtn} disabled={i === 0} onClick={() => move(id, b.id, -1)} data-tip={t('map:actionButtons.moveUp')} aria-label={t('map:actionButtons.moveUp')}>
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button type="button" className={iconBtn} disabled={i === buttons.length - 1} onClick={() => move(id, b.id, 1)} data-tip={t('map:actionButtons.moveDown')} aria-label={t('map:actionButtons.moveDown')}>
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button type="button" className={iconBtn} onClick={() => { if (editing === b.id) endEdit(); remove(id, b.id); }} data-tip={t('common:remove')} aria-label={t('common:remove')}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <div className="space-y-2.5 border-t border-subtle pt-3">
        <input className={input} value={label} maxLength={16} onChange={(e) => setLabel(e.target.value)} placeholder={t('map:actionButtons.labelPlaceholder')} disabled={full} />
        <div className="flex flex-wrap gap-1">
          {ACTION_ICONS.map((k) => {
            const Icon = ICON[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => setIcon(k)}
                className={`flex h-8 w-8 items-center justify-center rounded-md border ${icon === k ? 'border-blue-500 bg-blue-500/15' : 'border-subtle hover:bg-surface-raised'}`}
                aria-label={t(`map:actionButtons.icons.${k}`)}
                data-tip={t(`map:actionButtons.icons.${k}`)}
              >
                <Icon className="h-4 w-4" style={{ color: color ?? ACCENT[k] }} />
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] text-content-secondary">{t('map:actionButtons.colour')}</span>
          <button
            type="button"
            onClick={() => setColor(null)}
            className={`h-6 rounded-full border px-2 text-[11px] ${color === null ? 'border-blue-500 bg-blue-500/15 text-content' : 'border-subtle text-content-secondary'}`}
          >
            {t('map:actionButtons.colourAuto')}
          </button>
          {ACTION_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={c}
              className={`h-6 w-6 rounded-full ${color === c ? 'ring-2 ring-blue-500 ring-offset-1 ring-offset-surface' : ''}`}
              style={{ background: c }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ACTION_KINDS.map((k) => (
            <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        {kind === 'relay' && (
          <label className="block space-y-1 text-[11px] text-content-secondary">
            {t('map:actionButtons.relay')}
            <input className={input} type="number" min={1} max={16} value={relay} onChange={(e) => setRelay(e.target.value)} />
          </label>
        )}
        {kind === 'servo' && (
          <label className="block space-y-1 text-[11px] text-content-secondary">
            {t('map:actionButtons.output')}
            <input className={input} type="number" min={1} max={32} value={channel} onChange={(e) => setChannel(e.target.value)} />
          </label>
        )}
        {kind === 'channel' && (
          <label className="block space-y-1 text-[11px] text-content-secondary">
            {t('map:actionButtons.rcChannel')}
            <input className={input} type="number" min={1} max={18} value={rcChannel} onChange={(e) => setRcChannel(e.target.value)} />
          </label>
        )}
        {kind === 'command' && (
          <label className="block space-y-1 text-[11px] text-content-secondary">
            {t('map:actionButtons.command')}
            <input className={input} type="number" min={1} max={65535} value={command} onChange={(e) => setCommand(e.target.value)} placeholder={t('map:actionButtons.commandPlaceholder')} />
          </label>
        )}
        {kind !== 'relay' && (
          <div className="space-y-1.5">
            <div className="text-[11px] text-content-secondary">{t(`map:actionButtons.positionsFor_${kind}`)}</div>
            {positions.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <input className={input} value={p.label} maxLength={10} onChange={(e) => setPos(i, { label: e.target.value })} placeholder={t('map:actionButtons.positionPlaceholder', { n: i + 1 })} />
                {(kind === 'servo' || kind === 'channel') && (
                  <input className={`${input} !w-24 shrink-0`} type="number" min={kind === 'servo' ? 500 : 0} max={kind === 'servo' ? 2500 : 2200} step={10} value={p.value} onChange={(e) => setPos(i, { value: e.target.value })} aria-label={t('map:actionButtons.pwm')} />
                )}
                {kind === 'mode' && (
                  <select className={`${input} !w-32 shrink-0`} value={p.mode ?? ''} onChange={(e) => setPos(i, { mode: e.target.value })} aria-label={t('map:actionButtons.mode')}>
                    <option value="" disabled>{t('map:actionButtons.mode')}</option>
                    {p.mode && !modes.some((m) => m.name === p.mode) && <option value={p.mode}>{p.mode}</option>}
                    {modes.map((m) => <option key={m.modeNum} value={m.name}>{m.name}</option>)}
                  </select>
                )}
                {kind === 'command' && (
                  <input className={`${input} !w-40 shrink-0 font-mono`} value={p.params ?? ''} onChange={(e) => setPos(i, { params: e.target.value })} placeholder={t('map:actionButtons.paramsPlaceholder')} aria-label={t('map:actionButtons.params')} />
                )}
                <button type="button" className={iconBtn} disabled={positions.length <= 1} onClick={() => removePos(i)} aria-label={t('common:remove')} data-tip={t('common:remove')}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {positions.length < MAX_POSITIONS && (
              <button type="button" onClick={() => setPositions((ps) => [...ps, newPos()])} className="flex items-center gap-1 text-xs text-blue-600 hover:underline dark:text-blue-400">
                <Plus className="h-3.5 w-3.5" />{t('map:actionButtons.addPosition')}
              </button>
            )}
          </div>
        )}
        {canBeMomentary(kind) && (
          <div className="flex items-center gap-2">
            <button type="button" className={chip(!momentary)} onClick={() => setMomentary(false)}>{t('map:actionButtons.latched')}</button>
            <button type="button" className={chip(momentary)} onClick={() => setMomentary(true)}>{t('map:actionButtons.momentary')}</button>
            <span className="text-[11px] leading-snug text-content-tertiary">{t(momentary ? 'map:actionButtons.momentaryHint' : 'map:actionButtons.latchedHint')}</span>
          </div>
        )}
        {canBeMomentary(kind) && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-content-secondary">{t('map:actionButtons.startAt')}</span>
              <button type="button" className={chip(start === null)} onClick={() => setStart(null)}>{t('map:actionButtons.startNone')}</button>
              {(kind === 'relay' ? [t('map:actionButtons.off'), t('map:actionButtons.on')] : positions.map((p, i) => p.label.trim() || (kind === 'channel' && Number(p.value) === 0 ? t('map:actionButtons.release') : p.value || String(i + 1))))
                .map((name, i) => (
                  <button key={i} type="button" className={chip(start === i)} onClick={() => setStart(i)}>{name}</button>
                ))}
            </div>
            <p className="text-[11px] leading-snug text-content-tertiary">{t(start === null ? 'map:actionButtons.startNoneHint' : 'map:actionButtons.startHint')}</p>
          </div>
        )}
        <label className="flex cursor-pointer items-start gap-2 text-xs text-content-secondary">
          <input type="checkbox" className="mt-0.5" checked={hold} onChange={(e) => setHold(e.target.checked)} />
          <span><span className="font-medium text-content">{t('map:actionButtons.hold')}</span> {t('map:actionButtons.holdHint')}</span>
        </label>
        {kind === 'servo' && servoFunctionBlocks(servoFn) && (
          <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">{t('map:actionButtons.functionWarning', { channel: ch, fn: servoFn })}</p>
        )}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-content-tertiary">{HINT[kind]}</span>
          {editing && (
            <button type="button" onClick={endEdit} className="ml-auto h-8 shrink-0 px-3 rounded-md border border-subtle text-sm text-content-secondary hover:bg-surface-raised">
              {t('common:cancel')}
            </button>
          )}
          <button
            type="button"
            disabled={!valid || full}
            onClick={submit}
            className={`${editing ? '' : 'ml-auto '}h-8 shrink-0 px-3 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-500 disabled:opacity-40`}
          >
            {t(editing ? 'map:actionButtons.save' : 'map:actionButtons.add')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function makeActionButtonsParts(id: string): { Component: () => JSX.Element; Settings: () => JSX.Element; strip: () => JSX.Element; compact: () => JSX.Element; switches: () => JSX.Element; simple: () => JSX.Element; simpleCompact: () => JSX.Element } {
  return {
    Component: () => <ActionButtonsInstrument id={id} />,
    Settings: () => <ActionButtonsSettings id={id} />,
    strip: () => <ActionButtonsInstrument id={id} variant="strip" />,
    compact: () => <ActionButtonsInstrument id={id} variant="compact" />,
    switches: () => <ActionButtonsInstrument id={id} variant="switches" />,
    simple: () => <ActionButtonsInstrument id={id} variant="simple" />,
    simpleCompact: () => <ActionButtonsInstrument id={id} variant="simple-compact" />,
  };
}
