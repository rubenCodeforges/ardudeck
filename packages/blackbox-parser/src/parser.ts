import type {
  DataFlashLog,
  DataFlashMessage,
  DataFlashStreamParser,
  FMTMessage,
  LogMetadata,
  MessageColumns,
} from '@ardudeck/dataflash-parser';
/** The shared log model, from a blackbox file. */
export type BlackboxLog = Omit<DataFlashLog, 'format'> & { format: 'blackbox' };

import { decodeFrames, findLogStarts, parseHeader, type BlackboxFrame, type BlackboxHeader } from './decoder.js';

const DEG = Math.PI / 180;
const G = 9.80665;

// activeFlightModeFlags (INAV flightModeFlags_e)
const FM = {
  ANGLE: 1 << 0, HORIZON: 1 << 1, HEADING: 1 << 2, ALTHOLD: 1 << 3, RTH: 1 << 4, POSHOLD: 1 << 5,
  HEADFREE: 1 << 6, LAUNCH: 1 << 7, MANUAL: 1 << 8, FAILSAFE: 1 << 9, AUTOTUNE: 1 << 10, WP: 1 << 11,
  COURSE_HOLD: 1 << 12, TURTLE: 1 << 15, SOARING: 1 << 16, ANGLEHOLD: 1 << 17, FW_AUTOLAND: 1 << 18, SEND_TO: 1 << 19,
};

// flightModeFlags in S frames are RC box ids (INAV boxId_e), used when activeFlightModeFlags is missing.
const BOX = { ARM: 0, ANGLE: 1, HORIZON: 2, ALTHOLD: 3, RTH: 8, POSHOLD: 9, MANUAL: 10, LAUNCH: 14, FAILSAFE: 18, WP: 19, COURSE_HOLD: 35, CRUISE: 44, TURTLE: 43, ANGLEHOLD: 55 };

// stateFlags (INAV stateFlags_t)
const STATE_AIRPLANE = 1 << 17;
const STATE_MULTIROTOR = 1 << 18;
const STATE_ROVER = 1 << 19;
const STATE_BOAT = 1 << 20;

export const INAV_FAILSAFE_PHASES = ['IDLE', 'RX_LOSS_DETECTED', 'RX_LOSS_IDLE', 'RETURN_TO_HOME', 'LANDING', 'LANDED', 'RX_LOSS_MONITORING', 'RX_LOSS_RECOVERED'];
export const INAV_DISARM_REASONS = ['NONE', 'TIMEOUT', 'STICKS', 'SWITCH_3D', 'SWITCH', 'KILLSWITCH', 'FAILSAFE', 'NAVIGATION', 'LANDING'];

/** INAV's own name for the active flight mode, as its OSD shows it. */
export function inavModeName(flags: number, plane: boolean): string {
  if (flags & FM.FAILSAFE) return 'FAILSAFE';
  if (flags & FM.RTH) return 'RTH';
  if (flags & FM.FW_AUTOLAND) return 'AUTOLAND';
  if (flags & FM.WP) return 'WAYPOINT';
  if (flags & FM.LAUNCH) return 'LAUNCH';
  if (flags & FM.SEND_TO) return 'SEND TO';
  if (flags & FM.POSHOLD) return plane ? 'LOITER' : 'POSHOLD';
  if (flags & FM.COURSE_HOLD) return flags & FM.ALTHOLD ? 'CRUISE' : 'COURSE HOLD';
  if (flags & FM.ALTHOLD) return 'ALTHOLD';
  if (flags & FM.ANGLEHOLD) return 'ANGLE HOLD';
  if (flags & FM.ANGLE) return 'ANGLE';
  if (flags & FM.HORIZON) return 'HORIZON';
  if (flags & FM.MANUAL) return 'MANUAL';
  if (flags & FM.TURTLE) return 'TURTLE';
  if (flags & FM.AUTOTUNE) return 'AUTOTUNE';
  return 'ACRO';
}

function boxModeName(lo: number, hi: number, plane: boolean): string {
  const on = (id: number) => (id < 32 ? (lo >>> id) & 1 : (hi >>> (id - 32)) & 1) === 1;
  if (on(BOX.FAILSAFE)) return 'FAILSAFE';
  if (on(BOX.RTH)) return 'RTH';
  if (on(BOX.WP)) return 'WAYPOINT';
  if (on(BOX.LAUNCH)) return 'LAUNCH';
  if (on(BOX.POSHOLD)) return plane ? 'LOITER' : 'POSHOLD';
  if (on(BOX.CRUISE)) return 'CRUISE';
  if (on(BOX.COURSE_HOLD)) return 'COURSE HOLD';
  if (on(BOX.ALTHOLD)) return 'ALTHOLD';
  if (on(BOX.ANGLEHOLD)) return 'ANGLE HOLD';
  if (on(BOX.ANGLE)) return 'ANGLE';
  if (on(BOX.HORIZON)) return 'HORIZON';
  if (on(BOX.MANUAL)) return 'MANUAL';
  if (on(BOX.TURTLE)) return 'TURTLE';
  return 'ACRO';
}

