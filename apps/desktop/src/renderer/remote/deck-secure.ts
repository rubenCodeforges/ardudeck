// Page side of main/remote-deck/deck-secure.ts. WebCrypto does not exist on plain http pages, hence @noble.
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const NONCE = 16;
const IV = 12;
const KEY = 32;

export function toBase64Url(bytes: Uint8Array): string {
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function keyPair(secret: string, salt: Uint8Array, info: string): [Uint8Array, Uint8Array] {
  const keys = hkdf(sha256, utf8ToBytes(secret), salt, utf8ToBytes(info), KEY * 2);
  return [keys.slice(0, KEY), keys.slice(KEY)];
}

function counterIv(n: number): Uint8Array {
  const iv = new Uint8Array(IV);
  const view = new DataView(iv.buffer);
  view.setUint32(IV - 8, Math.floor(n / 2 ** 32));
  view.setUint32(IV - 4, n >>> 0);
  return iv;
}

export class DeckChannel {
  /** Goes to the server in the clear; the keys need the link's secret too. */
  readonly nonce = randomBytes(NONCE);
  private readonly toServer: Uint8Array;
  private readonly fromServer: Uint8Array;
  private sent = 0;
  private received = 0;

  constructor(secret: string, serverNonce: string) {
    [this.toServer, this.fromServer] = keyPair(secret, concatBytes(fromBase64Url(serverNonce), this.nonce), 'ardudeck-deck socket');
  }

  seal(text: string): Uint8Array {
    return gcm(this.toServer, counterIv(this.sent++)).encrypt(utf8ToBytes(text));
  }

  /** Throws when the message is not from the server that knows the secret. */
  open(sealed: Uint8Array): string {
    const plain = gcm(this.fromServer, counterIv(this.received)).decrypt(sealed);
    this.received += 1;
    return new TextDecoder().decode(plain);
  }
}

/** Loads map tiles with both the address and the picture encrypted. */
export function createTileFetcher(secret: string): (rest: string) => Promise<ArrayBuffer | null> {
  const [requestKey, replyKey] = keyPair(secret, new Uint8Array(0), 'ardudeck-deck tiles');
  return async (rest) => {
    const iv = randomBytes(IV);
    const path = toBase64Url(concatBytes(iv, gcm(requestKey, iv).encrypt(utf8ToBytes(rest))));
    try {
      const res = await fetch(`/tile-cache/${path}`);
      if (!res.ok) return null;
      const body = new Uint8Array(await res.arrayBuffer());
      return new Uint8Array(gcm(replyKey, body.slice(0, IV), iv).decrypt(body.subarray(IV))).buffer;
    } catch {
      return null;
    }
  };
}
