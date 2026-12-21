// Betaflight/INAV blackbox (.TXT/.BBL) decoding: header, frame definitions, encodings, predictors.
// Written from the Cleanflight "Blackbox Internals" format description and INAV's blackbox writer.

export const LOG_START_MARKER = 'H Product:Blackbox flight data recorder by Nicholas Sherlock';

const enum Enc {
  SVB = 0,
  UVB = 1,
  NEG_14BIT = 3,
  TAG8_8SVB = 6,
  TAG2_3S32 = 7,
  TAG8_4S16 = 8,
  NULL = 9,
}

const enum Pred {
  ZERO = 0,
  PREVIOUS = 1,
  STRAIGHT_LINE = 2,
  AVERAGE_2 = 3,
  MINTHROTTLE = 4,
  MOTOR_0 = 5,
  INC = 6,
  HOME_COORD = 7,
  P1500 = 8,
  VBATREF = 9,
  LAST_MAIN_FRAME_TIME = 10,
  MINMOTOR = 11,
  HOME_COORD_1 = 256,
}

export const EVENT = {
  SYNC_BEEP: 0,
  INFLIGHT_ADJUSTMENT: 13,
  LOGGING_RESUME: 14,
  DISARM: 15,
  FLIGHTMODE: 30,
  IMU_FAILURE: 40,
  LOG_END: 255,
} as const;

const MAX_FRAME_LENGTH = 256;
const MAX_TIME_JUMP_US = 10_000_000;
const MAX_ITERATION_JUMP = 5000;

export interface FrameDef {
  names: string[];
  signed: boolean[];
  predictor: number[];
  encoding: number[];
}

export interface BlackboxHeader {
  raw: Map<string, string>;
  dataVersion: number;
  iInterval: number;
  pNum: number;
  pDenom: number;
  minthrottle: number;
  motorOutputMin: number;
  vbatref: number;
  frames: Partial<Record<'I' | 'P' | 'G' | 'H' | 'S', FrameDef>>;
}

export type BlackboxFrame =
  | { kind: 'main'; intra: boolean; values: number[] }
  | { kind: 'gps'; values: number[]; timeUs: number }
  | { kind: 'home'; values: number[] }
  | { kind: 'slow'; values: number[]; timeUs: number }
  | { kind: 'event'; event: BlackboxEvent; timeUs: number };

export type BlackboxEvent =
  | { type: 'syncBeep'; timeUs: number }
  | { type: 'inflightAdjustment'; func: number; value: number }
  | { type: 'loggingResume'; iteration: number; timeUs: number }
  | { type: 'disarm'; reason: number }
  | { type: 'flightMode'; flags: number; lastFlags: number }
  | { type: 'imuFailure'; errorCode: number }
  | { type: 'logEnd'; text: string };

export interface DecodeStats {
  frames: number;
  corrupt: number;
  rejected: number;
}

class EndOfData extends Error {}
class BadFrame extends Error {}

class Reader {
  pos: number;
  constructor(readonly buf: Uint8Array, start: number, readonly end: number) {
    this.pos = start;
  }
  byte(): number {
    if (this.pos >= this.end) throw new EndOfData();
    return this.buf[this.pos++]!;
  }
  uvb(): number {
    let result = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.byte();
      result |= (b & 0x7f) << (i * 7);
      if (b < 0x80) return result >>> 0;
    }
    throw new BadFrame();
  }
  svb(): number {
    const u = this.uvb();
    return (u >>> 1) ^ -(u & 1);
  }
}

const sx = (v: number, bits: number): number => (v << (32 - bits)) >> (32 - bits);

function readTag2_3S32(r: Reader, out: number[]): void {
  const lead = r.byte();
  switch (lead >> 6) {
    case 0:
      out[0] = sx((lead >> 4) & 3, 2);
      out[1] = sx((lead >> 2) & 3, 2);
      out[2] = sx(lead & 3, 2);
      return;
    case 1: {
      out[0] = sx(lead & 0x0f, 4);
      const b = r.byte();
      out[1] = sx(b >> 4, 4);
      out[2] = sx(b & 0x0f, 4);
      return;
    }
    case 2:
      out[0] = sx(lead & 0x3f, 6);
      out[1] = sx(r.byte() & 0x3f, 6);
      out[2] = sx(r.byte() & 0x3f, 6);
      return;
    default:
      for (let i = 0; i < 3; i++) {
        const size = ((lead >> (i * 2)) & 3) + 1;
        let v = 0;
        for (let k = 0; k < size; k++) v |= r.byte() << (k * 8);
        out[i] = size === 4 ? v | 0 : sx(v, size * 8);
      }
  }
}

