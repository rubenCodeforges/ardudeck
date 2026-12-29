/**
 * Registry of the floating map instruments. Each entry is a self-contained
 * widget that subscribes to exactly the telemetry fields it renders, so the
 * per-second telemetry ticks re-render only the instruments that are visible.
 *
 * The five numeric instruments are round cockpit gauges on RoundGauge,
 * styled as siblings of the attitude ball overlay. flight-data stays a card.
 * Default positions stack down the LEFT edge of the map below the Instruments
 * menu button, spaced by the gauge diameter, so fresh instruments never
 * collide with the right-side toolbar, the bottom-center wind bar, or the
 * bottom-center attitude ball. flight-data defaults to the bottom-left slot
 * the old hardcoded stats card occupied. The heading gauge replaced the old
 * small CompassOverlay, so it ships visible and defaults to the old compass
 * spot beside the attitude ball. Users drag them anywhere from there.
 */
import { variantGlyph } from './variant-glyphs';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useModuleMapInstrumentsStore } from '../../../modules/module-map-instruments';
import { create } from 'zustand';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { useMissionStore } from '../../../stores/mission-store';
import { WaypointPicker, type PickerAnchor } from '../WaypointPicker';
import { useVehicleMissionView } from '../../../stores/vehicle-mission-store';
import { useSettingsStore } from '../../../stores/settings-store';
import {
  altitudeValueFromMeters,
  speedValueFromMetersPerSecond,
  verticalSpeedValueFromMetersPerSecond,
  formatAltitudeFromMeters,
  formatSpeedFromMetersPerSecond,
  formatDistanceFromMeters,
  UNIT_LABELS,
  UNIT_PRECISION,
} from '../../../../shared/user-units.js';
import { haversineMeters, bearingDeg } from '../traffic/proximity';
import { getModeCategory } from '../tactical-icon-pool';
import { AttitudeIndicator } from '../../panels/AttitudePanel';
import { RoundGauge, GAUGE_COLORS, gaugeArcPath, gaugePoint, valueToAngle, type GaugeScale } from './RoundGauge';

/** Inner consumption track, inside the 41 px charge arc. */
const USED_TRACK_R = 33;
import { InstrumentShell } from './InstrumentShell';
import { InstrumentStrip } from './InstrumentStrip';
import { MessagesInstrument } from './MessagesInstrument';
import { makeMavlinkFieldParts } from './MavlinkFieldInstrument';
import { makeActionButtonsParts, useActionButtonsStore } from './ActionButtonsInstrument';
import { useFieldPicksStore } from './MavlinkFieldInstrument';
import { useInstrumentInstancesStore, instanceId } from './instrument-instances';
import { FlightControlInstrument } from './FlightControlInstrument';
import { InFlightAdjustInstrument } from './InFlightAdjustInstrument';
import { SticksInstrument } from './SticksInstrument';
import { WindInstrument, WindNumeric, RangefinderInstrument, ProximityInstrument, EkfInstrument, EkfCompact, FlightTimerInstrument } from './SensorInstruments';
import { BatteryInstanceReadout, CompactReadout, type ReadoutSource } from './CompactReadout';
import { PANEL_WIDTH } from './stripMetrics';
import { useLinkUp, useHeartbeatAgeMs, HEARTBEAT_STALE_MS } from './useLinkUp';
import { useInDock } from './dock-context';
import { NumericReadout } from './NumericReadout';
import { LinkInstrument } from './LinkInstrument';
import { useTelemetryFresh } from './useTelemetryFresh';
import { RtkInstrument } from './RtkInstrument';
import { FleetMatrixInstrument, FleetSeparationInstrument, FleetOpsInstrument, FleetRadarInstrument, FleetMatrixCompact, FleetSeparationCompact, FleetOpsCompact } from './FleetInstruments';
import { makeVisionComponents, forgetVisionWindow, useVisionChipTag } from './VisionInstrument';
import { VISION_FREE_SIZE, type FreeSizeSpec } from './instrument-size-context';
import { useCoordinateFormat } from '../../../utils/coordinate-format';
import { powerParts } from './PowerInstrument';
import { fmtAmps } from './usePower';
import { measuresCurrent } from '../../../stores/power-stats-store';
import { SurveyInstrument, SurveyDetailedInstrument } from './SurveyInstrument';
import { NavDisplayMedium, NavDisplaySmall, NavDisplayLarge, NavDisplaySettings } from './NavDisplayInstrument';

/** An alternative rendering of an instrument, chosen per-instrument and
 * persisted alongside the analog/numeric choice. */
export interface MapInstrumentVariant {
  /** Persisted key; also the value stored in the display-mode map. */
  id: string;
  labelKey: string;
  Component: () => JSX.Element;
  /** This variant draws a round dial, so a docked group shapes around it. */
  round?: boolean;
  /** Picker icon a cargo supplied; built-ins resolve theirs from the id. */
  Glyph?: () => JSX.Element;
}

/** Which kind of vehicle an instrument is for. Untagged = both. */
export type InstrumentProfile = 'air' | 'ground';

export interface MapInstrumentDef {
  id: string;
  labelKey: string;
  /** Interpolation values for labelKey (e.g. the battery number). */
  labelValues?: Record<string, string | number>;
  defaultClassName: string;
  defaultVisible: boolean;
  Component: () => JSX.Element;
  /** Numeric readout alternative; instruments without one are analog-only. */
  NumericComponent?: () => JSX.Element;
  /** Pixel-resizable instruments: the corner grip sets a width and height instead of a zoom factor. */
  freeSize?: FreeSizeSpec;
  /** Extra display forms (strip/cell/inline) offered beside analog/numeric.
   * Instruments without any behave exactly as before. */
  variants?: MapInstrumentVariant[];
  /** Renders as a round gauge in analog mode; a docked group holding one
   * becomes a tray instead of a merged card. */
  round?: boolean;
  /** Fixed battery monitor this instrument watches (0-based MAVLink id).
   * The catalog offers it only while the vehicle streams that monitor. */
  monitorId?: number;
  /** Vehicle profiles this instrument belongs to; absent means every one. The
   * catalog hides the others, but one already placed stays placed. */
  profiles?: InstrumentProfile[];
  /** Cargo settings, opened in a dialog from the config popover. */
  Settings?: () => JSX.Element;
  /** Dialog width while Settings is present. */
  settingsWidth?: number;
  /** A cargo's name for its default face; built-ins say "Analog". */
  defaultLabelKey?: string;
  DefaultGlyph?: () => JSX.Element;
  /** One of several windows of the same instrument. The catalog shows the family as one card
   * (index 0 carries it) with a chip per window and an Add button, instead of a card each. */
  family?: InstrumentFamily;
  /** The pilot can place more windows of this instrument, each with its own settings. */
  multiInstance?: MultiInstance;
  /** Set on an extra window: the instrument it is a window of. */
  instanceOf?: string;
}

export interface MultiInstance {
  /** Windows at most, the first included. */
  max: number;
  /** What the Add button says. */
  addKey: string;
  /** Window n (n >= 2): its own components, default spot and name. */
  make: (id: string, n: number) => Partial<MapInstrumentDef> & Pick<MapInstrumentDef, 'Component' | 'defaultClassName'>;
  /** Drops a removed window's own settings. */
  forget?: (id: string) => void;
  /** Short tag on the window's chip, such as the feed it shows. */
  useChipTag?: (id: string) => string | null;
}

export interface InstrumentFamily {
  id: string;
  /** 0-based place in the family; 0 is the card the catalog shows. */
  index: number;
  /** Name of the whole family on its catalog card. */
  labelKey: string;
  /** Short chip name of this window, e.g. "2" or "B2". */
  chip: string;
  /** What the Add button says. */
  addKey: string;
}

/** Label and glyph of the default display option, which built-ins call Analog and a cargo names itself. */
export function defaultDisplayOption(def: MapInstrumentDef): { labelKey: string; Glyph?: () => JSX.Element } {
  return { labelKey: def.defaultLabelKey ?? 'map:instrumentDisplay.analog', Glyph: def.DefaultGlyph };
}

/** Built-ins plus every instrument cargo has registered, in a stable order. */
export function allMapInstruments(): MapInstrumentDef[] {
  return withInstances(useModuleMapInstrumentsStore.getState().defs, useInstrumentInstancesStore.getState().ids);
}

/** Reactive variant of allMapInstruments for components. */
export function useAllMapInstruments(): MapInstrumentDef[] {
  const extra = useModuleMapInstrumentsStore((s) => s.defs);
  const ids = useInstrumentInstancesStore((s) => s.ids);
  return useMemo(() => withInstances(extra, ids), [extra, ids]);
}

export function findMapInstrument(id: string): MapInstrumentDef | undefined {
  const direct = MAP_INSTRUMENTS.find((i) => i.id === id) ?? useModuleMapInstrumentsStore.getState().defs.find((i) => i.id === id);
  if (direct) return direct;
  const inst = parseInstanceId(id);
  return inst ? instanceDef(inst.base, inst.n) : undefined;
}

// Extra windows are built once per id: a fresh Component on every read would remount them.
const instanceDefs = new Map<string, MapInstrumentDef>();

function instanceDef(base: MapInstrumentDef, n: number): MapInstrumentDef {
  const id = instanceId(base.id, n);
  let def = instanceDefs.get(id);
  if (!def) {
    const multi = base.multiInstance!;
    def = {
      ...base,
      labelKey: base.labelKey,
      labelValues: undefined,
      ...multi.make(id, n),
      id,
      instanceOf: base.id,
      multiInstance: undefined,
      family: { id: base.id, index: n - 1, labelKey: base.labelKey, chip: String(n), addKey: multi.addKey },
    };
    instanceDefs.set(id, def);
  }
  return def;
}

function multiDefs(): MapInstrumentDef[] {
  return [...MAP_INSTRUMENTS, ...useModuleMapInstrumentsStore.getState().defs].filter((d) => d.multiInstance);
}

/** The instrument and window number an id names, when it is an extra window. */
export function parseInstanceId(id: string): { base: MapInstrumentDef; n: number } | null {
  for (const base of multiDefs()) {
    if (!id.startsWith(base.id)) continue;
    const tail = id.slice(base.id.length);
    if (!/^\d+$/.test(tail)) continue;
    const n = Number(tail);
    if (n >= 2 && n <= base.multiInstance!.max) return { base, n };
  }
  return null;
}

/** Every id an extra window can have, for loaders that drop unknown ids. */
export function possibleInstanceIds(): string[] {
  return multiDefs().flatMap((d) => Array.from({ length: d.multiInstance!.max - 1 }, (_, k) => instanceId(d.id, k + 2)));
}

/** The base instrument of a window (itself for a first window or a single instrument). */
export function instanceBase(def: MapInstrumentDef): MapInstrumentDef {
  return def.instanceOf ? findMapInstrument(def.instanceOf) ?? def : def;
}

function withInstances(extra: MapInstrumentDef[], ids: string[]): MapInstrumentDef[] {
  const defs = extra.length === 0 ? MAP_INSTRUMENTS : [...MAP_INSTRUMENTS, ...extra];
  if (ids.length === 0) return defs;
  const out: MapInstrumentDef[] = [];
  for (const def of defs) {
    out.push(def);
    if (!def.multiInstance) continue;
    for (let n = 2; n <= def.multiInstance.max; n++) {
      if (ids.includes(instanceId(def.id, n))) out.push(instanceDef(def, n));
    }
  }
  return out;
}

