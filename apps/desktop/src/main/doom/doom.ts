// ESP32 Doom (separate esp32-doom project, protocol in its PROTOCOL.md).

import { SerialPort } from 'serialport';
import { app, dialog, type BrowserWindow } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import { DOOM_IMAGES, DOOM_WHX_MAX_BYTES, DOOM_WHX_OFFSET, type DoomGameData, type DoomPrepareProgress, type DoomPrepareResult } from '../../shared/doom-types.js';
import type { FlashResult } from '../../shared/firmware-types.js';
import { convertWadToWhx } from './whd/index.js';
import { t } from '../../shared/i18n/index.js';
import { closePort, trackPort, startBoard } from '../firmware/board-port.js';
import { hasUsbFeed, isUsbFeedPaused, setUsbFeed, withFeedPaused } from '../instrument-display/display-link.js';

const SERIAL_BAUD = 115200;

/** Shareware doom1.wad 1.9, the only WAD the converter is verified on. */
const SHAREWARE_URLS = ['https://cdn.jsdelivr.net/gh/Akbar30Bill/DOOM_wads@master/doom1.wad'];
const SHAREWARE_SHA256 = '1d7d43be501e67d927e415e0b8f3e29c3bf33075e859721816f652a526cac771';
const SHAREWARE_BYTES = 4196020;

const dataDir = () => path.join(app.getPath('userData'), 'doom');
const wadPath = () => path.join(dataDir(), 'game.wad');
const whxPath = () => path.join(dataDir(), 'game.whx');
const infoPath = () => path.join(dataDir(), 'game.json');

function send(win: BrowserWindow | null, channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** The merged Doom image, shipped with the app or from the esp32-doom checkout next to the repo. */
export function doomFirmwarePath(chip = 'esp32'): string | null {
  const file = DOOM_IMAGES[chip];
  if (!file) return null;
  const roots = [
    path.join(process.resourcesPath ?? '', 'esp32-doom'),
    path.resolve(app.getAppPath(), '../../../esp32-doom/dist'),
    path.resolve(process.cwd(), '../../../esp32-doom/dist'),
  ];
  return roots.map((r) => path.join(r, file)).find((p) => fs.existsSync(p)) ?? null;
}

export function doomGameData(): DoomGameData | null {
  try {
    if (!fs.existsSync(whxPath()) || !fs.existsSync(wadPath())) return null;
    return JSON.parse(fs.readFileSync(infoPath(), 'utf8')) as DoomGameData;
  } catch {
    return null;
  }
}

/** The kept WAD, for the renderer to play sounds from. */
export function doomWadBytes(): Uint8Array | null {
  try {
    return new Uint8Array(fs.readFileSync(wadPath()));
  } catch {
    return null;
  }
}

async function download(win: BrowserWindow | null): Promise<Uint8Array | null> {
  for (const url of SHAREWARE_URLS) {
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) continue;
      const total = Number(res.headers.get('content-length')) || SHAREWARE_BYTES;
      const parts: Uint8Array[] = [];
      let got = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        send(win, IPC_CHANNELS.DOOM_PROGRESS, { step: 'download', percent: Math.min(99, Math.round((got / total) * 100)) } satisfies DoomPrepareProgress);
      }
      return new Uint8Array(Buffer.concat(parts));
    } catch {
      /* next mirror */
    }
  }
  return null;
}

/** Picks or downloads a WAD, converts it to WHX and keeps both in userData/doom. */
export async function doomPrepare(win: BrowserWindow | null, source: 'file' | 'shareware'): Promise<DoomPrepareResult> {
  let bytes: Uint8Array;
  let name: string;
  if (source === 'file') {
    const pick = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'WAD', extensions: ['wad', 'WAD'] }] })
      : await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'WAD', extensions: ['wad', 'WAD'] }] });
    if (pick.canceled || !pick.filePaths[0]) return { ok: false, error: 'cancelled' };
    send(win, IPC_CHANNELS.DOOM_PROGRESS, { step: 'read', percent: 50 } satisfies DoomPrepareProgress);
    bytes = new Uint8Array(fs.readFileSync(pick.filePaths[0]));
    name = path.basename(pick.filePaths[0]);
  } else {
    send(win, IPC_CHANNELS.DOOM_PROGRESS, { step: 'download', percent: 0 } satisfies DoomPrepareProgress);
    const got = await download(win);
    if (!got) return { ok: false, error: 'download-failed' };
    if (createHash('sha256').update(got).digest('hex') !== SHAREWARE_SHA256) return { ok: false, error: 'checksum' };
    bytes = got;
    name = 'doom1.wad';
  }

  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== 'IWAD') return { ok: false, error: 'not-a-wad' };

  send(win, IPC_CHANNELS.DOOM_PROGRESS, { step: 'convert', percent: 10 } satisfies DoomPrepareProgress);
  // The conversion takes about a second and blocks; let the progress line paint first.
  await new Promise((r) => setTimeout(r, 30));
  let whx: Uint8Array;
  try {
    whx = convertWadToWhx(bytes, { name });
  } catch (e) {
    return { ok: false, error: 'convert-failed', detail: e instanceof Error ? e.message : String(e) };
  }
  if (whx.length > DOOM_WHX_MAX_BYTES) return { ok: false, error: 'too-large' };

  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(wadPath(), bytes);
  fs.writeFileSync(whxPath(), whx);
  const data: DoomGameData = { name, shareware: source === 'shareware', wadBytes: bytes.length, whxBytes: whx.length };
  fs.writeFileSync(infoPath(), JSON.stringify(data));
  send(win, IPC_CHANNELS.DOOM_PROGRESS, { step: 'done', percent: 100 } satisfies DoomPrepareProgress);
  return { ok: true, data };
}

