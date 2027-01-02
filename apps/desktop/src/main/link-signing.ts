import type { Transport } from '@ardudeck/comms';
import { MAVLINK_SIGNATURE_BLOCK_LEN, MESSAGE_REGISTRY, SETUP_SIGNING_ID, serializeV2, verifySignature, type MAVLinkPacket } from '@ardudeck/mavlink-ts';

/** Heartbeats in a row that say otherwise before a link's key is dropped or reported missing. */
const AGAINST = 3;
const SIGNED_FLAG = 0x01;

interface Frame { msgid: number; payload: Uint8Array; sysid: number; compid: number; seq: number; signed: boolean }

/** The one MAVLink frame in these bytes; null when they are anything else. */
function readFrame(b: Uint8Array): Frame | null {
  if (b[0] === 0xfd && b.length >= 12) {
    const len = b[1]!;
    const signed = (b[2]! & SIGNED_FLAG) !== 0;
    if (b.length !== 12 + len + (signed ? MAVLINK_SIGNATURE_BLOCK_LEN : 0)) return null;
    return { msgid: b[7]! | (b[8]! << 8) | (b[9]! << 16), payload: b.subarray(10, 10 + len), seq: b[4]!, sysid: b[5]!, compid: b[6]!, signed };
  }
  if (b[0] === 0xfe && b.length >= 8 && b.length === 8 + b[1]!) {
    return { msgid: b[5]!, payload: b.subarray(6, 6 + b[1]!), seq: b[2]!, sysid: b[3]!, compid: b[4]!, signed: false };
  }
  return null;
}

/** Frames other programs send through ArduDeck. They never get our signature. */
const foreignFrames = new WeakSet<Uint8Array>();
export function markForeign(bytes: Uint8Array): Uint8Array {
  foreignFrames.add(bytes);
  return bytes;
}

export type LinkSigningChange = 'keyFound' | 'keyMissing' | 'signingStopped' | null;

const sameKey = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Signing of one extra link. A server between the vehicle and ArduDeck signs with a key of its own,
 * while the radio beside it is not signed at all, so each link goes by what arrives on it.
 */
export class LinkSigner {
  private key: Uint8Array | null = null;
  private heard = false;
  private unsigned = 0;
  private unmatched = 0;
  private other = 0;
  private missing = false;

  constructor(
    private readonly activeKey: () => Uint8Array | null,
    private readonly keys: () => readonly Uint8Array[],
    private readonly linkId: () => number,
  ) {}

  get hasKey(): boolean { return this.currentKey() !== null; }
  get silent(): boolean { return !this.heard; }

  /** The link's key while the pilot still has it: one that was removed signs nothing any more. */
  private currentKey(): Uint8Array | null {
    const key = this.key;
    if (key && !this.keys().some((k) => sameKey(k, key))) this.key = null;
    return this.key;
  }

  /** A heartbeat of the vehicle on this link. */
  async noteHeartbeat(p: MAVLinkPacket): Promise<LinkSigningChange> {
    if (!p.crcValidated) return null;
    this.heard = true;
    const current = this.currentKey();
    if (!p.isSigned || !p.signature) {
      this.unmatched = 0;
      this.other = 0;
      if (!current || ++this.unsigned < AGAINST) return null;
      this.key = null;
      return 'signingStopped';
    }
    this.unsigned = 0;
    const data = p.buffer.slice(0, p.buffer.length - MAVLINK_SIGNATURE_BLOCK_LEN);
    if (current && await verifySignature(current, data, p.signature, true)) {
      this.unmatched = 0;
      this.other = 0;
      return null;
    }
    const active = this.activeKey();
    for (const key of this.keys()) {
      if (current && sameKey(key, current)) continue;
      // Any other key than the active one has to come with a fresh stamp, or an old recording could pick which key signs here.
      if (!(await verifySignature(key, data, p.signature, active !== null && sameKey(key, active)))) continue;
      this.unmatched = 0;
      // Two vehicles with keys of their own can share a link: it changes only when its present key is no longer heard.
      if (current && ++this.other < AGAINST) return null;
      this.key = key;
      this.other = 0;
      this.missing = false;
      return 'keyFound';
    }
    if (++this.unmatched < AGAINST) return null;
    this.key = null;
    if (this.missing) return null;
    this.missing = true;
    return 'keyMissing';
  }

  /** The bytes as this link needs them; null when the other side would refuse them. */
  outgoing(bytes: Uint8Array): Uint8Array | null {
    // Some servers stay silent until they get a signed packet. Only the active key is tried: a stranger learns nothing of the others.
    const key = this.currentKey() ?? (this.heard ? null : this.activeKey());
    if (!key) return bytes;
    const f = readFrame(bytes);
    // An unsigned packet makes a signing server drop the whole session, so another program's stays here.
    if (foreignFrames.has(bytes)) return f?.signed ? bytes : null;
    if (!f || f.msgid === SETUP_SIGNING_ID) return bytes;
    const crcExtra = MESSAGE_REGISTRY.get(f.msgid)?.crcExtra;
    if (crcExtra === undefined) return bytes;
    return serializeV2(f.msgid, f.payload, crcExtra, { sysid: f.sysid, compid: f.compid, sequence: f.seq, sign: true, signingKey: key, linkId: this.linkId() });
  }
}

/** The same transport, with everything written to it signed the way this link needs it. */
export function signedTransport(transport: Transport, signer: LinkSigner): Transport {
  return new Proxy(transport, {
    get(target, prop) {
      if (prop === 'write') {
        return async (data: Uint8Array, ...rest: unknown[]) => {
          const out = signer.outgoing(data);
          if (out) await (target.write as (d: Uint8Array, ...r: unknown[]) => Promise<void>).call(target, out, ...rest);
        };
      }
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}
