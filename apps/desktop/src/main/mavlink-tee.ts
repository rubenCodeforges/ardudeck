/**
 * MavlinkTee - bidirectional raw MAVLink forwarding to secondary GCS
 * endpoints (the mobile app in second-screen mode, or any other GCS on the
 * LAN).
 *
 * Off by default. When started it opens one UDP socket that:
 *   - forwards every raw inbound vehicle chunk to all configured endpoints
 *     plus any learned senders,
 *   - QGC-style passive-learn: any datagram arriving on the socket registers
 *     its sender as an endpoint (so a phone that binds 14550 and sends a GCS
 *     heartbeat gets the stream with zero desktop config),
 *   - injects datagrams received from those endpoints into the active
 *     vehicle transport (the phone commands through the desktop radio link),
 *   - announces ITSELF with a GCS heartbeat, independently of the vehicle.
 *
 * That last one is not decoration. The mobile app discovers by speaking and
 * waiting to be answered, so a tee that only ever relays vehicle bytes is
 * invisible whenever the vehicle link is down, idle or reconnecting - which is
 * exactly when a pilot is setting the phone up. It also lets the scanner tell a
 * forwarder from a vehicle: lan_scan.dart reads MAV_TYPE_GCS as "ground station
 * or forwarder" and anything else as an aircraft. mavlink-router heartbeats for
 * the same reasons.
 *
 * Apart from that heartbeat the tee does not parse anything: it moves bytes.
 * Sysid separation is the vehicle's job (both GCS default to sysid 255;
 * ArduPilot replies to the requester by (sysid, compid), which both ends share,
 * so both see all responses - same behavior as mavlink-router fan-out).
 */
import dgram from 'dgram';
import { randomBytes } from 'node:crypto';
import {
  acceptReveal,
  answerHello,
  joinOffer,
  LINK_SECRET_BYTES,
  newLinkKeyPair,
  parseFrame,
  parseJoinRequest,
  type LinkKeyPair,
  type LinkSession,
} from './link-secure.js';
import { requestedChunks, type GuideSnapshot } from './link-guides.js';
import {
  serializeV2,
  serializeHeartbeat,
  MavType,
  MavAutopilot,
} from '@ardudeck/mavlink-ts';

export interface TeeEndpoint {
  host: string;
  port: number;
}

export interface TeeLearned extends TeeEndpoint {
  /** Device name from the pairing hello; absent for passive-learned clients. */
  name?: string;
  connectedAt: number;
  lastSeen: number;
}

export interface TeeJoinRequest extends TeeEndpoint {
  name: string;
  /** Six digits both screens show; equal digits prove nobody sits in between. */
  code: string;
  requestedAt: number;
  lastSeen: number;
}

export interface TeeStatus {
  running: boolean;
  listenPort: number | null;
  endpoints: TeeEndpoint[];
  learned: TeeLearned[];
  forwardedBytes: number;
  injectedBytes: number;
  lastError: string | null;
  /** Pairing mode: the QR secret. Only senders that prove they know it are served, always encrypted. */
  pairToken: string | null;
  allowCommands: boolean;
  /** Devices that found this station by its beacon and wait for the pilot to allow them. */
  pending: TeeJoinRequest[];
  /** A device with an ArduDeck from before the encrypted link tried to pair just now. */
  outdated: { host: string; at: number } | null;
}

interface PendingJoin extends Omit<TeeJoinRequest, 'code'> {
  commit: Buffer;
  keys: LinkKeyPair;
  /** Set once the client showed the key it committed to; only then the pilot sees the request. */
  accepted: { session: LinkSession; code: string } | null;
}

interface SessionSlot {
  live: LinkSession | null;
  /** Answered but unproven: a replayed hello must not replace the live session. */
  next: { cpub: Buffer; reply: Buffer; session: LinkSession; at: number } | null;
}

// Pairing lines travel inside the encrypted link (link-secure.ts), shared with the mobile app.
// Client: "HELLO <name>". Desktop: "OK ro|rw", "SECRET <qr secret>", "DENIED", "KICKED", "BYE", each prefixed "ADPAIR1 ".
// Markers: desktop "GUIDES <rev>", client "GGET <rev> [i,j]", desktop "GDATA <rev> <i> <n> <bytes>" (gzip JSON, see link-guides.ts).
const PAIR_MAGIC = 'ADPAIR1 ';
const PAIR_NAME_MAX = 40;

