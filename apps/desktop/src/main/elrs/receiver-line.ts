/** Talking to an ELRS receiver over its serial wires, as the flight controller does, and writing it once it is in update mode. */

import { createHash } from 'crypto';
import { deflateSync } from 'zlib';
import { ElrsError } from './catalog.js';
import { RawPort, RECEIVER_BAUD } from './fc-passthrough.js';
import { slipPack } from './stub-reader.js';

const RECEIVER = 0xec;
const CONTROLLER = 0xc8;
const PING = 0x28;
const DEVICE_INFO = 0x29;
const CHANNELS = 0x16;
const COMMAND = 0x32;
const MAX_FRAME = 64;
const PINGS = 8;
const MAVLINK_BAUD = 460800;
const TELEMETRY_RADIO = 68;
const RADIO_STATUS = 109;

function crc8(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) { crc ^= b; for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0xd5) & 0xff : (crc << 1) & 0xff; }
  return crc;
}
function frame(sync: number, type: number, payload: number[]): Buffer {
  const body = [type, ...payload];
  return Buffer.from([sync, body.length + 1, ...body, crc8(Uint8Array.from(body))]);
}

/** Cuts whole frames with a right checksum out of the stream. */
export class CrsfFrames {
  private rest: Buffer = Buffer.alloc(0);
  take(data: Buffer): { type: number; payload: Buffer }[] {
    this.rest = Buffer.concat([this.rest, data]);
    const out: { type: number; payload: Buffer }[] = [];
    let at = 0;
    while (at + 2 <= this.rest.length) {
      const size = this.rest[at + 1]!;
      if ((this.rest[at] !== CONTROLLER && this.rest[at] !== RECEIVER) || size < 2 || size > MAX_FRAME - 2) { at++; continue; }
      if (at + 2 + size > this.rest.length) break;
      const body = this.rest.subarray(at + 2, at + 1 + size);
      if (crc8(body) !== this.rest[at + 1 + size]) { at++; continue; }
      out.push({ type: body[0]!, payload: Buffer.from(body.subarray(1)) });
      at += 2 + size;
    }
    this.rest = this.rest.subarray(at);
    return out;
  }
}

export interface ReceiverName { name: string; version: string }

function deviceInfo(payload: Buffer): ReceiverName | null {
  if (payload[1] !== RECEIVER) return null;
  const end = payload.indexOf(0, 2);
  if (end < 0 || payload.length < end + 13 || payload.toString('latin1', end + 1, end + 5) !== 'ELRS') return null;
  return { name: payload.toString('utf8', 2, end), version: `${payload[end + 10]}.${payload[end + 11]}.${payload[end + 12]}` };
}

/** Asks the receiver for its name and version. Changes nothing on it. */
export async function askReceiver(port: string, signal: AbortSignal, rounds = PINGS): Promise<ReceiverName | null> {
  const raw = await RawPort.open(port, RECEIVER_BAUD);
  const frames = new CrsfFrames();
  let found: ReceiverName | null = null;
  let bytes = 0;
  const stop = raw.onData((d) => { bytes += d.length; for (const f of frames.take(d)) if (f.type === DEVICE_INFO) found ??= deviceInfo(f.payload); });
  try {
    for (let i = 0; i < rounds && !found; i++) {
      if (signal.aborted) throw new ElrsError('cancelled');
      await raw.write(frame(i % 2 ? RECEIVER : CONTROLLER, PING, [RECEIVER, CONTROLLER]));
      for (let t = 0; t < 10 && !found; t++) await new Promise((r) => setTimeout(r, 50));
    }
    if (!found) console.info('[elrs] no name from the receiver, bytes heard:', bytes); // i18n-exempt
    return found;
  } finally {
    stop();
    await raw.close();
  }
}

/** In MAVLink mode a receiver reports its radio link 100 times a second, and up to 4.1 ignores the command that starts its update mode. */
export async function inMavlinkMode(port: string): Promise<boolean> {
  const raw = await RawPort.open(port, MAVLINK_BAUD);
  let seen = Buffer.alloc(0);
  const stop = raw.onData((d) => { seen = Buffer.concat([seen, d]); });
  try {
    await new Promise((r) => setTimeout(r, 1000));
    let reports = 0;
    for (let at = seen.indexOf(0xfd); at >= 0 && at + 10 <= seen.length; at = seen.indexOf(0xfd, at + 1)) {
      if (seen[at + 6] === TELEMETRY_RADIO && seen.readUIntLE(at + 7, 3) === RADIO_STATUS) reports++;
    }
    return reports >= 10;
  } finally {
    stop();
    await raw.close();
  }
}

