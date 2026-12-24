/**
 * Passes one flight between ArduPilot SITL (UDP, `--model JSON`) and the Trainer in the browser
 * (WebSocket). SITL waits for an answer to every packet, 500 times a second, so this runs off the
 * main thread: a busy moment there would stop the drone in mid-air.
 *
 * Message layouts: PAGE_* and the text messages mirror `trainer-link` in the trainer.
 */
import { createSocket, type Socket } from 'node:dgram';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';
import { WebSocketServer, type WebSocket } from 'ws';

export interface TrainerLinkWorkerData {
  token: string;
  origins: string[];
  /** Development only: any port of this computer may open the link. */
  allowLocalPages: boolean;
  physicsPort: number;
}
export type TrainerLinkWorkerIn =
  | { t: 'bind' }
  | { t: 'sitl'; state: 'starting' | 'stopped'; reason?: string }
  | { t: 'mode'; name: string }
  | { t: 'close' };
export type TrainerLinkWorkerOut =
  | { t: 'listening'; port: number }
  | { t: 'ready'; map: string }
  | { t: 'bound' }
  | { t: 'flying' }
  | { t: 'paused'; on: boolean }
  | { t: 'restart' }
  | { t: 'page'; connected: boolean }
  | { t: 'failed'; reason: 'port-in-use' | 'version' | 'network'; detail?: string };

const PROTOCOL = 1;
const MAGIC_16 = 18458;
const MAGIC_32 = 29569;
const MOTOR_BYTES = 40;
const STATE_WORDS = 32;
const MAX_MESSAGE = 4096;

const data = workerData as TrainerLinkWorkerData;
const port = parentPort!;
const tell = (msg: TrainerLinkWorkerOut): void => port.postMessage(msg);

let page: WebSocket | null = null;
let greeted = false;
let udp: Socket | null = null;
let sitl: { port: number; address: string } | null = null;
let sitlState: { state: 'starting' | 'flying' | 'stopped'; reason?: string } | null = null;
/** The packet SITL is waiting on, kept so a page that comes back can answer it. */
let waiting: Buffer | null = null;
let frame = -1;
/** ArduPilot's flight mode by name, for the Trainer's goggles. */
let mode: string | null = null;

const toPage = (msg: unknown): void => {
  if (page?.readyState === 1) page.send(JSON.stringify(msg));
};

function sendMode(): void {
  if (mode && greeted && sitlState?.state === 'flying') toPage({ t: 'mode', name: mode });
}

