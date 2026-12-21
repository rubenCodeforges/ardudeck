import dgram from 'dgram';
import type { LinkClientStatus, LinkStationTarget } from '../shared/ipc-channels.js';

const PAIR_MAGIC = 'ADPAIR1 ';
const REQ_INTERVAL_MS = 2000;
const HELLO_FAST_MS = 2000;
const HELLO_KEEPALIVE_MS = 5000;
/** How long the pilot at the main station gets to answer a join request. */
const JOIN_TIMEOUT_MS = 120_000;

type Writer = (bytes: Uint8Array) => void;

function notice(body: string): Buffer {
  return Buffer.from(PAIR_MAGIC + body, 'utf8');
}

function parseNotice(data: Uint8Array): string | null {
  if (data.length <= PAIR_MAGIC.length) return null;
  const head = Buffer.from(data.buffer, data.byteOffset, PAIR_MAGIC.length).toString('latin1');
  if (head !== PAIR_MAGIC) return null;
  return Buffer.from(data.buffer, data.byteOffset + PAIR_MAGIC.length, data.length - PAIR_MAGIC.length).toString('utf8').trim();
}

// The station keys clients by address and port, so the UDP transport must bind the handshake's local port.
class LinkClient {
  private status: LinkClientStatus = { state: 'idle', mode: null, station: null };
  private listener: ((s: LinkClientStatus) => void) | null = null;
  private token: string | null = null;
  private writer: Writer | null = null;
  private helloTimer: NodeJS.Timeout | null = null;
  private acked = false;
  private joinAbort: (() => void) | null = null;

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

  join(target: LinkStationTarget, deviceName: string): Promise<{ localPort: number }> {
    this.cancelJoin();
    this.detach();
    this.token = null;
    this.set({ state: 'requesting', mode: null, station: target });

    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      let reqTimer: NodeJS.Timeout | null = null;
      let deadline: NodeJS.Timeout | null = null;
      let settled = false;

      const finish = (err: Error | null, localPort?: number): void => {
        if (settled) return;
        settled = true;
        this.joinAbort = null;
        if (reqTimer) clearInterval(reqTimer);
        if (deadline) clearTimeout(deadline);
        socket.close();
        if (err) reject(err);
        else resolve({ localPort: localPort! });
      };
      this.joinAbort = () => {
        this.set({ state: 'idle', station: null });
        finish(new Error('cancelled'));
      };

      socket.on('error', (err) => {
        this.set({ state: 'failed' });
        finish(err);
      });
      socket.on('message', (msg, rinfo) => {
        if (rinfo.address !== target.host || rinfo.port !== target.port) return;
        const body = parseNotice(new Uint8Array(msg));
        if (body === null) return;
        if (body === 'PENDING') {
          if (this.status.state !== 'pending') this.set({ state: 'pending' });
        } else if (body.startsWith('TOKEN ')) {
          this.token = body.slice(6).trim();
        } else if (body.startsWith('OK ') && this.token) {
          const localPort = socket.address().port;
          this.set({ state: 'connecting', mode: body.endsWith('rw') ? 'rw' : 'ro' });
          finish(null, localPort);
        } else if (body === 'DENIED') {
          this.set({ state: 'denied' });
          finish(new Error('denied'));
        }
      });
      socket.bind(0, () => {
        const send = (): void => {
          socket.send(notice(`REQ ${deviceName}`), target.port, target.host, () => {});
        };
        send();
        reqTimer = setInterval(send, REQ_INTERVAL_MS);
        deadline = setTimeout(() => {
          this.set({ state: 'timeout' });
          finish(new Error('timeout'));
        }, JOIN_TIMEOUT_MS);
      });
    });
  }

  cancelJoin(): void {
    this.joinAbort?.();
  }

  attach(target: LinkStationTarget | undefined, writer: Writer, deviceName: string): void {
    this.stopHello();
    if (!target || !this.token || this.status.station?.host !== target.host || this.status.station.port !== target.port) {
      if (target) this.set({ state: 'failed' });
      this.writer = null;
      return;
    }
    this.writer = writer;
    this.acked = false;
    const hello = (): void => {
      this.writer?.(new Uint8Array(notice(`${this.token} ${deviceName}`)));
      if (this.acked && this.helloTimer) {
        clearInterval(this.helloTimer);
        this.helloTimer = setInterval(hello, HELLO_KEEPALIVE_MS);
      }
    };
    hello();
    this.helloTimer = setInterval(hello, HELLO_FAST_MS);
  }

  consume(data: Uint8Array): boolean {
    const body = parseNotice(data);
    if (body === null) {
      // The handshake already told us the mode; vehicle data arriving means the relay serves us.
      // (Keepalive hellos ride the transport's paced queue and may lag; heartbeats keep the relay entry alive.)
      if (this.status.state === 'connecting' && this.writer && (data[0] === 0xfd || data[0] === 0xfe)) {
        this.set({ state: 'connected' });
      }
      return false;
    }
    if (body.startsWith('OK ')) {
      const mode = body.endsWith('rw') ? 'rw' : 'ro';
      this.acked = true;
      if (this.status.state !== 'connected' || this.status.mode !== mode) this.set({ state: 'connected', mode });
    } else if (body === 'KICKED' || body === 'BYE') {
      this.stopHello();
      this.writer = null;
      this.token = null;
      this.set({ state: body === 'KICKED' ? 'kicked' : 'ended', mode: null });
    }
    return true;
  }

  detach(): void {
    this.stopHello();
    this.writer = null;
    if (this.status.state === 'connected' || this.status.state === 'connecting') {
      this.set({ state: 'idle', mode: null, station: null });
    }
  }

  private stopHello(): void {
    if (this.helloTimer) clearInterval(this.helloTimer);
    this.helloTimer = null;
  }
}

export const linkClient = new LinkClient();