/** First free window number of a multi-instance instrument, or null at its limit. */
export function nextInstanceNumber(base: MapInstrumentDef, ids: string[]): number | null {
  if (!base.multiInstance) return null;
  for (let n = 2; n <= base.multiInstance.max; n++) if (!ids.includes(instanceId(base.id, n))) return n;
  return null;
}

/** Display name of an instrument in the current language. */
export function instrumentLabel(def: Pick<MapInstrumentDef, 'labelKey' | 'labelValues'>, t: TFunction): string {
  return t(def.labelKey, def.labelValues ?? {});
}

/** True when the instrument belongs on this kind of vehicle. */
export function instrumentSuitsProfile(def: MapInstrumentDef, profile: InstrumentProfile): boolean {
  return def.profiles === undefined || def.profiles.includes(profile);
}

/** Component for the persisted display mode; mirrors InstrumentSlot's pick. */
export function resolveInstrumentComponent(def: MapInstrumentDef, mode: string): () => JSX.Element {
  const variant = def.variants?.find((v) => v.id === mode);
  if (variant) return variant.Component;
  if (mode === 'numeric' && def.NumericComponent) return def.NumericComponent;
  return def.Component;
}

/** True when the instrument shows its round-gauge face in the given mode. */
export function isRoundInMode(def: MapInstrumentDef, mode: string): boolean {
  const variant = def.variants?.find((v) => v.id === mode);
  if (variant) return variant.round === true;
  return def.round === true && mode === 'analog';
}

/** The three compact-readout treatments every wired scalar source offers. */
function compactVariants(source: ReadoutSource): MapInstrumentVariant[] {
  return [
    { id: 'strip', labelKey: 'map:instrumentDisplay.strip', Component: () => <CompactReadout source={source} treatment="strip" /> },
    { id: 'vstrip', labelKey: 'map:instrumentDisplay.vstrip', Component: () => <CompactReadout source={source} treatment="vstrip" /> },
    { id: 'cell', labelKey: 'map:instrumentDisplay.cell', Component: () => <CompactReadout source={source} treatment="cell" /> },
    { id: 'inline', labelKey: 'map:instrumentDisplay.inline', Component: () => <CompactReadout source={source} treatment="inline" /> },
  ];
}

/**
 * The app's one home: map marker, instruments, HUD and Vision all read it. The
 * autopilot's HOME_POSITION wins; the first ground fix only fills in until it arrives.
 */
export const useMapHomeStore = create<{
  home: [number, number] | null;
  setHome: (home: [number, number] | null) => void;
}>((set) => ({
  home: null,
  setHome: (home) => set({ home }),
}));

/** Autopilot home into the map home; a reset (vehicle switch) drops the old vehicle's. */
export function syncFcHome(
  fcHome: { lat: number; lon: number } | null,
  prev: { lat: number; lon: number } | null,
): void {
  if (fcHome === prev) return;
  const { home, setHome } = useMapHomeStore.getState();
  if (!fcHome) setHome(null);
  else if (!home || home[0] !== fcHome.lat || home[1] !== fcHome.lon) setHome([fcHome.lat, fcHome.lon]);
}
useTelemetryStore.subscribe((s, p) => syncFcHome(s.fcHome, p.fcHome));

