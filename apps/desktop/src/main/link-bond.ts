import type { Transport } from '@ardudeck/comms';
import type { MAVLinkPacket } from '@ardudeck/mavlink-ts';
import { t } from '../shared/i18n/index.js';
import type { BondLinkKind, BondMemberStatus, LinkBondEvent, LinkBondStatus } from '../shared/ipc-channels.js';

export type { BondLinkKind, BondMemberStatus, LinkBondEvent, LinkBondStatus };


interface StatBucket { second: number; rx: number; lost: number }

interface Member {
  id: string;
  label: string;
  kind: BondLinkKind;
  isOrigin: boolean;
  order: number;
  transport: Transport;
  lastRxAt: number | null;
  aliveSince: number | null;
  wasAlive: boolean;
  everAlive: boolean;
  lastSeq: Map<string, number>;
  buckets: StatBucket[];
  rttMs: number | null;
  rssi: number | null;
  remRssi: number | null;
}

const MSG_SET_MODE = 11;
const MSG_RADIO_STATUS = 109;
const MSG_TIMESYNC = 111;
const MSG_COMMAND_INT = 75;
const MSG_COMMAND_LONG = 76;

/** Commands that must reach the aircraft even when the active link is failing right now. */
const SAFETY_COMMANDS = new Set([
  20, // NAV_RETURN_TO_LAUNCH
  21, // NAV_LAND
  176, // DO_SET_MODE
  185, // DO_FLIGHTTERMINATION
  400, // COMPONENT_ARM_DISARM
]);

const STAT_SECONDS = 5;

/** msgid and payload of a framed MAVLink v1/v2 packet, without parsing the whole frame. */
function frameMessage(frame: Uint8Array): { msgid: number; payload: Uint8Array } | null {
  if (frame[0] === 0xfd && frame.length >= 12) {
    const len = frame[1]!;
    return { msgid: frame[7]! | (frame[8]! << 8) | (frame[9]! << 16), payload: frame.subarray(10, 10 + len) };
  }
  if (frame[0] === 0xfe && frame.length >= 8) {
    const len = frame[1]!;
    return { msgid: frame[5]!, payload: frame.subarray(6, 6 + len) };
  }
  return null;
}

/** True for frames that go out on every live link: mode changes, RTL, land, arm/disarm, termination. */
export function isSafetyFrame(frame: Uint8Array): boolean {
  const m = frameMessage(frame);
  if (!m) return false;
  if (m.msgid === MSG_SET_MODE) return true;
  if (m.msgid !== MSG_COMMAND_LONG && m.msgid !== MSG_COMMAND_INT) return false;
  // Both messages keep the uint16 command at payload offset 28 (v2 may truncate trailing zeros).
  const command = (m.payload[28] ?? 0) | ((m.payload[29] ?? 0) << 8);
  return SAFETY_COMMANDS.has(command);
}

