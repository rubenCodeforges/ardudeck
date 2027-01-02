import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { app } from 'electron';
import { networkInterfaces } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { RemoteDeckClientInfo, RemoteDeckLayout, RemoteDeckStatus } from '../../shared/ipc-channels.js';
import { addRemoteSink, getAllWindows, getLastMapOverlaysMirror, getLastMissionMirror, getLastViewSettingsMirror } from '../window-manager.js';
import { resolveTileBytes } from '../tile-cache.js';
import { DeckChannel, deckTileKeys, openTileRequest, sealTile, DECK_NONCE_BYTES, type DeckTileKeys } from './deck-secure.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PREFERRED_PORT = 48500;
const HEARTBEAT_MS = 500;
const PING_INTERVAL_MS = 5000;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const MAX_CLIENTS = 8;
const PROXY_TIMEOUT_MS = 10_000;
const TILE_PREFIX = '/tile-cache/';
const MAX_UNPROVEN = 16;
const PROVE_TIMEOUT_MS = 5000;
const MAX_CLIENT_MESSAGE_BYTES = 64 * 1024;
/** Custom WS close code telling the phone it was intentionally kicked by the host (do not auto-reconnect). */
export const WS_CLOSE_KICKED = 4001;

// Read-only: these are the pushes a pop-out window needs to draw instruments (MAVLink + MSP/iNav).
// Nothing a client sends can command the vehicle.
const PUSHED_CHANNELS = new Set<string>([
  IPC_CHANNELS.CONNECTION_STATE,
  IPC_CHANNELS.TELEMETRY_BATCH,
  IPC_CHANNELS.TELEMETRY_UPDATE,
  IPC_CHANNELS.MSP_CONNECTION_STATE,
  IPC_CHANNELS.MSP_TELEMETRY_UPDATE,
  IPC_CHANNELS.MAVLINK_STATUSTEXT,
  IPC_CHANNELS.MAVLINK_TERRAIN_STATUS,
  IPC_CHANNELS.COMMS_VEHICLE_DISCOVERED,
  IPC_CHANNELS.COMMS_VEHICLE_LOST,
  IPC_CHANNELS.COMMS_ACTIVE_CHANGED,
  IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS,
  IPC_CHANNELS.MISSION_COMPLETE,
  IPC_CHANNELS.MISSION_CURRENT,
  IPC_CHANNELS.MISSION_MIRROR,
  IPC_CHANNELS.MAP_OVERLAYS_MIRROR,
  IPC_CHANNELS.VIEW_SETTINGS_MIRROR,
  IPC_CHANNELS.REMOTE_DECK_LAYOUT,
  IPC_CHANNELS.FENCE_COMPLETE,
  IPC_CHANNELS.NTRIP_STATUS,
  IPC_CHANNELS.TRAFFIC_UPDATE,
]);

type Getter = () => unknown;
const getters = new Map<string, Getter>([
  ['requestMissionMirror', getLastMissionMirror],
  ['requestMapOverlaysMirror', getLastMapOverlaysMirror],
  ['requestViewSettingsMirror', getLastViewSettingsMirror],
  ['requestRemoteDeckLayout', () => getPhoneLayout()],
]);

const LAYOUT_FILE = 'remote-deck-layout.json';
const MAX_LAYOUT_BYTES = 256 * 1024;
let phoneLayout: RemoteDeckLayout | null | undefined;

function layoutPath(): string {
  return join(app.getPath('userData'), LAYOUT_FILE);
}

/** The phone screen arranged on the desktop, kept across restarts. */
export function getPhoneLayout(): RemoteDeckLayout | null {
  if (phoneLayout === undefined) {
    try {
      const parsed = JSON.parse(readFileSync(layoutPath(), 'utf8')) as RemoteDeckLayout;
      phoneLayout = parsed && parsed.v === 1 ? parsed : null;
    } catch {
      phoneLayout = null;
    }
  }
  return phoneLayout;
}