function trimmed(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

// Outside the widest voltage at every angle, with the pack switch shown too.
const BATTERY_NEEDLE_INNER = 32;

const BATTERY_DEFAULT_LOW_PCT = 30;
const BATTERY_DEFAULT_CRIT_PCT = 15;

function batteryScale(lowPct: number, critPct: number): GaugeScale {
  return {
    min: 0,
    max: 100,
    startAngle: -135,
    endAngle: 135,
    zones: [
      { from: 0, to: critPct, color: GAUGE_COLORS.red },
      { from: critPct, to: lowPct, color: GAUGE_COLORS.amber },
      { from: lowPct, to: 100, color: GAUGE_COLORS.green },
    ],
    majorTicks: [0, 50, 100],
    minorTicks: [25, 75],
  };
}

export interface BatteryLevels {
  scale: GaugeScale;
  lowPct: number;
  critPct: number;
  /** Failsafe voltages (0 = unset). They cannot sit on a percent dial, so they colour the readout instead. */
  lowVolt: number;
  critVolt: number;
  level: (remaining: number, voltage: number) => 'ok' | 'low' | 'crit';
  charge: (remaining: number, voltage: number) => { pct: number; estimated: boolean };
}

const CELL_FULL_V = 4.2;
const CELL_CRIT_V = 3.3;
const CELL_LOW_V = 3.5;
// Pack sizes in common use. 5S and 7S are left out: a full 5S reads like a low 6S, and the low 6S must win.
const COMMON_CELLS = [1, 2, 3, 4, 6, 8, 10, 12, 14];
const CELL_GUESS_MIN_V = 3.2;
const CELL_GUESS_MAX_V = 4.25;

/** The cell count a bare voltage points to, or null when it fits none or several. */
function guessCells(voltage: number): number | null {
  const fits = COMMON_CELLS.filter((n) => voltage / n >= CELL_GUESS_MIN_V && voltage / n <= CELL_GUESS_MAX_V);
  return fits.length === 1 ? fits[0]! : null;
}

// ArduPilot counts mAh from boot and assumes a full pack at power-on.
function voltageCharge(voltage: number, lowVolt: number, critVolt: number): number | null {
  if (voltage <= 0) return null;
  const cells = critVolt > 0 ? Math.round(critVolt / CELL_CRIT_V) : lowVolt > 0 ? Math.round(lowVolt / CELL_LOW_V) : guessCells(voltage);
  if (cells === null || cells < 1) return null;
  const empty = critVolt > 0 ? critVolt : cells * CELL_CRIT_V;
  const full = cells * CELL_FULL_V;
  if (full <= empty) return null;
  return Math.min(100, Math.max(0, ((voltage - empty) / (full - empty)) * 100));
}

/** The dial bands follow the vehicle's own failsafe settings: BATT_LOW_MAH / BATT_CRT_MAH against BATT_CAPACITY, and BATT_LOW_VOLT / BATT_CRT_VOLT for the voltage readout. Defaults apply when unset. */
export function useBatteryLevels(monitorId: number): BatteryLevels {
  const prefix = batteryParamPrefix(monitorId);
  const capacity = useParameterStore((st) => st.parameters.get(`${prefix}_CAPACITY`)?.value ?? 0);
  const lowMah = useParameterStore((st) => st.parameters.get(`${prefix}_LOW_MAH`)?.value ?? 0);
  const crtMah = useParameterStore((st) => st.parameters.get(`${prefix}_CRT_MAH`)?.value ?? 0);
  const lowVolt = useParameterStore((st) => st.parameters.get(`${prefix}_LOW_VOLT`)?.value ?? 0);
  const critVolt = useParameterStore((st) => st.parameters.get(`${prefix}_CRT_VOLT`)?.value ?? 0);
  const armed = useTelemetryStore((s) => s.flight.armed);
  return useMemo(() => {
    const pct = (mah: number, fallback: number): number =>
      capacity > 0 && mah > 0 ? Math.min(99, Math.max(1, Math.round((mah / capacity) * 100))) : fallback;
    let critPct = pct(crtMah, BATTERY_DEFAULT_CRIT_PCT);
    let lowPct = pct(lowMah, BATTERY_DEFAULT_LOW_PCT);
    if (lowPct <= critPct) lowPct = Math.min(100, critPct + 1);
    if (critPct >= lowPct) critPct = Math.max(0, lowPct - 1);
    return {
      scale: batteryScale(lowPct, critPct),
      lowPct,
      critPct,
      lowVolt,
      critVolt,
      level: (remaining, voltage) => {
        if (remaining >= 0 && remaining <= critPct) return 'crit';
        if (critVolt > 0 && voltage > 0 && voltage <= critVolt) return 'crit';
        if (remaining >= 0 && remaining <= lowPct) return 'low';
        if (lowVolt > 0 && voltage > 0 && voltage <= lowVolt) return 'low';
        return 'ok';
      },
      charge: (remaining, voltage) => {
        const byVoltage = armed && remaining >= 0 ? null : voltageCharge(voltage, lowVolt, critVolt);
        if (byVoltage === null) return { pct: remaining, estimated: false };
        if (remaining < 0 || byVoltage < remaining) return { pct: byVoltage, estimated: true };
        return { pct: remaining, estimated: false };
      },
    };
  }, [capacity, lowMah, crtMah, lowVolt, critVolt, armed]);
}

const BATTERY_LEVEL_TEXT = { ok: 'text-[var(--gauge-green)]', low: 'text-[var(--gauge-amber)]', crit: 'text-[var(--gauge-red)]' } as const;

/** "B{n}" chip on the BAT instrument, shown only when the vehicle streams
 * more than one monitor. One click cycles to the next monitor (every display
 * follows); the tooltip lists all packs live. Detailed rows live in the
 * Battery panel. Needs pointer-events-auto: the gauge center slot disables
 * pointer events so clicks fall through to the map drag. */
export function BatteryMonitorBadge({ className }: { className?: string }): JSX.Element | null {
  const { t } = useTranslation();
  const batteries = useTelemetryStore((s) => s.batteries);
  const primaryBatteryId = useTelemetryStore((s) => s.primaryBatteryId);
  const setPrimaryBattery = useTelemetryStore((s) => s.setPrimaryBattery);
  const ids = Object.values(batteries).map((b) => b.id).sort((a, b) => a - b);
  if (ids.length <= 1) return null;
  const effective = primaryBatteryId ?? 0;
  const next = ids[(ids.indexOf(effective) + 1) % ids.length] ?? 0;
  const tip = Object.values(batteries)
    .sort((a, b) => a.id - b.id)
    .map((b) => t('map:instrument.batteryTipEntry', { n: b.id + 1, voltage: b.voltage.toFixed(1), pct: b.remaining >= 0 ? Math.round(b.remaining) + '%' : '-' }))
    .join('   ');
  return (
    <button
      type="button"
      onClick={() => setPrimaryBattery(next)}
      data-tip={t('map:instrument.switchBattery', { n: next + 1, tip })}
      className={
        'pointer-events-auto text-[9px] font-semibold leading-none px-1.5 py-[3px] rounded border border-[var(--gauge-bezel-edge)] ' +
        'text-[var(--gauge-text-dim)] hover:text-[var(--gauge-text)] hover:border-[var(--gauge-text-dim)] transition-colors ' + (className ?? '')
      }
    >
      {t('map:instrument.batteryShort', { n: effective + 1 })} {'\u21C4'}
    </button>
  );
}

/** Amps under the volts on a battery dial, only while the monitor measures them. */
function DialAmps({ amps, size }: { amps: number | null; size: string }): JSX.Element | null {
  if (amps === null) return null;
  return (
    <span className={`mt-1 ${size} font-semibold leading-none text-[var(--gauge-text)]`}>
      {fmtAmps(amps)}
      <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">A</span>
    </span>
  );
}

/** More than one monitor streams, so the pack switch is on the dial. */
export function useSeveralBatteries(): boolean {
  return useTelemetryStore((s) => Object.keys(s.batteries).length > 1);
}

/** The primary battery's current, or null when it is stale or not measured. */
function usePrimaryAmps(connected: boolean): number | null {
  return useTelemetryStore((s) => (connected && measuresCurrent(s.battery) ? s.battery.current : null));
}

/** Live data for one FIXED battery monitor (0-based MAVLink id), with its
 * own freshness (the shared slot stamps only track the primary). */
function useBatteryInstance(monitorId: number): { voltage: number; remaining: number; amps: number | null; fresh: boolean } {
  const inst = useTelemetryStore((s) => s.batteries[monitorId]);
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const fresh = !!inst && Date.now() - inst.updatedAt < 5000;
  return {
    voltage: inst?.voltage ?? 0,
    remaining: inst?.remaining ?? -1,
    amps: fresh && measuresCurrent(inst) ? inst.current : null,
    fresh,
  };
}

function makeBatteryInstanceGauge(monitorId: number): () => JSX.Element {
  return function BatteryInstanceGauge(): JSX.Element {
    const { t } = useTranslation();
    const { voltage, remaining, amps, fresh } = useBatteryInstance(monitorId);
    const levels = useBatteryLevels(monitorId);
    const charge = levels.charge(remaining, voltage);
    const known = fresh && charge.pct >= 0;
    const valueColor = !known ? 'text-[var(--gauge-text)]' : BATTERY_LEVEL_TEXT[levels.level(charge.pct, voltage)];
    return (
      <RoundGauge label={t('map:instrument.batN', { n: monitorId + 1 })} scale={levels.scale} needleValue={known ? charge.pct : null} needleInner={BATTERY_NEEDLE_INNER}>
        <span className="mb-1 text-[9px] leading-none text-[var(--gauge-text-dim)]">
          {known ? `${charge.estimated ? '~' : ''}${Math.round(charge.pct)}%` : '--%'}
        </span>
        <span className={`text-[15px] font-semibold leading-none ${valueColor}`}>
          {fresh ? voltage.toFixed(1) : '--'}
          {fresh && <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">V</span>}
        </span>
        <DialAmps amps={amps} size="text-[13px]" />
      </RoundGauge>
    );
  };
}

function makeBatteryInstanceNumeric(monitorId: number): () => JSX.Element {
  return function BatteryInstanceNumeric(): JSX.Element {
    const { t } = useTranslation();
    const { voltage, remaining, amps, fresh } = useBatteryInstance(monitorId);
    const levels = useBatteryLevels(monitorId);
    const charge = levels.charge(remaining, voltage);
    const known = fresh && charge.pct >= 0;
    const valueClassName = !known ? undefined : BATTERY_LEVEL_TEXT[levels.level(charge.pct, voltage)];
    return (
      <NumericReadout
        label={t('map:instrument.batN', { n: monitorId + 1 })}
        value={fresh ? voltage.toFixed(1) : '--'}
        valueCh={4}
        unit={fresh ? 'V' : undefined}
        second={amps !== null ? { value: fmtAmps(amps), unit: 'A', ch: 4 } : undefined}
        sub={known ? `${charge.estimated ? '~' : ''}${Math.round(charge.pct)}%` : '--%'}
        valueClassName={valueClassName}
      />
    );
  };
}

function BatteryInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('battery');
  const voltage = useTelemetryStore((s) => s.battery.voltage);
  const remaining = useTelemetryStore((s) => s.battery.remaining);
  const levels = useBatteryLevels(useTelemetryStore((s) => s.primaryBatteryId) ?? 0);
  const amps = usePrimaryAmps(connected);
  const packs = useSeveralBatteries();

  const charge = levels.charge(remaining, voltage);
  const known = connected && charge.pct >= 0;
  const valueColor = !known ? 'text-[var(--gauge-text)]' : BATTERY_LEVEL_TEXT[levels.level(charge.pct, voltage)];

  return (
    <RoundGauge label={t('map:instrument.bat')} scale={levels.scale} needleValue={known ? charge.pct : null} needleInner={BATTERY_NEEDLE_INNER}>
      {!packs && <span className="mb-1 text-[9px] leading-none text-[var(--gauge-text-dim)]">
        {known ? `${charge.estimated ? '~' : ''}${Math.round(charge.pct)}%` : '--%'}
      </span>}
      <span className={`text-[15px] font-semibold leading-none ${valueColor}`}>
        {connected ? voltage.toFixed(1) : '--'}
        {connected && <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">V</span>}
      </span>
      <DialAmps amps={amps} size="text-[13px]" />
      <BatteryMonitorBadge className="mt-1" />
    </RoundGauge>
  );
}

/**
 * Battery with consumption as a second track.
 *
 * A gauge reads through pointer-against-scale and colour, with one numeral for
 * precision. So charge keeps the rim pointer and the coloured arc, consumption
 * gets its own inner track that fills as the pack is spent, and the only text
 * is the voltage. Earlier revisions put the second value in 9 px type, which
 * is unreadable at a glance and wastes the dial.
 */
function batteryParamPrefix(monitorId: number): string {
  return monitorId === 0 ? 'BATT' : `BATT${monitorId + 1}`;
}

interface BatteryUsedDialProps {
  label: string;
  connected: boolean;
  voltage: number;
  remaining: number;
  drawn: number | undefined;
  amps: number | null;
  monitorId: number;
  badge: boolean;
}

function BatteryUsedDial({ label, connected, voltage, remaining, drawn, amps, monitorId, badge }: BatteryUsedDialProps): JSX.Element {
  const capacityMah = useParameterStore((s) => s.parameters.get(`${batteryParamPrefix(monitorId)}_CAPACITY`)?.value as number | undefined);
  const levels = useBatteryLevels(monitorId);
  const packs = useSeveralBatteries() && badge;

  const charge = levels.charge(remaining, voltage);
  const known = connected && charge.pct >= 0;
  const valueColor = !known
    ? 'text-[var(--gauge-text)]'
    : BATTERY_LEVEL_TEXT[levels.level(charge.pct, voltage)];

  const usedPct = connected && typeof drawn === 'number' && drawn >= 0 && capacityMah && capacityMah > 0
    ? Math.min(100, (drawn / capacityMah) * 100)
    : null;

  // Inner track: an unlit groove that fills from the empty end as capacity is
  // spent, so "how much is gone" is a length, not a number to read.
  const usedTrack = (
    <>
      <path
        d={gaugeArcPath(USED_TRACK_R, levels.scale.startAngle, levels.scale.endAngle)}
        fill="none"
        stroke="var(--gauge-text-dim)"
        strokeWidth="2.5"
        opacity="0.25"
      />
      {usedPct !== null && usedPct > 0.5 && (
        <path
          d={gaugeArcPath(USED_TRACK_R, levels.scale.startAngle, valueToAngle(usedPct, levels.scale))}
          fill="none"
          stroke={GAUGE_COLORS.amber}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      )}
    </>
  );

  return (
    <RoundGauge label={label} scale={levels.scale} needleValue={known ? charge.pct : null} needleInner={BATTERY_NEEDLE_INNER} svgContent={usedTrack}>
      <span className={`${amps === null ? 'text-[19px]' : packs ? 'text-[14px]' : 'mt-3 text-[15px]'} font-semibold leading-none ${valueColor}`}>
        {connected ? voltage.toFixed(1) : '--'}
        {connected && <span className="text-[9px] font-normal text-[var(--gauge-text-dim)] ml-0.5">V</span>}
      </span>
      <DialAmps amps={amps} size="text-[13px]" />
      {badge && <BatteryMonitorBadge className="mt-1" />}
    </RoundGauge>
  );
}

function BatteryUsedInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('battery');
  const voltage = useTelemetryStore((s) => s.battery.voltage);
  const remaining = useTelemetryStore((s) => s.battery.remaining);
  const monitorId = useTelemetryStore((s) => s.primaryBatteryId) ?? 0;
  // SYS_STATUS feeds the primary slot without mAh; BATTERY_STATUS has them.
  const drawn = useTelemetryStore((s) => s.battery.mahDrawn ?? s.batteries[monitorId]?.mahDrawn);
  const amps = usePrimaryAmps(connected);
  return <BatteryUsedDial label={t('map:instrument.bat')} connected={connected} voltage={voltage} remaining={remaining} drawn={drawn} amps={amps} monitorId={monitorId} badge />;
}

function makeBatteryInstanceUsed(monitorId: number): () => JSX.Element {
  return function BatteryInstanceUsed(): JSX.Element {
    const { t } = useTranslation();
    const { voltage, remaining, amps, fresh } = useBatteryInstance(monitorId);
    const drawn = useTelemetryStore((s) => s.batteries[monitorId]?.mahDrawn);
    return <BatteryUsedDial label={t('map:instrument.batN', { n: monitorId + 1 })} connected={fresh} voltage={voltage} remaining={remaining} drawn={drawn} amps={amps} monitorId={monitorId} badge={false} />;
  };
}

function batteryInstanceVariants(monitorId: number): MapInstrumentVariant[] {
  return [
    { id: 'used', labelKey: 'map:instrumentDisplay.batteryUsed', Component: makeBatteryInstanceUsed(monitorId), round: true },
    { id: 'strip', labelKey: 'map:instrumentDisplay.strip', Component: () => <BatteryInstanceReadout monitorId={monitorId} treatment="strip" /> },
    { id: 'vstrip', labelKey: 'map:instrumentDisplay.vstrip', Component: () => <BatteryInstanceReadout monitorId={monitorId} treatment="vstrip" /> },
    { id: 'cell', labelKey: 'map:instrumentDisplay.cell', Component: () => <BatteryInstanceReadout monitorId={monitorId} treatment="cell" /> },
    { id: 'inline', labelKey: 'map:instrumentDisplay.inline', Component: () => <BatteryInstanceReadout monitorId={monitorId} treatment="inline" /> },
  ];
}

// Short faces of GPS_FIX_TYPES in shared/telemetry-types.ts, keyed by the same
// fixType codes; anything unknown reads as no fix.
// "FLOAT" not "RTK F": to a pilot "RTK F" reads as Fixed.
const GPS_FIX_SHORT: Record<number, string> = {
  2: '2D',
  3: '3D',
  4: 'DGPS', // i18n-exempt: GPS fix type
  5: 'FLOAT', // i18n-exempt: GPS fix type
  6: 'RTK',
};

const GPS_SEGMENTS = 14;

// Ring of satellite-count segments spanning 300 degrees (bottom gap holds the
// label), lit progressively from the scale start.
function GpsSegmentRing({ lit, color }: { lit: number; color: string }): JSX.Element {
  const span = 300 / GPS_SEGMENTS;
  return (
    <>
      {Array.from({ length: GPS_SEGMENTS }, (_, i) => {
        const a1 = -150 + i * span + 2;
        const a2 = -150 + (i + 1) * span - 2;
        return (
          <path
            key={i}
            d={gaugeArcPath(41, a1, a2)}
            fill="none"
            stroke={i < lit ? color : GAUGE_COLORS.bezelEdge}
            strokeWidth="4"
          />
        );
      })}
    </>
  );
}

function GpsInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('gps');
  const fixType = useTelemetryStore((s) => s.gps.fixType);
  const satellites = useTelemetryStore((s) => s.gps.satellites);
  const gps2 = useTelemetryStore((s) => s.gps2);

  const fixColor = !connected ? 'text-[var(--gauge-text)]' : fixType >= 3 ? 'text-[var(--gauge-green)]' : fixType >= 2 ? 'text-[var(--gauge-amber)]' : 'text-[var(--gauge-red)]';
  const segColor = fixType >= 3 ? GAUGE_COLORS.green : fixType >= 2 ? GAUGE_COLORS.amber : GAUGE_COLORS.red;
  const lit = connected ? Math.min(GPS_SEGMENTS, Math.max(0, satellites)) : 0;

  return (
    <RoundGauge label={t('map:instrument.gps')} svgContent={<GpsSegmentRing lit={lit} color={segColor} />}>
      <span className={`text-[12px] font-semibold leading-none whitespace-nowrap ${fixColor}`}>
        {connected ? (GPS_FIX_SHORT[fixType] ?? t('map:instrument.noFix')) : '--'}
      </span>
      <span className="mt-1 text-[9px] leading-none text-[var(--gauge-text-dim)]">
        {connected ? t('map:instrument.sats', { n: satellites }) : t('map:instrument.satsNone')}
      </span>
      {connected && gps2 && (
        <span className="mt-0.5 text-[8px] leading-none whitespace-nowrap text-[var(--gauge-text-dim)]">
          {t('map:instrument.gps2', { fix: GPS_FIX_SHORT[gps2.fixType] ?? t('map:instrument.noFix'), n: gps2.satellites })}
        </span>
      )}
    </RoundGauge>
  );
}

