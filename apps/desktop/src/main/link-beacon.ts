import dgram from 'dgram';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { LinkBeaconVehicle, LinkStation } from '../shared/ipc-channels.js';

// Wire format, shared with the mobile app: "ADBEACON1 {json}" broadcast to BEACON_PORT. Never carries the token.
const BEACON_MAGIC = 'ADBEACON1 ';
export const BEACON_PORT = 14570;
const BEACON_INTERVAL_MS = 2000;
const STATION_TTL_MS = 6000;
const MAX_STATIONS = 32;
const MAX_FIELD = 64;

interface BeaconPayload {
  v: 1;
  id: string;
  name: string;
  port: number;
  vehicle: LinkBeaconVehicle | null;
}

function broadcastTargets(): string[] {
  const out = new Set<string>(['255.255.255.255']);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      if (ip.length !== 4 || mask.length !== 4) continue;
      out.add(ip.map((o, i) => (o | (~mask[i]! & 0xff)) & 0xff).join('.'));
    }
  }
  return [...out];
}

function ownAddresses(): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4') out.add(a.address);
  }
  return out;
}

function clip(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, MAX_FIELD) : '';
}

/** Announces this station while phone pairing runs, and lists the other stations on the network. */
class LinkBeacon {
  readonly id = randomBytes(6).toString('hex');
  private sender: dgram.Socket | null = null;
  private bonjour: { publish: (o: object) => unknown; unpublishAll: (cb?: () => void) => void; destroy: () => void } | null = null;
  private dnsSd: ChildProcess | null = null;
  private exitHooked = false;
  private timer: NodeJS.Timeout | null = null;
  private payload: () => Omit<BeaconPayload, 'v' | 'id'> = () => ({ name: '', port: 0, vehicle: null });

  private listener: dgram.Socket | null = null;
  private listenRefs = 0;
  private stations = new Map<string, LinkStation>();
  private stationsListener: (() => void) | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;

  startAnnouncing(payload: () => Omit<BeaconPayload, 'v' | 'id'>): void {
    this.stopAnnouncing();
    this.payload = payload;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', () => {
      // Broadcast blocked on this network; the QR code still pairs.
    });
    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        return;
      }
      this.sender = socket;
      this.announce();
      this.timer = setInterval(() => this.announce(), BEACON_INTERVAL_MS);
    });
    this.sender = socket;
    this.publishBonjour();
  }

  // iOS apps cannot receive UDP broadcast without a special entitlement, but can browse Bonjour.
  // Never answer for the machine's own host name: that collides with the OS responder (macOS renames the computer).
  private publishBonjour(): void {
    const p = this.payload();
    const instance = `${p.name} ${this.id.slice(0, 4)}`;
    if (process.platform === 'darwin') {
      try {
        // A crashed run leaves its registration behind; only one ArduDeck runs per machine.
        spawnSync('/usr/bin/pkill', ['-f', 'dns-sd -R .* _ardudeck._udp'], { stdio: 'ignore' });
        const child = spawn('/usr/bin/dns-sd', ['-R', instance, '_ardudeck._udp', 'local', String(p.port), 'v=1', `id=${this.id}`, `name=${p.name}`], { stdio: 'ignore' });
        child.on('error', () => {
          if (this.dnsSd === child) this.dnsSd = null;
        });
        this.dnsSd = child;
        if (!this.exitHooked) {
          this.exitHooked = true;
          process.once('exit', () => this.dnsSd?.kill());
        }
      } catch {
        this.dnsSd = null;
      }
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { Bonjour } = require('bonjour-service');
      this.bonjour = new Bonjour();
      this.bonjour!.publish({ name: instance, host: `ardudeck-${this.id.slice(0, 8)}.local`, type: 'ardudeck', protocol: 'udp', port: p.port, txt: { v: '1', id: this.id, name: p.name } });
    } catch {
      this.bonjour = null;
    }
  }

  stopAnnouncing(): void {
    this.dnsSd?.kill();
    this.dnsSd = null;
    const bonjour = this.bonjour;
    this.bonjour = null;
    if (bonjour) bonjour.unpublishAll(() => bonjour.destroy());
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const socket = this.sender;
    this.sender = null;
    if (socket) socket.close();
  }

  get announcing(): boolean {
    return this.sender !== null;
  }

  private announce(): void {
    const socket = this.sender;
    if (!socket) return;
    const body: BeaconPayload = { v: 1, id: this.id, ...this.payload() };
    const msg = Buffer.from(BEACON_MAGIC + JSON.stringify(body), 'utf8');
    for (const target of broadcastTargets()) {
      socket.send(msg, BEACON_PORT, target, () => {
        // A target that refuses broadcast (VPN, loopback-only) is skipped.
      });
    }
  }

  onStationsChange(fn: (() => void) | null): void {
    this.stationsListener = fn;
  }

  /** Ref-counted: every open "nearby" list holds one. */
  listen(): void {
    this.listenRefs += 1;
    if (this.listener) return;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', () => {
      if (this.listener === socket) this.listener = null;
      socket.close();
    });
    socket.on('message', (msg, rinfo) => this.handleBeacon(msg, rinfo.address));
    socket.bind(BEACON_PORT);
    this.listener = socket;
    this.expiryTimer = setInterval(() => this.expireStations(), 1000);
  }

  unlisten(): void {
    this.listenRefs = Math.max(0, this.listenRefs - 1);
    if (this.listenRefs > 0) return;
    if (this.expiryTimer) clearInterval(this.expiryTimer);
    this.expiryTimer = null;
    this.listener?.close();
    this.listener = null;
    if (this.stations.size > 0) {
      this.stations.clear();
      this.stationsListener?.();
    }
  }

  list(): LinkStation[] {
    return [...this.stations.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  private handleBeacon(msg: Buffer, address: string): void {
    if (msg.length <= BEACON_MAGIC.length || msg.length > 1024) return;
    if (msg.toString('latin1', 0, BEACON_MAGIC.length) !== BEACON_MAGIC) return;
    let body: Partial<BeaconPayload>;
    try {
      body = JSON.parse(msg.toString('utf8', BEACON_MAGIC.length)) as Partial<BeaconPayload>;
    } catch {
      return;
    }
    const id = clip(body.id);
    const port = Number(body.port);
    if (!id || id === this.id || !Number.isInteger(port) || port <= 0 || port > 65535) return;
    if (ownAddresses().has(address) && this.announcing) return;
    const known = this.stations.has(id);
    if (!known && this.stations.size >= MAX_STATIONS) return;
    const v = body.vehicle;
    const vehicle: LinkBeaconVehicle | null =
      v && typeof v === 'object' && Number.isInteger(v.sysid) ? { sysid: v.sysid, type: clip(v.type), autopilot: clip(v.autopilot) } : null;
    const prev = this.stations.get(id);
    const next: LinkStation = { id, name: clip(body.name) || address, host: address, port, vehicle, lastSeen: Date.now() };
    this.stations.set(id, next);
    if (!prev || prev.host !== next.host || prev.port !== next.port || prev.name !== next.name || JSON.stringify(prev.vehicle) !== JSON.stringify(next.vehicle)) {
      this.stationsListener?.();
    }
  }

  private expireStations(): void {
    const cutoff = Date.now() - STATION_TTL_MS;
    let dropped = false;
    for (const [id, st] of this.stations) {
      if (st.lastSeen < cutoff) {
        this.stations.delete(id);
        dropped = true;
      }
    }
    if (dropped) this.stationsListener?.();
  }
}

export const linkBeacon = new LinkBeacon();
