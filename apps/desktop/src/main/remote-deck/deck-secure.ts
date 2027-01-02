// Encryption of the Remote Deck page, counterpart of renderer/remote/deck-secure.ts.
// The page is plain http (browsers warn about self-made certificates), so the secret stays in the
// link's # part, which browsers never send, and everything after the page itself is sealed with it.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const DECK_NONCE_BYTES = 16;
const IV = 12;
const TAG = 16;
const KEY = 32;

function keyPair(secret: string, salt: Uint8Array, info: string): [Buffer, Buffer] {
  const keys = Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), salt, Buffer.from(info, 'utf8'), KEY * 2));
  return [keys.subarray(0, KEY), keys.subarray(KEY)];
}

function seal(key: Buffer, iv: Buffer, plain: Uint8Array, aad?: Uint8Array): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(aad);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function open(key: Buffer, iv: Buffer, sealed: Buffer): Buffer | null {
  if (sealed.length < TAG) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG)), decipher.final()]);
  } catch {
    return null;
  }
}

function counterIv(n: number): Buffer {
  const iv = Buffer.alloc(IV);
  iv.writeUIntBE(n, IV - 6, 6);
  return iv;
}

/** One WebSocket: messages arrive in order, so each side just counts its own. */
export class DeckChannel {
  private readonly fromPage: Buffer;
  private readonly toPage: Buffer;
  private sent = 0;
  private received = 0;

  constructor(secret: string, serverNonce: Uint8Array, pageNonce: Uint8Array) {
    [this.fromPage, this.toPage] = keyPair(secret, Buffer.concat([serverNonce, pageNonce]), 'ardudeck-deck socket');
  }

  seal(text: string): Buffer {
    return seal(this.toPage, counterIv(this.sent++), Buffer.from(text, 'utf8'));
  }

  open(sealed: Buffer): string | null {
    const plain = open(this.fromPage, counterIv(this.received), sealed);
    if (!plain) return null;
    this.received += 1;
    return plain.toString('utf8');
  }
}

export interface DeckTileKeys {
  request: Buffer;
  reply: Buffer;
}

export function deckTileKeys(secret: string): DeckTileKeys {
  const [request, reply] = keyPair(secret, Buffer.alloc(0), 'ardudeck-deck tiles');
  return { request, reply };
}

export function openTileRequest(keys: DeckTileKeys, encoded: string): { rest: string; nonce: Buffer } | null {
  const raw = Buffer.from(encoded, 'base64url');
  const nonce = raw.subarray(0, IV);
  if (nonce.length !== IV) return null;
  const plain = open(keys.request, nonce, raw.subarray(IV));
  return plain && { rest: plain.toString('utf8'), nonce };
}

/** Bound to the request it answers, so nobody can swap one tile for another. */
export function sealTile(keys: DeckTileKeys, requestNonce: Buffer, tile: Uint8Array): Buffer {
  const iv = randomBytes(IV);
  return Buffer.concat([iv, seal(keys.reply, iv, tile, requestNonce)]);
}
