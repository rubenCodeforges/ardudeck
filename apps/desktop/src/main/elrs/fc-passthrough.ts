/**
 * Reaching the ELRS receiver on an ArduPilot flight controller through the controller's USB.
 *
 * ArduPilot joins two of its ports with SERIAL_PASS2 and lets the receiver's port follow the baud rate of the USB side.
 * Before 4.8 its RC input keeps changing parity and inversion of that port while it finds no receiver on it, so there
 * the port leaves the RC input for the time of the work. Everything changed is noted on disk first and put back at the end.
 */

import { app } from 'electron';
import { readFile, rm, writeFile } from 'fs/promises';
import path from 'path';
import { SerialPort } from 'serialport';
import {
  AUTOPILOT_VERSION_ID, COMMAND_LONG_CRC_EXTRA, COMMAND_LONG_ID, HEARTBEAT_ID, MAVLinkParser,
  PARAM_REQUEST_READ_CRC_EXTRA, PARAM_REQUEST_READ_ID, PARAM_SET_CRC_EXTRA, PARAM_SET_ID, PARAM_VALUE_ID,
  deserializeAutopilotVersion, deserializeHeartbeat, deserializeParamValue, getAllMessageInfos, serializeCommandLong, serializeParamRequestRead, serializeParamSet, serializeV2,
  type MAVLinkPacket,
} from '@ardudeck/mavlink-ts';
import { closePort, trackPort } from '../firmware/board-port.js';
import { ElrsError } from './catalog.js';

/** What ELRS receivers talk at on their wires. On USB the number only tells ArduPilot which rate the receiver's port gets. */
export const RECEIVER_BAUD = 420000;
const RCIN = 23;
/** A port for scripts: opened, and left alone by everything else. */
const UNUSED = 28;
/** Where a receiver can be that was never set up: no protocol, or MAVLink. */
const MAYBE = [-1, 2, 1];
const ARDUPILOT = 3;
const ARMED = 0x80;
const REBOOT = 246;
const REQUEST_MESSAGE = 512;
const FTP_ID = 110;
const FTP_CRC_EXTRA = 84;
const FTP_SIZE = 254;
const FTP_ACK = 128;
const FTP = { end: 1, open: 4, read: 5 } as const;
const MAVLINK_PROTOCOLS = [1, 2];
/** Seconds without a byte from this side after which the controller speaks MAVLink again. The longer one outlasts a start of esptool. */
export const QUIET = { ask: 5, write: 30 } as const;
const RC_LEAVES_IT_ALONE = [4, 8] as const;

/** macOS has two names for one port. */
const samePort = (a: string, b: string) => a.replace('/dev/cu.', '/dev/tty.') === b.replace('/dev/cu.', '/dev/tty.');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Change { id: string; was: number; type: number }
interface Open { port: string; changes: Change[] }
const noteFile = () => path.join(app.getPath('userData'), 'elrs-fc-restore.json');

/** Settings of a flight controller that could not be put back yet, for instance because its cable was pulled. */
export async function unrestored(): Promise<Open | null> {
  try {
    const v = JSON.parse(await readFile(noteFile(), 'utf8')) as Open;
    return Array.isArray(v.changes) && v.changes.length ? v : null;
  } catch { return null; }
}

export class RawPort {
  private takers = new Set<(data: Buffer) => void>();
  private constructor(private readonly port: SerialPort) {
    port.on('data', (d: Buffer) => this.takers.forEach((t) => t(d)));
    port.on('error', () => { /* the waiting read runs into its time limit */ });
  }
  static async open(path_: string, baudRate: number): Promise<RawPort> {
    const port = trackPort(new SerialPort({ path: path_, baudRate, autoOpen: false }));
    await new Promise<void>((resolve, reject) => port.open((err) => (err ? reject(new ElrsError('portBusy', err.message)) : resolve())));
    return new RawPort(port);
  }
  onData(take: (data: Buffer) => void): () => void { this.takers.add(take); return () => { this.takers.delete(take); }; }
  write(data: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => this.port.write(Buffer.from(data), (err) => (err ? reject(new ElrsError('noDevice')) : resolve())));
  }
  close(): Promise<void> { return closePort(this.port); }
}

/** MAVLink over the controller's USB, only as much as the settings need. */
class Controller {
  private parser = new MAVLinkParser();
  private listeners = new Set<(p: MAVLinkPacket) => void>();
  private queue: Promise<void> = Promise.resolve();
  private stop: () => void;
  sysid = 1;
  compid = 1;

  constructor(readonly raw: RawPort) {
    this.parser.registerMessages(getAllMessageInfos());
    this.stop = raw.onData((d) => {
      this.queue = this.queue.then(async () => {
        for await (const p of this.parser.parse(d)) if (p.crcValidated) this.listeners.forEach((l) => l(p));
      }).catch(() => undefined);
    });
  }
  detach(): void { this.stop(); this.listeners.clear(); }

