import type { CheckStatus, HealthCheckResult } from '@ardudeck/dataflash-parser';
import type { BlackboxLog } from './parser.js';

/** Any parsed log with blackbox columns; the format tag does not matter to the checks. */
type DataFlashLog = Omit<BlackboxLog, 'format'>;
import { INAV_DISARM_REASONS, INAV_FAILSAFE_PHASES } from './parser.js';

function column(log: DataFlashLog, type: string, field: string): { t: Float64Array; v: Float64Array } | null {
  const c = log.columns?.get(type);
  const v = c?.num[field];
  return c && v && c.count > 0 ? { t: c.timeUs, v } : null;
}

function texts(log: DataFlashLog, type: string, field: string): { t: Float64Array; v: string[] } | null {
  const c = log.columns?.get(type);
  const v = c?.txt[field];
  return c && v && c.count > 0 ? { t: c.timeUs, v } : null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

function clock(log: DataFlashLog, us: number): string {
  const s = Math.max(0, Math.round((us - log.timeRange.startUs) / 1e6));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}

function checkBattery(log: DataFlashLog): HealthCheckResult {
  const volt = column(log, 'BAT', 'Volt');
  if (!volt) return { id: 'battery', name: 'Battery', status: 'skip', summary: 'No battery data', details: 'vbat is not logged' };
  let min = Infinity, max = 0, minAt = 0;
  for (let i = 0; i < volt.v.length; i++) {
    const x = volt.v[i]!;
    if (!(x > 1)) continue;
    if (x < min) { min = x; minAt = volt.t[i]!; }
    if (x > max) max = x;
  }
  if (!Number.isFinite(min)) return { id: 'battery', name: 'Battery', status: 'skip', summary: 'No battery data', details: 'vbat stayed at 0' };
  // A full LiHV cell is 4.35 V, so this never counts a fresh pack as one cell more than it has.
  const cells = Math.max(1, Math.ceil(max / 4.35));
  const minCell = min / cells;
  const curr = column(log, 'BAT', 'Curr');
  const mah = column(log, 'BAT', 'CurrTot');
  const usedMah = mah ? mah.v[mah.v.length - 1]! : Number.NaN;
  let maxCurr = 0;
  if (curr) for (const c of curr.v) if (c > maxCurr) maxCurr = c;
  let status: CheckStatus = 'pass';
  if (minCell < 3.3) status = 'fail';
  else if (minCell < 3.5) status = 'warn';
  const summary = `Lowest ${min.toFixed(2)} V (${minCell.toFixed(2)} V per cell, ${cells}S)`;
  return {
    id: 'battery', name: 'Battery', status, summary,
    details: `Highest ${max.toFixed(2)} V, lowest ${min.toFixed(2)} V at ${clock(log, minAt)}.`
      + (maxCurr > 0 ? ` Peak current ${maxCurr.toFixed(1)} A.` : '')
      + (Number.isFinite(usedMah) && usedMah > 0 ? ` About ${Math.round(usedMah)} mAh used.` : ''),
    ...(status !== 'pass' ? { recommendation: 'The pack went below a safe voltage under load. Land earlier, check pack health, or use a larger pack.' } : {}),
    explorerPreset: { types: ['BAT'], fields: { BAT: ['Volt', 'Curr'] } },
    values: { minVolt: min, maxVolt: max, cells, minCell, maxCurr, usedMah: Number.isFinite(usedMah) ? usedMah : 0 },
  };
}

function checkGps(log: DataFlashLog): HealthCheckResult {
  const sats = column(log, 'GPS', 'NSats');
  const fix = column(log, 'GPS', 'Status');
  if (!sats || !fix) return { id: 'gps', name: 'GPS Quality', status: 'skip', summary: 'No GPS data', details: 'No GPS frames in this log' };
  // Judge the time with a 3D fix: the seconds before the first fix at boot say nothing about the flight.
  const fixedSats: number[] = [];
  let lost = 0, had3d = false;
  for (let i = 0; i < sats.v.length; i++) {
    const is3d = fix.v[i]! >= 3;
    if (is3d) fixedSats.push(sats.v[i]!);
    if (had3d && !is3d) lost++;
    had3d = is3d;
  }
  const hdop = column(log, 'GPS', 'HDop');
  const fixedHdop: number[] = [];
  if (hdop) for (let i = 0; i < hdop.v.length; i++) if (fix.v[i]! >= 3 && Number.isFinite(hdop.v[i]!)) fixedHdop.push(hdop.v[i]!);
  fixedSats.sort((x, y) => x - y);
  fixedHdop.sort((x, y) => x - y);
  if (fixedSats.length === 0) {
    return { id: 'gps', name: 'GPS Quality', status: 'fail', summary: 'No 3D fix in this log', details: `Up to ${Math.max(...Array.from(sats.v))} satellites, never a 3D fix.` };
  }
  const minSats = percentile(fixedSats, 0.05);
  const maxHdop = percentile(fixedHdop, 0.95);
  const sum = fixedSats.reduce((x, y) => x + y, 0);
  const avg = sum / fixedSats.length;
  let status: CheckStatus = 'pass';
  if (lost > 0 || minSats < 5) status = 'fail';
  else if (minSats < 8 || maxHdop > 2) status = 'warn';
  return {
    id: 'gps', name: 'GPS Quality', status,
    summary: lost > 0 ? `3D fix lost ${lost} times` : `${Math.round(avg)} satellites on average`,
    details: `With a 3D fix: satellites ${minSats} at the low end, ${avg.toFixed(1)} on average; HDOP ${maxHdop.toFixed(2)} at the high end.`,
    ...(status !== 'pass' ? { recommendation: 'Navigation modes need a steady 3D fix. Move the GPS away from video and ESC wiring and wait for more satellites before arming.' } : {}),
    explorerPreset: { types: ['GPS'], fields: { GPS: ['NSats', 'HDop'] } },
    values: { minSats, avgSats: avg, maxHdop, fixLost: lost },
  };
}

function checkVibration(log: DataFlashLog): HealthCheckResult {
  const vib = column(log, 'VIBE', 'Vibe');
  if (!vib) return { id: 'vibration', name: 'Vibration', status: 'skip', summary: 'No vibration data', details: 'accVib is not logged' };
  const sorted = Array.from(vib.v).filter(Number.isFinite).sort((a, b) => a - b);
  const p95 = percentile(sorted, 0.95);
  const peak = sorted[sorted.length - 1] ?? 0;
  let status: CheckStatus = 'pass';
  if (p95 > 60) status = 'fail';
  else if (p95 > 30) status = 'warn';
  return {
    id: 'vibration', name: 'Vibration', status,
    summary: `Typical: ${p95.toFixed(1)} m/s²`,
    details: `95th percentile ${p95.toFixed(1)} m/s², peak ${peak.toFixed(1)} m/s² (INAV accVib).`,
    ...(status !== 'pass' ? { recommendation: 'Check propeller balance, motor bearings and flight controller mounting.' } : {}),
    explorerPreset: { types: ['VIBE'], fields: { VIBE: ['Vibe'] } },
    values: { p95, peak },
  };
}

function checkFailsafe(log: DataFlashLog): HealthCheckResult {
  const phase = column(log, 'INAV_S', 'failsafePhase');
  if (!phase) return { id: 'failsafe', name: 'Failsafe', status: 'skip', summary: 'No failsafe data', details: 'failsafePhase is not logged' };
  const episodes: string[] = [];
  let prev = 0;
  for (let i = 0; i < phase.v.length; i++) {
    const p = phase.v[i]!;
    if (p !== 0 && prev === 0) episodes.push(`${clock(log, phase.t[i]!)} ${INAV_FAILSAFE_PHASES[p] ?? p}`);
    prev = p;
  }
  return {
    id: 'failsafe', name: 'Failsafe', status: episodes.length > 0 ? 'fail' : 'pass',
    summary: episodes.length > 0 ? `${episodes.length} failsafe episode${episodes.length === 1 ? '' : 's'}` : 'No failsafe',
    details: episodes.length > 0 ? `Started at: ${episodes.join(', ')}.` : 'The receiver link stayed up for the whole log.',
    ...(episodes.length > 0 ? { recommendation: 'Check receiver antennas and placement, and the range of the RC link.' } : {}),
    explorerPreset: { types: ['INAV_S'], fields: { INAV_S: ['failsafePhase', 'rxSignalReceived'] } },
    values: { episodes: episodes.length },
  };
}

function checkFlightModes(log: DataFlashLog): HealthCheckResult {
  const modes = texts(log, 'MODE', 'Name');
  if (!modes) return { id: 'flight-modes', name: 'Flight Modes', status: 'skip', summary: 'No mode data', details: 'No S frames in this log' };
  const seen = [...new Set(modes.v)];
  return {
    id: 'flight-modes', name: 'Flight Modes', status: 'info',
    summary: seen.join(', '),
    details: modes.v.map((m, i) => `${clock(log, modes.t[i]!)} ${m}`).join(', '),
    values: { changes: modes.v.length },
  };
}

function checkDisarm(log: DataFlashLog): HealthCheckResult {
  const msgs = texts(log, 'MSG', 'Message');
  const reasons: string[] = [];
  let failsafeDisarm = false;
  let imuFailure = false;
  if (msgs) {
    for (const m of msgs.v) {
      const r = /disarm reason:\s*(\d+)/.exec(m);
      if (r) {
        const code = Number(r[1]);
        const name = INAV_DISARM_REASONS[code] ?? String(code);
        reasons.push(name);
        if (name === 'FAILSAFE') failsafeDisarm = true;
      }
      if (m.startsWith('IMU FAILURE')) imuFailure = true;
    }
  }
  if (reasons.length === 0 && !imuFailure) {
    return { id: 'events', name: 'Log Events', status: 'info', summary: 'Log ended without a disarm record', details: 'The log may have been cut short by power loss or a full log device.' };
  }
  const status: CheckStatus = imuFailure ? 'fail' : failsafeDisarm ? 'warn' : 'pass';
  return {
    id: 'events', name: 'Log Events', status,
    summary: imuFailure ? 'IMU failure recorded' : `Disarmed by ${reasons.join(', ')}`,
    details: (msgs?.v ?? []).join(' | '),
  };
}

function checkFlightStats(log: DataFlashLog): HealthCheckResult {
  const lat = column(log, 'GPS', 'Lat');
  const lng = column(log, 'GPS', 'Lng');
  const alt = column(log, 'GPS', 'Alt');
  const spd = column(log, 'GPS', 'Spd');
  const fix = column(log, 'GPS', 'Status');
  const duration = (log.timeRange.endUs - log.timeRange.startUs) / 1e6;
  if (!lat || !lng) {
    return { id: 'flight-stats', name: 'Flight Statistics', status: 'info', summary: `${Math.round(duration)} s logged`, details: 'No GPS position in this log.' };
  }
  let dist = 0, maxSpd = 0, minAlt = Infinity, maxAlt = -Infinity;
  let pLat = Number.NaN, pLng = Number.NaN;
  for (let i = 0; i < lat.v.length; i++) {
    if (fix && fix.v[i]! < 3) continue;
    const a = lat.v[i]!, o = lng.v[i]!;
    if (a === 0 && o === 0) continue;
    const s = spd?.v[i] ?? 0;
    if (s > maxSpd) maxSpd = s;
    const h = alt?.v[i];
    if (h !== undefined && Number.isFinite(h)) { if (h < minAlt) minAlt = h; if (h > maxAlt) maxAlt = h; }
    if (Number.isFinite(pLat) && s >= 0.5) {
      const dLat = ((a - pLat) * Math.PI) / 180;
      const dLng = ((o - pLng) * Math.PI) / 180;
      const q = Math.sin(dLat / 2) ** 2 + Math.cos((pLat * Math.PI) / 180) * Math.cos((a * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
      dist += 6371000 * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q));
    }
    pLat = a; pLng = o;
  }
  const climb = Number.isFinite(maxAlt) ? maxAlt - minAlt : 0;
  return {
    id: 'flight-stats', name: 'Flight Statistics', status: 'info',
    summary: `${(dist / 1000).toFixed(2)} km in ${Math.floor(duration / 60)} min ${Math.round(duration % 60)} s`,
    details: `Top speed ${maxSpd.toFixed(1)} m/s. Highest ${climb.toFixed(0)} m above the lowest GPS altitude.`,
    values: { distanceM: dist, durationS: duration, maxSpeed: maxSpd, maxAltRel: climb },
  };
}

/** INAV health checks for a blackbox log, the counterpart of the ArduPilot and PX4 suites. */
export function runInavHealthChecks(log: DataFlashLog): HealthCheckResult[] {
  return [
    checkBattery(log),
    checkGps(log),
    checkVibration(log),
    checkFailsafe(log),
    checkDisarm(log),
    checkFlightModes(log),
    checkFlightStats(log),
  ];
}