interface ColumnSink {
  fields: string[];
  units: string[];
  time: number[];
  cols: number[][];
  txt?: Map<string, string[]>;
}

const UNIT_LABELS: Record<string, string> = {
  d: 'deg', k: 'deg/s', E: 'rad/s', m: 'm', n: 'm/s', o: 'm/s/s', v: 'V', A: 'A', a: 'mAh', u: 'us', '%': '%', S: 'satellites', s: 's',
};

/** One accumulating message type; numeric columns grow as plain arrays and become Float64Arrays at the end. */
class Builder {
  readonly sinks = new Map<string, ColumnSink>();
  readonly rows = new Map<string, DataFlashMessage[]>();

  constructor(private readonly keepRows: ReadonlySet<string>) {}

  define(type: string, fields: [string, string][], textFields: string[] = []): void {
    if (this.sinks.has(type)) return;
    this.sinks.set(type, {
      fields: fields.map((f) => f[0]),
      units: fields.map((f) => f[1]),
      time: [],
      cols: fields.map(() => []),
      ...(textFields.length > 0 ? { txt: new Map(textFields.map((t) => [t, [] as string[]])) } : {}),
    });
  }

  push(type: string, timeUs: number, values: number[], text?: Record<string, string>): void {
    const sink = this.sinks.get(type);
    if (!sink) return;
    sink.time.push(timeUs);
    for (let i = 0; i < sink.cols.length; i++) sink.cols[i]!.push(values[i] ?? Number.NaN);
    if (sink.txt) for (const [k, arr] of sink.txt) arr.push(text?.[k] ?? '');
    if (this.keepRows.has(type)) {
      const fields: Record<string, number | string> = {};
      sink.fields.forEach((f, i) => { fields[f] = values[i] ?? Number.NaN; });
      if (text) Object.assign(fields, text);
      let list = this.rows.get(type);
      if (!list) this.rows.set(type, (list = []));
      list.push({ type, timeUs, fields });
    }
  }

  finish(): { formats: Map<number, FMTMessage>; columns: Map<string, MessageColumns>; unitLabels: Map<string, string> } {
    const formats = new Map<number, FMTMessage>();
    const columns = new Map<string, MessageColumns>();
    let id = 1;
    for (const [type, sink] of this.sinks) {
      if (sink.time.length === 0) continue;
      const txtNames = sink.txt ? [...sink.txt.keys()] : [];
      formats.set(id, {
        id: id++,
        name: type,
        length: 0,
        format: 'Q' + 'f'.repeat(sink.fields.length) + 'Z'.repeat(txtNames.length),
        fields: ['TimeUS', ...sink.fields, ...txtNames],
        unitChars: ['s', ...sink.units, ...txtNames.map(() => '-')],
        multChars: ['-', ...sink.fields.map(() => '-'), ...txtNames.map(() => '-')],
      });
      const num: Record<string, Float64Array> = {};
      sink.fields.forEach((f, i) => { num[f] = Float64Array.from(sink.cols[i]!); });
      const txt: Record<string, string[]> = {};
      if (sink.txt) for (const [k, arr] of sink.txt) txt[k] = arr;
      columns.set(type, { count: sink.time.length, timeUs: Float64Array.from(sink.time), num, txt });
    }
    return { formats, columns, unitLabels: new Map(Object.entries(UNIT_LABELS)) };
  }
}

/** Types that also keep row objects: what the health checks and summaries read. */
export const BLACKBOX_ROW_TYPES: ReadonlySet<string> = new Set(['GPS', 'MODE', 'MSG', 'BAT', 'INAV_S', 'EV']);

function parseFirmware(raw: Map<string, string>): Pick<LogMetadata, 'firmwareVersion' | 'firmwareString' | 'boardType' | 'gitHash'> {
  const rev = raw.get('Firmware revision') ?? '';
  const m = /INAV\s+(\d+\.\d+(?:\.\d+)?)\s+\(([0-9a-f]+)\)\s*(\S*)/i.exec(rev);
  return {
    firmwareString: rev,
    firmwareVersion: m?.[1] ?? '',
    gitHash: m?.[2] ?? '',
    boardType: m?.[3] ?? '',
  };
}