function tokenOk(given: string | null): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(data.token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function originOk(origin: string | undefined): boolean {
  if (!origin) return false;
  if (data.origins.includes(origin)) return true;
  return data.allowLocalPages && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
}

/** One answer from the page as the JSON line ArduPilot reads. Null when it is not a usable answer. */
function toArduPilot(buf: Buffer): string | null {
  if (buf.length !== STATE_WORDS * 8) return null;
  const v = new Array<number>(STATE_WORDS);
  for (let i = 0; i < STATE_WORDS; i++) {
    const n = buf.readDoubleLE(i * 8);
    if (!Number.isFinite(n)) return null;
    v[i] = n;
  }
  if (v[0] !== frame) return null;
  const rc: Record<string, number> = {};
  for (let i = 0; i < 12; i++) rc[`rc_${i + 1}`] = Math.round(Math.min(2000, Math.max(1000, v[20 + i]!)));
  return `\n${JSON.stringify({
    timestamp: v[1],
    imu: { gyro: v.slice(2, 5), accel_body: v.slice(5, 8) },
    position: v.slice(8, 11),
    quaternion: v.slice(11, 15),
    velocity: v.slice(15, 18),
    battery: { voltage: v[18], current: v[19] },
    rc,
  })}\n`;
}

function fromSitl(msg: Buffer, from: { port: number; address: string }): void {
  if (msg.length < MOTOR_BYTES) return;
  const magic = msg.readUInt16LE(0);
  if (magic !== MAGIC_16 && magic !== MAGIC_32) return;
  sitl = { port: from.port, address: from.address };
  // The first 16 motors sit in the same place in both layouts.
  waiting = Buffer.from(msg.subarray(0, MOTOR_BYTES));
  waiting.writeUInt16LE(MAGIC_16, 0);
  frame = msg.readUInt32LE(4);
  if (page?.readyState === 1 && greeted) page.send(waiting);
}

function fromPage(raw: Buffer, binary: boolean): void {
  if (binary) {
    const line = waiting && toArduPilot(raw);
    if (!line || !sitl || !udp) return;
    waiting = null;
    udp.send(line, sitl.port, sitl.address);
    if (sitlState?.state === 'starting') {
      sitlState = { state: 'flying' };
      toPage({ t: 'sitl', ...sitlState });
      sendMode();
      tell({ t: 'flying' });
    }
    return;
  }
  let msg: { t?: unknown; v?: unknown; map?: unknown; on?: unknown };
  try {
    msg = JSON.parse(raw.toString('utf8')) as typeof msg;
  } catch {
    return;
  }
  if (msg.t === 'hello') {
    toPage({ t: 'hello', v: PROTOCOL, firmware: 'ardupilot', vehicle: 'copter', hz: 500 });
    if (msg.v !== PROTOCOL) return tell({ t: 'failed', reason: 'version' });
    greeted = true;
    return;
  }
  if (!greeted) return;
  if (msg.t === 'ready') {
    if (!sitlState || sitlState.state === 'stopped') tell({ t: 'ready', map: String(msg.map ?? '').slice(0, 60) });
    else {
      // The page came back after a reload: the flight goes on where SITL waits.
      toPage({ t: 'sitl', ...sitlState });
      sendMode();
      if (waiting) page!.send(waiting);
    }
  } else if (msg.t === 'restart') tell({ t: 'restart' });
  else if (msg.t === 'paused') tell({ t: 'paused', on: msg.on === true });
}

const http = createServer((_req, res) => {
  res.writeHead(404);
  res.end();
});
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_MESSAGE });
http.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://link');
  const refuse = (status: string): void => {
    socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
    socket.destroy();
  };
  if (url.pathname !== '/trainer-link') return refuse('404 Not Found');
  if (!originOk(req.headers.origin)) return refuse('403 Forbidden');
  if (!tokenOk(url.searchParams.get('k'))) return refuse('401 Unauthorized');
  if (page) return refuse('409 Conflict');
  wss.handleUpgrade(req, socket, head, (ws) => {
    page = ws;
    greeted = false;
    tell({ t: 'page', connected: true });
    ws.on('message', (raw, binary) => fromPage(raw as Buffer, binary));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      if (page !== ws) return;
      page = null;
      greeted = false;
      tell({ t: 'page', connected: false });
    });
  });
});
http.on('error', (err) => tell({ t: 'failed', reason: 'network', detail: err.message }));
http.listen(0, '127.0.0.1', () => tell({ t: 'listening', port: (http.address() as AddressInfo).port }));

port.on('message', (msg: TrainerLinkWorkerIn) => {
  if (msg.t === 'bind') {
    if (udp) return tell({ t: 'bound' });
    const socket = createSocket('udp4');
    socket.on('error', (err: NodeJS.ErrnoException) => {
      socket.close();
      if (udp === socket) udp = null;
      tell({ t: 'failed', reason: err.code === 'EADDRINUSE' ? 'port-in-use' : 'network', detail: err.message });
    });
    socket.on('message', fromSitl);
    socket.bind(data.physicsPort, '127.0.0.1', () => {
      udp = socket;
      tell({ t: 'bound' });
    });
  } else if (msg.t === 'sitl') {
    sitlState = { state: msg.state, ...(msg.reason ? { reason: msg.reason } : {}) };
    waiting = null;
    mode = null;
    toPage({ t: 'sitl', ...sitlState });
  } else if (msg.t === 'mode') {
    mode = msg.name;
    sendMode();
  } else {
    page?.close(1000);
    udp?.close();
    http.close();
    http.closeAllConnections();
    setTimeout(() => process.exit(0), 200);
  }
});