// Right-side vertical-speed indicator: arrow deflects up/down proportional to
// climb clamped to +/-5 m/s, neutral at level; tiny converted value above it.
function VsiIndicator({ climb, connected, climbText }: { climb: number; connected: boolean; climbText: string }): JSX.Element {
  const dy = connected ? -(Math.max(-5, Math.min(5, climb)) / 5) * 15 : 0;
  return (
    <g>
      <line x1="83" y1="36" x2="83" y2="68" stroke={GAUGE_COLORS.tickMinor} strokeWidth="1" />
      <line x1="80" y1="52" x2="86" y2="52" stroke={GAUGE_COLORS.tickMajor} strokeWidth="1" />
      <polygon points="76,49.5 76,54.5 82.5,52" fill={GAUGE_COLORS.needle} transform={`translate(0 ${dy})`} />
      <text x="83" y="31" textAnchor="middle" fontSize="6" fill={GAUGE_COLORS.textDim}>
        {connected ? climbText : ''}
      </text>
    </g>
  );
}

function AltitudeInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('position');
  const msl = useTelemetryStore((s) => s.position.alt);
  const agl = useTelemetryStore((s) => s.position.relativeAlt);
  const climb = useTelemetryStore((s) => s.vfrHud.climb);
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  const verticalSpeedUnit = useSettingsStore((s) => s.unitPreferences.verticalSpeed);

  const fmtAlt = (m: number) => trimmed(altitudeValueFromMeters(m, altitudeUnit), UNIT_PRECISION.altitude[altitudeUnit]);
  const climbValue = verticalSpeedValueFromMetersPerSecond(climb, verticalSpeedUnit);
  const climbText = `${climbValue > 0 ? '+' : ''}${trimmed(climbValue, UNIT_PRECISION.verticalSpeed[verticalSpeedUnit])}`;

  return (
    <RoundGauge label={t('map:instrument.alt')} svgContent={<VsiIndicator climb={climb} connected={connected} climbText={climbText} />}>
      <span className="text-[15px] font-semibold leading-none text-[var(--gauge-text)] whitespace-nowrap">
        {connected ? fmtAlt(agl) : '--'}
        {connected && <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">{UNIT_LABELS.altitude[altitudeUnit]}</span>}
      </span>
      <span className="mt-1 text-[8px] leading-none text-[var(--gauge-text-dim)] whitespace-nowrap">
        MSL {connected ? fmtAlt(msl) : '--'}
      </span>
    </RoundGauge>
  );
}

function SpeedInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const groundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const airspeed = useTelemetryStore((s) => s.vfrHud.airspeed);
  const speedUnit = useSettingsStore((s) => s.unitPreferences.speed);

  const gs = speedValueFromMetersPerSecond(groundspeed, speedUnit);
  const air = speedValueFromMetersPerSecond(airspeed, speedUnit);
  const fmt = (v: number) => trimmed(v, UNIT_PRECISION.speed[speedUnit]);

  // Sticky auto-scale with guaranteed headroom: the arc grows the moment the
  // needle would pass 80% of it, but shrinks only after the speed has stayed
  // low for a while. Rescaling mid-sweep makes the needle visibly leap, so
  // it must be rare and never flap on jitter around a step boundary.
  const needed = Math.max(10, Math.ceil((gs * 1.25) / 5) * 5);
  const [max, setMax] = useState(10);
  const shrinkSinceRef = useRef<number | null>(null);
  useEffect(() => {
    if (needed > max) {
      setMax(needed);
      shrinkSinceRef.current = null;
    } else if (needed < max) {
      if (shrinkSinceRef.current === null) shrinkSinceRef.current = Date.now();
      else if (Date.now() - shrinkSinceRef.current > 5000) {
        setMax(needed);
        shrinkSinceRef.current = null;
      }
    } else {
      shrinkSinceRef.current = null;
    }
  }, [needed, max, gs]);
  const step = max / 5;
  const majorTicks = Array.from({ length: 6 }, (_, i) => i * step);
  const scale: GaugeScale = {
    min: 0,
    max,
    startAngle: -135,
    endAngle: 135,
    majorTicks,
    minorTicks: Array.from({ length: 5 }, (_, i) => i * step + step / 2),
  };

  return (
    <RoundGauge
      label={t('map:instrument.spd')}
      scale={scale}
      needleValue={connected ? gs : null}
      svgContent={
        <>
          {majorTicks.map((v) => {
            const t = v / max;
            const [x, y] = gaugePoint(30, -135 + t * 270);
            return (
              <text key={v} x={x} y={y + 2} textAnchor="middle" fontSize="5.5" fill={GAUGE_COLORS.textDim}>
                {v}
              </text>
            );
          })}
        </>
      }
    >
      <span className="text-[15px] font-semibold leading-none text-[var(--gauge-text)]">
        {connected ? fmt(gs) : '--'}
        {connected && <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">{UNIT_LABELS.speed[speedUnit]}</span>}
      </span>
      {connected && air > 0 && (
        <span className="mt-1 text-[8px] leading-none text-[var(--gauge-text-dim)] whitespace-nowrap">
          AIR {fmt(air)}
        </span>
      )}
    </RoundGauge>
  );
}

const CARDINAL_KEYS = ['map:instrument.cardinalN', 'map:instrument.cardinalNE', 'map:instrument.cardinalE', 'map:instrument.cardinalSE', 'map:instrument.cardinalS', 'map:instrument.cardinalSW', 'map:instrument.cardinalW', 'map:instrument.cardinalNW'];
const CARDINAL_LETTER_KEYS = ['map:instrument.cardinalN', 'map:instrument.cardinalE', 'map:instrument.cardinalS', 'map:instrument.cardinalW'];

