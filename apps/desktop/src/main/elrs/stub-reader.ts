import { createHash } from 'crypto';
import { SerialPort } from 'serialport';
import { closePort, trackPort } from '../firmware/board-port.js';
import { ElrsError } from './catalog.js';

/**
 * Reads flash from a chip whose esptool loader ("stub") is already running, in small confirmed pieces. esptool itself
 * lets the chip send 256 KB without a pause; an EdgeTX radio in between has room for 512 bytes and drops the rest.
 */

const END = 0xc0;
const ESC = 0xdb;
const FLASH_BEGIN = 0x02;
const FLASH_END = 0x04;
const SPI_SET_PARAMS = 0x0b;
const FLASH_MD5 = 0x13;
const READ_FLASH = 0xd2;
const PIECES = [512, 512, 256, 256, 128, 128, 64, 64];
const ANSWER_MS = 700;
const QUIET_MS = 40;
const FLASH_SIZE = 0x400000;

const words = (...w: number[]) => { const b = Buffer.alloc(w.length * 4); w.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function slipPack(data: Buffer): Buffer {
  const out = [END];
  for (const b of data) { if (b === END) out.push(ESC, 0xdc); else if (b === ESC) out.push(ESC, 0xdd); else out.push(b); }
  out.push(END);
  return Buffer.from(out);
}

export interface Wire { write(data: Buffer): Promise<void>; onData(take: (data: Buffer) => void): void }

export class StubReader {
  private frames: Buffer[] = [];
  private part: number[] | null = null;
  private escaped = false;
  private wake: (() => void) | null = null;
  private lastByte = 0;

  constructor(private readonly wire: Wire, private readonly signal: AbortSignal) {
    wire.onData((data) => this.take(data));
  }

  private take(data: Buffer): void {
    this.lastByte = Date.now();
    for (const b of data) {
      if (b === END) {
        // Two in a row are the end of one packet and the start of the next.
        if (this.part?.length) { this.frames.push(Buffer.from(this.part)); this.part = null; } else this.part = [];
        this.escaped = false;
      } else if (this.part) {
        if (this.escaped) { this.part.push(b === 0xdc ? END : b === 0xdd ? ESC : b); this.escaped = false; }
        else if (b === ESC) this.escaped = true;
        else this.part.push(b);
      }
    }
    this.wake?.();
  }

  private async frame(ms = ANSWER_MS): Promise<Buffer | null> {
    const deadline = Date.now() + ms;
    for (;;) {
      const next = this.frames.shift();
      if (next) return next;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => { const t = setTimeout(resolve, left); this.wake = () => { clearTimeout(t); resolve(); }; });
      this.wake = null;
    }
  }

  private async command(op: number, data: Buffer): Promise<boolean> {
    const head = Buffer.alloc(8);
    head[1] = op;
    head.writeUInt16LE(data.length, 2);
    await this.wire.write(slipPack(Buffer.concat([head, data])));
    for (let i = 0; i < 4; i++) {
      const r = await this.frame();
      if (!r) return false;
      if (r.length === 10 && r[0] === 1 && r[1] === op) return r[8] === 0;
    }
    return false;
  }

  private setSize = () => this.command(SPI_SET_PARAMS, words(0, FLASH_SIZE, 0x10000, 0x1000, 0x100, 0xffff));

  /** Back in step after lost bytes: the chip may still wait for a confirmation, or be in the middle of a packet. */
  private async settle(): Promise<void> {
    for (let attempt = 0; attempt < 12; attempt++) {
      if (this.signal.aborted) throw new ElrsError('cancelled');
      if (attempt % 2) await this.wire.write(Buffer.from([END]));
      // Ends a running read, and is no command when none is running.
      await this.wire.write(slipPack(words(0xffffffff)));
      const deadline = Date.now() + ANSWER_MS;
      this.lastByte = Date.now();
      do await wait(10); while (Date.now() - this.lastByte < QUIET_MS && Date.now() < deadline);
      this.frames = [];
      this.part = null;
      this.escaped = false;
      if (await this.setSize()) return;
    }
    throw new ElrsError('readFailed');
  }

  private async piece(at: number, size: number): Promise<Buffer | null> {
    if (!(await this.command(READ_FLASH, words(at, size, size, 1)))) return null;
    const data = await this.frame();
    if (!data || data.length !== size) return null;
    await this.wire.write(slipPack(words(size)));
    const sum = await this.frame();
    return sum && sum.equals(createHash('md5').update(data).digest()) ? data : null;
  }

  async start(): Promise<void> {
    if (!(await this.setSize())) await this.settle();
  }

  /** The chip's own checksum over a whole area. */
  private async matches(at: number, data: Buffer): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const head = Buffer.from([0, FLASH_MD5, 16, 0, 0, 0, 0, 0]);
      await this.wire.write(slipPack(Buffer.concat([head, words(at, data.length, 0, 0)])));
      const r = await this.frame(3000);
      if (r && r.length === 26 && r[1] === FLASH_MD5 && r[24] === 0) return r.subarray(8, 24).equals(createHash('md5').update(data).digest());
      await this.settle();
    }
    return false;
  }

  async read(at: number, size: number, onBytes: (count: number) => void = () => undefined): Promise<Buffer> {
    const from = at & ~3;
    const to = (at + size + 3) & ~3;
    const out: Buffer[] = [];
    for (let pos = from, attempt = 0; pos < to;) {
      if (this.signal.aborted) throw new ElrsError('cancelled');
      const piece = Math.min(PIECES[attempt]!, to - pos);
      const data = await this.piece(pos, piece);
      if (data) { out.push(data); pos += piece; attempt = 0; onBytes(piece); continue; }
      await this.settle();
      // Another length on the next try: some USB drivers hold back a packet that exactly fills their buffer.
      if (++attempt >= PIECES.length) throw new ElrsError('readFailed');
    }
    const all = Buffer.concat(out);
    if (!(await this.matches(from, all))) throw new ElrsError('readFailed');
    return all.subarray(at - from, at - from + size);
  }

  /** Back into the chip's own loader, where esptool expects it for the write. Nothing is erased: the size is 0. */
  async leave(): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await this.command(FLASH_BEGIN, words(0, 0, 0x4000, 0)) && await this.command(FLASH_END, words(0))) break;
      await this.settle();
    }
    await wait(100);
  }
}

export async function withStubReader<T>(path: string, baudRate: number, signal: AbortSignal, work: (reader: StubReader) => Promise<T>): Promise<T> {
  const port = trackPort(new SerialPort({ path, baudRate, autoOpen: false }));
  port.on('error', () => { /* the waiting read runs into its time limit */ });
  await new Promise<void>((resolve, reject) => port.open((err) => (err ? reject(new ElrsError('portBusy', err.message)) : resolve())));
  try {
    const reader = new StubReader({
      write: (data) => new Promise((resolve, reject) => port.write(data, (err) => (err ? reject(new ElrsError('noDevice')) : resolve()))),
      onData: (take) => port.on('data', take),
    }, signal);
    await reader.start();
    try { return await work(reader); } finally { await reader.leave().catch(() => undefined); }
  } finally { await closePort(port); }
}