const GUIDE_BURST = 16;
const GUIDE_BURST_GAP_MS = 10;
const MAX_LEARNED = 8;
const MAX_PENDING = 8;
const MAX_SESSIONS = 32;
/**
 * Each new join request is one guess at the six digits for someone sitting in between, so they are
 * counted for the whole network: addresses are easily faked, and a repeat of the same request is free.
 */
const MAX_NEW_JOINS = 10;
const NEW_JOINS_WINDOW_MS = 60_000;
/** After a kick the new secret is repeated this long, so one lost packet locks nobody out. */
const SECRET_REPEAT_MS = 60_000;
const OUTDATED_NOTICE_MS = 30_000;
const PENDING_TTL_MS = 10_000;
/** A learned client that stops talking (no heartbeat) for this long is
 * dropped. Without expiry, failed connection attempts pile up dead
 * endpoints until the table is full and real clients never get learned. */
const LEARNED_TTL_MS = 15_000;
/** Standard MAVLink heartbeat rate, and comfortably inside the mobile
 * scanner's listening window. */
const HEARTBEAT_MS = 1000;
const HEARTBEAT_MSGID = 0;
const HEARTBEAT_CRC_EXTRA = 50;

// Read-only clients may still read: heartbeat, param and mission downloads, one-shot message
// requests and FTP reads. Anything that changes the vehicle or its stream rates is dropped.
const RO_MSGIDS = new Set([0, 20, 21, 40, 43, 47, 51, 111]);
const RO_COMMANDS = new Set([512, 519, 520]);
const RO_FTP_OPCODES = new Set([1, 2, 3, 4, 5, 14, 15]);
const MSG_COMMAND_INT = 75;
const MSG_COMMAND_LONG = 76;
const MSG_FTP = 110;

function payloadByte(buf: Uint8Array, start: number, len: number, offset: number): number {
  return offset < len ? buf[start + offset]! : 0;
}

function readOnlyAllowed(msgid: number, buf: Uint8Array, start: number, len: number): boolean {
  if (RO_MSGIDS.has(msgid)) return true;
  if (msgid === MSG_COMMAND_LONG || msgid === MSG_COMMAND_INT) {
    // command (uint16) sits at payload offset 28 in both COMMAND_LONG and COMMAND_INT.
    return RO_COMMANDS.has(payloadByte(buf, start, len, 28) | (payloadByte(buf, start, len, 29) << 8));
  }
  if (msgid === MSG_FTP) return RO_FTP_OPCODES.has(payloadByte(buf, start, len, 6));
  return false;
}

/** Keep only the frames a read-only client may send; null when nothing survives. */
export function readOnlyFrames(data: Uint8Array): Uint8Array | null {
  const keep: Uint8Array[] = [];
  let i = 0;
  while (i < data.length) {
    const stx = data[i];
    if (stx === 0xfd && i + 10 <= data.length) {
      const len = data[i + 1]!;
      const signed = (data[i + 2]! & 0x01) !== 0;
      const total = 12 + len + (signed ? 13 : 0);
      if (i + total > data.length) break;
      const msgid = data[i + 7]! | (data[i + 8]! << 8) | (data[i + 9]! << 16);
      if (readOnlyAllowed(msgid, data, i + 10, len)) keep.push(data.subarray(i, i + total));
      i += total;
    } else if (stx === 0xfe && i + 6 <= data.length) {
      const len = data[i + 1]!;
      const total = 8 + len;
      if (i + total > data.length) break;
      if (readOnlyAllowed(data[i + 5]!, data, i + 6, len)) keep.push(data.subarray(i, i + total));
      i += total;
    } else {
      i += 1;
    }
  }
  if (keep.length === 0) return null;
  const out = new Uint8Array(keep.reduce((n, f) => n + f.length, 0));
  let o = 0;
  for (const f of keep) {
    out.set(f, o);
    o += f.length;
  }
  return out;
}