  private until<T>(ms: number, pick: (p: MAVLinkPacket) => T | undefined): Promise<T | null> {
    return new Promise((resolve) => {
      const end = (v: T | null) => { clearTimeout(timer); this.listeners.delete(look); resolve(v); };
      const look = (p: MAVLinkPacket) => { const v = pick(p); if (v !== undefined) end(v); };
      const timer = setTimeout(() => end(null), ms);
      this.listeners.add(look);
    });
  }
  private send(id: number, payload: Uint8Array, crc: number): Promise<void> { return this.raw.write(serializeV2(id, payload, crc, { sysid: 255, compid: 190 })); }

  async heartbeat(ms: number): Promise<{ autopilot: number; armed: boolean } | null> {
    return this.until(ms, (p) => {
      if (p.msgid !== HEARTBEAT_ID || p.compid !== 1) return undefined;
      const h = deserializeHeartbeat(p.payload);
      this.sysid = p.sysid;
      this.compid = p.compid;
      return { autopilot: h.autopilot, armed: (h.baseMode & ARMED) !== 0 };
    });
  }

  private value(id: string, ms: number) {
    return this.until(ms, (p) => {
      if (p.msgid !== PARAM_VALUE_ID || p.sysid !== this.sysid) return undefined;
      const v = deserializeParamValue(p.payload);
      return v.paramId.replace(/\0.*$/, '') === id ? { value: v.paramValue, type: v.paramType } : undefined;
    });
  }

  async read(id: string, attempts = 3): Promise<{ value: number; type: number } | null> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const answer = this.value(id, 700);
      await this.send(PARAM_REQUEST_READ_ID, serializeParamRequestRead({ targetSystem: this.sysid, targetComponent: this.compid, paramId: id, paramIndex: -1 }), PARAM_REQUEST_READ_CRC_EXTRA);
      const got = await answer;
      if (got) return got;
    }
    return null;
  }

  async set(id: string, value: number, type: number): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const answer = this.value(id, 1000);
      await this.send(PARAM_SET_ID, serializeParamSet({ targetSystem: this.sysid, targetComponent: this.compid, paramId: id, paramValue: value, paramType: type }), PARAM_SET_CRC_EXTRA);
      // A value it already has is taken without an answer.
      if (((await answer) ?? (await this.read(id)))?.value === value) return;
    }
    throw new ElrsError('fcSettings', id);
  }

  private command(command: number, param1: number): Promise<void> {
    return this.send(COMMAND_LONG_ID, serializeCommandLong({
      targetSystem: this.sysid, targetComponent: this.compid, command, confirmation: 0, param1, param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
    }), COMMAND_LONG_CRC_EXTRA);
  }

  async version(): Promise<[number, number] | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = this.until(1000, (p) => (p.msgid === AUTOPILOT_VERSION_ID && p.sysid === this.sysid ? deserializeAutopilotVersion(p.payload).flightSwVersion : undefined));
      await this.command(REQUEST_MESSAGE, AUTOPILOT_VERSION_ID);
      const v = await answer;
      if (v !== null) return [(v >>> 24) & 0xff, (v >>> 16) & 0xff];
    }
    return null;
  }

  private ftpSeq = 1;
  private async ftp(op: number, session: number, offset: number, size: number, data: Buffer = Buffer.alloc(0)): Promise<Buffer | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const payload = Buffer.alloc(FTP_SIZE);
      payload[1] = this.sysid;
      payload[2] = this.compid;
      const f = payload.subarray(3);
      f.writeUInt16LE(this.ftpSeq, 0);
      f[2] = session;
      f[3] = op;
      f[4] = size;
      f.writeUInt32LE(offset, 8);
      data.copy(f, 12);
      const answer = this.until(800, (p) => {
        if (p.msgid !== FTP_ID || p.sysid !== this.sysid) return undefined;
        // MAVLink 2 leaves zeros at the end out.
        const full = Buffer.alloc(FTP_SIZE);
        Buffer.from(p.payload).copy(full);
        return full[8] === op ? full.subarray(3) : undefined;
      });
      await this.send(FTP_ID, payload, FTP_CRC_EXTRA);
      const got = await answer;
      if (got) { this.ftpSeq = (got.readUInt16LE(0) + 1) & 0xffff; return got; }
    }
    return null;
  }

  /** Bytes each serial port has received since the last look, from ArduPilot's own counters. Null where it has none. */
  private async received(): Promise<Map<number, number> | null> {
    const name = Buffer.from('@SYS/uarts.txt');
    const file = await this.ftp(FTP.open, 0, 0, name.length, name);
    if (!file || file[3] !== FTP_ACK) return null;
    let text = '';
    for (;;) {
      const part = await this.ftp(FTP.read, file[2]!, text.length, 200);
      if (!part || part[3] !== FTP_ACK || !part[4]) break;
      text += part.toString('latin1', 12, 12 + part[4]!);
    }
    await this.ftp(FTP.end, file[2]!, 0, 0);
    return new Map([...text.matchAll(/^SERIAL(\d+) .*?\bRX\*? *= *(\d+)/gm)].map((m) => [Number(m[1]), Number(m[2])]));
  }
  async receiving(): Promise<Map<number, number>> {
    if (!(await this.received())) return new Map();
    await wait(700);
    return (await this.received()) ?? new Map();
  }
  reboot(): Promise<void> { return this.command(REBOOT, 1); }
}