export function setPhoneLayout(layout: RemoteDeckLayout): boolean {
  if (!layout || layout.v !== 1 || !['svt', 'map', 'none'].includes(layout.bg)) return false;
  const json = JSON.stringify(layout);
  if (json.length > MAX_LAYOUT_BYTES) return false;
  phoneLayout = layout;
  try {
    writeFileSync(layoutPath(), json);
  } catch {
    // Disk full or read-only: the layout still applies for this session.
  }
  return true;
}

/** Registers a read-only value a remote client may ask for (same answer as the matching IPC handler). */
export function setRemoteGetter(name: string, getter: Getter): void {
  getters.set(name, getter);
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.mp4': 'video/mp4',
};

function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? Number(v) : v));
}

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function normalizeAddress(raw: string | undefined): string {
  if (!raw) return 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function summarizeDevice(ua: string | undefined): string {
  if (!ua) return 'Browser';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Browser';
}

interface ClientRecord {
  id: string;
  ws: WebSocket;
  channel: DeckChannel;
  address: string;
  view: string;
  connectedAt: number;
  device: string;
  isAlive: boolean;
  /** The desktop's own preview frame: served like a phone, never listed or counted. */
  preview: boolean;
}

class RemoteDeckServer {
  private http: Server | null = null;
  private wss: WebSocketServer | null = null;
  private clients = new Map<string, ClientRecord>();
  private nextClientNum = 1;
  private token = '';
  private tileKeys: DeckTileKeys | null = null;
  private unproven = 0;
  private port = 0;
  private heartbeat: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private removeSink: (() => void) | null = null;

  status(): RemoteDeckStatus {
    const running = this.http !== null;
    const devices: RemoteDeckClientInfo[] = running
      ? Array.from(this.clients.values()).filter((c) => !c.preview).map(({ id, address, view, connectedAt, device }) => ({
          id,
          address,
          view,
          connectedAt,
          device,
        }))
      : [];
    return {
      running,
      port: this.port,
      token: running ? this.token : '',
      addresses: running ? lanAddresses() : [],
      clients: devices.length,
      maxClients: MAX_CLIENTS,
      devices,
    };
  }

  private notifyStatus(): void {
    const snap = this.status();
    for (const win of getAllWindows()) {
      try {
        if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.REMOTE_DECK_STATUS_CHANGED, snap);
        }
      } catch {
        // Ignore destroyed window races.
      }
    }
  }

  async start(): Promise<RemoteDeckStatus> {
    if (this.http) return this.status();
    this.token = randomBytes(32).toString('base64url');
    this.tileKeys = deckTileKeys(this.token);
    const http = createServer((req, res) => void this.serve(req, res));
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES });
    http.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://deck');
      if (url.pathname !== '/ws' || this.unproven >= MAX_UNPROVEN) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }
      const address = normalizeAddress(req.socket.remoteAddress);
      // Loopback only, so a phone cannot hide itself from the device list.
      const preview = url.searchParams.get('preview') === '1' && (address === '127.0.0.1' || address === '::1');
      if (!preview && this.deviceCount() >= MAX_CLIENTS) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }
      const device = summarizeDevice(req.headers['user-agent']);
      wss.handleUpgrade(req, socket, head, (ws) => this.greet(ws, address, device, preview));
    });
    this.port = await listen(http, PREFERRED_PORT);
    this.http = http;
    this.wss = wss;
    this.removeSink = addRemoteSink((channel, args) => this.push(channel, args));
    this.heartbeat = setInterval(() => this.sendAll(toJson({ t: 'hb', ts: Date.now() })), HEARTBEAT_MS);
    this.pingTimer = setInterval(() => this.sweepClients(), PING_INTERVAL_MS);
    this.notifyStatus();
    return this.status();
  }

  async stop(): Promise<RemoteDeckStatus> {
    const wasRunning = this.http !== null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.removeSink?.();
    this.removeSink = null;
    for (const rec of this.clients.values()) {
      try {
        rec.ws.close(WS_CLOSE_KICKED, 'stopped');
      } catch {
        rec.ws.terminate();
      }
    }
    this.clients.clear();
    // Whoever has not proven itself yet has nothing to say goodbye to.
    for (const ws of this.wss?.clients ?? []) if (ws.readyState === ws.OPEN) ws.terminate();
    this.wss?.close();
    this.wss = null;
    const http = this.http;
    this.http = null;
    this.token = '';
    this.tileKeys = null;
    if (http) await new Promise<void>((resolve) => http.close(() => resolve()));
    if (wasRunning) this.notifyStatus();
    return this.status();
  }

  kick(clientId: string): RemoteDeckStatus {
    const rec = this.clients.get(clientId);
    if (rec) {
      this.clients.delete(clientId);
      try {
        rec.ws.close(WS_CLOSE_KICKED, 'kicked');
      } catch {
        rec.ws.terminate();
      }
      this.notifyStatus();
    }
    return this.status();
  }

  /**
   * The page proves it knows the link's secret by sealing its first message with keys made from it
   * and a fresh number from each side. The secret itself is never sent, not even by the browser.
   */
  private greet(ws: WebSocket, address: string, device: string, preview: boolean): void {
    this.unproven += 1;
    let waiting = true;
    const settle = (): void => {
      if (!waiting) return;
      waiting = false;
      this.unproven -= 1;
      clearTimeout(timer);
    };
    const timer = setTimeout(() => ws.terminate(), PROVE_TIMEOUT_MS);
    const serverNonce = randomBytes(DECK_NONCE_BYTES);
    let channel: DeckChannel | null = null;
    const onMessage = (raw: unknown, isBinary: boolean): void => {
      if (!channel) {
        const nonce = isBinary ? null : clientNonce(String(raw));
        if (!nonce || !this.token) {
          ws.terminate();
          return;
        }
        channel = new DeckChannel(this.token, serverNonce, nonce);
        return;
      }
      const text = isBinary && Buffer.isBuffer(raw) ? channel.open(raw) : null;
      const view = text === null ? null : helloView(text);
      if (view === null || (!preview && this.deviceCount() >= MAX_CLIENTS)) {
        ws.terminate();
        return;
      }
      ws.off('message', onMessage);
      settle();
      this.accept(ws, channel, address, view, device, preview);
    };
    ws.on('message', onMessage);
    ws.on('close', settle);
    ws.on('error', settle);
    ws.send(JSON.stringify({ t: 'nonce', n: serverNonce.toString('base64url') }));
  }

  private deviceCount(): number {
    let n = 0;
    for (const c of this.clients.values()) if (!c.preview) n += 1;
    return n;
  }

  private accept(ws: WebSocket, channel: DeckChannel, address: string, view: string, device: string, preview: boolean): void {
    const id = `c${this.nextClientNum++}`;
    const rec: ClientRecord = { id, ws, channel, address, view, connectedAt: Date.now(), device, isAlive: true, preview };
    this.clients.set(id, rec);
    this.notifyStatus();
    ws.send(channel.seal(toJson({ t: 'hb', ts: Date.now() })));

    const drop = () => {
      if (this.clients.delete(id)) this.notifyStatus();
    };
    ws.on('pong', () => {
      rec.isAlive = true;
    });
    ws.on('close', drop);
    ws.on('error', drop);
    ws.on('message', (raw, isBinary) => {
      const text = isBinary && Buffer.isBuffer(raw) ? channel.open(raw) : null;
      if (text === null) {
        ws.terminate();
        return;
      }
      rec.isAlive = true;
      let msg: { t?: string; id?: unknown; m?: unknown; view?: unknown };
      try {
        msg = JSON.parse(text) as typeof msg;
      } catch {
        return;
      }
      if (msg.t === 'hello' && typeof msg.view === 'string') {
        const nextView = msg.view.slice(0, 120);
        if (rec.view !== nextView) {
          rec.view = nextView;
          this.notifyStatus();
        }
        return;
      }
      if (msg.t !== 'call' || typeof msg.m !== 'string') return;
      const getter = getters.get(msg.m);
      let value: unknown = null;
      try {
        value = getter ? getter() : null;
      } catch {
        value = null;
      }
      void Promise.resolve(value)
        .then((v) => {
          if (ws.readyState === ws.OPEN) ws.send(channel.seal(toJson({ t: 'res', id: msg.id, v: v ?? null })));
        })
        .catch(() => {});
    });
  }

  private sweepClients(): void {
    let changed = false;
    for (const [id, rec] of this.clients) {
      if (!rec.isAlive || rec.ws.readyState !== rec.ws.OPEN) {
        this.clients.delete(id);
        changed = true;
        try {
          rec.ws.terminate();
        } catch {
          // Ignore already-closed sockets.
        }
        continue;
      }
      rec.isAlive = false;
      try {
        rec.ws.ping();
      } catch {
        this.clients.delete(id);
        changed = true;
      }
    }
    if (changed) this.notifyStatus();
  }

  private push(channel: string, args: unknown[]): void {
    if (this.clients.size === 0 || !PUSHED_CHANNELS.has(channel)) return;
    this.sendAll(toJson({ t: 'ev', ch: channel, a: args }));
  }

  private sendAll(data: string): void {
    for (const { ws, channel } of this.clients.values()) {
      // A phone on a weak link falls behind: drop frames rather than queue stale telemetry.
      if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_BUFFERED_BYTES) ws.send(channel.seal(data));
    }
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const isHead = req.method === 'HEAD';
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    const url = new URL(req.url ?? '/', 'http://deck');
    const path = url.pathname;
    try {
      if (path.startsWith(TILE_PREFIX)) {
        // Gated: a cache miss is fetched from the internet, so an open endpoint would be a proxy for anyone on the network.
        const keys = this.tileKeys;
        const request = keys && openTileRequest(keys, path.slice(TILE_PREFIX.length));
        if (!keys || !request) {
          res.writeHead(401).end();
          return;
        }
        await serveTile(keys, request, res);
      } else if (devUrl) await proxy(devUrl, req.url ?? '/', res, isHead);
      else await serveFile(path, res, isHead);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  }
}