/** Flashes the Doom image (erasing the board) or the converted game data into its partition. */
export async function doomFlash(win: BrowserWindow | null, portPath: string, part: 'firmware' | 'data', abort: AbortController, knownChip?: string): Promise<FlashResult> {
  if (part === 'data' && !fs.existsSync(whxPath())) return { success: false, error: 'no-data', duration: 0 };
  await doomClose();
  // Off first, so the pause does not bring the telemetry back onto a board that now runs Doom.
  await setUsbFeed(portPath, false);
  const { result } = await withFeedPaused(portPath, () => writeDoom(win, portPath, part, abort, knownChip));
  if (!result.success) console.warn('[doom] flash of', part, 'on', portPath, 'failed:', result.error); // i18n-exempt
  return result;
}

async function writeDoom(win: BrowserWindow | null, portPath: string, part: 'firmware' | 'data', abort: AbortController, knownChip?: string): Promise<FlashResult> {
  const { detectEsp32Chip, ensureEsptool, flashEsp32, getEsptoolPath, normalizeChip, portProblem } = await import('../firmware/esp32-flasher.js');
  const problem = await portProblem(portPath);
  if (problem) return { success: false, error: problem, duration: 0 };
  if (!(await ensureEsptool())) return { success: false, error: t('main:esp32Flasher.toolDownloadFailed'), duration: 0 };
  const found = knownChip ?? (await detectEsp32Chip(portPath))?.chip;
  if (!found) return { success: false, error: t('main:esp32Flasher.connectFailed'), duration: 0 };
  const chip = normalizeChip(found);
  const image = part === 'firmware' ? doomFirmwarePath(chip) : whxPath();
  if (!image) return { success: false, error: 'no-firmware', duration: 0 };
  if (part === 'firmware') {
    const { backupDisplaySettings } = await import('../firmware/display-settings-backup.js');
    if (!(await backupDisplaySettings(getEsptoolPath(), portPath))) return { success: false, error: t('main:esp32Flasher.connectFailed'), duration: 0 };
  }
  return flashEsp32(
    { port: portPath, chip, firmwarePath: image, flashOffset: part === 'firmware' ? '0x0' : DOOM_WHX_OFFSET, eraseAll: part === 'firmware' },
    win,
    abort,
  );
}

// ─── Serial link ─────────────────────────────────────────────────────────────

let session: { port: SerialPort; path: string } | null = null;
/** The port being opened; closing meanwhile forgets it, and it then closes itself. */
let pending: SerialPort | null = null;

function checksum(body: string): string {
  let cs = 0;
  for (let i = 0; i < body.length; i++) cs ^= body.charCodeAt(i);
  return cs.toString(16).toUpperCase().padStart(2, '0');
}

/** Parses "$BODY*CS"; drops lines with a bad checksum and free text log lines. */
export function parseDoomLine(line: string): { type: string; fields: string[] } | null {
  const l = line.trim();
  if (!l.startsWith('$')) return null;
  const star = l.lastIndexOf('*');
  const body = star > 0 ? l.slice(1, star) : l.slice(1);
  if (star > 0 && l.slice(star + 1).toUpperCase() !== checksum(body)) return null;
  const [type, ...fields] = body.split(',');
  return type ? { type: type.toUpperCase(), fields } : null;
}

const QUIET_MS = 1200;
const BOOT_MS = 2500;

export async function doomOpen(win: BrowserWindow | null, portPath: string): Promise<boolean> {
  await doomClose();
  await setUsbFeed(portPath, false);
  // Still true while a flash has the port.
  if (hasUsbFeed(portPath)) return false;
  return new Promise<boolean>((resolve) => {
    const port = trackPort(new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false }));
    pending = port;
    let buffer = '';
    let heard = false;
    port.on('data', (chunk: Buffer) => {
      heard = true;
      buffer += chunk.toString('latin1');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const frame = parseDoomLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (frame) send(win, IPC_CHANNELS.DOOM_FRAME, frame);
        nl = buffer.indexOf('\n');
      }
      if (buffer.length > 4096) buffer = buffer.slice(-512);
    });
    const drop = () => {
      if (session?.port === port) {
        session = null;
        send(win, IPC_CHANNELS.DOOM_FRAME, { type: 'CLOSED', fields: [] });
      }
    };
    port.on('close', drop);
    port.on('error', () => { drop(); void closePort(port); });
    port.open((err) => {
      const wanted = pending === port && !isUsbFeedPaused(portPath);
      if (pending === port) pending = null;
      if (err) { resolve(false); return; }
      if (!wanted) { void closePort(port).then(() => resolve(false)); return; }
      // Held low so opening does not reset the board mid game.
      port.set({ dtr: false, rts: false }, () => undefined);
      session = { port, path: portPath };
      port.write('$P\n');
      // Opening can leave the board halted: one that says nothing is started again.
      setTimeout(() => { if (heard || session?.port !== port) return; void startBoard(port).then(() => setTimeout(() => { if (session?.port === port) port.write('$P\n'); }, BOOT_MS)); }, QUIET_MS);
      resolve(true);
    });
  });
}

/** One host frame, for example "K,FIRE,1" or "A,0,64,0". */
export function doomSend(body: string): boolean {
  if (!session?.port.isOpen || body.length > 58 || !/^[A-Za-z0-9,\-]+$/.test(body)) return false;
  session.port.write(`$${body}*${checksum(body)}\n`);
  return true;
}

export async function doomClose(): Promise<void> {
  const open = [session?.port, pending];
  session = null;
  pending = null;
  for (const port of open) if (port) await closePort(port);
}
