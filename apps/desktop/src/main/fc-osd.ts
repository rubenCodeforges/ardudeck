import { SerialTransport, TcpTransport, type Transport } from '@ardudeck/comms';
import { MSPParser, buildMspV1Request, type MSPPacket } from '@ardudeck/msp-ts';
import type { FcOsdFrame, FcOsdLink, FcOsdStatus, FcOsdSymbols } from '../shared/fc-osd-types.js';

const MSP_FC_VARIANT = 2;
const MSP_DISPLAYPORT = 182;
const MSP_OSD_CANVAS = 189;
const DP = { CLEAR: 2, WRITE: 3, DRAW: 4, OPTIONS: 5 } as const;
const ATTR_BLINK = 1 << 6;

/** INAV draws only while something asks it at least once a second; the answers also tell what it is and how big its canvas is. */
const ASK_MS = 250;
const SILENT_MS = 3000;
const RETRY_MS = 3000;
const FRAME_MS = 33;
const BLANK = 0x20;
const MAX_COLS = 60;
const MAX_ROWS = 22;

type Size = readonly [cols: number, rows: number];
const SIZES: readonly Size[] = [[30, 16], [50, 18], [53, 20], [60, 22]];
/** The size byte of the options message means something else in each firmware. */
const ARDUPILOT_SIZES: readonly Size[] = [[30, 16], [50, 18], [60, 22], [53, 20]];
const INAV_SIZES: readonly Size[] = [[30, 16], [50, 18], [30, 16], [60, 22], [53, 20]];

/** The character grid as the flight controller draws it. */
export class FcOsdScreen {
  private readonly cells = new Uint16Array(MAX_COLS * MAX_ROWS).fill(BLANK);
  private variant = '';
  private sizeByte: number | null = null;
  private told: Size | null = null;
  private right = 0;
  private bottom = 0;

  /** Takes one message; true when a finished picture is there. */
  accept(p: Pick<MSPPacket, 'command' | 'payload'>): boolean {
    const b = p.payload;
    if (p.command === MSP_FC_VARIANT && b.length >= 4) {
      this.variant = String.fromCharCode(...b.subarray(0, 4));
      return false;
    }
    if (p.command === MSP_OSD_CANVAS && b.length >= 2 && b[0]! > 0 && b[0]! <= MAX_COLS && b[1]! > 0 && b[1]! <= MAX_ROWS) {
      this.told = [b[0]!, b[1]!];
      return false;
    }
    if (p.command !== MSP_DISPLAYPORT || b.length === 0) return false;
    switch (b[0]) {
      case DP.CLEAR:
        this.cells.fill(BLANK);
        return false;
      case DP.OPTIONS:
        if (b.length >= 3) this.sizeByte = b[2]!;
        return false;
      case DP.WRITE: {
        if (b.length < 5) return false;
        const row = b[1]!;
        const col = b[2]!;
        const attr = ((b[3]! & 3) << 8) | (b[3]! & ATTR_BLINK ? 0x8000 : 0);
        if (row >= MAX_ROWS) return false;
        for (let i = 4; i < b.length && col + i - 4 < MAX_COLS; i++) {
          this.cells[row * MAX_COLS + col + i - 4] = b[i]! | attr;
          this.right = Math.max(this.right, col + i - 3);
        }
        this.bottom = Math.max(this.bottom, row + 1);
        return false;
      }
      case DP.DRAW:
        return true;
      default:
        return false;
    }
  }

  private size(): Size {
    const byByte = this.sizeByte === null ? undefined : (this.variant === 'INAV' ? INAV_SIZES : ARDUPILOT_SIZES)[this.sizeByte];
    const known = this.told ?? byByte ?? SIZES[0]!;
    if (this.right <= known[0] && this.bottom <= known[1]) return known;
    return SIZES.find(([c, r]) => this.right <= c && this.bottom <= r) ?? SIZES[SIZES.length - 1]!;
  }