function readTag8_4S16(r: Reader, out: number[], dataVersion: number): void {
  const selectors = r.byte();
  if (dataVersion < 2) {
    for (let i = 0; i < 4; i++) {
      const sel = (selectors >> (i * 2)) & 3;
      if (sel === 0) out[i] = 0;
      else if (sel === 1) {
        const b = r.byte();
        out[i] = sx(b & 0x0f, 4);
        i++;
        if (i < 4) out[i] = sx(b >> 4, 4);
      } else if (sel === 2) out[i] = sx(r.byte(), 8);
      else {
        const lo = r.byte();
        out[i] = sx(lo | (r.byte() << 8), 16);
      }
    }
    return;
  }
  let nibble = false;
  let buffer = 0;
  for (let i = 0; i < 4; i++) {
    const sel = (selectors >> (i * 2)) & 3;
    if (sel === 0) {
      out[i] = 0;
    } else if (sel === 1) {
      if (!nibble) {
        buffer = r.byte();
        out[i] = sx(buffer >> 4, 4);
        nibble = true;
      } else {
        out[i] = sx(buffer & 0x0f, 4);
        nibble = false;
      }
    } else if (sel === 2) {
      if (!nibble) out[i] = sx(r.byte(), 8);
      else {
        const b = r.byte();
        out[i] = sx(((buffer & 0x0f) << 4) | (b >> 4), 8);
        buffer = b;
      }
    } else {
      if (!nibble) {
        const b1 = r.byte();
        out[i] = sx((b1 << 8) | r.byte(), 16);
      } else {
        const b1 = r.byte();
        const b2 = r.byte();
        out[i] = sx(((buffer & 0x0f) << 12) | (b1 << 4) | (b2 >> 4), 16);
        buffer = b2;
      }
    }
  }
}

/** Raw (pre-prediction) values of one frame, following the frame definition's encodings. */
function readRaw(r: Reader, def: FrameDef, dataVersion: number, out: number[]): void {
  const n = def.names.length;
  const group = [0, 0, 0, 0, 0, 0, 0, 0];
  let i = 0;
  while (i < n) {
    if (def.predictor[i] === Pred.INC) {
      out[i] = 0;
      i++;
      continue;
    }
    switch (def.encoding[i]) {
      case Enc.SVB:
        out[i++] = r.svb();
        break;
      case Enc.UVB:
        out[i++] = r.uvb();
        break;
      case Enc.NEG_14BIT:
        out[i++] = -sx(r.uvb() & 0x3fff, 14);
        break;
      case Enc.NULL:
        out[i++] = 0;
        break;
      case Enc.TAG8_8SVB: {
        let count = 1;
        while (count < 8 && i + count < n && def.encoding[i + count] === Enc.TAG8_8SVB) count++;
        if (count === 1) {
          out[i++] = r.svb();
          break;
        }
        const header = r.byte();
        for (let k = 0; k < count; k++) out[i + k] = header & (1 << k) ? r.svb() : 0;
        i += count;
        break;
      }
      case Enc.TAG2_3S32:
        readTag2_3S32(r, group);
        for (let k = 0; k < 3 && i < n; k++) out[i++] = group[k]!;
        break;
      case Enc.TAG8_4S16:
        readTag8_4S16(r, group, dataVersion);
        for (let k = 0; k < 4 && i < n; k++) out[i++] = group[k]!;
        break;
      default:
        throw new BadFrame();
    }
  }
}

function parseIntList(v: string | undefined): number[] {
  return (v ?? '').split(',').filter((s) => s.length > 0).map((s) => Number.parseInt(s, 10));
}

