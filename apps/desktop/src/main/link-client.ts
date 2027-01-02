import dgram from 'dgram';
import type { ConnectOptions, LinkClientStatus, LinkStationTarget } from '../shared/ipc-channels.js';
import {
  acceptOffer,
  clientHello,
  finishHello,
  joinRequest,
  joinReveal,
  newJoinKeys,
  newLinkKeyPair,
  parseFrame,
  type JoinKeys,
  type LinkKeyPair,
  type LinkSession,
} from './link-secure.js';

const PAIR_MAGIC = 'ADPAIR1 ';
const TICK_MS = 2000;
const HELLO_KEEPALIVE_MS = 5000;
/** The station sends a heartbeat every second; this long without one means it lost our keys. */
const SILENT_MS = 6000;
/** How long the pilot at the main station gets to answer a join request. */
const JOIN_TIMEOUT_MS = 120_000;
/** An unreachable station, or an ArduDeck from before the encrypted link, never answers at all. */
const ANSWER_TIMEOUT_MS = 10_000;
const LOOPBACK = '127.0.0.1';

const sameTarget = (a: LinkStationTarget | null, b: LinkStationTarget | undefined): boolean =>
  !!a && !!b && a.host === b.host && a.port === b.port;

/**
 * This desktop as a follower. It owns the encrypted socket to the station and hands the plain
 * vehicle stream to the app's normal UDP transport over loopback, so every write path is covered.
 */
class LinkClient {
  private status: LinkClientStatus = { state: 'idle', mode: null, station: null, code: null, confirmed: false };
  private listener: ((s: LinkClientStatus) => void) | null = null;
  private name = '';
  private remote: dgram.Socket | null = null;
  private local: dgram.Socket | null = null;
  private localPeer: number | null = null;
  private joinKeys: JoinKeys | null = null;
  private secret: Buffer | null = null;
  private hello: LinkKeyPair | null = null;
  private session: LinkSession | null = null;
  private tick: NodeJS.Timeout | null = null;
  private deadline: NodeJS.Timeout | null = null;
  private settle: ((err: Error | null) => void) | null = null;
  private startedAt = 0;
  private lastRx = 0;
  private lastHello = 0;

  onChange(fn: ((s: LinkClientStatus) => void) | null): void {
    this.listener = fn;
  }

  getStatus(): LinkClientStatus {
    return { ...this.status };
  }

  private set(next: Partial<LinkClientStatus>): void {
    this.status = { ...this.status, ...next };
    this.listener?.(this.getStatus());
  }

  /** Resolves once the pilot at the station allowed this computer. */
  async join(target: LinkStationTarget, deviceName: string): Promise<void> {
    this.cancelJoin();
    this.detach();
    this.name = deviceName;
    this.joinKeys = newJoinKeys();
    this.set({ state: 'requesting', mode: null, station: target, code: null, confirmed: false });
    try {
      this.remote = await this.openSocket((msg, rinfo) => {
        if (rinfo.address === target.host && rinfo.port === target.port) this.fromStation(msg);
      });
      this.local = await this.openSocket((msg, rinfo) => {
        this.localPeer = rinfo.port;
        if (this.session && this.status.state === 'connected') this.send(this.session.seal(msg));
      }, LOOPBACK);
    } catch (err) {
      this.close();
      this.set({ state: 'failed' });
      throw err;
    }
    return new Promise((resolve, reject) => {
      this.settle = (err) => {
        this.settle = null;
        if (this.deadline) clearTimeout(this.deadline);
        this.deadline = null;
        if (err) {
          this.close();
          reject(err);
        } else resolve();
      };
      this.deadline = setTimeout(() => {
        this.set({ state: 'timeout', code: null });
        this.settle?.(new Error('timeout'));
      }, JOIN_TIMEOUT_MS);
      this.startedAt = Date.now();
      this.tick = setInterval(() => this.onTick(), TICK_MS);
      this.onTick();
    });
  }

