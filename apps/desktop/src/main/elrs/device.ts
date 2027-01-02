/** Finding an ExpressLRS device and reading its version and settings, over Wi-Fi or out of its flash. */

import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { ElrsDevice, ElrsKind, ElrsOptions, ElrsRegion, ElrsRxAsTx, ElrsWay } from '../../shared/elrs-types.js';
import { compareVersions, ElrsError, findTarget, targetIdFor } from './catalog.js';
import { runEsptool } from './esptool-run.js';
import { effectiveOptions, findLittleFs, imageEnd, readImage, readImageParts, readLittleFsFile, readSpiffsFile, type ImageInfo, type Layout } from './firmware-image.js';
import { withStubReader } from './stub-reader.js';
import { openRadioPassthrough } from './passthrough.js';

const ADDRESSES: Record<ElrsKind, string[]> = { rx: ['10.0.0.1', 'elrs_rx.local', 'elrs_rx'], tx: ['10.0.0.1', 'elrs_tx.local', 'elrs_tx'] };
const PROBE_TIMEOUT_MS = 2500;
const BAUD = '460800';

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

async function getJson(address: string, file: string): Promise<Json> {
  const resp = await fetch(`http://${address}/${file}`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!resp.ok) throw new Error(`${file}: ${resp.status}`); // i18n-exempt
  return object(await resp.json());
}

const regionOf = (domain: string): ElrsRegion | null => (domain.includes('CE_LBT') ? 'LBT' : domain.includes('ISM2G4') ? 'FCC' : null);
const uidOf = (v: unknown): number[] | null => (Array.isArray(v) && v.length === 6 && v.every((b) => typeof b === 'number') && v.some((b) => b !== 0) ? v as number[] : null);

/** A receiver running transmitter firmware: which of the two ways its pins are set up. */
async function rxAsTxOf(targetId: string | null, firmware: string, layout: Layout | null): Promise<ElrsRxAsTx | null> {
  if (!targetId || !/_TX/i.test(firmware)) return null;
  if (!(await findTarget(targetId)).firmware.includes('_RX')) return null;
  return layout && layout['serial_rx'] === layout['serial_tx'] ? 'external' : 'internal';
}

function clean(options: ElrsOptions): ElrsOptions {
  const { customised: _drop, ...rest } = options;
  return rest;
}

export async function probeWifi(address: string): Promise<ElrsDevice> {
  const config = await getJson(address, 'config');
  const settings = object(config['settings']);
  const cfg = object(config['config']);
  // Until 3.x the version and the firmware name had a page of their own.
  const target = settings['target'] ? settings : await getJson(address, 'target');
  const firmware = text(target['target']);
  if (!firmware) throw new Error('not ELRS'); // i18n-exempt
  const product = text(settings['product_name']) || text(target['product_name']) || text(cfg['product_name']);
  const targetId = await targetIdFor(product, firmware);
  const layout = /_TX/i.test(firmware) && targetId?.includes('.rx_') ? await getJson(address, 'hardware.json').catch(() => null) : null;
  const uidType = text(settings['uidtype']) || text(cfg['uidtype']);
  return {
    way: 'wifi', address, firmware, product, targetId,
    kind: /_TX/i.test(firmware) && !targetId?.includes('.rx_') ? 'tx' : 'rx',
    version: /\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?/.exec(text(target['version']))?.[0] ?? null,
    region: regionOf(`${text(settings['reg_domain_high'])} ${text(settings['reg_domain'])} ${text(target['reg_domain'])} ${text(cfg['reg_domain'])}`),
    options: clean(object(config['options'])),
    rxAsTx: await rxAsTxOf(targetId, firmware, layout),
    binding: uidType === 'Bound' ? 'known' : uidType === 'Loaned' ? 'loaned' : 'own',
    boundUid: uidType === 'Bound' ? uidOf(cfg['uid']) : null,
  };
}

/** Asks every address an ELRS device can have at once; null when none answers. */
export async function findWifiDevice(kind: ElrsKind): Promise<ElrsDevice | null> {
  try { return await Promise.any(ADDRESSES[kind].map(probeWifi)); } catch { return null; }
}

