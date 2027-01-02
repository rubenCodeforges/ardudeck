// Encrypted ArduDeck Link, shared with the mobile app (lib/core/connection/link_secure.dart).
// Every datagram: 0xAD 0x02 <type> <body>.
//   QR:     H cpub mac           -> W cpub spub mac         (mac proves both sides know the QR secret)
//   Nearby: R commit name        -> P commit spub           (the client commits to its key first)
//           V cpub rand          (both screens then show the same 6 digits, the pilot compares them)
//   Data:   D counter aes-gcm    (vehicle bytes and "ADPAIR1 ..." lines, both directions)
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from 'node:crypto';

const MAGIC = 0xad;
const VERSION = 0x02;
const HEAD = 3;
const COUNTER = 8;
const TAG = 16;
const KEY = 32;
const MAC = 16;
const REPLAY_WINDOW = 1024;

export const LINK_SECRET_BYTES = 32;
export type LinkFrameType = 'H' | 'W' | 'R' | 'P' | 'V' | 'D';

const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');

export interface LinkKeyPair {
  pub: Buffer;
  priv: KeyObject;
}

export function newLinkKeyPair(): LinkKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { pub: publicKey.export({ type: 'spki', format: 'der' }).subarray(-KEY), priv: privateKey };
}

export function frame(type: LinkFrameType, ...parts: Uint8Array[]): Buffer {
  return Buffer.concat([Buffer.from([MAGIC, VERSION, type.charCodeAt(0)]), ...parts]);
}

/** The frame type and body, or null when the datagram is not from the encrypted link. */
export function parseFrame(data: Uint8Array): { type: LinkFrameType; body: Buffer } | null {
  if (data.length < HEAD || data[0] !== MAGIC || data[1] !== VERSION) return null;
  const type = String.fromCharCode(data[2]!);
  if (!'HWRPVD'.includes(type)) return null;
  return { type: type as LinkFrameType, body: Buffer.from(data.buffer, data.byteOffset + HEAD, data.length - HEAD) };
}

const sha256 = (...parts: Uint8Array[]): Buffer => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length: number): Buffer {
  return Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(info, 'utf8'), length));
}

function dh(own: LinkKeyPair, peer: Uint8Array): Buffer {
  const publicKey = createPublicKey({ key: Buffer.concat([X25519_SPKI, peer]), format: 'der', type: 'spki' });
  const shared = diffieHellman({ privateKey: own.priv, publicKey });
  if (shared.every((b) => b === 0)) throw new Error('bad peer key'); // i18n-exempt: internal
  return shared;
}

function qrMac(secret: Uint8Array, label: string, ...parts: Uint8Array[]): Buffer {
  const key = hkdf(secret, Buffer.alloc(0), 'ardudeck-link2 auth', KEY);
  return createHmac('sha256', key).update(label, 'utf8').update(Buffer.concat(parts)).digest().subarray(0, MAC);
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);

/** One direction pair of keys with a counter per datagram; repeated or old datagrams are refused. */
export class LinkSession {
  private sent = 0n;
  private highest = -1n;
  private seen = new Set<bigint>();

  constructor(private readonly sendKey: Buffer, private readonly recvKey: Buffer) {}

  seal(plain: Uint8Array): Buffer {
    const counter = Buffer.alloc(COUNTER);
    counter.writeBigUInt64BE(this.sent++);
    const head = frame('D', counter);
    const cipher = createCipheriv('aes-256-gcm', this.sendKey, Buffer.concat([Buffer.alloc(4), counter]));
    cipher.setAAD(head);
    return Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  }

  open(body: Buffer): Buffer | null {
    if (body.length < COUNTER + TAG) return null;
    const counterBytes = body.subarray(0, COUNTER);
    const counter = counterBytes.readBigUInt64BE();
    if (counter <= this.highest - BigInt(REPLAY_WINDOW) || this.seen.has(counter)) return null;
    let plain: Buffer;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.recvKey, Buffer.concat([Buffer.alloc(4), counterBytes]));
      decipher.setAAD(frame('D', counterBytes));
      decipher.setAuthTag(body.subarray(body.length - TAG));
      plain = Buffer.concat([decipher.update(body.subarray(COUNTER, body.length - TAG)), decipher.final()]);
    } catch {
      return null;
    }
    this.seen.add(counter);
    if (counter > this.highest) this.highest = counter;
    if (this.seen.size > REPLAY_WINDOW * 2) {
      for (const c of this.seen) if (c <= this.highest - BigInt(REPLAY_WINDOW)) this.seen.delete(c);
    }
    return plain;
  }
}

