/**
 * Current statistics per battery monitor: peak and average of this flight, and the smoothed
 * draw the time-left figure divides by. Fed straight from telemetry, not from an instrument,
 * so a peak counts even while nothing shows it. A flight's numbers stay after disarming,
 * until the next arming or a vehicle switch.
 */
import { create } from 'zustand';
import type { BatteryData, TelemetryState } from '../../shared/telemetry-types';
import { useTelemetryStore } from './telemetry-store';

const DRAW_TAU_S = 10;
// A gap longer than this is a lost link, not a reading that held.
const MAX_STEP_S = 5;

export interface PowerStats {
  /** Highest current of this flight; null before the first arming. */
  peakA: number | null;
  /** Average current of this flight; null before the first arming. */
  avgA: number | null;
  drawA: number;
  flownS: number;
  at: number;
}

const EMPTY: PowerStats = { peakA: null, avgA: null, drawA: 0, flownS: 0, at: 0 };

export function stepPowerStats(prev: PowerStats | undefined, amps: number, armed: boolean, now: number): PowerStats {
  const p = prev ?? EMPTY;
  const dt = p.at > 0 ? Math.min(MAX_STEP_S, Math.max(0, (now - p.at) / 1000)) : 0;
  const next: PowerStats = {
    ...p,
    at: now,
    drawA: p.at === 0 ? amps : p.drawA + (amps - p.drawA) * (1 - Math.exp(-dt / DRAW_TAU_S)),
  };
  if (armed) {
    next.peakA = Math.max(p.peakA ?? 0, amps);
    next.flownS = p.flownS + dt;
    next.avgA = next.flownS > 0 ? ((p.avgA ?? 0) * p.flownS + amps * dt) / next.flownS : amps;
  }
  return next;
}

export const usePowerStatsStore = create<{ byMonitor: Record<number, PowerStats> }>(() => ({ byMonitor: {} }));

export function measuresCurrent(b: Pick<BatteryData, 'currentSensed'> | undefined): boolean {
  return b !== undefined && b.currentSensed !== false;
}

function onTelemetry(s: TelemetryState, p: TelemetryState): void {
  if (s.batteries === p.batteries && s.battery === p.battery && s.armedAt === p.armedAt) return;
  const before = usePowerStatsStore.getState().byMonitor;
  let next = before;

  const vehicleReset = s.lastBattery === 0 && p.lastBattery !== 0;
  if (vehicleReset) next = {};
  else if (s.armedAt !== null && p.armedAt === null) {
    next = Object.fromEntries(Object.entries(before).map(([id, st]) => [id, { ...st, peakA: null, avgA: null, flownS: 0 }]));
  }

  const now = Date.now();
  const armed = s.armedAt !== null;
  const feed = (id: number, b: BatteryData): void => {
    if (!measuresCurrent(b)) return;
    next = { ...next, [id]: stepPowerStats(next[id], b.current, armed, now) };
  };
  if (!vehicleReset) {
    for (const b of Object.values(s.batteries)) if (b !== p.batteries[b.id]) feed(b.id, b);
    // Links without BATTERY_STATUS (MSP, CRSF, a log replay) only ever fill the primary slot.
    const primary = s.primaryBatteryId ?? 0;
    if (s.battery !== p.battery && !s.batteries[primary]) feed(primary, s.battery);
  }
  if (next !== before) usePowerStatsStore.setState({ byMonitor: next });
}
useTelemetryStore.subscribe(onTelemetry);