/** Decodes every log in a blackbox file into the shared log model (one continuous timeline). */
export function parseBlackbox(buffer: Uint8Array): BlackboxLog {
  const b = new Builder(BLACKBOX_ROW_TYPES);
  const starts = findLogStarts(buffer);
  let metadata: LogMetadata = { vehicleType: '', firmwareVersion: '', firmwareString: '', boardType: '', gitHash: '' };
  let minTime = Infinity;
  let maxTime = 0;
  let timeOffset = 0;
  let stateFlagsSeen = 0;
  let betaflightSeen = false;
  const unwrap = { last: -1, add: 0 };

  b.define('ATT', [['Roll', 'd'], ['Pitch', 'd'], ['Yaw', 'd']]);
  b.define('RATE', [['RDes', 'k'], ['R', 'k'], ['PDes', 'k'], ['P', 'k'], ['YDes', 'k'], ['Y', 'k']]);
  b.define('IMU', [['GyrX', 'E'], ['GyrY', 'E'], ['GyrZ', 'E'], ['AccX', 'o'], ['AccY', 'o'], ['AccZ', 'o']]);
  b.define('BAT', [['Volt', 'v'], ['Curr', 'A'], ['CurrTot', 'a']]);
  b.define('BARO', [['Alt', 'm']]);
  b.define('VIBE', [['Vibe', 'o']]);
  b.define('GPS', [['Status', '-'], ['NSats', 'S'], ['HDop', '-'], ['Lat', 'd'], ['Lng', 'd'], ['Alt', 'm'], ['Spd', 'n'], ['GCrs', 'd'], ['VZ', 'n']]);
  b.define('POS', [['Lat', 'd'], ['Lng', 'd'], ['Alt', 'm'], ['RelHomeAlt', 'm']]);
  b.define('MODE', [['Mode', '-'], ['ModeNum', '-']], ['Name']);
  b.define('MSG', [], ['Message']);

  let logIndex = 0;
  for (let li = 0; li < starts.length; li++) {
    const start = starts[li]!;
    const end = starts[li + 1] ?? buffer.length;
    const { header, dataStart } = parseHeader(buffer, start, end);
    const iDef = header.frames.I;
    if (!iDef) continue;
    logIndex++;
    if (logIndex === 1) {
      metadata = { ...metadata, ...parseFirmware(header.raw) };
    }
    defineNative(b, header);
    const acc1G = Number.parseFloat(header.raw.get('acc_1G') ?? '') || 4096;

    const idx = (name: string) => iDef.names.indexOf(name);
    const iTime = idx('time');
    const att = [idx('attitude[0]'), idx('attitude[1]'), idx('attitude[2]')];
    const setp = [idx('axisRate[0]'), idx('axisRate[1]'), idx('axisRate[2]')];
    const gyro = [idx('gyroADC[0]'), idx('gyroADC[1]'), idx('gyroADC[2]')];
    const acc = [idx('accSmooth[0]'), idx('accSmooth[1]'), idx('accSmooth[2]')];
    const iVbat = idx('vbat');
    const iAmp = idx('amperage');
    const iBaro = idx('BaroAlt');
    const iVib = idx('accVib');
    const iNavZ = idx('navPos[2]');
    let navAltM = Number.NaN;
    const rc = [0, 1, 2, 3].map((k) => idx(`rcData[${k}]`));
    const motors: number[] = [];
    for (let k = 0; k < 8; k++) { const j = idx(`motor[${k}]`); if (j >= 0) motors.push(j); }
    const servos: number[] = [];
    for (let k = 0; k < 26; k++) { const j = idx(`servo[${k}]`); if (j >= 0) servos.push(j); }
    if (rc.some((j) => j >= 0)) b.define('RCIN', [1, 2, 3, 4].map((c) => [`C${c}`, 'u'] as [string, string]));
    if (motors.length + servos.length > 0) b.define('RCOU', [...motors, ...servos].map((_, c) => [`C${c + 1}`, 'u'] as [string, string]));

    const gDef = header.frames.G;
    const sDef = header.frames.S;
    const isInav = /^INAV/i.test(header.raw.get('Firmware revision') ?? '');
    if (!isInav) betaflightSeen = true;
    const gi = (name: string) => gDef?.names.indexOf(name) ?? -1;
    const si = (name: string) => sDef?.names.indexOf(name) ?? -1;

    let mah = 0;
    let lastBatT = -1;
    let lastModeName = '';
    let lastFsPhase = -1;
    let lastArmed = -1;
    let firstTime = true;

    const toTime = (t: number): number => {
      if (unwrap.last >= 0 && t + unwrap.add < unwrap.last - 2 ** 31) unwrap.add += 2 ** 32;
      let v = t + unwrap.add + timeOffset;
      if (firstTime) {
        firstTime = false;
        // A new log that starts before the previous one ended came from a reboot: keep the timeline going forward.
        if (maxTime > 0 && v <= maxTime) {
          timeOffset += maxTime - v + 1_000_000;
          v = t + unwrap.add + timeOffset;
        }
      }
      unwrap.last = t + unwrap.add;
      return v;
    };

    const plane = () => (stateFlagsSeen & STATE_AIRPLANE) !== 0;

    decodeFrames(buffer, dataStart, end, header, (f: BlackboxFrame) => {
      if (f.kind === 'main') {
        const v = f.values;
        const t = toTime(v[iTime] ?? 0);
        if (t < minTime) minTime = t;
        if (t > maxTime) maxTime = t;
        b.push('INAV', t, v);
        if (att[0]! >= 0) b.push('ATT', t, att.map((j) => (j >= 0 ? v[j]! / 10 : Number.NaN)));
        if (setp[0]! >= 0 && gyro[0]! >= 0) {
          b.push('RATE', t, [v[setp[0]!]!, v[gyro[0]!]!, v[setp[1]!]!, v[gyro[1]!]!, v[setp[2]!]!, v[gyro[2]!]!]);
        }
        if (gyro[0]! >= 0) {
          b.push('IMU', t, [
            ...gyro.map((j) => (j >= 0 ? v[j]! * DEG : Number.NaN)),
            ...acc.map((j) => (j >= 0 ? (v[j]! / acc1G) * G : Number.NaN)),
          ]);
        }
        if (iVbat >= 0) {
          const curr = iAmp >= 0 ? v[iAmp]! / 100 : Number.NaN;
          if (lastBatT >= 0 && Number.isFinite(curr) && t > lastBatT) mah += (curr * (t - lastBatT)) / 3_600_000;
          lastBatT = t;
          b.push('BAT', t, [v[iVbat]! / 100, curr, mah]);
        }
        if (iBaro >= 0) b.push('BARO', t, [v[iBaro]! / 100]);
        if (iVib >= 0) b.push('VIBE', t, [(v[iVib]! / acc1G) * G]);
        if (iNavZ >= 0) navAltM = v[iNavZ]! / 100;
        if (rc[0]! >= 0) b.push('RCIN', t, rc.map((j) => (j >= 0 ? v[j]! : Number.NaN)));
        if (motors.length + servos.length > 0) b.push('RCOU', t, [...motors, ...servos].map((j) => v[j]!));
      } else if (f.kind === 'gps' && gDef) {
        const v = f.values;
        const t = toTime(f.timeUs);
        b.push('INAV_GPS', t, v);
        const sats = v[gi('GPS_numSat')] ?? 0;
        // Betaflight logs no fix type; four satellites is the least that gives a 3D fix.
        const status = gi('GPS_fixType') >= 0 ? (v[gi('GPS_fixType')]! >= 2 ? 3 : v[gi('GPS_fixType')]! + 1) : sats >= 4 ? 3 : 1;
        b.push('GPS', t, [
          status,
          v[gi('GPS_numSat')] ?? Number.NaN,
          gi('GPS_hdop') >= 0 ? v[gi('GPS_hdop')]! / 100 : Number.NaN,
          (v[gi('GPS_coord[0]')] ?? 0) / 1e7,
          (v[gi('GPS_coord[1]')] ?? 0) / 1e7,
          v[gi('GPS_altitude')] ?? Number.NaN,
          gi('GPS_speed') >= 0 ? v[gi('GPS_speed')]! / 100 : Number.NaN,
          gi('GPS_ground_course') >= 0 ? v[gi('GPS_ground_course')]! / 10 : Number.NaN,
          gi('GPS_velned[2]') >= 0 ? v[gi('GPS_velned[2]')]! / 100 : Number.NaN,
        ]);
        // INAV's own position estimate is relative to home, which is what the map and stats want.
        if (status >= 3 && Number.isFinite(navAltM)) {
          b.push('POS', t, [(v[gi('GPS_coord[0]')] ?? 0) / 1e7, (v[gi('GPS_coord[1]')] ?? 0) / 1e7, v[gi('GPS_altitude')] ?? Number.NaN, navAltM]);
        }
      } else if (f.kind === 'home') {
        b.push('INAV_HOME', maxTime, f.values);
      } else if (f.kind === 'slow' && sDef) {
        const v = f.values;
        const t = toTime(f.timeUs);
        b.push('INAV_S', t, v);
        if (si('stateFlags') >= 0) stateFlagsSeen |= v[si('stateFlags')]!;
        const lo = v[si('flightModeFlags')] ?? 0;
        const hi = v[si('flightModeFlags2')] ?? 0;
        const active = si('activeFlightModeFlags') >= 0 ? v[si('activeFlightModeFlags')]! : -1;
        const name = active >= 0 ? inavModeName(active, plane()) : boxModeName(lo, hi, plane());
        if (isInav && name !== lastModeName) {
          lastModeName = name;
          b.push('MODE', t, [active >= 0 ? active : lo, active >= 0 ? active : lo], { Name: name });
        }
        const armed = isInav && si('flightModeFlags') >= 0 ? lo & 1 : -1;
        if (armed !== -1 && armed !== lastArmed) {
          if (lastArmed !== -1) b.push('MSG', t, [], { Message: armed ? 'ARMED' : 'DISARMED' });
          lastArmed = armed;
        }
        const fs = si('failsafePhase') >= 0 ? v[si('failsafePhase')]! : -1;
        if (fs !== -1 && fs !== lastFsPhase) {
          if (lastFsPhase !== -1 || fs !== 0) b.push('MSG', t, [], { Message: `FAILSAFE ${INAV_FAILSAFE_PHASES[fs] ?? fs}` });
          lastFsPhase = fs;
        }
      } else if (f.kind === 'event') {
        const t = toTime(f.timeUs);
        const e = f.event;
        if (e.type === 'logEnd') b.push('MSG', t, [], { Message: e.text });
        else if (e.type === 'imuFailure') b.push('MSG', t, [], { Message: `IMU FAILURE ${e.errorCode}` });
        else if (e.type === 'loggingResume') b.push('MSG', t, [], { Message: 'LOGGING RESUMED' });
      }
    });
  }

  const vehicleType = stateFlagsSeen & STATE_AIRPLANE ? 'Plane'
    : stateFlagsSeen & STATE_MULTIROTOR ? 'Copter'
    : stateFlagsSeen & STATE_ROVER ? 'Rover'
    : stateFlagsSeen & STATE_BOAT ? 'Boat'
    : betaflightSeen ? 'Copter'
    : '';
  metadata = { ...metadata, vehicleType };

  const { formats, columns, unitLabels } = b.finish();
  return {
    format: 'blackbox',
    formats,
    messages: b.rows,
    metadata,
    timeRange: { startUs: minTime === Infinity ? 0 : minTime, endUs: maxTime },
    messageTypes: [...columns.keys()].sort(),
    unitLabels,
    multValues: new Map(),
    columns,
  };
}