function clientNonce(text: string): Buffer | null {
  try {
    const msg = JSON.parse(text) as { t?: unknown; n?: unknown };
    const nonce = msg.t === 'nonce' && typeof msg.n === 'string' ? Buffer.from(msg.n, 'base64url') : null;
    return nonce?.length === DECK_NONCE_BYTES ? nonce : null;
  } catch {
    return null;
  }
}

function helloView(text: string): string | null {
  try {
    const msg = JSON.parse(text) as { t?: unknown; view?: unknown };
    return msg.t === 'hello' ? String(msg.view ?? '').slice(0, 120) : null;
  } catch {
    return null;
  }
}

/** The tile's address and picture are both sealed: a map tile gives away where the vehicle is. */
async function serveTile(keys: DeckTileKeys, request: { rest: string; nonce: Buffer }, res: ServerResponse): Promise<void> {
  const { status, body } = await resolveTileBytes(`tile-cache://${request.rest}`);
  if (body === null) {
    res.writeHead(status).end();
    return;
  }
  const sealed = sealTile(keys, request.nonce, new Uint8Array(body));
  res.writeHead(status, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(sealed.length), 'Cache-Control': 'no-store' });
  res.end(sealed);
}

async function serveFile(pathname: string, res: ServerResponse, isHead: boolean): Promise<void> {
  const root = normalize(join(__dirname, '../renderer'));
  let rel: string;
  try {
    rel = decodeURIComponent(pathname === '/' ? '/remote.html' : pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const file = normalize(join(root, rel));
  if (!file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  const isHashedAsset = rel.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': String(info.size),
    'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(isHead ? undefined : await readFile(file));
}

async function proxy(devUrl: string, path: string, res: ServerResponse, isHead: boolean): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  try {
    const upstream = await fetch(new URL(path, devUrl), {
      method: isHead ? 'HEAD' : 'GET',
      signal: controller.signal,
    });
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      if (k !== 'content-encoding' && k !== 'content-length' && k !== 'transfer-encoding') headers[k] = v;
    });
    res.writeHead(upstream.status, headers);
    res.end(isHead ? undefined : Buffer.from(await upstream.arrayBuffer()));
  } finally {
    clearTimeout(timer);
  }
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        server.removeListener('error', onError);
        resolve(listen(server, 0));
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(port, '0.0.0.0', () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    });
  });
}

export const remoteDeckServer = new RemoteDeckServer();