/** Opens the port and waits for ArduPilot; the port may be away for a while after a restart. */
async function meet(port: string, ms: number): Promise<Controller> {
  const deadline = Date.now() + ms;
  let problem: unknown = null;
  for (;;) {
    let raw: RawPort | null = null;
    try { raw = await RawPort.open(port, RECEIVER_BAUD); } catch (err) {
      if (!problem) console.info('[elrs] cannot open', port, err instanceof ElrsError ? err.detail : err); // i18n-exempt
      problem = err;
    }
    if (raw) {
      const fc = new Controller(raw);
      const beat = await fc.heartbeat(Math.max(1500, Math.min(6000, deadline - Date.now())));
      if (beat) {
        const refuse = beat.armed ? 'fcArmed' : beat.autopilot !== ARDUPILOT ? 'fcOther' : null;
        if (!refuse) return fc;
        fc.detach();
        await raw.close();
        throw new ElrsError(refuse);
      }
      fc.detach();
      await raw.close();
      problem = null;
    }
    if (Date.now() >= deadline) throw problem instanceof ElrsError ? problem : new ElrsError('fcSilent');
    await wait(500);
  }
}

async function restart(fc: Controller, port: string): Promise<Controller> {
  await fc.reboot();
  await wait(300);
  fc.detach();
  await fc.raw.close();
  // It must be gone before the first heartbeat counts.
  await wait(2500);
  return meet(port, 40_000);
}

/** Puts every noted setting back and reads it again. */
async function putBack(fc: Controller, port: string, open: Open, again = false): Promise<void> {
  let now = fc;
  try {
    for (const c of open.changes) await now.set(c.id, c.was, c.type);
    if (again || open.changes.some((c) => c.id.endsWith('_PROTOCOL'))) now = await restart(now, port);
    for (const c of open.changes) if ((await now.read(c.id))?.value !== c.was) throw new ElrsError('fcSettings', c.id);
    await rm(noteFile(), { force: true });
  } finally {
    now.detach();
    await now.raw.close();
  }
}

/** For settings left over from a broken-off update. */
export async function restoreNow(port: string): Promise<void> {
  const open = await unrestored();
  if (!open) return;
  const at = (await usbPorts(port)).second ?? port;
  await putBack(await meet(at, 8000), at, open);
}

/**
 * Many controllers show two ports on one cable. The first is serial port 0, which can lead to the receiver; over the second
 * one the controller itself stays within reach meanwhile.
 */
async function usbPorts(port: string): Promise<{ first: string; second: string | null }> {
  const all = await SerialPort.list().catch(() => []);
  const chosen = all.find((p) => samePort(p.path, port));
  if (!chosen?.serialNumber) return { first: port, second: null };
  const mine = all.filter((p) => p.serialNumber === chosen.serialNumber && p.vendorId === chosen.vendorId)
    .sort((a, b) => (a.pnpId ?? a.path).localeCompare(b.pnpId ?? b.path, 'en', { numeric: true }));
  return { first: mine[0]!.path, second: mine[1]?.path ?? null };
}

/** The MAVLink port something is talking on, when no port is set up for a receiver. Only looks, changes nothing. */
export async function talkingMavlinkPort(port: string, only?: number): Promise<number | null> {
  const usb = await usbPorts(port);
  const fc = await meet(usb.first, 8000);
  try {
    const heard = await fc.receiving();
    let found: number | null = null;
    for (let i = 1; i <= 9; i++) {
      const p = await fc.read(`SERIAL${i}_PROTOCOL`, 2);
      if (p?.value === RCIN) return null;
      if (p && MAVLINK_PROTOCOLS.includes(p.value) && (heard.get(i) ?? 0) > 0 && (!only || i === only) && (found === null || heard.get(i)! > heard.get(found)!)) found = i;
    }
    return found;
  } finally {
    fc.detach();
    await fc.raw.close();
  }
}