  frame(): FcOsdFrame {
    const [cols, rows] = this.size();
    const cells = new Uint16Array(cols * rows);
    for (let r = 0; r < rows; r++) cells.set(this.cells.subarray(r * MAX_COLS, r * MAX_COLS + cols), r * cols);
    const symbols: FcOsdSymbols = this.variant === 'INAV' ? 'inav' : this.variant === 'BTFL' ? 'betaflight' : 'ardupilot';
    return { cols, rows, symbols, cells };
  }
}

/** Keeps one link to the flight controller's OSD output open and hands on every picture it draws. */
export class FcOsdReceiver {
  private link: FcOsdLink | null = null;
  private transport: Transport | null = null;
  private timer: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private pending: NodeJS.Timeout | null = null;
  private lastDrawAt = 0;
  private lastSentAt = 0;
  private current: FcOsdStatus = { state: 'off' };
  /** Counts the links opened, so that a late answer of an old one is ignored. */
  private run = 0;

  constructor(private readonly onFrame: (f: FcOsdFrame) => void, private readonly onStatus: (s: FcOsdStatus) => void) {}

  status(): FcOsdStatus { return this.current; }

  async start(link: FcOsdLink): Promise<FcOsdStatus> {
    await this.stop();
    this.link = link;
    await this.open();
    return this.current;
  }

  async stop(): Promise<void> {
    this.link = null;
    await this.close();
    this.set({ state: 'off' });
  }

  private set(next: FcOsdStatus): void {
    if (next.state === this.current.state && next.error === this.current.error) return;
    this.current = next;
    this.onStatus(next);
  }

  private async close(): Promise<void> {
    this.run++;
    for (const timer of [this.timer, this.retry, this.pending]) if (timer) clearTimeout(timer);
    this.timer = this.retry = this.pending = null;
    const old = this.transport;
    this.transport = null;
    if (old) await old.close().catch(() => { /* already gone */ });
  }

  private async open(): Promise<void> {
    const link = this.link;
    if (!link) return;
    const run = ++this.run;
    const transport: Transport = link.kind === 'serial'
      ? new SerialTransport(link.port, { baudRate: link.baud })
      : new TcpTransport({ host: link.host, port: link.tcpPort });
    this.transport = transport;
    const lost = (error?: string): void => {
      if (run !== this.run) return;
      void this.close();
      if (!this.link) return;
      this.set({ state: 'lost', error });
      this.retry = setTimeout(() => void this.open(), RETRY_MS);
    };
    const parser = new MSPParser();
    const screen = new FcOsdScreen();
    let queue: Promise<void> = Promise.resolve();
    transport.on('data', (data: Uint8Array) => {
      queue = queue.then(async () => {
        for await (const packet of parser.parse(data)) {
          if (run === this.run && screen.accept(packet)) this.drawn(screen);
        }
      }).catch(() => { /* a broken packet; the next one starts afresh */ });
    });
    transport.on('error', (e: Error) => lost(e.message));
    transport.on('close', () => lost());
    try {
      await transport.open();
    } catch (e) {
      lost(e instanceof Error ? e.message : String(e));
      return;
    }
    if (run !== this.run) {
      await transport.close().catch(() => { /* already gone */ });
      return;
    }
    this.lastDrawAt = 0;
    this.set({ state: 'waiting' });
    let n = 0;
    this.timer = setInterval(() => {
      transport.write(buildMspV1Request(n++ % 2 ? MSP_OSD_CANVAS : MSP_FC_VARIANT)).catch(() => { /* 'close' follows */ });
      if (this.current.state === 'live' && Date.now() - this.lastDrawAt > SILENT_MS) this.set({ state: 'silent' });
    }, ASK_MS);
  }

  private drawn(screen: FcOsdScreen): void {
    this.lastDrawAt = Date.now();
    this.set({ state: 'live' });
    if (this.pending) return;
    this.pending = setTimeout(() => {
      this.pending = null;
      this.lastSentAt = Date.now();
      this.onFrame(screen.frame());
    }, Math.max(0, FRAME_MS - (Date.now() - this.lastSentAt)));
  }
}