/** Sends the receiver into update mode and gives the name of the firmware it runs. Nothing is written by that; its next power-up is a normal one. */
export async function startLoader(port: string, signal: AbortSignal): Promise<string> {
  const raw = await RawPort.open(port, RECEIVER_BAUD);
  const frames = new CrsfFrames();
  let text = '';
  let linked = false;
  const stop = raw.onData((d) => {
    text = (text + d.toString('latin1')).slice(-4000);
    if (frames.take(d).some((f) => f.type === CHANNELS)) linked = true;
  });
  try {
    for (let i = 0; i < 3; i++) {
      if (signal.aborted) throw new ElrsError('cancelled');
      await new Promise((r) => setTimeout(r, 300));
      // With a radio on it the receiver ignores the command.
      if (linked) throw new ElrsError('radioOn');
      await raw.write(frame(RECEIVER, COMMAND, ['b'.charCodeAt(0), 'l'.charCodeAt(0)]));
      for (let t = 0; t < 20; t++) {
        await new Promise((r) => setTimeout(r, 50));
        const name = /([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*_RX(?:_via_\w+)?)[\r\n]/i.exec(text)?.[1];
        if (name) return name;
      }
    }
    throw new ElrsError('noConnect');
  } finally {
    stop();
    await raw.close();
  }
}

const SYNC = 0x08;
const BEGIN = 0x10;
const DATA = 0x11;
const END = 0x12;
const MD5 = 0x13;
/** Small, so that the flight controller in between never has to hold much. */
const BLOCK = 0x800;
const APP_AT = 0x10000;
const words = (...w: number[]) => { const b = Buffer.alloc(w.length * 4); w.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };

/**
 * Writes an ESP32 receiver in its update mode. There the running ELRS itself takes the firmware, at the rate its port has
 * now, and puts it beside the old one. It only changes over at the end, so a broken-off write leaves the old one running.
 */
export async function writeEsp32(port: string, image: Buffer, onPercent: (percent: number) => void): Promise<void> {
  const raw = await RawPort.open(port, RECEIVER_BAUD);
  let part: number[] | null = null;
  let escaped = false;
  const answers: Buffer[] = [];
  const stop = raw.onData((d) => {
    for (const b of d) {
      if (b === 0xc0) { if (part?.length) { answers.push(Buffer.from(part)); part = null; } else part = []; escaped = false; }
      else if (part) { if (escaped) { part.push(b === 0xdc ? 0xc0 : 0xdb); escaped = false; } else if (b === 0xdb) escaped = true; else part.push(b); }
    }
  });
  const command = async (op: number, data: Buffer, ms: number, sum = 0): Promise<Buffer> => {
    answers.length = 0;
    const head = Buffer.alloc(8);
    head[1] = op;
    head.writeUInt16LE(data.length, 2);
    head.writeUInt32LE(sum, 4);
    await raw.write(slipPack(Buffer.concat([head, data])));
    for (const deadline = Date.now() + ms; Date.now() < deadline;) {
      const r = answers.shift();
      if (!r) { await new Promise((w) => setTimeout(w, 2)); continue; }
      if (r.length < 10 || r[0] !== 1 || r[1] !== op) continue;
      if (r[r.length - 2] !== 0) throw new ElrsError('writeFailed', `0x${r[r.length - 1]!.toString(16)}`);
      return r;
    }
    throw new ElrsError('writeFailed', '');
  };
  try {
    const hello = Buffer.from([0x07, 0x07, 0x12, 0x20, ...new Array<number>(32).fill(0x55)]);
    for (let i = 0; ; i++) {
      try { await command(SYNC, hello, 500); break; } catch { if (i >= 9) throw new ElrsError('noConnect'); }
    }
    await new Promise((r) => setTimeout(r, 200));
    const packed = deflateSync(image, { level: 9 });
    const blocks = Math.ceil(packed.length / BLOCK);
    await command(BEGIN, words(image.length, blocks, BLOCK, APP_AT), 15_000);
    for (let i = 0; i < blocks; i++) {
      const piece = packed.subarray(i * BLOCK, (i + 1) * BLOCK);
      // A piece is never sent twice: the receiver unpacks as it comes, so a lost one ends the write.
      await command(DATA, Buffer.concat([words(piece.length, i, 0, 0), piece]), 10_000, piece.reduce((a, b) => a ^ b, 0xef));
      onPercent(Math.floor(((i + 1) / blocks) * 100));
    }
    const sum = await command(MD5, words(APP_AT, image.length, 0, 0), 10_000);
    // Not finished then: the receiver keeps its old firmware.
    if (sum.length !== 26 || !sum.subarray(8, 24).equals(createHash('md5').update(image).digest())) throw new ElrsError('writeFailed', 'MD5');
    // Takes the new one over and restarts.
    try { await command(END, words(0), 15_000); } catch (err) {
      // Its restart may swallow the answer; whoever called asks it for its version afterwards.
      if (!(err instanceof ElrsError) || err.detail) throw err;
    }
  } finally {
    stop();
    await raw.close();
  }
}