class MavlinkTee {
  private socket: dgram.Socket | null = null;
  private listenPort: number | null = null;
  private endpoints: TeeEndpoint[] = [];
  private learned = new Map<string, TeeLearned>();
  private pairToken: string | null = null;
  private allowCommands = true;
  /** Kicked senders, refused until the next start (a fresh token). */
  private blocked = new Set<string>();
  private pending = new Map<string, PendingJoin>();
  private sessions = new Map<string, SessionSlot>();
  private outdated: { host: string; at: number } | null = null;
  private newJoins: number[] = [];
  private secretChangedAt = 0;
  private changeListener: (() => void) | null = null;
  private injector: ((data: Uint8Array) => void) | null = null;
  private guides: GuideSnapshot | null = null;
  private forwardedBytes = 0;
  private injectedBytes = 0;
  private lastError: string | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  /** Own sequence counter: sharing the serializer's global one would make our
   * announcements interleave into the app's outgoing packet numbering. */
  private heartbeatSeq = 0;

  /** The active-transport write hook; survives start/stop cycles. */
  setInjector(fn: ((data: Uint8Array) => void) | null): void {
    this.injector = fn;
  }

  /** Called when the device or request list changes, for push updates to the UI. */
  onChange(fn: (() => void) | null): void {
    this.changeListener = fn;
  }

  private changed(): void {
    this.changeListener?.();
  }