function session(shared: Buffer, secret: Uint8Array, transcript: Buffer, role: 'client' | 'server'): LinkSession {
  const keys = hkdf(Buffer.concat([shared, secret]), transcript, 'ardudeck-link2 keys', KEY * 2);
  const c2s = keys.subarray(0, KEY);
  const s2c = keys.subarray(KEY);
  return role === 'client' ? new LinkSession(c2s, s2c) : new LinkSession(s2c, c2s);
}

const qrTranscript = (cpub: Uint8Array, spub: Uint8Array): Buffer => sha256(Buffer.from('qr'), cpub, spub);

// QR flow

export function clientHello(secret: Uint8Array, keys: LinkKeyPair): Buffer {
  return frame('H', keys.pub, qrMac(secret, 'H', keys.pub));
}

/** Checks a hello and answers it; null when the sender does not know the secret. */
export function answerHello(secret: Uint8Array, body: Buffer): { cpub: Buffer; reply: Buffer; session: LinkSession } | null {
  if (body.length !== KEY + MAC) return null;
  const cpub = Buffer.from(body.subarray(0, KEY));
  if (!same(body.subarray(KEY), qrMac(secret, 'H', cpub))) return null;
  const own = newLinkKeyPair();
  try {
    return {
      cpub,
      reply: frame('W', cpub, own.pub, qrMac(secret, 'W', cpub, own.pub)),
      session: session(dh(own, cpub), secret, qrTranscript(cpub, own.pub), 'server'),
    };
  } catch {
    return null;
  }
}

export function finishHello(secret: Uint8Array, keys: LinkKeyPair, body: Buffer): LinkSession | null {
  if (body.length !== KEY * 2 + MAC) return null;
  const cpub = body.subarray(0, KEY);
  const spub = body.subarray(KEY, KEY * 2);
  if (!same(cpub, keys.pub) || !same(body.subarray(KEY * 2), qrMac(secret, 'W', cpub, spub))) return null;
  try {
    return session(dh(keys, spub), secret, qrTranscript(cpub, spub), 'client');
  } catch {
    return null;
  }
}

// Nearby flow

const NO_SECRET = Buffer.alloc(LINK_SECRET_BYTES);
const commitOf = (cpub: Uint8Array, rand: Uint8Array): Buffer => sha256(Buffer.from('ardudeck-link2 commit'), cpub, rand);

export interface JoinKeys {
  keys: LinkKeyPair;
  rand: Buffer;
  commit: Buffer;
}

export function newJoinKeys(): JoinKeys {
  const keys = newLinkKeyPair();
  const rand = randomBytes(KEY);
  return { keys, rand, commit: commitOf(keys.pub, rand) };
}

export const joinRequest = (join: JoinKeys, name: string): Buffer => frame('R', join.commit, Buffer.from(name, 'utf8'));
export const joinReveal = (join: JoinKeys): Buffer => frame('V', join.keys.pub, join.rand);

export function parseJoinRequest(body: Buffer): { commit: Buffer; name: string } | null {
  if (body.length < KEY) return null;
  return { commit: Buffer.from(body.subarray(0, KEY)), name: body.toString('utf8', KEY) };
}

export const joinOffer = (commit: Uint8Array, own: LinkKeyPair): Buffer => frame('P', commit, own.pub);

function joinResult(shared: Buffer, commit: Uint8Array, spub: Uint8Array, cpub: Uint8Array, rand: Uint8Array, role: 'client' | 'server'): { session: LinkSession; code: string } {
  const transcript = sha256(Buffer.from('join'), commit, spub, cpub, rand);
  const code = hkdf(shared, transcript, 'ardudeck-link2 code', 4).readUInt32BE() % 1_000_000;
  return { session: session(shared, NO_SECRET, transcript, role), code: String(code).padStart(6, '0') };
}

/** The client showed its key: it must be the one it committed to before it saw ours. */
export function acceptReveal(commit: Buffer, own: LinkKeyPair, body: Buffer): { session: LinkSession; code: string } | null {
  if (body.length !== KEY * 2) return null;
  const cpub = body.subarray(0, KEY);
  const rand = body.subarray(KEY);
  if (!same(commitOf(cpub, rand), commit)) return null;
  try {
    return joinResult(dh(own, cpub), commit, own.pub, cpub, rand, 'server');
  } catch {
    return null;
  }
}

export function acceptOffer(join: JoinKeys, body: Buffer): { session: LinkSession; code: string } | null {
  if (body.length !== KEY * 2 || !same(body.subarray(0, KEY), join.commit)) return null;
  const spub = body.subarray(KEY);
  try {
    return joinResult(dh(join.keys, spub), join.commit, spub, join.keys.pub, join.rand, 'client');
  } catch {
    return null;
  }
}
