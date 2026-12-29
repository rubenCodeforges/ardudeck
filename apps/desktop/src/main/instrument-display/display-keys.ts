// The key each display got over USB. Commands over Wi-Fi are sealed with it.

import { createCipheriv, createHash, randomBytes } from 'crypto';
import { safeStorage } from 'electron';
import Store from 'electron-store';

interface SavedKey { key: string; encrypted: boolean; ip?: string }

let store: Store<{ keys: Record<string, SavedKey> }> | null = null;
const saved = () => (store ??= new Store<{ keys: Record<string, SavedKey> }>({ name: 'display-keys', defaults: { keys: {} } }));

export const newKey = (): string => randomBytes(32).toString('hex');
export const keyIdOf = (key: string): string => createHash('sha256').update(Buffer.from(key, 'hex')).digest('hex').slice(0, 16);

export function displayKey(mac: string): string | null {
  const entry = saved().get('keys')[mac.toLowerCase()];
  if (!entry) return null;
  try {
    return entry.encrypted ? safeStorage.decryptString(Buffer.from(entry.key, 'base64')) : entry.key;
  } catch {
    return null;
  }
}

export function saveDisplayKey(mac: string, key: string): void {
  const encrypted = safeStorage.isEncryptionAvailable();
  const entry: SavedKey = { key: encrypted ? safeStorage.encryptString(key).toString('base64') : key, encrypted };
  saved().set('keys', { ...saved().get('keys'), [mac.toLowerCase()]: entry });
}

/** Remembers where a board with a key was reached, so nobody at that address can ask for plain commands. */
export function rememberAddress(mac: string, ip: string): void {
  const keys = saved().get('keys');
  const entry = keys[mac.toLowerCase()];
  if (entry && entry.ip !== ip) saved().set('keys', { ...keys, [mac.toLowerCase()]: { ...entry, ip } });
}

export const hasKeyAt = (ip: string): boolean => Object.values(saved().get('keys')).some((k) => k.ip === ip);

/** iv, tag, then the sealed line, as the firmware's sealed.h opens it. */
export function seal(key: string, nonce: string, line: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(nonce, 'hex'));
  const text = Buffer.concat([cipher.update(line, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]);
}