  private openSocket(onMessage: (msg: Buffer, rinfo: dgram.RemoteInfo) => void, address?: string): Promise<dgram.Socket> {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.on('error', reject);
      socket.on('message', onMessage);
      socket.bind(0, address, () => resolve(socket));
    });
  }

  private send(data: Uint8Array): void {
    const station = this.status.station;
    if (station) this.remote?.send(data, station.port, station.host, () => {});
  }

  private sendHello(): void {
    this.lastHello = Date.now();
    if (this.session) this.send(this.session.seal(Buffer.from(`${PAIR_MAGIC}HELLO ${this.name}`, 'utf8')));
  }

  private onTick(): void {
    const now = Date.now();
    if (!this.secret) {
      if (!this.joinKeys) return;
      if (!this.session && now - this.startedAt > ANSWER_TIMEOUT_MS) {
        this.set({ state: 'failed', code: null });
        this.settle?.(new Error('noAnswer'));
        return;
      }
      if (this.session) {
        this.send(joinReveal(this.joinKeys));
        // Keeps the station's side open when it allowed us before the digits were confirmed here.
        this.sendHello();
      } else this.send(joinRequest(this.joinKeys, this.name));
      return;
    }
    if (this.session && now - this.lastRx < SILENT_MS) {
      if (now - this.lastHello >= HELLO_KEEPALIVE_MS - TICK_MS / 2) this.sendHello();
      return;
    }
    this.hello ??= newLinkKeyPair();
    this.send(clientHello(this.secret, this.hello));
  }

  private fromStation(msg: Buffer): void {
    const got = parseFrame(msg);
    if (!got) return;
    if (got.type === 'P' && this.joinKeys && !this.session) {
      const accepted = acceptOffer(this.joinKeys, got.body);
      if (!accepted) return;
      this.session = accepted.session;
      this.send(joinReveal(this.joinKeys));
      this.set({ state: 'pending', code: accepted.code });
    } else if (got.type === 'W' && this.secret && this.hello) {
      const session = finishHello(this.secret, this.hello, got.body);
      if (!session) return;
      this.session = session;
      this.hello = null;
      this.lastRx = Date.now();
      this.sendHello();
    } else if (got.type === 'D') {
      const plain = this.session?.open(got.body);
      if (!plain) return;
      this.lastRx = Date.now();
      if (plain.toString('latin1', 0, PAIR_MAGIC.length) === PAIR_MAGIC) this.onNotice(plain.toString('utf8', PAIR_MAGIC.length).trim());
      else if (this.secret && this.localPeer !== null) this.local?.send(plain, this.localPeer, LOOPBACK, () => {});
    }
  }

  private onNotice(body: string): void {
    if (body.startsWith('SECRET ')) {
      // A station in between could send this too: only after someone compared the digits.
      if (!this.status.confirmed) return;
      this.secret = Buffer.from(body.slice(7), 'base64url');
      this.joinKeys = null;
    } else if (body.startsWith('OK ') && this.secret) {
      const mode = body.endsWith('rw') ? 'rw' : 'ro';
      if (this.status.state !== 'connected' || this.status.mode !== mode) this.set({ state: 'connected', mode, code: null });
      this.settle?.(null);
    } else if (body === 'DENIED') {
      this.set({ state: 'denied', code: null });
      this.settle?.(new Error('denied'));
    } else if (body === 'KICKED' || body === 'BYE') {
      this.close();
      this.set({ state: body === 'KICKED' ? 'kicked' : 'ended', mode: null, code: null });
    }
  }

  /** The user saw the same digits on the station's screen. */
  confirmCode(code: string): void {
    if (this.status.state !== 'pending' || this.status.code !== code) return;
    this.set({ confirmed: true });
    this.onTick();
  }

  cancelJoin(): void {
    if (!this.settle) {
      this.detach();
      return;
    }
    this.set({ state: 'idle', station: null, code: null });
    this.settle(new Error('cancelled'));
  }

  /** A new connection starts: keep the link only when it is the one to the joined station. */
  attach(target: LinkStationTarget | undefined): void {
    if (target && this.local && sameTarget(this.status.station, target)) return;
    this.detach();
    if (target) this.set({ state: 'failed', station: target });
  }

  /** Where the UDP transport really connects: a joined station is reached through the encrypted link. */
  endpoint(o: Pick<ConnectOptions, 'udpRemoteHost' | 'udpRemotePort' | 'udpClientLocalPort' | 'linkStation'>): { localPort: number; remoteHost: string; remotePort: number } {
    if (o.linkStation) {
      if (!this.local || !sameTarget(this.status.station, o.linkStation)) throw new Error('not joined'); // i18n-exempt: internal
      return { localPort: 0, remoteHost: LOOPBACK, remotePort: this.local.address().port };
    }
    return { localPort: o.udpClientLocalPort ?? 14550, remoteHost: o.udpRemoteHost ?? '', remotePort: o.udpRemotePort ?? 0 };
  }

  detach(): void {
    this.close();
    if (this.status.state === 'connected' || this.status.state === 'connecting') {
      this.set({ state: 'idle', mode: null, station: null, code: null });
    }
  }

  private close(): void {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
    this.remote?.close();
    this.local?.close();
    this.remote = null;
    this.local = null;
    this.localPeer = null;
    this.joinKeys = null;
    this.secret = null;
    this.hello = null;
    this.session = null;
    this.lastRx = 0;
  }
}

export const linkClient = new LinkClient();