async function withTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ardudeck-elrs-'));
  try { return await work(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
export { withTemp };

interface Part { type: number; sub: number; offset: number; size: number; name: string }
function partitionTable(table: Buffer): Part[] {
  const parts: Part[] = [];
  for (let at = 0; at + 32 <= table.length && table.readUInt16LE(at) === 0x50aa; at += 32) {
    parts.push({ type: table[at + 2]!, sub: table[at + 3]!, offset: table.readUInt32LE(at + 4), size: table.readUInt32LE(at + 8), name: table.subarray(at + 12, at + 28).toString('latin1').replace(/\0.*$/, '') });
  }
  return parts;
}

/** Which app slot starts, from the two counters in "otadata". */
function activeSlot(otadata: Buffer): 0 | 1 {
  const seq = [0, 0x1000].map((at) => (at + 32 <= otadata.length ? otadata.readUInt32LE(at) : 0xffffffff)).filter((s) => s !== 0xffffffff && s !== 0);
  return seq.length ? ((Math.max(...seq) - 1) % 2) as 0 | 1 : 0;
}

const TABLE_AT = 0x8000;
const FIRST_READ = 0x1e8000;
const ESP8285_FLASH = 0x100000;
/** Constants of the app and the file system, for the progress bar. */
const USUAL_READ = 0x80000;

/** With a radio or a flight controller in between: esptool starts its loader in the chip, the reading is ours. */
async function readPassedOn(port: string, onPercent: (percent: number) => void, signal: AbortSignal): Promise<{ info: ImageInfo | null; fs: Buffer | null }> {
  const log = await runEsptool(['--port', port, '--baud', BAUD, '--before', 'no-reset', '--after', 'no-reset-stub', 'flash-id'], () => undefined, signal);
  return withStubReader(port, Number(BAUD), signal, async (chip) => {
    let done = 0;
    const is8285 = /ESP82(66|85)/.test(log);
    const expected = is8285 ? ESP8285_FLASH : USUAL_READ;
    const read = (at: number, size: number) => chip.read(at, size, (n) => { done += n; onPercent(Math.min(99, Math.round((done / expected) * 100))); });
    if (is8285) return whole8285(await read(0, ESP8285_FLASH));
    const parts = partitionTable(await read(TABLE_AT, 0xc00));
    const ota = parts.find((p) => p.type === 1 && p.sub === 0);
    const active = ota ? activeSlot(await read(ota.offset, 0x1020)) : 0;
    const app = parts.find((p) => p.type === 0 && p.sub === 0x10 + active) ?? parts.find((p) => p.type === 0 && p.sub === 0x10);
    if (!app) throw new ElrsError('notElrs');
    const image = await readImageParts(app.size, (at, size) => read(app.offset + at, size));
    const files = parts.find((p) => p.type === 1 && (p.sub === 0x82 || p.sub === 0x83));
    return { info: image && readImage(image), fs: image && files ? await read(files.offset, files.size) : null };
  });
}

function whole8285(data: Buffer): { info: ImageInfo | null; fs: Buffer } {
  const end = Math.max(0, imageEnd(data));
  return { info: readImage(data), fs: findLittleFs(data, end) ?? data.subarray((end + 4095) & ~4095) };
}

/**
 * Reads the firmware and its saved settings out of the chip. It takes about a minute, and is the only way to keep the
 * settings on USB: new firmware brings its own. The chip stays in its loader for the write that follows.
 */
export async function readUsbDevice(way: 'usb' | 'etx' | 'fc', port: string, onPercent: (percent: number) => void, signal: AbortSignal): Promise<ElrsDevice> {
  if (way !== 'usb') {
    if (way === 'etx') await openRadioPassthrough(port);
    const found = await readPassedOn(port, onPercent, signal);
    return describe(way, port, found.info, found.fs);
  }
  const common = ['--port', port, '--baud', BAUD, '--before', 'default-reset', '--after', 'no-reset'];
  const { info, fs } = await withTemp(async (dir) => {
    const read = async (at: number, size: number, from: number, to: number): Promise<{ data: Buffer; log: string }> => {
      const file = path.join(dir, `${at}.bin`);
      const log = await runEsptool([...common, 'read-flash', String(at), String(size), file], (p) => onPercent(Math.round(from + (p / 100) * (to - from))), signal);
      return { data: await readFile(file), log };
    };
    // A quick look decides the chip: ESP8285 starts with the firmware, ESP32 has its partition table at 0x8000.
    const head = await read(0, 0x10, 0, 2);
    if (/ESP82(66|85)/.test(head.log)) {
      return whole8285((await read(0, ESP8285_FLASH, 2, 100)).data);
    }
    const first = await read(TABLE_AT, FIRST_READ, 2, 88);
    const parts = partitionTable(first.data.subarray(0, 0xc00));
    const slot = (n: 0 | 1) => parts.find((p) => p.type === 0 && p.sub === 0x10 + n);
    const ota = parts.find((p) => p.type === 1 && p.sub === 0);
    const inFirst = (p: Part) => first.data.subarray(p.offset - TABLE_AT, p.offset - TABLE_AT + p.size);
    const active = ota ? activeSlot(inFirst(ota)) : 0;
    const app = slot(active) ?? slot(0);
    if (!app) throw new ElrsError('notElrs');
    const appData = app.offset + app.size <= TABLE_AT + FIRST_READ ? inFirst(app) : (await read(app.offset, app.size, 45, 90)).data;
    const files = parts.find((p) => p.type === 1 && (p.sub === 0x82 || p.sub === 0x83));
    return { info: readImage(appData), fs: files ? (await read(files.offset, files.size, 90, 100)).data : null };
  });
  return describe(way, port, info, fs);
}

async function describe(way: ElrsWay, port: string, info: ImageInfo | null, fs: Buffer | null): Promise<ElrsDevice> {
  if (!info) throw new ElrsError('notElrs');
  // Settings changed in its web page: up to the first 4.0.0 test versions in SPIFFS, since then in LittleFS.
  const old = info.version !== null && compareVersions(info.version, '4.0.0') > 0;
  const file = fs ? (old ? readSpiffsFile(fs, 'options.json') : readLittleFsFile(fs, 'options.json')) : null;
  let saved: ElrsOptions | null = null;
  if (file) { try { saved = object(JSON.parse(file.toString('utf8'))); } catch { saved = null; } }
  // Traces of saved settings that cannot be read, or none at all: writing now could lose them.
  if ((!saved && fs?.includes('"flash-discriminator"')) || (!saved && !info.options)) throw new ElrsError('unreadable');
  const targetId = await targetIdFor(info.product, info.firmware);
  return {
    way, address: port, firmware: info.firmware, product: info.product, targetId,
    kind: /_TX/i.test(info.firmware) && !targetId?.includes('.rx_') ? 'tx' : 'rx',
    version: info.version, region: info.region,
    options: clean(effectiveOptions(info.options, saved)),
    rxAsTx: await rxAsTxOf(targetId, info.firmware, info.layout),
    binding: 'own', boundUid: null,
  };
}