/** The raw INAV frames as logged, field for field, for anyone who wants the firmware's own numbers. */
function defineNative(b: Builder, header: BlackboxHeader): void {
  const unitless = (names: string[]) => names.map((n) => [n, '-'] as [string, string]);
  if (header.frames.I) b.define('INAV', unitless(header.frames.I.names));
  if (header.frames.G) b.define('INAV_GPS', unitless(header.frames.G.names));
  if (header.frames.H) b.define('INAV_HOME', unitless(header.frames.H.names));
  if (header.frames.S) b.define('INAV_S', unitless(header.frames.S.names));
}

/** True when the bytes look like a Betaflight/INAV blackbox log. */
export function isBlackboxLog(buf: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(buf.subarray(0, Math.min(buf.length, 4096)));
  return head.includes('H Product:Blackbox flight data recorder');
}

/** Streaming shape the log workers use; a blackbox needs the whole file, so it decodes at finalize. */
export function createBlackboxParser(): Omit<DataFlashStreamParser, 'finalize'> & { finalize(): BlackboxLog } {
  const chunks: Uint8Array[] = [];
  let consumed = 0;
  return {
    get bytesConsumed() {
      return consumed;
    },
    feed(chunk: Uint8Array): DataFlashMessage[] {
      chunks.push(chunk.slice());
      consumed += chunk.length;
      return [];
    },
    finalize(): BlackboxLog {
      const all = new Uint8Array(consumed);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      chunks.length = 0;
      return parseBlackbox(all);
    },
  };
}
