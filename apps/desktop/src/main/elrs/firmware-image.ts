/**
 * The ExpressLRS firmware file: the compiled image, then product name, device name, settings and hardware layout.
 * Follows UnifiedConfiguration.py and binary_configurator.py of ExpressLRS (GPL-3.0), byte for byte.
 */

import { createHash } from 'crypto';
import type { ElrsOptions, ElrsRxAsTx } from '../../shared/elrs-types.js';

const PRODUCT_SIZE = 128;
const DEVICE_SIZE = 16;
const OPTIONS_SIZE = 512;
const LAYOUT_SIZE = 2048;
export const TRAILER_SIZE = PRODUCT_SIZE + DEVICE_SIZE + OPTIONS_SIZE + LAYOUT_SIZE;
const TARGET_MARK = Buffer.from([0xbe, 0xef, 0xca, 0xfe]);
const IMAGE_MAGIC = 0xe9;

export type Layout = Record<string, unknown>;

/** Like Python's json.dumps, which is what ELRS writes. */
export function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(', ')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `${pythonJson(k)}: ${pythonJson(v)}`).join(', ')}}`;
  }
  // eslint-disable-next-line no-control-regex
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => (c === '\u007f' ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
}

/** The six bytes a binding phrase stands for. */
export function phraseToUid(phrase: string): number[] {
  const bytes = phrase.split(',').map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (bytes.length >= 4 && bytes.length <= 6 && bytes.every((b) => b >= 0 && b < 256)) {
    return [...new Array<number>(6 - bytes.length).fill(0), ...bytes];
  }
  return [...createHash('md5').update(`-DMY_BINDING_PHRASE="${phrase}"`).digest().subarray(0, 6)];
}

/** Where the compiled image ends, -1 when this is not a complete ESP image. */
export function imageEnd(image: Buffer): number {
  if (image.length < 0x20 || image[0] !== IMAGE_MAGIC) return -1;
  let segments = image[1]!;
  let pos = 24;
  let is8285 = false;
  if (segments === 2) {
    if (image.length < 0x1008 || image[0x1000] !== IMAGE_MAGIC) return -1;
    segments = image[0x1001]!;
    pos = 0x1008;
    is8285 = true;
  }
  if (segments === 0 || segments > 16) return -1;
  for (let i = 0; i < segments; i++) {
    if (pos + 8 > image.length) return -1;
    pos += 8 + image.readUInt32LE(pos + 4);
  }
  pos = (pos + 16) & ~15;
  if (!is8285) pos += 32;
  return pos <= image.length ? pos : -1;
}

/** ESP32 images carry their own SHA-256. True for ESP8285 images, which have none. */
/** Where a chip shows constants stored in flash: names, version and region are there, program code is not. */
const isConstants = (address: number) => (address >= 0x3f400000 && address < 0x3f800000) || (address >= 0x3c000000 && address < 0x3e000000);

/**
 * Only the parts of an ESP32 app that readImage looks at, about a third of it. The rest stays 0xff.
 * Null when it is no app.
 */
export async function readImageParts(size: number, read: (at: number, size: number) => Promise<Buffer>): Promise<Buffer | null> {
  const out = Buffer.alloc(size, 0xff);
  const get = async (at: number, length: number) => { const d = await read(at, length); d.copy(out, at); return d; };
  const head = await get(0, 24);
  const segments = head[1]!;
  if (head[0] !== IMAGE_MAGIC || segments === 0 || segments > 16) return null;
  let pos = 24;
  for (let i = 0; i < segments; i++) {
    if (pos + 8 > size) return null;
    const segment = await get(pos, 8);
    const length = segment.readUInt32LE(4);
    if (pos + 8 + length > size) return null;
    if (isConstants(segment.readUInt32LE(0))) await get(pos + 8, length);
    pos += 8 + length;
  }
  const end = imageEnd(out);
  if (end < 0 || end + TRAILER_SIZE > size) return null;
  await get(end, TRAILER_SIZE);
  return out;
}

export function imageIntact(image: Buffer): boolean {
  const end = imageEnd(image);
  if (end < 0) return false;
  if (image[1] === 2 || image[23] !== 1) return true;
  return createHash('sha256').update(image.subarray(0, end - 32)).digest().equals(image.subarray(end - 32, end));
}

const cString = (b: Buffer, from: number, max: number): string => {
  const part = b.subarray(from, from + max);
  const nul = part.indexOf(0);
  return part.subarray(0, nul < 0 ? part.length : nul).toString('utf8');
};

/** Name of the firmware in an image, like UNIFIED_ESP32_2400_TX. */
export function firmwareName(image: Buffer): string {
  const at = image.indexOf(TARGET_MARK);
  return at < 0 ? '' : cString(image, at + 4, 60);
}

export const sameFirmware = (a: string, b: string): boolean => a.toUpperCase().replace(/_VIA_.*/, '') === b.toUpperCase().replace(/_VIA_.*/, '');

export class ImageError extends Error {
  constructor(readonly code: 'badDownload' | 'settingsTooLong' | 'unknownModel') { super(code); }
}

export interface BuildInput {
  image: Buffer;
  productName: string;
  luaName: string;
  options: ElrsOptions;
  layout: Layout;
  overlay?: Layout;
  rxAsTx: ElrsRxAsTx | null;
  logo?: Buffer;
  priorTargetName?: string;
}

const padded = (text: string, size: number): Buffer => {
  const out = Buffer.alloc(size);
  Buffer.from(text, 'utf8').copy(out);
  return out;
};

export function buildFirmware(input: BuildInput): Buffer {
  const end = imageEnd(input.image);
  if (end < 0) throw new ImageError('badDownload');
  const options = pythonJson(input.options);
  const layout: Layout = { ...input.layout, ...input.overlay };
  if (input.rxAsTx) {
    if (!('serial_rx' in layout) || !('serial_tx' in layout)) throw new ImageError('unknownModel');
    if (input.rxAsTx === 'external' && layout['serial_rx']) layout['serial_rx'] = layout['serial_tx'];
    if (!('led_red' in layout) && 'led' in layout) {
      layout['led_red'] = layout['led'];
      delete layout['led'];
    }
  }
  const layoutText = pythonJson(layout);
  // One byte stays free for the closing NUL: cut-off JSON would leave the device without settings or pins.
  if (Buffer.byteLength(options) >= OPTIONS_SIZE) throw new ImageError('settingsTooLong');
  if (Buffer.byteLength(layoutText) >= LAYOUT_SIZE) throw new ImageError('unknownModel');
  const parts = [
    input.image.subarray(0, end),
    padded(input.productName, PRODUCT_SIZE), padded(input.luaName, DEVICE_SIZE), padded(options, OPTIONS_SIZE), padded(layoutText, LAYOUT_SIZE),
  ];
  if (input.logo) parts.push(input.logo);
  if (input.priorTargetName) parts.push(TARGET_MARK, Buffer.from(`${input.priorTargetName.toUpperCase()}\0`));
  const written = Buffer.concat(parts);
  // ELRS writes over the downloaded file, so anything behind stays.
  return written.length < input.image.length ? Buffer.concat([written, input.image.subarray(written.length)]) : written;
}

export interface ImageInfo {
  firmware: string;
  version: string | null;
  product: string;
  options: ElrsOptions | null;
  layout: Layout | null;
  region: 'LBT' | 'FCC' | null;
}

const parseObject = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
};

/** Reads what buildFirmware wrote, from a copy of the device's flash. */
export function readImage(flash: Buffer): ImageInfo | null {
  const end = imageEnd(flash);
  if (end < 0 || end + TRAILER_SIZE > flash.length) return null;
  const image = flash.subarray(0, end);
  const firmware = firmwareName(image);
  if (!/_(TX|RX)(_|$)/i.test(firmware)) return null;
  const optionsAt = end + PRODUCT_SIZE + DEVICE_SIZE;
  const blank = (at: number) => flash.readUInt32LE(at) === 0xffffffff;
  // The version stands right before the firmware name: "4.1.0", NUL, commit, NUL.
  const mark = image.indexOf(TARGET_MARK);
  const versions = [...image.subarray(Math.max(0, mark - 200), mark).toString('latin1').matchAll(/(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)\0/g)]
    .map((m) => m[1]!).filter((v) => v !== '10.0.0.1' && v !== '10.0.0');
  const lbt = image.includes('CE_LBT');
  const ism = image.includes('ISM2G4');
  return {
    firmware,
    version: versions.at(-1) ?? null,
    product: blank(end) ? '' : cString(flash, end, PRODUCT_SIZE),
    options: blank(optionsAt) ? null : parseObject(cString(flash, optionsAt, OPTIONS_SIZE)),
    layout: blank(optionsAt + OPTIONS_SIZE) ? null : parseObject(cString(flash, optionsAt + OPTIONS_SIZE, LAYOUT_SIZE)),
    region: lbt === ism ? null : lbt ? 'LBT' : 'FCC',
  };
}

/** The settings the device uses: the ones saved in its web page win while they belong to the flashed firmware. */
export function effectiveOptions(flashed: ElrsOptions | null, saved: ElrsOptions | null): ElrsOptions {
  if (!flashed) return saved ?? {};
  return saved && saved['flash-discriminator'] === flashed['flash-discriminator'] ? saved : flashed;
}

// ─── LittleFS ───────────────────────────────────────────────────────────────

const CRC_TABLE = [
  0x00000000, 0x1db71064, 0x3b6e20c8, 0x26d930ac, 0x76dc4190, 0x6b6b51f4, 0x4db26158, 0x5005713c,
  0xedb88320, 0xf00f9344, 0xd6d6a3e8, 0xcb61b38c, 0x9b64c2b0, 0x86d3d2d4, 0xa00ae278, 0xbdbdf21c,
];
function crc32(data: Buffer, crc: number): number {
  for (const b of data) {
    crc = (crc >>> 4) ^ CRC_TABLE[(crc ^ b) & 0xf]!;
    crc = (crc >>> 4) ^ CRC_TABLE[(crc ^ (b >> 4)) & 0xf]!;
  }
  return crc >>> 0;
}

interface Entry { name?: string; inline?: Buffer; ctz?: { head: number; size: number } }
interface Directory { revision: number; entries: Entry[]; tail: [number, number] | null }

/** One metadata block, up to its last commit with a correct checksum. */
function readMetadata(fs: Buffer, block: number, blockSize: number): Directory | null {
  const base = block * blockSize;
  if (block === 0xffffffff || base + blockSize > fs.length) return null;
  const data = fs.subarray(base, base + blockSize);
  let entries: Entry[] = [];
  let tail: [number, number] | null = null;
  let good: Directory | null = null;
  let crc = crc32(data.subarray(0, 4), 0xffffffff);
  let previous = 0xffffffff;
  let pos = 4;
  while (pos + 4 <= blockSize) {
    const tag = (data.readUInt32BE(pos) ^ previous) >>> 0;
    if (tag & 0x80000000) break;
    const type = (tag >>> 20) & 0x7ff;
    const id = (tag >>> 10) & 0x3ff;
    const length = tag & 0x3ff;
    const size = length === 0x3ff ? 0 : length;
    if (pos + 4 + size > blockSize) break;
    const body = data.subarray(pos + 4, pos + 4 + size);
    if (type >>> 8 === 5) {
      if (type === 0x5ff) { // forward checksum, part of the commit
        crc = crc32(data.subarray(pos, pos + 4 + size), crc);
        previous = tag;
        pos += 4 + size;
        continue;
      }
      if (size < 4 || body.readUInt32LE(0) !== crc32(data.subarray(pos, pos + 4), crc)) break;
      good = { revision: data.readUInt32LE(0), entries: entries.map((e) => ({ ...e })), tail };
      crc = 0xffffffff;
      previous = (tag ^ ((type & 1) << 31)) >>> 0;
      pos += 4 + size;
      continue;
    }
    crc = crc32(data.subarray(pos, pos + 4 + size), crc);
    if (type === 0x401) entries.splice(id, 0, {});
    else if (type === 0x4ff) entries.splice(id, 1);
    else if (type >>> 8 === 0) (entries[id] ??= {}).name = type === 0x001 ? body.toString('utf8') : '';
    else if (type === 0x201) { const e = (entries[id] ??= {}); e.inline = Buffer.from(body); delete e.ctz; }
    else if (type === 0x202 && size >= 8) { const e = (entries[id] ??= {}); e.ctz = { head: body.readUInt32LE(0), size: body.readUInt32LE(4) }; delete e.inline; }
    else if (type >>> 8 === 6 && size >= 8) tail = [body.readUInt32LE(0), body.readUInt32LE(4)];
    previous = tag;
    pos += 4 + size;
  }
  entries = [];
  return good;
}

/** A small file from the root folder of a LittleFS partition, null when it is not there. */
export function readLittleFsFile(fs: Buffer, name: string): Buffer | null {
  if (fs.length < 64 || fs.subarray(8, 16).toString('latin1') !== 'littlefs') return null;
  const blockSize = fs.readUInt32LE(24);
  if (blockSize < 128 || blockSize > fs.length || fs.length % 128 !== 0) return null;
  let pair: [number, number] | null = [0, 1];
  for (let hops = 0; pair && hops < 32; hops++) {
    const [a, b]: (Directory | null)[] = pair.map((p) => readMetadata(fs, p, blockSize));
    // Revisions wrap around, so compare the difference.
    const dir: Directory | null = a && b ? (((a.revision - b.revision) | 0) >= 0 ? a : b) : a ?? b ?? null;
    if (!dir) return null;
    const file = dir.entries.find((e) => e?.name === name);
    if (file?.inline) return file.inline;
    // Settings are far below one block, where the file is one plain block.
    if (file?.ctz && file.ctz.size <= blockSize) return Buffer.from(fs.subarray(file.ctz.head * blockSize, file.ctz.head * blockSize + file.ctz.size));
    if (file) return null;
    pair = dir.tail && dir.tail[0] !== 0xffffffff ? dir.tail : null;
  }
  return null;
}

const SPIFFS_PAGE = 256;
const SPIFFS_NAME_AT = 13;

/**
 * A small file from a SPIFFS area, which ELRS used until 3.x. Every page names its file and its place in it, so the
 * area may start anywhere on a page border. Null when the file is missing, or there twice and unclear.
 */
export function readSpiffsFile(area: Buffer, name: string): Buffer | null {
  const pages: { id: number; span: number; index: boolean; at: number }[] = [];
  for (let at = 0; at + SPIFFS_PAGE <= area.length; at += SPIFFS_PAGE) {
    const flags = area[at + 4]!;
    // Written (bit 0), complete (bit 1), not deleted (bit 7): all count the other way round.
    if ((flags & 0x03) !== 0 || !(flags & 0x80)) continue;
    pages.push({ id: area.readUInt16LE(at), span: area.readUInt16LE(at + 2), index: !(flags & 0x04), at });
  }
  const heads = pages.filter((p) => p.index && (p.id & 0x8000) && p.span === 0 && cString(area, p.at + SPIFFS_NAME_AT, 32) === `/${name}`);
  if (heads.length !== 1) return null;
  const head = heads[0]!;
  const size = area.readUInt32LE(head.at + 8);
  const room = SPIFFS_PAGE - 5;
  if (size === 0 || size > 4096) return null;
  const out: Buffer[] = [];
  for (let span = 0; span * room < size; span++) {
    const part = pages.filter((p) => !p.index && p.id === (head.id & 0x7fff) && p.span === span);
    if (part.length !== 1) return null;
    out.push(area.subarray(part[0]!.at + 5, part[0]!.at + SPIFFS_PAGE));
  }
  return Buffer.from(Buffer.concat(out).subarray(0, size));
}

/** ESP8285: the partition has no table entry, so look for its first block behind the firmware. */
export function findLittleFs(flash: Buffer, from: number): Buffer | null {
  for (let at = (from + 4095) & ~4095; at + 4096 <= flash.length; at += 4096) {
    if (flash.subarray(at + 8, at + 16).toString('latin1') !== 'littlefs') continue;
    const blocks = flash.readUInt32LE(at + 28);
    const size = flash.readUInt32LE(at + 24) * blocks;
    if (size > 0 && at + size <= flash.length) return flash.subarray(at, at + size);
  }
  return null;
}