// Rotating rose (current heading at the top lubber line, like CompassOverlay's
// bigger sibling): cardinal + 30-degree ticks, letters oriented radially.
function HeadingRose({ heading }: { heading: number }): JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <g transform={`rotate(${-heading} 52 52)`}>
        {Array.from({ length: 12 }, (_, i) => {
          const d = i * 30;
          const cardinal = d % 90 === 0;
          const [x1, y1] = gaugePoint(43, d);
          const [x2, y2] = gaugePoint(cardinal ? 36.5 : 39.5, d);
          return (
            <g key={d}>
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke={d === 0 ? GAUGE_COLORS.north : cardinal ? '#fff' : GAUGE_COLORS.tickMajor}
                strokeWidth={cardinal ? 1.8 : 1}
              />
              {cardinal && (
                <g transform={`rotate(${d} 52 52)`}>
                  <text x="52" y="24" textAnchor="middle" fontSize="8" fontWeight="600" fill="#fff">
                    {t(CARDINAL_LETTER_KEYS[d / 90]!)}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>
      {/* Fixed lubber mark */}
      <polygon points="52,17 48,9 56,9" fill={GAUGE_COLORS.lubber} stroke={GAUGE_COLORS.bezel} strokeWidth="0.5" />
    </>
  );
}

function HeadingInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const heading = useTelemetryStore((s) => s.vfrHud.heading);

  const deg = Math.round(heading) % 360;
  const cardinal = t(CARDINAL_KEYS[Math.round(deg / 45) % 8]!);

  return (
    <RoundGauge label={t('map:instrument.hdg')} svgContent={<HeadingRose heading={connected ? heading : 0} />}>
      <span className="text-[15px] font-semibold leading-none text-[var(--gauge-text)]">
        {connected ? deg : '--'}
        {connected && <span className="text-[8px] font-normal text-[var(--gauge-text-dim)] ml-0.5">°</span>}
      </span>
      <span className="mt-1 text-[9px] leading-none text-[var(--gauge-text-dim)]">
        {connected ? cardinal : ''}
      </span>
    </RoundGauge>
  );
}

/**
 * The bottom-left MSL/Rel/Spd/Hdg/Home/Brng card that used to be hardcoded in
 * MapPanel's 2D view; moved here unchanged so it is toggleable and draggable
 * like the rest. Home distance/bearing mirror MapPanel's homeStats: measured
 * from the GPS position when the fix is valid, else from home itself (0 m).
 */
function FlightDataInstrument(): JSX.Element {
  const { t } = useTranslation();
  const { format: formatPos } = useCoordinateFormat();
  const lat = useTelemetryStore((s) => s.gps.lat);
  const lon = useTelemetryStore((s) => s.gps.lon);
  const fixType = useTelemetryStore((s) => s.gps.fixType);
  const msl = useTelemetryStore((s) => s.position.alt);
  const rel = useTelemetryStore((s) => s.position.relativeAlt);
  const groundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const heading = useTelemetryStore((s) => s.vfrHud.heading);
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  const speedUnit = useSettingsStore((s) => s.unitPreferences.speed);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  const home = useMapHomeStore((s) => s.home);

  const hasValidGps = fixType >= 2 && lat !== 0 && lon !== 0;
  const from: [number, number] | null = hasValidGps ? [lat, lon] : home;
  const homeStats = home && from
    ? { distance: haversineMeters(from[0], from[1], home[0], home[1]), bearing: bearingDeg(from[0], from[1], home[0], home[1]) }
    : null;
  const inDock = useInDock();

  return (
    <div
      className={`px-3 py-2 text-xs space-y-1 font-mono ${inDock ? '' : 'rounded-lg shadow-xl'}`}
      style={{
        ...(inDock ? {} : { background: GAUGE_COLORS.face, border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` }),
        color: GAUGE_COLORS.text,
        width: PANEL_WIDTH,
      }}
    >
      <div className="flex justify-between">
        <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.msl')}</span>
        <span className="font-mono text-[var(--gauge-text)]">{formatAltitudeFromMeters(msl, altitudeUnit)}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.rel')}</span>
        <span className="font-mono text-[var(--gauge-text)]">{formatAltitudeFromMeters(rel, altitudeUnit)}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.spdShort')}</span>
        <span className="font-mono text-[var(--gauge-text)]">{formatSpeedFromMetersPerSecond(groundspeed, speedUnit)}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.hdgShort')}</span>
        <span className="font-mono text-[var(--gauge-text)]">{heading.toFixed(0)}<span className="text-[var(--gauge-text-dim)] ml-0.5">°</span></span>
      </div>
      {homeStats && (
        <>
          <div className="my-1" style={{ borderTop: `1px solid ${GAUGE_COLORS.bezelEdge}` }} />
          <div className="flex justify-between">
            <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.homeShort')}</span>
            <span className="font-mono text-[var(--gauge-green)]">{formatDistanceFromMeters(homeStats.distance, distanceUnit)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--gauge-text-dim)]">{t('map:instrument.brngShort')}</span>
            {/* Bearing to a point you are standing on is undefined: within GPS
                noise of home (~sub-meter jitter) it swings tens of degrees per
                sample. Blank it until the distance makes direction meaningful. */}
            {homeStats.distance >= 5 ? (
              <span className="font-mono text-[var(--gauge-green)]">{homeStats.bearing.toFixed(0)}<span className="text-[var(--gauge-text-dim)] ml-0.5">°</span></span>
            ) : (
              <span className="font-mono text-[var(--gauge-text-dim)]">--</span>
            )}
          </div>
        </>
      )}
      {hasValidGps && (
        <>
          <div className="my-1" style={{ borderTop: `1px solid ${GAUGE_COLORS.bezelEdge}` }} />
          <div className="text-[10px] text-[var(--gauge-text-dim)] font-mono">
            {formatPos(lat, lon)}
          </div>
        </>
      )}
    </div>
  );
}

const VSI_LIMIT = 5;

// Real-VSI geometry: zero rests at 9 o'clock, climb sweeps clockwise through
// 12 to +5 near 1:30, descent counter-clockwise through 6 to -5 near 4:30;
// the 3 o'clock gap is where the amber zones end.
const VSI_SCALE: GaugeScale = {
  min: -VSI_LIMIT,
  max: VSI_LIMIT,
  startAngle: -225,
  endAngle: 45,
  zones: [
    { from: -VSI_LIMIT, to: -3, color: GAUGE_COLORS.amber },
    { from: 3, to: VSI_LIMIT, color: GAUGE_COLORS.amber },
  ],
  majorTicks: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
  minorTicks: [-4.5, -3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5, 4.5],
};

function VsiInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const climb = useTelemetryStore((s) => s.vfrHud.climb);
  const verticalSpeedUnit = useSettingsStore((s) => s.unitPreferences.verticalSpeed);

  const toUnit = (mps: number) => verticalSpeedValueFromMetersPerSecond(mps, verticalSpeedUnit);
  const value = toUnit(climb);
  const valueText = `${value > 0 ? '+' : ''}${trimmed(value, UNIT_PRECISION.verticalSpeed[verticalSpeedUnit])}`;
  const valueColor = connected && Math.abs(climb) > 3 ? 'text-[var(--gauge-amber)]' : 'text-[var(--gauge-text)]';

  return (
    <RoundGauge
      label={t('map:instrument.vsi')}
      scale={VSI_SCALE}
      // 0, not null: parking a VSI needle at scale min would read as a -5 dive.
      needleValue={connected ? climb : 0}
      svgContent={
        <>
          {[-VSI_LIMIT, 0, VSI_LIMIT].map((v) => {
            const [x, y] = gaugePoint(29, valueToAngle(v, VSI_SCALE));
            return (
              <text key={v} x={x} y={y + 2} textAnchor="middle" fontSize="5.5" fill={GAUGE_COLORS.textDim}>
                {trimmed(toUnit(v), 0)}
              </text>
            );
          })}
        </>
      }
    >
      <span className={`text-[14px] font-semibold leading-none whitespace-nowrap ${valueColor}`}>
        {connected ? valueText : '--'}
      </span>
      <span className="mt-1 text-[8px] leading-none text-[var(--gauge-text-dim)]">
        {UNIT_LABELS.verticalSpeed[verticalSpeedUnit]}
      </span>
    </RoundGauge>
  );
}

/** Rollover awareness, not an artificial horizon: a driver needs to know how
 * far the machine is leaning and how close that is to going over. */
const TILT_LIMIT = 45;
const TILT_CAUTION = 20;
const TILT_SCALE: GaugeScale = {
  min: -TILT_LIMIT,
  max: TILT_LIMIT,
  startAngle: -110,
  endAngle: 110,
  zones: [
    { from: -TILT_LIMIT, to: -TILT_CAUTION, color: GAUGE_COLORS.amber },
    { from: TILT_CAUTION, to: TILT_LIMIT, color: GAUGE_COLORS.amber },
  ],
  majorTicks: [-45, -30, -20, -10, 0, 10, 20, 30, 45],
  minorTicks: [-40, -35, -25, -15, -5, 5, 15, 25, 35, 40],
};

function TiltInstrument(): JSX.Element {
  const { t } = useTranslation();
  const attitude = useTelemetryStore((s) => s.attitude);
  const fresh = useTelemetryFresh('attitude');
  const roll = attitude.roll;
  const pitch = attitude.pitch;
  const lean = Math.max(Math.abs(roll), Math.abs(pitch));
  const color =
    !fresh ? GAUGE_COLORS.textDim
      : lean >= 30 ? GAUGE_COLORS.red
        : lean >= TILT_CAUTION ? GAUGE_COLORS.amber
          : GAUGE_COLORS.green;
  const shown = fresh ? Math.max(-TILT_LIMIT, Math.min(TILT_LIMIT, roll)) : 0;

  return (
    <RoundGauge
      label={t('map:instrument.tilt')}
      scale={TILT_SCALE}
      needleValue={shown}
      svgContent={
        // A horizon, not a picture of a vehicle: it tips with roll, which is
        // what this gauge measures. A side-on car reads as pitch, and the two
        // are the one thing that must not be confused when the machine is on
        // a slope.
        <g opacity={fresh ? 1 : 0.35}>
          <clipPath id="svt-tilt-face">
            <circle cx="52" cy="52" r="30" />
          </clipPath>
          <g clipPath="url(#svt-tilt-face)">
            <g transform={`rotate(${-shown} 52 46)`}>
              <rect x="10" y="46" width="84" height="40" fill={color} opacity="0.18" />
              <line x1="10" y1="46" x2="94" y2="46" stroke={color} strokeWidth="2" />
            </g>
          </g>
          {/* Fixed reference: the vehicle stays level, the world tips. */}
          <path d="M44 46 L50 46 L52 49 L54 46 L60 46" fill="none"
            stroke={GAUGE_COLORS.text} strokeWidth="1.8" strokeLinejoin="round" />
        </g>
      }
    >
      {/* Pushed below the horizon so the needle and the numbers never overlap. */}
      <span className="mt-[26px] text-[13px] font-semibold leading-none whitespace-nowrap" style={{ color }}>
        {fresh ? `${roll > 0 ? t('map:instrument.right') : roll < 0 ? t('map:instrument.left') : ''} ${Math.abs(Math.round(roll))}\u00b0` : '--'}
      </span>
      <span className="mt-0.5 text-[8px] leading-none text-[var(--gauge-text-dim)]">
        {fresh ? t('map:instrument.pitchValue', { deg: Math.round(pitch) }) : t('map:instrument.roll')}
      </span>
    </RoundGauge>
  );
}

/** Steering demand, read from servo output 1 (ArduPilot Rover's ground-steering
 * channel). Skid-steer frames drive the wheels instead, so this reads centred
 * there and the instrument can simply be left off. */
function steerPercent(pwm: number | undefined): number | null {
  if (pwm === undefined || pwm < 800 || pwm > 2200) return null;
  return Math.max(-100, Math.min(100, ((pwm - 1500) / 500) * 100));
}

function SteerInstrument(): JSX.Element {
  const { t } = useTranslation();
  const pwm = useTelemetryStore((s) => s.servoOutput?.outputs[0]);
  const throttlePwm = useTelemetryStore((s) => s.servoOutput?.outputs[2]);
  const steer = steerPercent(pwm);
  const throttle = steerPercent(throttlePwm);
  const magnitude = steer === null ? 0 : Math.abs(steer);

  return (
    <InstrumentShell
      label={t('map:instrument.steer')}
      value={steer === null ? '--' : magnitude < 1 ? t('map:instrument.center') : `${steer < 0 ? t('map:instrument.left') : t('map:instrument.right')} ${Math.round(magnitude)}`}
      unit={steer === null || magnitude < 1 ? undefined : '%'}
    >
      <div className="relative h-1.5 w-full rounded-full bg-surface-raised">
        <div className="absolute inset-y-0 left-1/2 w-px bg-content-tertiary/60" />
        {steer !== null && (
          <div
            className="absolute inset-y-0 rounded-full bg-blue-500/70"
            style={{
              left: steer < 0 ? `${50 - magnitude / 2}%` : '50%',
              width: `${magnitude / 2}%`,
            }}
          />
        )}
      </div>
      {throttle !== null && (
        <div className="text-[10px] text-content-tertiary">
          THR {throttle > 0 ? '+' : ''}{Math.round(throttle)}%
        </div>
      )}
    </InstrumentShell>
  );
}

/** Cross-track error while following a mission: how far off the line the
 * machine is, and which side, which is the number a driver steers back on. */
function XtrackInstrument(): JSX.Element {
  const { t } = useTranslation();
  const nav = useTelemetryStore((s) => s.navController);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  const xtrack = nav?.xtrackError;
  const magnitude = xtrack === undefined ? null : Math.abs(xtrack);

  return (
    <InstrumentShell
      label={t('map:instrument.xtrack')}
      value={
        xtrack === undefined || magnitude === null
          ? '--'
          : `${xtrack < 0 ? t('map:instrument.left') : t('map:instrument.right')} ${formatDistanceFromMeters(magnitude, distanceUnit)}`
      }
      valueClassName={magnitude !== null && magnitude > 5 ? 'text-amber-400' : undefined}
    >
      <div className="text-[10px] text-content-tertiary">
        {nav?.wpDist === undefined ? t('map:instrument.noActiveLeg') : t('map:instrument.wpDist', { dist: formatDistanceFromMeters(nav.wpDist, distanceUnit) })}
      </div>
    </InstrumentShell>
  );
}

function HomeInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('position');
  const home = useMapHomeStore((s) => s.home);
  const lat = useTelemetryStore((s) => s.position.lat);
  const lon = useTelemetryStore((s) => s.position.lon);
  const heading = useTelemetryStore((s) => s.vfrHud.heading);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);

  const hasFix = connected && (lat !== 0 || lon !== 0);
  const active = !!home && hasFix;
  const bearing = active ? bearingDeg(lat, lon, home[0], home[1]) : 0;
  const distance = active ? haversineMeters(lat, lon, home[0], home[1]) : null;

  return (
    <RoundGauge
      label={t('map:instrument.home')}
      svgContent={
        // Rotated by bearing MINUS heading (OSD home-arrow convention): it
        // points the turn the pilot must make, not the map direction of home.
        <g transform={`rotate(${active ? bearing - heading : 0} 52 52)`} opacity={active ? 1 : 0.35}>
          <polygon
            points="52,11 44,25 49.5,22 49.5,33 54.5,33 54.5,22 60,25"
            fill={active ? GAUGE_COLORS.green : GAUGE_COLORS.tickMajor}
            stroke={GAUGE_COLORS.bezel}
            strokeWidth="0.5"
          />
        </g>
      }
    >
      <span className="text-[12px] font-semibold leading-none whitespace-nowrap text-[var(--gauge-text)]">
        {distance !== null ? formatDistanceFromMeters(distance, distanceUnit) : '--'}
      </span>
      <span className="mt-1 text-[8px] leading-none text-[var(--gauge-text-dim)]">
        {active ? t('map:instrument.brg', { deg: Math.round((bearing + 360) % 360) }) : ''}
      </span>
    </RoundGauge>
  );
}


function BatteryNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('battery');
  const voltage = useTelemetryStore((s) => s.battery.voltage);
  const remaining = useTelemetryStore((s) => s.battery.remaining);
  const levels = useBatteryLevels(useTelemetryStore((s) => s.primaryBatteryId) ?? 0);
  const amps = usePrimaryAmps(connected);
  const charge = levels.charge(remaining, voltage);
  const known = connected && charge.pct >= 0;
  const valueClassName = !known ? undefined : BATTERY_LEVEL_TEXT[levels.level(charge.pct, voltage)];
  return (
    <NumericReadout
      label={t('map:instrument.bat')}
      value={connected ? voltage.toFixed(1) : '--'}
      valueCh={4}
      unit={connected ? 'V' : undefined}
      second={amps !== null ? { value: fmtAmps(amps), unit: 'A', ch: 4 } : undefined}
      sub={known ? `${charge.estimated ? '~' : ''}${Math.round(charge.pct)}%` : '--%'}
      valueClassName={valueClassName}
      footer={<BatteryMonitorBadge className="mt-1" />}
    />
  );
}

function GpsNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('gps');
  const fixType = useTelemetryStore((s) => s.gps.fixType);
  const satellites = useTelemetryStore((s) => s.gps.satellites);
  const valueClassName = !connected ? undefined : fixType >= 3 ? 'text-[var(--gauge-green)]' : fixType >= 2 ? 'text-[var(--gauge-amber)]' : 'text-[var(--gauge-red)]';
  return (
    <NumericReadout
      label={t('map:instrument.gps')}
      value={connected ? (GPS_FIX_SHORT[fixType] ?? t('map:instrument.noFix')) : '--'}
      sub={connected ? t('map:instrument.sats', { n: satellites }) : t('map:instrument.satsNone')}
      valueClassName={valueClassName}
    />
  );
}

function AltitudeNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('position');
  const msl = useTelemetryStore((s) => s.position.alt);
  const agl = useTelemetryStore((s) => s.position.relativeAlt);
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  const fmtAlt = (m: number) => trimmed(altitudeValueFromMeters(m, altitudeUnit), UNIT_PRECISION.altitude[altitudeUnit]);
  return (
    <NumericReadout
      label={t('map:instrument.alt')}
      value={connected ? fmtAlt(agl) : '--'}
      valueCh={5}
      unit={connected ? UNIT_LABELS.altitude[altitudeUnit] : undefined}
      sub={connected ? t('map:instrument.mslValue', { alt: fmtAlt(msl) }) : undefined}
    />
  );
}

function SpeedNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const groundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const airspeed = useTelemetryStore((s) => s.vfrHud.airspeed);
  const speedUnit = useSettingsStore((s) => s.unitPreferences.speed);
  const fmt = (mps: number) => trimmed(speedValueFromMetersPerSecond(mps, speedUnit), UNIT_PRECISION.speed[speedUnit]);
  return (
    <NumericReadout
      label={t('map:instrument.spd')}
      value={connected ? fmt(groundspeed) : '--'}
      valueCh={5}
      unit={connected ? UNIT_LABELS.speed[speedUnit] : undefined}
      sub={connected && airspeed > 0 ? t('map:instrument.air', { speed: fmt(airspeed) }) : undefined}
    />
  );
}

function HeadingNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const heading = useTelemetryStore((s) => s.vfrHud.heading);
  const deg = Math.round(heading) % 360;
  return (
    <NumericReadout
      label={t('map:instrument.hdg')}
      value={connected ? String(deg) : '--'}
      valueCh={3}
      unit={connected ? '°' : undefined}
      sub={connected ? t(CARDINAL_KEYS[Math.round(deg / 45) % 8]!) : undefined}
    />
  );
}

function VsiNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('vfrHud');
  const climb = useTelemetryStore((s) => s.vfrHud.climb);
  const verticalSpeedUnit = useSettingsStore((s) => s.unitPreferences.verticalSpeed);
  const value = verticalSpeedValueFromMetersPerSecond(climb, verticalSpeedUnit);
  const valueText = `${value > 0 ? '+' : ''}${trimmed(value, UNIT_PRECISION.verticalSpeed[verticalSpeedUnit])}`;
  return (
    <NumericReadout
      label={t('map:instrument.vsi')}
      value={connected ? valueText : '--'}
      valueCh={5}
      unit={connected ? UNIT_LABELS.verticalSpeed[verticalSpeedUnit] : undefined}
      valueClassName={connected && Math.abs(climb) > 3 ? 'text-[var(--gauge-amber)]' : undefined}
    />
  );
}

function HomeNumeric(): JSX.Element {
  const { t } = useTranslation();
  const connected = useTelemetryFresh('position');
  const home = useMapHomeStore((s) => s.home);
  const lat = useTelemetryStore((s) => s.position.lat);
  const lon = useTelemetryStore((s) => s.position.lon);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  const hasFix = connected && (lat !== 0 || lon !== 0);
  const active = !!home && hasFix;
  const bearing = active ? bearingDeg(lat, lon, home[0], home[1]) : 0;
  const distance = active ? haversineMeters(lat, lon, home[0], home[1]) : null;
  return (
    <NumericReadout
      label={t('map:instrument.home')}
      value={distance !== null ? formatDistanceFromMeters(distance, distanceUnit) : '--'}
      valueCh={7}
      sub={active ? t('map:instrument.brg', { deg: Math.round((bearing + 360) % 360) }) : undefined}
      valueClassName={active ? 'text-[var(--gauge-green)]' : undefined}
    />
  );
}

function FlightModeInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useLinkUp();
  const mode = useTelemetryStore((s) => s.flight.mode);
  const armed = useTelemetryStore((s) => s.flight.armed);

  // Mode category maps onto the instrument status palette (vivid in both
  // themes) instead of --mode-*, whose light variants read mustard/drab on
  // the white instrument face.
  const category = getModeCategory(mode);
  const modeColor =
    category === 'emergency' ? GAUGE_COLORS.red
    : category === 'auto' ? GAUGE_COLORS.green
    : category === 'assisted' ? GAUGE_COLORS.amber
    : GAUGE_COLORS.text;

  return (
    <InstrumentStrip label={t('map:instrument.flightMode')}>
      <div className="flex items-center gap-2">
        <span
          className="w-1 self-stretch rounded-full shrink-0"
          style={{ background: connected ? modeColor : GAUGE_COLORS.tickMinor }}
        />
        <span
          className="text-[15px] font-semibold leading-none whitespace-nowrap"
          style={{ color: connected ? modeColor : GAUGE_COLORS.text }}
        >
          {connected ? (mode || t('map:instrument.unknown')).toUpperCase() : '--'}
        </span>
        {connected && (
          <span
            className="ml-auto text-[8px] font-semibold tracking-wider px-1.5 py-[3px] rounded-full leading-none shrink-0"
            style={
              armed
                ? { color: GAUGE_COLORS.red, background: 'rgba(248,113,113,0.15)', border: '1px solid rgba(248,113,113,0.4)' }
                : { color: GAUGE_COLORS.textDim, border: `1px solid ${GAUGE_COLORS.bezelEdge}` }
            }
          >
            {armed ? t('map:instrument.armed') : t('map:instrument.disarmed')}
          </span>
        )}
      </div>
    </InstrumentStrip>
  );
}

type AnnunState = 'absent' | 'ok' | 'amber' | 'red';

// MAV_SYS_STATUS_SENSOR bits. PREARM lights amber, not red: it blocks arming
// but is not a failing sensor.
// i18n-exempt: MAV_SYS_STATUS_SENSOR names
const ANNUN_SENSOR_CELLS: Array<{ label: string; bit: number; bad: 'red' | 'amber' }> = [
  { label: 'GYRO', bit: 0x01, bad: 'red' },
  { label: 'ACC', bit: 0x02, bad: 'red' },
  { label: 'MAG', bit: 0x04, bad: 'red' },
  { label: 'BARO', bit: 0x08, bad: 'red' },
  { label: 'GPS', bit: 0x20, bad: 'red' },
  { label: 'RC', bit: 0x10000, bad: 'red' },
  { label: 'FENCE', bit: 0x100000, bad: 'red' },
  { label: 'AHRS', bit: 0x200000, bad: 'red' },
  { label: 'TERRAIN', bit: 0x400000, bad: 'red' },
  { label: 'BATT', bit: 0x1000000, bad: 'red' },
  { label: 'PREARM', bit: 0x10000000, bad: 'amber' },
];

// Lamp styling: an off annunciator is a recessed dark window with an engraved
// label; a lit one is a glowing filled lamp with dark lettering. Red lamps
// pulse (annun-pulse keyframes in globals.css) the way a master warning does.
const ANNUN_STATE_STYLE: Record<AnnunState, CSSProperties> = {
  absent: {
    background: 'var(--gauge-lamp-off)',
    color: 'var(--gauge-tick-minor)',
    opacity: 0.55,
    border: '1px solid var(--gauge-lamp-off-border)',
    boxShadow: 'var(--gauge-lamp-off-shadow)',
  },
  ok: {
    background: 'var(--gauge-lamp-off)',
    color: GAUGE_COLORS.textDim,
    border: '1px solid var(--gauge-lamp-off-border)',
    boxShadow: 'var(--gauge-lamp-off-shadow)',
  },
  amber: {
    background: 'linear-gradient(180deg, #fbbf24, #d97706)',
    color: '#231303',
    border: '1px solid rgba(0,0,0,0.4)',
    boxShadow: '0 0 6px 1px rgba(245,158,11,0.55), inset 0 1px 1px rgba(255,255,255,0.4)',
  },
  red: {
    background: 'linear-gradient(180deg, #f87171, #dc2626)',
    color: '#2a0505',
    border: '1px solid rgba(0,0,0,0.4)',
    boxShadow: '0 0 7px 1px rgba(239,68,68,0.6), inset 0 1px 1px rgba(255,255,255,0.35)',
  },
};

function AnnunCell({ label, state }: { label: string; state: AnnunState }): JSX.Element {
  return (
    <span
      className={
        'h-[18px] flex items-center justify-center rounded-[3px] text-[7px] font-bold tracking-wider leading-none whitespace-nowrap' +
        (state === 'red' ? ' annun-pulse' : '')
      }
      style={ANNUN_STATE_STYLE[state]}
    >
      {label}
    </span>
  );
}

function AnnunciatorInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useLinkUp();
  const sensorHealth = useTelemetryStore((s) => s.sensorHealth);
  const remaining = useTelemetryStore((s) => s.battery.remaining);
  const age = useHeartbeatAgeMs();

  // An annunciator shows problems, not confirmations: OK and not-present cells
  // both stay dark, differing only in label brightness.
  const sensorState = (bit: number, bad: 'red' | 'amber'): AnnunState => {
    if (!connected || !sensorHealth || !(sensorHealth.present & bit)) return 'absent';
    return sensorHealth.health & bit ? 'ok' : bad;
  };
  const linkState: AnnunState = !connected ? 'red' : age >= HEARTBEAT_STALE_MS ? 'amber' : 'ok';
  // Zero-default remaining with no link would read as a failed battery.
  const battFsState: AnnunState = !connected ? 'absent' : remaining >= 0 && remaining <= 15 ? 'red' : 'ok';

  return (
    <InstrumentStrip label={t('map:instrument.annunciator')} tall>
      <div className="grid grid-cols-3 gap-1">
        {ANNUN_SENSOR_CELLS.map((c) => (
          <AnnunCell key={c.label} label={c.label} state={sensorState(c.bit, c.bad)} />
        ))}
        <AnnunCell label={t('map:instrument.link')} state={linkState} />
        <AnnunCell label={t('map:instrument.battFs')} state={battFsState} />
      </div>
    </InstrumentStrip>
  );
}

function formatEta(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function MissionInstrument(): JSX.Element {
  const { t } = useTranslation();
  const connected = useLinkUp();
  const { items: missionItems } = useVehicleMissionView();
  const currentSeq = useMissionStore((s) => s.currentSeq);
  const dirty = useMissionStore((s) => s.isDirty);
  const lat = useTelemetryStore((s) => s.position.lat);
  const lon = useTelemetryStore((s) => s.position.lon);
  const groundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  const [pickerAnchor, setPickerAnchor] = useState<PickerAnchor | null>(null);

  const total = missionItems.length;
  // currentSeq is already fcSeqOffset-translated in the store, so it indexes
  // missionItems[].seq directly; 1-based display matches the Flight Control
  // panel's mission strip.
  const cur = currentSeq !== null ? Math.min(currentSeq + 1, total) : null;

  const target = currentSeq !== null ? missionItems.find((it) => it.seq === currentSeq) : undefined;
  const hasFix = connected && (lat !== 0 || lon !== 0);
  const distance =
    target && hasFix && (target.latitude !== 0 || target.longitude !== 0)
      ? haversineMeters(lat, lon, target.latitude, target.longitude)
      : null;
  const eta = distance !== null && groundspeed > 0.5 ? formatEta(distance / groundspeed) : null;
  const progress = total > 0 && cur !== null ? cur / total : 0;

  return (
    <InstrumentStrip
      label={t('map:instrument.mission')}
      bar={
        total > 0 ? (
          <div className="h-[3px]" style={{ background: GAUGE_COLORS.bezel }}>
            <div
              className="h-full"
              style={{ width: `${Math.min(100, progress * 100)}%`, background: GAUGE_COLORS.green }}
            />
          </div>
        ) : undefined
      }
    >
      {total === 0 ? (
        <span className="text-[11px] leading-none" style={{ color: GAUGE_COLORS.tickMinor }}>
          {t('map:instrument.noMission')}
        </span>
      ) : (
        <div className="flex items-baseline gap-2 whitespace-nowrap w-full">
          <button
            type="button"
            disabled={!connected}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPickerAnchor({ x: r.left, y: r.bottom + 6 }); }}
            data-tip={connected ? t('map:instrument.pickWp') : undefined}
            className="text-[15px] font-semibold leading-none text-[var(--gauge-text)] enabled:hover:text-blue-400 enabled:cursor-pointer underline-offset-4 enabled:hover:underline"
          >
            {t('map:instrument.wp', { n: cur ?? '--' })}
            <span className="text-[10px] font-normal text-[var(--gauge-text-dim)]">/{total}</span>
            {connected && (
              <svg className="inline-block ml-1 w-2.5 h-2.5 align-baseline text-[var(--gauge-text-dim)]" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M2 3.5l3 3 3-3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            )}
          </button>
          {pickerAnchor && <WaypointPicker count={total} current={cur !== null ? cur - 1 : null} anchor={pickerAnchor} onClose={() => setPickerAnchor(null)} />}
          {dirty && cur === null ? (
            /* The plan on screen is not on the vehicle; say so where the
               pilot looks instead of implying a ready-to-fly mission. */
            <span className="ml-auto text-[8px] font-semibold tracking-wider leading-none text-[var(--gauge-amber)]">
              {t('map:instrument.notUploaded')}
            </span>
          ) : (
            <>
              {distance !== null && (
                <span className="text-[9px] leading-none text-[var(--gauge-text-dim)]">
                  {formatDistanceFromMeters(distance, distanceUnit)}
                </span>
              )}
              {eta && <span className="ml-auto text-[9px] leading-none text-[var(--gauge-text-dim)]">{t('map:instrument.eta', { eta })}</span>}
            </>
          )}
        </div>
      )}
    </InstrumentStrip>
  );
}

// The nav ball, a first-class instrument like everything else (drag, resize,
// opacity, layouts). Was a special-cased MapPanel overlay before; its old
// 'attitude-ball' drag position migrates in map-instruments-store.
function AttitudeBallInstrument(): JSX.Element {
  const { t } = useTranslation();
  const attitude = useTelemetryStore((s) => s.attitude);
  const heading = useTelemetryStore((s) => s.vfrHud.heading);
  // Without attitude the store holds roll 0 / pitch 0, which paints a perfectly
  // level horizon: the single most dangerous thing this instrument can do,
  // because a wrong reading here is indistinguishable from a healthy one. PX4
  // withholds ATTITUDE until its estimator is valid (~35 s from boot, and again
  // on any estimator dropout), so this is reached on every PX4 connection.
  const attitudeFresh = useTelemetryFresh('attitude');
  return (
    <div className="relative">
      {/* Dark background circle */}
      <div className="absolute inset-[-4px] rounded-full bg-surface-overlay-light shadow-xl" />
      <div className={`relative${attitudeFresh ? '' : ' opacity-30'}`}>
        <AttitudeIndicator roll={attitude.roll} pitch={attitude.pitch} heading={heading} size={140} />
      </div>
      {!attitudeFresh && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="px-1.5 py-0.5 rounded bg-surface-overlay-light text-[10px] font-semibold tracking-wide text-[var(--gauge-amber)]">
            {t('map:instrument.noAtt')}
          </span>
        </div>
      )}
    </div>
  );
}

// Static class strings (Tailwind only compiles literals): default drop spots
// for battery 2..9 stagger down the left gauge column.
const BATTERY_INSTANCE_DEFAULT_POS = [
  'absolute left-[236px] top-[288px] z-[1000]',
  'absolute left-3 top-[288px] z-[1000]',
  'absolute left-3 top-[400px] z-[1000]',
  'absolute left-3 top-[512px] z-[1000]',
  'absolute left-3 top-[624px] z-[1000]',
  'absolute left-[124px] top-[288px] z-[1000]',
  'absolute left-[124px] top-[400px] z-[1000]',
  'absolute left-[124px] top-[512px] z-[1000]',
  'absolute left-[124px] top-[624px] z-[1000]',
];

const VISION_DEFAULT_POS = [
  'absolute right-[160px] bottom-[150px] z-[1000]',
  'absolute right-[160px] bottom-[340px] z-[1000]',
  'absolute right-[490px] bottom-[150px] z-[1000]',
  'absolute right-[490px] bottom-[340px] z-[1000]',
];

function visionParts(id: string): Pick<MapInstrumentDef, 'Component' | 'defaultLabelKey' | 'variants' | 'freeSize'> {
  const c = makeVisionComponents(id);
  return {
    Component: c.Medium,
    freeSize: VISION_FREE_SIZE,
    defaultLabelKey: 'map:instrumentDisplay.medium',
    variants: [
      { id: 'small', labelKey: 'map:instrumentDisplay.small', Component: c.Small },
      { id: 'large', labelKey: 'map:instrumentDisplay.large', Component: c.Large },
    ],
  };
}

// Each live window holds a WebGL context; four keeps Chromium from evicting one.
const VISION_INSTRUMENT: MapInstrumentDef = {
  id: 'vision',
  labelKey: 'map:instrumentRegistry.vision',
  family: { id: 'vision', index: 0, labelKey: 'map:instrumentRegistry.vision', chip: '1', addKey: 'map:instrumentsCatalog.addWindow' },
  defaultClassName: VISION_DEFAULT_POS[0]!,
  defaultVisible: false,
  ...visionParts('vision'),
  multiInstance: {
    max: VISION_DEFAULT_POS.length,
    addKey: 'map:instrumentsCatalog.addWindow',
    make: (id, n) => ({ ...visionParts(id), defaultClassName: VISION_DEFAULT_POS[n - 1]!, labelKey: 'map:instrumentRegistry.visionN', labelValues: { n } }),
    forget: forgetVisionWindow,
    useChipTag: useVisionChipTag,
  },
};

const ACTIONS_DEFAULT_POS = [
  'absolute right-3 top-[440px] z-[1000]',
  'absolute right-3 top-[540px] z-[1000]',
  'absolute right-3 top-[640px] z-[1000]',
  'absolute right-3 top-[740px] z-[1000]',
];

function actionsParts(id: string): Pick<MapInstrumentDef, 'Component' | 'Settings' | 'variants' | 'defaultLabelKey' | 'DefaultGlyph'> {
  const p = makeActionButtonsParts(id);
  return {
    Component: p.Component,
    Settings: p.Settings,
    defaultLabelKey: 'map:instrumentDisplay.card',
    DefaultGlyph: () => variantGlyph('tiles'),
    variants: [
      { id: 'strip', labelKey: 'map:instrumentDisplay.strip', Component: p.strip },
      { id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: p.compact, Glyph: () => variantGlyph('keys') },
      { id: 'switches', labelKey: 'map:instrumentDisplay.switches', Component: p.switches },
      { id: 'simple', labelKey: 'map:instrumentDisplay.simple', Component: p.simple, Glyph: () => variantGlyph('simple') },
      { id: 'simple-compact', labelKey: 'map:instrumentDisplay.simpleCompact', Component: p.simpleCompact, Glyph: () => variantGlyph('simple-compact') },
    ],
  };
}

const ACTIONS_INSTRUMENT: MapInstrumentDef = {
  id: 'actions',
  labelKey: 'map:instrumentRegistry.actions',
  family: { id: 'actions', index: 0, labelKey: 'map:instrumentRegistry.actions', chip: '1', addKey: 'map:instrumentsCatalog.addSet' },
  defaultClassName: ACTIONS_DEFAULT_POS[0]!,
  defaultVisible: false,
  settingsWidth: 420,
  ...actionsParts('actions'),
  multiInstance: {
    max: ACTIONS_DEFAULT_POS.length,
    addKey: 'map:instrumentsCatalog.addSet',
    make: (id, n) => ({ ...actionsParts(id), defaultClassName: ACTIONS_DEFAULT_POS[n - 1]!, labelKey: 'map:instrumentRegistry.actionsN', labelValues: { n } }),
    forget: (id) => useActionButtonsStore.getState().forget(id),
  },
};

const FIELDS_DEFAULT_POS = [
  'absolute right-3 top-64 z-[1000]',
  'absolute right-[230px] top-64 z-[1000]',
  'absolute right-3 top-[420px] z-[1000]',
  'absolute right-[230px] top-[420px] z-[1000]',
];

const MAVLINK_FIELDS_INSTRUMENT: MapInstrumentDef = {
  id: 'mavlink-fields',
  labelKey: 'map:instrumentRegistry.mavlinkFields',
  family: { id: 'mavlink-fields', index: 0, labelKey: 'map:instrumentRegistry.mavlinkFields', chip: '1', addKey: 'map:instrumentsCatalog.addWindow' },
  defaultClassName: FIELDS_DEFAULT_POS[0]!,
  defaultVisible: false,
  settingsWidth: 460,
  ...makeMavlinkFieldParts('mavlink-fields'),
  multiInstance: {
    max: FIELDS_DEFAULT_POS.length,
    addKey: 'map:instrumentsCatalog.addWindow',
    make: (id, n) => ({ ...makeMavlinkFieldParts(id), defaultClassName: FIELDS_DEFAULT_POS[n - 1]!, labelKey: 'map:instrumentRegistry.mavlinkFieldsN', labelValues: { n } }),
    forget: (id) => useFieldPicksStore.getState().forget(id),
  },
};

export const MAP_INSTRUMENTS: MapInstrumentDef[] = [
  { id: 'attitude', round: true, profiles: ['air'], labelKey: 'map:instrumentRegistry.attitude', defaultClassName: 'absolute bottom-3 left-1/2 -translate-x-1/2 z-[1000]', defaultVisible: true, Component: AttitudeBallInstrument },
  { id: 'flight-data', labelKey: 'map:instrumentRegistry.flightData', defaultClassName: 'absolute bottom-2 left-2 z-[1000]', defaultVisible: true, Component: FlightDataInstrument },
  { id: 'battery', round: true, labelKey: 'map:instrumentRegistry.battery', defaultClassName: 'absolute left-3 top-16 z-[1000]', defaultVisible: false, Component: BatteryInstrument, NumericComponent: BatteryNumeric, variants: [{ id: 'used', labelKey: 'map:instrumentDisplay.batteryUsed', Component: BatteryUsedInstrument, round: true }, ...compactVariants('battery')] },
  // Fixed-monitor gauges (#126), one per possible ArduPilot instance: show a
  // specific pack regardless of the primary selection. The catalog surfaces
  // only the ones this vehicle actually streams.
  ...BATTERY_INSTANCE_DEFAULT_POS.map((cls, k): MapInstrumentDef => ({
    id: `battery${k + 1}`,
    monitorId: k,
    family: { id: 'battery-packs', index: k, labelKey: 'map:instrumentRegistry.batteryPacks', chip: `B${k + 1}`, addKey: 'map:instrumentsCatalog.addPack' },
    round: true,
    labelKey: 'map:instrumentRegistry.batteryN',
    labelValues: { n: k + 1 },
    defaultClassName: cls,
    defaultVisible: false,
    Component: makeBatteryInstanceGauge(k),
    NumericComponent: makeBatteryInstanceNumeric(k),
    variants: batteryInstanceVariants(k),
  })),
  { id: 'power', labelKey: 'map:instrumentRegistry.power', defaultClassName: 'absolute left-[124px] top-16 z-[1000]', defaultVisible: false, ...powerParts(null) },
  ...BATTERY_INSTANCE_DEFAULT_POS.map((cls, k): MapInstrumentDef => ({
    id: `power${k + 1}`,
    monitorId: k,
    family: { id: 'power-packs', index: k, labelKey: 'map:instrumentRegistry.powerPacks', chip: `B${k + 1}`, addKey: 'map:instrumentsCatalog.addPack' },
    labelKey: 'map:instrumentRegistry.powerN',
    labelValues: { n: k + 1 },
    defaultClassName: cls,
    defaultVisible: false,
    ...powerParts(k),
  })),
  { id: 'gps', round: true, labelKey: 'map:instrumentRegistry.gps', defaultClassName: 'absolute left-3 top-[176px] z-[1000]', defaultVisible: false, Component: GpsInstrument, NumericComponent: GpsNumeric, variants: compactVariants('gps') },
  { id: 'altitude', round: true, profiles: ['air'], labelKey: 'map:instrumentRegistry.altitude', defaultClassName: 'absolute left-3 top-[288px] z-[1000]', defaultVisible: false, Component: AltitudeInstrument, NumericComponent: AltitudeNumeric, variants: compactVariants('altitude') },
  { id: 'speed', round: true, labelKey: 'map:instrumentRegistry.speed', defaultClassName: 'absolute left-3 top-[400px] z-[1000]', defaultVisible: false, Component: SpeedInstrument, NumericComponent: SpeedNumeric, variants: compactVariants('speed') },
  { id: 'tilt', round: true, profiles: ['ground'], labelKey: 'map:instrumentRegistry.tilt', defaultClassName: 'absolute bottom-3 left-1/2 -translate-x-1/2 z-[1000]', defaultVisible: false, Component: TiltInstrument },
  { id: 'steer', profiles: ['ground'], labelKey: 'map:instrumentRegistry.steer', defaultClassName: 'absolute left-[124px] top-[344px] z-[1000]', defaultVisible: false, Component: SteerInstrument },
  { id: 'xtrack', profiles: ['ground'], labelKey: 'map:instrumentRegistry.xtrack', defaultClassName: 'absolute left-[124px] top-[420px] z-[1000]', defaultVisible: false, Component: XtrackInstrument },
  { id: 'heading', round: true, labelKey: 'map:instrumentRegistry.heading', defaultClassName: 'absolute bottom-3 left-[calc(50%+88px)] z-[1000]', defaultVisible: true, Component: HeadingInstrument, NumericComponent: HeadingNumeric, variants: compactVariants('heading') },
  { id: 'vsi', round: true, profiles: ['air'], labelKey: 'map:instrumentRegistry.vsi', defaultClassName: 'absolute left-3 top-[512px] z-[1000]', defaultVisible: false, Component: VsiInstrument, NumericComponent: VsiNumeric, variants: compactVariants('vsi') },
  { id: 'home', round: true, labelKey: 'map:instrumentRegistry.home', defaultClassName: 'absolute left-3 top-[624px] z-[1000]', defaultVisible: false, Component: HomeInstrument, NumericComponent: HomeNumeric, variants: compactVariants('home') },
  // Strips stack in a second column beside the left-edge gauges (gauge is
  // 104px wide at left-3, so 124px clears it) under the Instruments button.
  { id: 'flight-mode', labelKey: 'map:instrumentRegistry.flightMode', defaultClassName: 'absolute left-[124px] top-16 z-[1000]', defaultVisible: false, Component: FlightModeInstrument },
  { id: 'link', labelKey: 'map:instrumentRegistry.link', defaultClassName: 'absolute left-[124px] top-[128px] z-[1000]', defaultVisible: false, Component: LinkInstrument, variants: compactVariants('link') },
  { id: 'mission', labelKey: 'map:instrumentRegistry.mission', defaultClassName: 'absolute left-[124px] top-[192px] z-[1000]', defaultVisible: false, Component: MissionInstrument },
  { id: 'survey', labelKey: 'map:instrumentRegistry.survey', defaultClassName: 'absolute right-[160px] top-16 z-[1000]', defaultVisible: false, Component: SurveyInstrument, variants: [{ id: 'detailed', labelKey: 'map:instrumentDisplay.detailed', Component: SurveyDetailedInstrument }] },
  { id: 'annunciator', labelKey: 'map:instrumentRegistry.annunciator', defaultClassName: 'absolute left-[124px] top-[268px] z-[1000]', defaultVisible: false, Component: AnnunciatorInstrument },
  { id: 'rtk', labelKey: 'map:instrumentRegistry.rtk', defaultClassName: 'absolute left-[124px] top-[600px] z-[1000]', defaultVisible: false, Component: RtkInstrument },
  MAVLINK_FIELDS_INSTRUMENT,
  ACTIONS_INSTRUMENT,
  { id: 'messages', labelKey: 'map:instrumentRegistry.messages', defaultClassName: 'absolute right-3 top-28 z-[1000]', defaultVisible: false, Component: MessagesInstrument, variants: [
    { id: 'latest', labelKey: 'map:instrumentDisplay.latest', Component: () => <MessagesInstrument variant="latest" /> },
  ] },
  { id: 'controls', labelKey: 'map:instrumentRegistry.controls', defaultClassName: 'absolute left-[124px] top-[420px] z-[1000]', defaultVisible: false, Component: FlightControlInstrument, variants: [
    { id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: () => <FlightControlInstrument variant="compact" /> },
    { id: 'bar', labelKey: 'map:instrumentDisplay.bar', Component: () => <FlightControlInstrument variant="bar" /> },
  ] },
  { id: 'wind', round: true, profiles: ['air'], labelKey: 'map:instrumentRegistry.wind', defaultClassName: 'absolute left-3 top-[736px] z-[1000]', defaultVisible: false, Component: WindInstrument, NumericComponent: WindNumeric },
  { id: 'rangefinder', labelKey: 'map:instrumentRegistry.rangefinder', defaultClassName: 'absolute left-[124px] top-[680px] z-[1000]', defaultVisible: false, Component: RangefinderInstrument },
  { id: 'proximity', round: true, labelKey: 'map:instrumentRegistry.proximity', defaultClassName: 'absolute left-3 top-[848px] z-[1000]', defaultVisible: false, Component: ProximityInstrument },
  { id: 'ekf', labelKey: 'map:instrumentRegistry.ekf', defaultClassName: 'absolute left-[124px] top-[760px] z-[1000]', defaultVisible: false, Component: EkfInstrument, variants: [
    { id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: EkfCompact },
  ] },
  { id: 'flight-timer', labelKey: 'map:instrumentRegistry.flightTimer', defaultClassName: 'absolute left-[124px] top-[840px] z-[1000]', defaultVisible: false, Component: FlightTimerInstrument },
  { id: 'sticks', labelKey: 'map:instrumentRegistry.sticks', defaultClassName: 'absolute left-[124px] top-[600px] z-[1000]', defaultVisible: false, Component: SticksInstrument, variants: [
    { id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: () => <SticksInstrument variant="compact" /> },
  ] },
  { id: 'fleet-matrix', labelKey: 'map:instrumentRegistry.fleetMatrix', defaultClassName: 'absolute right-3 top-28 z-[1000]', defaultVisible: false, Component: FleetMatrixInstrument, variants: [{ id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: FleetMatrixCompact }] },
  { id: 'fleet-separation', labelKey: 'map:instrumentRegistry.fleetSeparation', defaultClassName: 'absolute right-3 top-[340px] z-[1000]', defaultVisible: false, Component: FleetSeparationInstrument, variants: [{ id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: FleetSeparationCompact }] },
  { id: 'fleet-ops', labelKey: 'map:instrumentRegistry.fleetOps', defaultClassName: 'absolute right-3 bottom-3 z-[1000]', defaultVisible: false, Component: FleetOpsInstrument, variants: [{ id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: FleetOpsCompact }] },
  { id: 'fleet-radar', labelKey: 'map:instrumentRegistry.fleetRadar', defaultClassName: 'absolute right-[260px] bottom-3 z-[1000]', defaultVisible: false, Component: FleetRadarInstrument },
  VISION_INSTRUMENT,
  {
    id: 'nav-display',
    labelKey: 'map:instrumentRegistry.navDisplay',
    defaultClassName: 'absolute right-3 bottom-[260px] z-[1000]',
    defaultVisible: false,
    Component: NavDisplayMedium,
    defaultLabelKey: 'map:instrumentDisplay.medium',
    Settings: NavDisplaySettings,
    settingsWidth: 380,
    variants: [
      { id: 'small', labelKey: 'map:instrumentDisplay.small', Component: NavDisplaySmall },
      { id: 'large', labelKey: 'map:instrumentDisplay.large', Component: NavDisplayLarge },
    ],
  },
  { id: 'in-flight-adjust', profiles: ['air'], labelKey: 'map:instrumentRegistry.inFlightAdjust', defaultClassName: 'absolute left-[124px] top-[540px] z-[1000]', defaultVisible: false, Component: InFlightAdjustInstrument, variants: [
    { id: 'compact', labelKey: 'map:instrumentDisplay.compact', Component: () => <InFlightAdjustInstrument variant="compact" /> },
    { id: 'bar', labelKey: 'map:instrumentDisplay.bar', Component: () => <InFlightAdjustInstrument variant="bar" /> },
  ] },
];
