import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { useActiveVehicleStore } from '../../../stores/active-vehicle-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { measuresCurrent, usePowerStatsStore } from '../../../stores/power-stats-store';
import { useTelemetryFresh, isTelemetryFresh } from './useTelemetryFresh';
import { useLinkUp } from './useLinkUp';

export const POWER_SCALES_A = [10, 25, 50, 100, 150, 200];
const DEFAULT_SCALE_A = 100;
/** Where the limit sits on an automatic dial, so normal flying uses most of it. */
const LIMIT_SHARE_OF_DIAL = 0.8;

interface PowerPrefs {
  /** Full scale of the dial. Unset follows the limit, never the reading: a needle position always means the same current. */
  scaleA?: number;
  /** Continuous current limit. Unset falls back to the vehicle's own limit. */
  limitA?: number;
}

/** Dial scale and current limit, remembered per vehicle and battery monitor. */
export const usePowerPrefsStore = create<{ prefs: Record<string, PowerPrefs>; patch: (key: string, p: PowerPrefs) => void }>()(
  persist(
    (set) => ({
      prefs: {},
      patch: (key, p) => set((s) => ({ prefs: { ...s.prefs, [key]: { ...s.prefs[key], ...p } } })),
    }),
    { name: 'ardudeck-power', storage: createJSONStorage(() => localStorage) },
  ),
);

/** The board's own id where the link reports one: a transport id changes on every connection. */
export function usePowerPrefsKey(monitorId: number): string {
  const board = useConnectionStore((s) => s.connectionState.boardUid) || 'any'; // i18n-exempt: storage key
  const sysid = useActiveVehicleStore((s) => (s.activeVehicleKey ? s.knownVehicles[s.activeVehicleKey]?.sysid : undefined)) ?? 1;
  return `${board}:${sysid}:${monitorId}`;
}

const paramPrefix = (monitorId: number): string => (monitorId === 0 ? 'BATT' : `BATT${monitorId + 1}`);

function useParam(name: string): number {
  return Number(useParameterStore((s) => s.parameters.get(name)?.value) ?? 0) || 0;
}

/** The vehicle's own maximum current, or 0. It limits all motors together, so only the first monitor can use it. */
export function useVehicleLimitA(monitorId: number): number {
  const copter = useParam('MOT_BAT_CURR_MAX');
  const quadplane = useParam('Q_M_BAT_CURR_MAX');
  return monitorId === 0 ? copter || quadplane : 0;
}

export const AMBER_SHARE = 0.8;

export interface Power {
  monitorId: number;
  fresh: boolean;
  /** The monitor measures current. False only while fresh data says so. */
  sensed: boolean;
  /** fresh && sensed: amps and watts are real readings, 0 included. */
  known: boolean;
  amps: number;
  watts: number;
  volts: number;
  usedMah: number | null;
  remainingPct: number | null;
  capacityMah: number;
  peakA: number | null;
  avgA: number | null;
  drawA: number;
  /** Until the reserve, or until empty when the vehicle has no reserve set. */
  timeLeftS: number | null;
  /** BATT_LOW_MAH, else BATT_CRT_MAH, else 0. */
  reserveMah: number;
  /** Current limit in amps, 0 when neither the pilot nor the vehicle set one. */
  limitA: number;
  /** Against a configured limit only; without one it stays 'ok'. */
  level: 'ok' | 'near' | 'over';
  scaleA: number;
}

/** Everything a power readout shows, for one monitor or (null) the primary battery. */
export function usePower(fixedMonitor: number | null): Power {
  const primary = useTelemetryStore((s) => s.primaryBatteryId) ?? 0;
  const monitorId = fixedMonitor ?? primary;
  const prefsKey = usePowerPrefsKey(monitorId);
  const linkUp = useLinkUp();
  const primaryFresh = useTelemetryFresh('battery');
  const inst = useTelemetryStore((s) => s.batteries[monitorId]);
  const battery = useTelemetryStore((s) => s.battery);
  const stats = usePowerStatsStore((s) => s.byMonitor[monitorId]);
  const capacityMah = useParam(`${paramPrefix(monitorId)}_CAPACITY`);
  const lowMah = useParam(`${paramPrefix(monitorId)}_LOW_MAH`);
  const critMah = useParam(`${paramPrefix(monitorId)}_CRT_MAH`);
  const reserveMah = lowMah || critMah;
  const maxWatts = useParam(`${paramPrefix(monitorId)}_WATT_MAX`);
  const prefs = usePowerPrefsStore((s) => s.prefs[prefsKey]);
  const vehicleLimit = useVehicleLimitA(monitorId);

  // BATTERY_STATUS also carries the used mAh, which SYS_STATUS (the primary slot) does not.
  const instFresh = inst !== undefined && isTelemetryFresh(linkUp, inst.updatedAt, Date.now());
  const src = instFresh ? inst : fixedMonitor === null ? battery : undefined;
  const fresh = instFresh || (fixedMonitor === null && primaryFresh);
  const sensed = !fresh || measuresCurrent(src);
  const known = fresh && sensed;
  const amps = known && src ? src.current : 0;
  const volts = fresh && src ? src.voltage : 0;
  const watts = amps * volts;
  const remainingPct = fresh && src && src.remaining >= 0 ? src.remaining : null;
  const drawA = stats?.drawA ?? 0;
  const limitA = prefs?.limitA || vehicleLimit;
  const pastRed = (limitA > 0 && amps >= limitA) || (maxWatts > 0 && watts >= maxWatts);
  const pastAmber = (limitA > 0 && amps >= limitA * AMBER_SHARE) || (maxWatts > 0 && watts >= maxWatts * AMBER_SHARE);
  return {
    monitorId, fresh, sensed, known, amps, watts, volts, capacityMah, reserveMah, drawA, limitA, remainingPct,
    scaleA: prefs?.scaleA || (limitA > 0 ? limitA / LIMIT_SHARE_OF_DIAL : DEFAULT_SCALE_A),
    usedMah: known && src?.mahDrawn !== undefined && src.mahDrawn >= 0 ? src.mahDrawn : null,
    peakA: stats?.peakA ?? null,
    avgA: stats?.avgA ?? null,
    timeLeftS: known && capacityMah > 0 && remainingPct !== null && drawA > 1
      ? (Math.max(0, (capacityMah * remainingPct) / 100 - reserveMah) / 1000 / drawA) * 3600
      : null,
    level: !known ? 'ok' : pastRed ? 'over' : pastAmber ? 'near' : 'ok',
  };
}

export function fmtAmps(a: number): string {
  return Math.abs(a) >= 100 ? a.toFixed(0) : a.toFixed(1);
}

export function fmtDuration(totalS: number): string {
  const s = Math.max(0, Math.floor(totalS));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