/** Parses the "H key:value" lines at `start`; returns the header and where the binary frames begin. */
export function parseHeader(buf: Uint8Array, start: number, end: number): { header: BlackboxHeader; dataStart: number } {
  const raw = new Map<string, string>();
  let pos = start;
  const dec = new TextDecoder('latin1');
  while (pos + 1 < end && buf[pos] === 0x48 /* H */ && buf[pos + 1] === 0x20) {
    let nl = pos;
    while (nl < end && buf[nl] !== 0x0a && nl - pos < 16384) nl++;
    const line = dec.decode(buf.subarray(pos + 2, nl));
    const colon = line.indexOf(':');
    if (colon > 0) raw.set(line.slice(0, colon), line.slice(colon + 1).replace(/\r$/, ''));
    pos = nl + 1;
  }

  const frames: BlackboxHeader['frames'] = {};
  for (const letter of ['I', 'G', 'H', 'S'] as const) {
    const names = (raw.get(`Field ${letter} name`) ?? '').split(',').filter((s) => s.length > 0);
    if (names.length === 0) continue;
    const signed = parseIntList(raw.get(`Field ${letter} signed`));
    const predictor = parseIntList(raw.get(`Field ${letter} predictor`));
    const encoding = parseIntList(raw.get(`Field ${letter} encoding`));
    if (predictor.length !== names.length || encoding.length !== names.length) continue;
    frames[letter] = { names, signed: names.map((_, i) => signed[i] === 1), predictor, encoding };
  }
  const iDef = frames.I;
  if (iDef) {
    const predictor = parseIntList(raw.get('Field P predictor'));
    const encoding = parseIntList(raw.get('Field P encoding'));
    if (predictor.length === iDef.names.length && encoding.length === iDef.names.length) {
      frames.P = { names: iDef.names, signed: iDef.signed, predictor, encoding };
    }
  }
  // GPS coordinates come in lat/lon pairs predicted from the matching home coordinate.
  const gDef = frames.G;
  if (gDef) {
    for (let i = 1; i < gDef.predictor.length; i++) {
      if (gDef.predictor[i] === Pred.HOME_COORD && gDef.predictor[i - 1] === Pred.HOME_COORD) gDef.predictor[i] = Pred.HOME_COORD_1;
    }
  }

  const pInterval = raw.get('P interval') ?? '1/1';
  const [pa, pb] = pInterval.includes('/') ? pInterval.split('/') : ['1', pInterval];
  const motorOutput = parseIntList(raw.get('motorOutput'));
  const minthrottle = Number.parseInt(raw.get('minthrottle') ?? '1150', 10);
  return {
    header: {
      raw,
      dataVersion: Number.parseInt(raw.get('Data version') ?? '2', 10) || 2,
      iInterval: Math.max(1, Number.parseInt(raw.get('I interval') ?? '32', 10) || 32),
      pNum: Math.max(1, Number.parseInt(pa ?? '1', 10) || 1),
      pDenom: Math.max(1, Number.parseInt(pb ?? '1', 10) || 1),
      minthrottle,
      motorOutputMin: motorOutput[0] ?? minthrottle,
      vbatref: Number.parseInt(raw.get('vbatref') ?? '4095', 10),
      frames,
    },
    dataStart: pos,
  };
}

const MARKERS = new Set([0x49, 0x50, 0x47, 0x48, 0x53, 0x45]); // I P G H S E