export interface Passed<T> { value: T; restored: boolean; at: number }
export interface Session { port: string; quiet: number; signal: AbortSignal; only?: number; onReady?: () => void }

/**
 * Runs `work` while the first USB port leads to a receiver's port, for each port in question until `work` gives something.
 * That USB port is free meanwhile: `work` opens it itself, and never leaves it quiet for longer than `quiet` seconds.
 */
export async function throughController<T>({ port, quiet, signal, only, onReady }: Session, work: (port: string) => Promise<T | null>): Promise<Passed<T>> {
  await restoreNow(port);
  const usb = await usbPorts(port);
  let fc: Controller;
  let aside = false;
  if (usb.second) {
    // The second port may be set to something else than MAVLink.
    const second = await meet(usb.second, 3000).catch((err) => { if (err instanceof ElrsError && err.code !== 'fcSilent' && err.code !== 'portBusy') throw err; return null; });
    aside = second !== null;
    fc = second ?? (await meet(usb.first, 8000));
  } else fc = await meet(usb.first, 8000);
  const control = aside ? usb.second! : usb.first;
  console.info('[elrs] controller answers on', control, 'receiver side', usb.first); // i18n-exempt
  const open: Open = { port, changes: [] };
  let deaf = false;
  let at = 0;
  const change = async (id: string, value: number, back?: number) => {
    const is = await fc.read(id);
    if (!is) throw new ElrsError('fcSettings', id);
    if (is.value === value) return;
    if (!open.changes.some((c) => c.id === id)) open.changes.push({ id, was: back ?? is.value, type: is.type });
    await writeFile(noteFile(), JSON.stringify(open));
    await fc.set(id, value, is.type);
  };
  let value: T | null = null;
  try {
    const ports: { at: number; protocol: number }[] = [];
    for (let i = 1; i <= 9; i++) { const p = await fc.read(`SERIAL${i}_PROTOCOL`, 2); if (p) ports.push({ at: i, protocol: p.value }); }
    const maybe = MAYBE.flatMap((m) => ports.filter((p) => p.protocol === m));
    const set = ports.filter((p) => p.protocol === RCIN && (!only || p.at === only));
    // Nobody told the controller about the receiver: look on the free ports and those with MAVLink, never where a GPS or an ESC is.
    // Without a second USB port only one can be asked at a time.
    const look = set.length ? set : only ? ports.filter((p) => p.at === only) : aside ? maybe : [];
    if (!look.length) throw new ElrsError('fcNoReceiver', maybe.map((p) => p.at).join(','));
    const version = await fc.version();
    const leftAlone = !!version && (version[0] > RC_LEAVES_IT_ALONE[0] || (version[0] === RC_LEAVES_IT_ALONE[0] && version[1] >= RC_LEAVES_IT_ALONE[1]));
    if (set.length && !leftAlone) {
      for (const p of set) await change(`SERIAL${p.at}_PROTOCOL`, UNUSED);
      fc = await restart(fc, control);
    }
    await change('SERIAL_PASS1', 0);
    await change('SERIAL_PASSTIMO', quiet);
    for (const p of look) {
      if (signal.aborted) throw new ElrsError('cancelled');
      await change('SERIAL_PASS2', p.at, -1);
      deaf = true;
      if (!aside) { fc.detach(); await fc.raw.close(); }
      await wait(1500);
      onReady?.();
      at = p.at;
      value = await work(usb.first);
      console.info('[elrs] receiver port', p.at, 'protocol', p.protocol, value === null ? 'no answer' : 'answered'); // i18n-exempt
      if (value !== null || !aside) break;
      if (p === look[look.length - 1]) break;
      await fc.set('SERIAL_PASS2', -1, open.changes.find((c) => c.id === 'SERIAL_PASS2')!.type);
      // ArduPilot 4.7 passes nothing on for a second port until its next start (ardupilot#34935).
      fc = await restart(fc, control);
    }
    if (value === null) throw look.length === 1 ? new ElrsError('fcNoAnswer', String(at)) : new ElrsError('fcNotFound');
  } catch (err) {
    await finish().catch((e) => console.warn('[elrs] settings not put back', e)); // i18n-exempt
    throw err;
  }
  const restored = await finish().then(() => true, (e) => { console.warn('[elrs] settings not put back', e); return false; }); // i18n-exempt
  return { value, restored, at };

  async function finish(): Promise<void> {
    if (!aside && deaf) {
      // Silence on this side ends the connection to the receiver. ArduPilot 4.7 then hears nothing on this port until its next start (ardupilot#34935).
      fc = await meet(control, (quiet + 20) * 1000);
    }
    if (open.changes.length) return putBack(fc, control, open, deaf);
    fc.detach();
    await fc.raw.close();
  }
}