  async start(opts: { listenPort?: number; endpoints?: TeeEndpoint[]; pairToken?: string; allowCommands?: boolean }): Promise<TeeStatus> {
    await this.stop();
    const listenPort = opts.listenPort ?? 14550;
    this.endpoints = (opts.endpoints ?? []).filter((e) => e.host && e.port > 0);
    this.pairToken = opts.pairToken || null;
    // A paired phone is a co-pilot screen: read-only until the pilot opts in.
    this.allowCommands = opts.allowCommands ?? !this.pairToken;
    this.blocked.clear();
    this.pending.clear();
    this.sessions.clear();
    this.outdated = null;
    this.secretChangedAt = 0;
    this.forwardedBytes = 0;
    this.injectedBytes = 0;
    this.lastError = null;

    await new Promise<void>((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', (err) => {
        this.lastError = err.message;
        if (this.socket === socket) {
          socket.close();
          this.socket = null;
          this.listenPort = null;
        }
        reject(err);
      });
      socket.on('message', (msg, rinfo) => {
        const key = `${rinfo.address}:${rinfo.port}`;
        if (this.blocked.has(key)) return;
        const now = Date.now();
        const ep = { host: rinfo.address, port: rinfo.port };

        if (this.pairToken) {
          this.handlePaired(msg, key, ep, now);
          return;
        }

        const existing = this.learned.get(key);
        const explicit = this.endpoints.some((e) => e.host === rinfo.address && e.port === rinfo.port);
        if (existing) {
          existing.lastSeen = now;
        } else if (!explicit) {
          this.learn(key, { ...ep, connectedAt: now, lastSeen: now });
          // Answer a scanner on the spot rather than up to HEARTBEAT_MS later.
          this.sendHeartbeatTo(ep);
        }
        this.inject(msg);
      });
      socket.bind(listenPort, () => {
        this.socket = socket;
        this.listenPort = socket.address().port;
        resolve();
      });
    });

    // Announce at once: an endpoint typed into the desktop is push-only and
    // never probes, so learn-on-receive alone would never reach it.
    this.sendHeartbeat();
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(), HEARTBEAT_MS);

    return this.status();
  }

  private learn(key: string, entry: TeeLearned): void {
    if (this.learned.size >= MAX_LEARNED) {
      // Evict the quietest endpoint; a live client always talks.
      let oldestKey: string | null = null;
      let oldestSeen = Infinity;
      for (const [k, v] of this.learned) {
        if (v.lastSeen < oldestSeen) {
          oldestSeen = v.lastSeen;
          oldestKey = k;
        }
      }
      if (oldestKey) this.learned.delete(oldestKey);
    }
    this.learned.set(key, entry);
  }

  private inject(msg: Uint8Array): void {
    const out = this.allowCommands ? new Uint8Array(msg) : readOnlyFrames(msg);
    if (!out || out.length === 0) return;
    this.injectedBytes += out.length;
    this.injector?.(out);
  }

  /** Pairing mode: nothing is served or obeyed that does not come out of an encrypted session. */
  private handlePaired(msg: Buffer, key: string, ep: TeeEndpoint, now: number): void {
    const got = parseFrame(msg);
    if (!got) {
      if (msg.toString('latin1', 0, PAIR_MAGIC.length) === PAIR_MAGIC) this.refuseOutdated(ep, now);
      return;
    }
    switch (got.type) {
      case 'H':
        this.handleHello(got.body, key, ep, now);
        return;
      case 'R':
        this.handleJoinRequest(got.body, key, ep, now);
        return;
      case 'V':
        this.handleReveal(got.body, key, now);
        return;
      case 'D': {
        const plain = this.open(key, got.body);
        if (plain) this.handlePlain(plain, key, ep, now);
        return;
      }
      default:
    }
  }

  private open(key: string, body: Buffer): Buffer | null {
    const slot = this.sessions.get(key);
    if (!slot) return null;
    const plain = slot.live?.open(body) ?? null;
    if (plain || !slot.next) return plain;
    const first = slot.next.session.open(body);
    if (first) {
      slot.live = slot.next.session;
      slot.next = null;
    }
    return first;
  }

  private handlePlain(plain: Buffer, key: string, ep: TeeEndpoint, now: number): void {
    const paired = this.learned.get(key);
    if (paired) paired.lastSeen = now;
    if (plain.toString('latin1', 0, PAIR_MAGIC.length) !== PAIR_MAGIC) {
      if (paired) this.inject(plain);
      return;
    }
    const line = plain.toString('utf8', PAIR_MAGIC.length);
    if (line.startsWith('GGET ')) {
      if (paired) this.sendGuides(ep, line.slice(5));
      return;
    }
    if (!line.startsWith('HELLO')) return;
    const name = line.slice(6).trim().slice(0, PAIR_NAME_MAX) || undefined;
    if (paired) {
      if (name) paired.name = name;
    } else {
      this.learn(key, { ...ep, name, connectedAt: now, lastSeen: now });
      this.sendHeartbeatTo(ep);
      this.changed();
    }
    if (now - this.secretChangedAt < SECRET_REPEAT_MS) this.welcome(ep);
    else this.sendAck(ep);
  }

  private refuseOutdated(ep: TeeEndpoint, now: number): void {
    this.socket?.send(Buffer.from(`${PAIR_MAGIC}DENIED`, 'latin1'), ep.port, ep.host, () => {});
    const known = this.outdated?.host === ep.host;
    this.outdated = { host: ep.host, at: now };
    if (!known) this.changed();
  }

  private slotFor(key: string): SessionSlot | null {
    const existing = this.sessions.get(key);
    if (existing) return existing;
    if (this.sessions.size >= MAX_SESSIONS) return null;
    const slot: SessionSlot = { live: null, next: null };
    this.sessions.set(key, slot);
    return slot;
  }

  private handleHello(body: Buffer, key: string, ep: TeeEndpoint, now: number): void {
    const secret = this.pairToken;
    if (!secret) return;
    const slot = this.sessions.get(key);
    // The answer got lost: repeat it, a second one would leave the two sides with different keys.
    if (slot?.next && body.subarray(0, slot.next.cpub.length).equals(slot.next.cpub)) {
      slot.next.at = now;
      this.sendRaw(ep, slot.next.reply);
      return;
    }
    const answer = answerHello(Buffer.from(secret, 'base64url'), body);
    if (!answer) return;
    const target = slot ?? this.slotFor(key);
    if (!target) return;
    target.next = { ...answer, at: now };
    this.sendRaw(ep, answer.reply);
  }

  private handleJoinRequest(body: Buffer, key: string, ep: TeeEndpoint, now: number): void {
    const req = parseJoinRequest(body);
    if (!req || this.learned.has(key)) return;
    const existing = this.pending.get(key);
    if (existing) {
      // Never replaced: what the pilot compared must be what gets allowed.
      if (!existing.commit.equals(req.commit)) return;
      existing.lastSeen = now;
      this.sendRaw(ep, joinOffer(existing.commit, existing.keys));
      return;
    }
    this.newJoins = this.newJoins.filter((at) => at > now - NEW_JOINS_WINDOW_MS);
    if (this.pending.size >= MAX_PENDING || this.newJoins.length >= MAX_NEW_JOINS) return;
    this.newJoins.push(now);
    const keys = newLinkKeyPair();
    const name = req.name.trim().slice(0, PAIR_NAME_MAX) || ep.host;
    this.pending.set(key, { ...ep, name, commit: req.commit, keys, accepted: null, requestedAt: now, lastSeen: now });
    this.sendRaw(ep, joinOffer(req.commit, keys));
  }

  private handleReveal(body: Buffer, key: string, now: number): void {
    const req = this.pending.get(key);
    if (!req) {
      // Approved already; the answer was lost, so repeat it.
      const paired = this.learned.get(key);
      if (paired) this.welcome(paired);
      return;
    }
    req.lastSeen = now;
    if (req.accepted) return;
    req.accepted = acceptReveal(req.commit, req.keys, body);
    if (req.accepted) this.changed();
  }

  private welcome(ep: TeeEndpoint): void {
    this.sendNotice(ep, `SECRET ${this.pairToken}`);
    this.sendAck(ep);
  }

  /** The pilot compared the digits and allowed a join request: hand over the secret, start serving. */
  approve(host: string, port: number, code: string): TeeStatus {
    const key = `${host}:${port}`;
    const req = this.pending.get(key);
    if (req?.accepted && req.accepted.code === code && this.pairToken) {
      const slot = this.slotFor(key);
      if (!slot) return this.status();
      slot.live = req.accepted.session;
      slot.next = null;
      this.pending.delete(key);
      const now = Date.now();
      this.learn(key, { host, port, name: req.name, connectedAt: now, lastSeen: now });
      this.welcome({ host, port });
      this.sendHeartbeatTo({ host, port });
      this.changed();
    }
    return this.status();
  }

  deny(host: string, port: number): TeeStatus {
    const key = `${host}:${port}`;
    const req = this.pending.get(key);
    if (req) {
      this.pending.delete(key);
      if (req.accepted) this.sendRaw({ host, port }, req.accepted.session.seal(Buffer.from(`${PAIR_MAGIC}DENIED`, 'latin1')));
      this.blocked.add(key);
      this.changed();
    }
    return this.status();
  }

  private sendRaw(ep: TeeEndpoint, data: Uint8Array): void {
    this.socket?.send(data, ep.port, ep.host, (err) => {
      if (err) this.lastError = err.message;
    });
  }

  /** To a paired device always encrypted; without a session nothing leaves. */
  private sendTo(ep: TeeEndpoint, data: Uint8Array): void {
    if (!this.pairToken) {
      this.sendRaw(ep, data);
      return;
    }
    const session = this.sessions.get(`${ep.host}:${ep.port}`)?.live;
    if (session) this.sendRaw(ep, session.seal(data));
  }

  private sendNotice(ep: TeeEndpoint, body: string): void {
    this.sendTo(ep, Buffer.from(`${PAIR_MAGIC}${body}`, 'latin1'));
  }

  private sendAck(ep: TeeEndpoint): void {
    this.sendNotice(ep, `OK ${this.allowCommands ? 'rw' : 'ro'}`);
  }

  /** Survives start/stop, so a phone that pairs later still gets the markers. */
  setGuides(snapshot: GuideSnapshot): void {
    if (this.guides?.rev === snapshot.rev) return;
    this.guides = snapshot;
    this.announceGuides();
  }

  private announceGuides(): void {
    if (!this.pairToken || !this.guides) return;
    for (const ep of this.learned.values()) this.sendNotice(ep, `GUIDES ${this.guides.rev}`);
  }

  /** In small bursts: a large list sent at once overruns the phone's receive buffer. */
  private sendGuides(ep: TeeEndpoint, request: string): void {
    const snapshot = this.guides;
    const wanted = snapshot && requestedChunks(request, snapshot);
    if (!snapshot || !wanted) return;
    const burst = (from: number): void => {
      if (!this.socket || this.guides !== snapshot) return;
      for (const i of wanted.slice(from, from + GUIDE_BURST)) {
        const head = Buffer.from(`${PAIR_MAGIC}GDATA ${snapshot.rev} ${i} ${snapshot.chunks.length} `, 'latin1');
        this.sendTo(ep, Buffer.concat([head, snapshot.chunks[i]!]));
      }
      if (from + GUIDE_BURST < wanted.length) setTimeout(() => burst(from + GUIDE_BURST), GUIDE_BURST_GAP_MS);
    };
    burst(0);
  }

  /** Toggle co-pilot commands at runtime; every paired phone is told at once. */
  setAllowCommands(allow: boolean): TeeStatus {
    this.allowCommands = allow;
    if (this.pairToken) for (const ep of this.learned.values()) this.sendAck(ep);
    return this.status();
  }

  /** Drop a client for good: it knows the QR secret, so everyone else gets a new one. */
  kick(host: string, port: number): TeeStatus {
    const key = `${host}:${port}`;
    if (this.pairToken) this.sendNotice({ host, port }, 'KICKED');
    this.learned.delete(key);
    this.sessions.delete(key);
    this.blocked.add(key);
    if (this.pairToken) {
      this.pairToken = randomBytes(LINK_SECRET_BYTES).toString('base64url');
      this.secretChangedAt = Date.now();
      for (const ep of this.learned.values()) this.sendNotice(ep, `SECRET ${this.pairToken}`);
      for (const slot of this.sessions.values()) slot.next = null;
    }
    this.changed();
    return this.status();
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pairToken) for (const ep of this.learned.values()) this.sendNotice(ep, 'BYE');
    this.sessions.clear();
    this.outdated = null;
    const socket = this.socket;
    this.socket = null;
    this.listenPort = null;
    this.learned.clear();
    this.pending.clear();
    if (socket) {
      await new Promise<void>((resolve) => socket.close(() => resolve()));
    }
  }

  /** Our own presence announcement: a GCS, explicitly not an autopilot. */
  private heartbeatFrame(): Uint8Array {
    const seq = this.heartbeatSeq;
    this.heartbeatSeq = (this.heartbeatSeq + 1) & 0xff;
    const payload = serializeHeartbeat({
      type: MavType.MAV_TYPE_GCS,
      autopilot: MavAutopilot.MAV_AUTOPILOT_INVALID,
      baseMode: 0,
      customMode: 0,
      systemStatus: 4, // MAV_STATE_ACTIVE
      mavlinkVersion: 3,
    });
    return serializeV2(HEARTBEAT_MSGID, payload, HEARTBEAT_CRC_EXTRA, { sequence: seq });
  }

  private sendHeartbeatTo(ep: TeeEndpoint): void {
    this.sendTo(ep, this.heartbeatFrame());
  }

  /** Heartbeat every endpoint, configured or learned; no-op unless running. */
  private sendHeartbeat(): void {
    if (!this.socket) return;
    this.expireLearned();
    for (const ep of this.endpoints) this.sendHeartbeatTo(ep);
    for (const ep of this.learned.values()) this.sendHeartbeatTo(ep);
    this.announceGuides();
  }

  /** Called with every raw inbound vehicle chunk; no-op unless running. */
  forward(data: Uint8Array): void {
    if (!this.socket) return;
    this.forwardedBytes += data.length;
    this.expireLearned();
    for (const ep of this.endpoints) this.sendTo(ep, data);
    for (const ep of this.learned.values()) this.sendTo(ep, data);
  }

  private expireLearned(): void {
    const now = Date.now();
    let dropped = false;
    for (const [key, ep] of this.learned) {
      if (ep.lastSeen < now - LEARNED_TTL_MS) {
        this.learned.delete(key);
        dropped = true;
      }
    }
    for (const [key, req] of this.pending) {
      if (req.lastSeen < now - PENDING_TTL_MS) {
        this.pending.delete(key);
        dropped = true;
      }
    }
    for (const [key, slot] of this.sessions) {
      if (slot.next && slot.next.at < now - PENDING_TTL_MS) slot.next = null;
      if (!slot.next && !this.learned.has(key)) this.sessions.delete(key);
    }
    if (this.outdated && this.outdated.at < now - OUTDATED_NOTICE_MS) {
      this.outdated = null;
      dropped = true;
    }
    if (dropped) queueMicrotask(() => this.changed());
  }

  status(): TeeStatus {
    this.expireLearned();
    return {
      running: this.socket !== null,
      listenPort: this.listenPort,
      endpoints: [...this.endpoints],
      learned: [...this.learned.values()].map((e) => ({ ...e })),
      forwardedBytes: this.forwardedBytes,
      injectedBytes: this.injectedBytes,
      lastError: this.lastError,
      pairToken: this.socket ? this.pairToken : null,
      allowCommands: this.allowCommands,
      pending: [...this.pending.values()].flatMap(({ host, port, name, requestedAt, lastSeen, accepted }) =>
        accepted ? [{ host, port, name, requestedAt, lastSeen, code: accepted.code }] : []),
      outdated: this.outdated && { ...this.outdated },
    };
  }
}

export const mavlinkTee = new MavlinkTee();
/** ArduDeck app pairing, separate from the manual forward so neither stops the other. */
export const phoneRelay = new MavlinkTee();