/** Link-independent packet key; trailing zeros dropped so v2-truncated and full copies match. */
function packetIdentity(p: MAVLinkPacket): string {
  let end = p.payload.length;
  while (end > 0 && p.payload[end - 1] === 0) end--;
  let h = 0x811c9dc5;
  for (let i = 0; i < end; i++) {
    h ^= p.payload[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return `${p.sysid}.${p.compid}.${p.msgid}.${p.seq}.${end}.${(h >>> 0).toString(36)}`;
}

/** Remembers recently seen packets so the copy arriving on a second link is dropped. */
export class PacketDeduper {
  private seen = new Map<string, number>();
  private lastPrune = 0;

  constructor(private readonly windowMs = 3000) {}

  /** True when this packet already arrived (on any link) within the window. */
  isDuplicate(p: MAVLinkPacket, now: number): boolean {
    if (now - this.lastPrune > 500) this.prune(now);
    const key = packetIdentity(p);
    const at = this.seen.get(key);
    if (at !== undefined && now - at < this.windowMs) return true;
    this.seen.set(key, now);
    return false;
  }

  private prune(now: number): void {
    this.lastPrune = now;
    for (const [k, t] of this.seen) {
      if (now - t >= this.windowMs) this.seen.delete(k);
      else break;
    }
  }

  clear(): void {
    this.seen.clear();
  }
}

export interface LinkBondOptions {
  sysid: number;
  now?: () => number;
  /** A link with no vehicle packet for this long counts as lost (QGroundControl uses 3.5 s). */
  aliveMs?: number;
  /** A better link must be alive this long before traffic moves back to it. */
  recoverHoldMs?: number;
}

/** One vehicle over several links: first copy of each packet wins, safety commands go on every live link. */
export class LinkBond {
  readonly sysid: number;
  private readonly now: () => number;
  private readonly aliveMs: number;
  private readonly recoverHoldMs: number;
  private readonly members = new Map<string, Member>();
  private readonly deduper = new PacketDeduper();
  private readonly probes = new Map<string, { id: string; sentAt: number }>();
  private nextOrder = 0;
  private activeId: string | null = null;
  private pinnedId: string | null = null;
  private allLostReported = false;

  constructor(opts: LinkBondOptions) {
    this.sysid = opts.sysid;
    this.now = opts.now ?? Date.now;
    this.aliveMs = opts.aliveMs ?? 3500;
    this.recoverHoldMs = opts.recoverHoldMs ?? 5000;
  }

  get size(): number {
    return this.members.size;
  }

  has(id: string): boolean {
    return this.members.has(id);
  }

  addMember(id: string, transport: Transport, label: string, kind: BondLinkKind, isOrigin = false, seenAt: number | null = null): void {
    if (this.members.has(id)) return;
    this.members.set(id, {
      id, label, kind, isOrigin, transport,
      order: isOrigin ? -1 : this.nextOrder++,
      lastRxAt: seenAt, aliveSince: seenAt, wasAlive: seenAt !== null, everAlive: seenAt !== null,
      lastSeq: new Map(), buckets: [], rttMs: null, rssi: null, remRssi: null,
    });
    if (this.activeId === null) this.activeId = id;
  }

  /** Removes a link; returns the switch event when it was the active one and another can take over. */
  removeMember(id: string): LinkBondEvent | null {
    if (!this.members.delete(id)) return null;
    if (this.pinnedId === id) this.pinnedId = null;
    for (const [k, v] of this.probes) if (v.id === id) this.probes.delete(k);
    if (this.activeId !== id) return null;
    const next = this.preferred(this.now(), true);
    this.activeId = next?.id ?? null;
    return next ? { type: 'switched', fromId: id, toId: next.id, reason: 'lost' } : null;
  }

  transportOf(id: string): Transport | null {
    return this.members.get(id)?.transport ?? null;
  }

  get activeTransport(): Transport | null {
    return this.activeId ? this.members.get(this.activeId)?.transport ?? null : null;
  }

  get active(): string | null {
    return this.activeId;
  }

  /** True for the first copy of a packet; RADIO_STATUS is per radio, so only the active link's passes. */
  accept(id: string, p: MAVLinkPacket): boolean {
    const m = this.members.get(id);
    if (!m) return false;
    const t = this.now();

    if (p.msgid === MSG_RADIO_STATUS) {
      m.rssi = p.payload[4] ?? null;
      m.remRssi = p.payload[5] ?? null;
      return id === this.activeId;
    }

    if (p.msgid === MSG_TIMESYNC && this.isProbeReply(p, t)) return false;

    if (p.sysid === this.sysid) {
      m.lastRxAt = t;
      if (m.aliveSince === null) m.aliveSince = t;
      this.countSeq(m, p, t);
    }

    return !this.deduper.isDuplicate(p, t);
  }

  private countSeq(m: Member, p: MAVLinkPacket, t: number): void {
    const stream = `${p.sysid}.${p.compid}`;
    const last = m.lastSeq.get(stream);
    m.lastSeq.set(stream, p.seq);
    let lost = 0;
    if (last !== undefined) {
      const gap = (p.seq - last - 1) & 0xff;
      // A huge gap is a restart or a reordered packet, not 200 lost ones.
      if (gap < 128) lost = gap;
    }
    const second = Math.floor(t / 1000);
    let b = m.buckets[m.buckets.length - 1];
    if (!b || b.second !== second) {
      b = { second, rx: 0, lost: 0 };
      m.buckets.push(b);
      while (m.buckets.length > STAT_SECONDS + 1) m.buckets.shift();
    }
    b.rx++;
    b.lost += lost;
  }

  /** Writes a framed packet: on the active link, or on every live link for safety commands. */
  async write(frame: Uint8Array): Promise<void> {
    const targets = this.writeTargets(frame);
    if (targets.length === 0) throw new Error(t('main:linkBond.noOpenLink'));
    const results = await Promise.allSettled(targets.map((tr) => tr.write(frame)));
    if (results.every((r) => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason;
  }

  writeTargets(frame: Uint8Array): Transport[] {
    const open = [...this.members.values()].filter((m) => m.transport.isOpen);
    if (isSafetyFrame(frame)) {
      const t = this.now();
      const live = open.filter((m) => this.isAlive(m, t));
      return (live.length > 0 ? live : open).map((m) => m.transport);
    }
    const active = this.activeId ? this.members.get(this.activeId) : undefined;
    if (active?.transport.isOpen) return [active.transport];
    return open.slice(0, 1).map((m) => m.transport);
  }

  /** Every open link, for traffic every link needs (the GCS heartbeat). */
  allTransports(): Transport[] {
    return [...this.members.values()].filter((m) => m.transport.isOpen).map((m) => m.transport);
  }

  /** Records a TIMESYNC probe sent on link `id` with this ts1, so its reply measures that link. */
  noteProbe(id: string, ts1: bigint): void {
    this.probes.set(ts1.toString(), { id, sentAt: this.now() });
    if (this.probes.size > 64) this.probes.delete(this.probes.keys().next().value!);
  }

  private isProbeReply(p: MAVLinkPacket, t: number): boolean {
    if (p.payload.length < 16) return false;
    const view = new DataView(p.payload.buffer, p.payload.byteOffset, p.payload.byteLength);
    const tc1 = view.getBigInt64(0, true);
    if (tc1 === 0n) return false;
    const ts1 = view.getBigInt64(8, true).toString();
    const probe = this.probes.get(ts1);
    if (!probe) return false;
    this.probes.delete(ts1);
    const m = this.members.get(probe.id);
    if (m) m.rttMs = t - probe.sentAt;
    return true;
  }

  pin(id: string | null): LinkBondEvent | null {
    if (id !== null && !this.members.has(id)) return null;
    this.pinnedId = id;
    if (id === null || id === this.activeId) return null;
    const from = this.activeId;
    this.activeId = id;
    return { type: 'switched', fromId: from, toId: id, reason: 'manual' };
  }

  private isAlive(m: Member, t: number): boolean {
    return m.lastRxAt !== null && t - m.lastRxAt < this.aliveMs;
  }

  /** The link traffic should be on: the pinned one while it lives, else the highest-priority live link. */
  private preferred(t: number, ignoreHold = false): Member | null {
    const pinned = this.pinnedId ? this.members.get(this.pinnedId) : undefined;
    if (pinned && this.isAlive(pinned, t)) return pinned;
    const live = [...this.members.values()]
      .filter((m) => this.isAlive(m, t) && (ignoreHold || m.id === this.activeId || (m.aliveSince !== null && t - m.aliveSince >= this.recoverHoldMs)))
      .sort((a, b) => a.order - b.order);
    return live[0] ?? null;
  }

  /** Run about twice a second. Returns what changed, for notices. */
  evaluate(): LinkBondEvent[] {
    const t = this.now();
    const events: LinkBondEvent[] = [];
    for (const m of this.members.values()) {
      const alive = this.isAlive(m, t);
      if (!alive) m.aliveSince = null;
      if (alive !== m.wasAlive) {
        if (!alive) events.push({ type: 'lost', id: m.id });
        else if (m.everAlive) events.push({ type: 'regained', id: m.id });
        if (alive) m.everAlive = true;
        m.wasAlive = alive;
      }
    }

    const active = this.activeId ? this.members.get(this.activeId) : undefined;
    const activeAlive = !!active && this.isAlive(active, t);
    const anyAlive = [...this.members.values()].some((m) => this.isAlive(m, t));

    if (!anyAlive) {
      if (!this.allLostReported && [...this.members.values()].some((m) => m.lastRxAt !== null)) {
        this.allLostReported = true;
        events.push({ type: 'allLost' });
      }
      return events;
    }
    this.allLostReported = false;

    if (!activeAlive) {
      const next = this.preferred(t, true);
      if (next && next.id !== this.activeId) {
        events.push({ type: 'switched', fromId: this.activeId, toId: next.id, reason: 'lost' });
        this.activeId = next.id;
      }
      return events;
    }

    const best = this.preferred(t);
    if (best && best.id !== this.activeId && (this.pinnedId === null || this.pinnedId === best.id)) {
      if (this.pinnedId === best.id || best.order < active!.order) {
        events.push({ type: 'switched', fromId: this.activeId, toId: best.id, reason: 'recovered' });
        this.activeId = best.id;
      }
    }
    return events;
  }

  status(): LinkBondStatus {
    const t = this.now();
    const nowSecond = Math.floor(t / 1000);
    const members = [...this.members.values()]
      .sort((a, b) => a.order - b.order)
      .map((m): BondMemberStatus => {
        const recent = m.buckets.filter((b) => b.second < nowSecond && b.second >= nowSecond - STAT_SECONDS);
        const rx = recent.reduce((s, b) => s + b.rx, 0);
        const lost = recent.reduce((s, b) => s + b.lost, 0);
        const alive = this.isAlive(m, t);
        return {
          id: m.id,
          label: m.label,
          kind: m.kind,
          isOrigin: m.isOrigin,
          active: m.id === this.activeId,
          alive,
          lastRxAgeMs: m.lastRxAt === null ? null : t - m.lastRxAt,
          rxRate: recent.length > 0 ? rx / STAT_SECONDS : 0,
          loss: rx + lost > 0 ? lost / (rx + lost) : alive ? 0 : 1,
          rttMs: m.rttMs,
          rssi: m.rssi,
          remRssi: m.remRssi,
        };
      });
    return { sysid: this.sysid, activeId: this.activeId, pinnedId: this.pinnedId, members };
  }

  clear(): void {
    this.members.clear();
    this.deduper.clear();
    this.probes.clear();
    this.activeId = null;
    this.pinnedId = null;
  }
}