/** Decodes one log's frames; corrupt frames resync on the next marker, P frames wait for an I frame. */
export function decodeFrames(
  buf: Uint8Array,
  start: number,
  end: number,
  header: BlackboxHeader,
  onFrame: (f: BlackboxFrame) => void,
): DecodeStats {
  const stats: DecodeStats = { frames: 0, corrupt: 0, rejected: 0 };
  const { frames: defs, dataVersion } = header;
  const iDef = defs.I;
  const pDef = defs.P;
  if (!iDef) return stats;

  const idxIter = iDef.names.indexOf('loopIteration');
  const idxTime = iDef.names.indexOf('time');
  const idxMotor0 = iDef.names.indexOf('motor[0]');

  let prev: number[] | null = null;
  let prev2: number[] | null = null;
  let mainValid = false;
  let lastIter = -1;
  let lastTime = -1;
  let lastMainTime = 0;
  const home = [0, 0];
  let homeValid = false;
  const raw: number[] = new Array(64).fill(0);

  const countSkipped = (fromIter: number): number => {
    let skipped = 0;
    for (let k = fromIter + 1; skipped < MAX_ITERATION_JUMP; k++) {
      if (k % header.iInterval === 0) break;
      if ((((k % header.iInterval) + header.pNum - 1) % header.pDenom) < header.pNum) break;
      skipped++;
    }
    return skipped;
  };

  const predict = (def: FrameDef, rawVals: number[], usePrev: boolean, gps: boolean): number[] => {
    const n = def.names.length;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      let v = rawVals[i]!;
      const p1 = usePrev && prev ? prev[i]! : 0;
      const p2 = usePrev && prev2 ? prev2[i]! : p1;
      switch (def.predictor[i]) {
        case Pred.ZERO: break;
        case Pred.PREVIOUS: v += p1; break;
        case Pred.STRAIGHT_LINE: v += 2 * p1 - p2; break;
        case Pred.AVERAGE_2: v += Math.trunc((p1 + p2) / 2); break;
        case Pred.MINTHROTTLE: v += header.minthrottle; break;
        case Pred.MOTOR_0: v += idxMotor0 >= 0 && idxMotor0 < i ? out[idxMotor0]! : 0; break;
        case Pred.INC: v = (usePrev && prev ? prev[i]! : 0) + 1 + (usePrev && prev ? countSkipped(prev[i]!) : 0); break;
        case Pred.HOME_COORD: v += gps ? home[0]! : 0; break;
        case Pred.HOME_COORD_1: v += gps ? home[1]! : 0; break;
        case Pred.P1500: v += 1500; break;
        case Pred.VBATREF: v += header.vbatref; break;
        case Pred.LAST_MAIN_FRAME_TIME: v += lastMainTime; break;
        case Pred.MINMOTOR: v += header.motorOutputMin; break;
        default: break;
      }
      v = v | 0;
      out[i] = def.signed[i] ? v : v >>> 0;
    }
    return out;
  };

  const readEvent = (r: Reader): BlackboxEvent | null => {
    const type = r.byte();
    switch (type) {
      case EVENT.SYNC_BEEP: return { type: 'syncBeep', timeUs: r.uvb() };
      case EVENT.INFLIGHT_ADJUSTMENT: {
        const tmp = r.byte();
        if (tmp < 128) return { type: 'inflightAdjustment', func: tmp, value: r.svb() };
        const b = new Uint8Array([r.byte(), r.byte(), r.byte(), r.byte()]);
        return { type: 'inflightAdjustment', func: tmp & 0x7f, value: new DataView(b.buffer).getFloat32(0, true) };
      }
      case EVENT.LOGGING_RESUME: {
        const iteration = r.uvb();
        return { type: 'loggingResume', iteration, timeUs: r.uvb() };
      }
      case EVENT.DISARM: return { type: 'disarm', reason: r.uvb() };
      case EVENT.FLIGHTMODE: {
        const flags = r.uvb();
        return { type: 'flightMode', flags, lastFlags: r.uvb() };
      }
      case EVENT.IMU_FAILURE: return { type: 'imuFailure', errorCode: r.uvb() };
      case EVENT.LOG_END: {
        let text = '';
        for (let k = 0; k < 64; k++) {
          const c = r.byte();
          if (c === 0) break;
          text += String.fromCharCode(c);
        }
        return text.startsWith('End of log') ? { type: 'logEnd', text } : null;
      }
      default: return null;
    }
  };

  let pos = start;
  while (pos < end) {
    const marker = buf[pos]!;
    if (!MARKERS.has(marker)) {
      pos++;
      mainValid = false;
      continue;
    }
    const r = new Reader(buf, pos + 1, end);
    let frame: BlackboxFrame | null = null;
    let accepted = true;
    let logEnded = false;
    try {
      switch (marker) {
        case 0x49: { // I
          readRaw(r, iDef, dataVersion, raw);
          const values = predict(iDef, raw, false, false);
          const iter = idxIter >= 0 ? values[idxIter]! : lastIter + 1;
          const time = idxTime >= 0 ? values[idxTime]! : lastTime;
          // A jump forward on an I frame is a resume and fine; a step backwards is corruption.
          if (lastIter >= 0 && (iter < lastIter || time < lastTime)) accepted = false;
          if (accepted) frame = { kind: 'main', intra: true, values };
          break;
        }
        case 0x50: { // P
          if (!pDef) throw new BadFrame();
          readRaw(r, pDef, dataVersion, raw);
          if (!mainValid || !prev) { accepted = false; break; }
          const values = predict(pDef, raw, true, false);
          const iter = idxIter >= 0 ? values[idxIter]! : lastIter + 1;
          const time = idxTime >= 0 ? values[idxTime]! : lastTime;
          if (iter < lastIter || iter > lastIter + MAX_ITERATION_JUMP || time < lastTime || time > lastTime + MAX_TIME_JUMP_US) accepted = false;
          else frame = { kind: 'main', intra: false, values };
          break;
        }
        case 0x47: { // G
          const def = defs.G;
          if (!def) throw new BadFrame();
          readRaw(r, def, dataVersion, raw);
          const values = predict(def, raw, false, homeValid);
          const ti = def.names.indexOf('time');
          frame = { kind: 'gps', values, timeUs: ti >= 0 ? values[ti]! : lastMainTime };
          if (!homeValid) accepted = false;
          break;
        }
        case 0x48: { // H (GPS home)
          const def = defs.H;
          if (!def) throw new BadFrame();
          readRaw(r, def, dataVersion, raw);
          const values = predict(def, raw, false, false);
          frame = { kind: 'home', values };
          break;
        }
        case 0x53: { // S
          const def = defs.S;
          if (!def) throw new BadFrame();
          readRaw(r, def, dataVersion, raw);
          frame = { kind: 'slow', values: predict(def, raw, false, false), timeUs: lastMainTime };
          break;
        }
        case 0x45: { // E
          const event = readEvent(r);
          if (!event) throw new BadFrame();
          frame = { kind: 'event', event, timeUs: lastMainTime };
          if (event.type === 'logEnd') logEnded = true;
          break;
        }
      }
    } catch (e) {
      if (e instanceof EndOfData) break;
      stats.corrupt++;
      mainValid = false;
      pos++;
      continue;
    }

    const size = r.pos - pos;
    const next = r.pos < end ? buf[r.pos]! : -1;
    if (!logEnded && (size > MAX_FRAME_LENGTH || (next !== -1 && !MARKERS.has(next)))) {
      stats.corrupt++;
      mainValid = false;
      pos++;
      continue;
    }

    if (frame && accepted) {
      if (frame.kind === 'main') {
        const v = frame.values;
        if (frame.intra) {
          prev = v;
          prev2 = v;
          mainValid = true;
        } else {
          prev2 = prev;
          prev = v;
        }
        if (idxIter >= 0) lastIter = v[idxIter]!;
        if (idxTime >= 0) lastTime = v[idxTime]!;
        lastMainTime = lastTime;
      } else if (frame.kind === 'home') {
        home[0] = frame.values[0] ?? 0;
        home[1] = frame.values[1] ?? 0;
        homeValid = true;
      } else if (frame.kind === 'event' && frame.event.type === 'loggingResume') {
        lastIter = frame.event.iteration;
        lastTime = frame.event.timeUs;
        mainValid = false;
      }
      stats.frames++;
      onFrame(frame);
    } else if (frame) {
      stats.rejected++;
      if (frame.kind === 'main' && frame.intra) mainValid = false;
    } else if (marker === 0x50) {
      stats.rejected++;
    }
    pos = r.pos;
    if (logEnded) break;
  }
  return stats;
}

/** Byte offsets where each log in the file starts (a file can hold several armed sessions). */
export function findLogStarts(buf: Uint8Array): number[] {
  const marker = new TextEncoder().encode(LOG_START_MARKER);
  const starts: number[] = [];
  outer: for (let i = 0; i + marker.length <= buf.length; i++) {
    if (buf[i] !== marker[0]) continue;
    for (let k = 1; k < marker.length; k++) if (buf[i + k] !== marker[k]) continue outer;
    starts.push(i);
    i += marker.length - 1;
  }
  return starts;
}
