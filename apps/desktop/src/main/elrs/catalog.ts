/**
 * ExpressLRS versions, models and firmware from ELRS's own download server, kept on this computer so an update
 * also works while it is on the device's Wi-Fi without internet.
 */

import AdmZip from 'adm-zip';
import { app } from 'electron';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'fs/promises';
import path from 'path';
import type { ElrsCatalog, ElrsKind, ElrsRegion, ElrsTarget } from '../../shared/elrs-types.js';
import type { Layout } from './firmware-image.js';

const SERVER = 'https://artifactory.expresslrs.org/ExpressLRS';
const LIST_TIMEOUT_MS = 8000;
const LIST_FRESH_MS = 10 * 60 * 1000;
/** 3.5 is the first line the file format and the web page of today work with. */
const OLDEST = [3, 5, 0];

export class ElrsError extends Error {
  constructor(readonly code: import('../../shared/elrs-types.js').ElrsErrorCode, readonly detail?: string) { super(detail ?? code); }
}

export interface RawTarget {
  product_name: string;
  lua_name: string;
  layout_file: string;
  overlay?: Layout;
  logo_file?: string;
  upload_methods: string[];
  platform: string;
  firmware: string;
  min_version: string;
  max_version?: string;
  prior_target_name?: string;
}

const cacheDir = () => path.join(app.getPath('userData'), 'firmware-cache', 'elrs');
const versionZip = (hash: string) => path.join(cacheDir(), `firmware-${hash}.zip`);
const HASH = /^[0-9a-f]{40}$/;

async function save(file: string, data: Buffer | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  // Under another name first: a download that breaks off must never look complete.
  const part = `${file}.${process.pid}.part`;
  await writeFile(part, data);
  await rename(part, file);
}

async function fetchList(name: 'index.json' | 'hardware.zip'): Promise<Buffer> {
  const resp = await fetch(`${SERVER}/${name}`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
  if (!resp.ok) throw new Error(`${name}: ${resp.status}`); // i18n-exempt
  return Buffer.from(await resp.arrayBuffer());
}

const numbers = (v: string) => v.split('-')[0]!.split('.').map(Number);
/** Newest first; a test version comes after its release. */
export function compareVersions(a: string, b: string): number {
  const x = numbers(a);
  const y = numbers(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  if (a.includes('-') !== b.includes('-')) return a.includes('-') ? 1 : -1;
  return b.localeCompare(a, 'en', { numeric: true });
}

interface Loaded { tags: Record<string, string>; hardware: AdmZip; targets: Record<string, Record<string, unknown>>; offline: boolean; at: number; checkedAt: number }
let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

async function loadNow(): Promise<Loaded> {
  const indexFile = path.join(cacheDir(), 'index.json');
  const hardwareFile = path.join(cacheDir(), 'hardware.zip');
  const parse = (index: Buffer, zip: Buffer, offline: boolean, checkedAt: number): Loaded => {
    const tags = (JSON.parse(index.toString('utf8')) as { tags?: Record<string, string> }).tags;
    const hardware = new AdmZip(zip);
    const text = hardware.readAsText('targets.json');
    if (!tags || !text) throw new Error('unexpected list'); // i18n-exempt
    return { tags, hardware, targets: JSON.parse(text) as Loaded['targets'], offline, at: Date.now(), checkedAt };
  };
  try {
    const [index, zip] = await Promise.all([fetchList('index.json'), fetchList('hardware.zip')]);
    const fresh = parse(index, zip, false, Date.now());
    await Promise.all([save(indexFile, index), save(hardwareFile, zip)]);
    return fresh;
  } catch (err) {
    try {
      return parse(await readFile(indexFile), await readFile(hardwareFile), true, (await stat(indexFile)).mtimeMs);
    } catch {
      throw new ElrsError('offline', err instanceof Error ? err.message : undefined);
    }
  }
}

async function load(refresh = false): Promise<Loaded> {
  if (!refresh && loaded && Date.now() - loaded.at < (loaded.offline ? 30_000 : LIST_FRESH_MS)) return loaded;
  loading ??= loadNow().finally(() => { loading = null; });
  loaded = await loading;
  return loaded;
}

function eachTarget(targets: Loaded['targets']): { id: string; vendor: string; group: string; raw: RawTarget }[] {
  const out: { id: string; vendor: string; group: string; raw: RawTarget }[] = [];
  for (const [vendorId, groups] of Object.entries(targets)) {
    const vendor = typeof groups['name'] === 'string' ? groups['name'] : vendorId;
    for (const [group, models] of Object.entries(groups)) {
      if (!/^(rx|tx)_(2400|900|dual)$/.test(group) || !models || typeof models !== 'object') continue;
      for (const [model, raw] of Object.entries(models as Record<string, RawTarget>)) {
        // STM32 devices ended with 3.x and are flashed another way.
        if (raw.platform?.startsWith('esp') && raw.layout_file) out.push({ id: `${vendorId}.${group}.${model}`, vendor, group, raw });
      }
    }
  }
  return out;
}

export async function getCatalog(refresh = false): Promise<ElrsCatalog> {
  const { tags, targets, offline, checkedAt } = await load(refresh);
  const versions = Object.keys(tags).filter((v) => HASH.test(tags[v]!) && /^\d+\.\d+\.\d+(-RC\d+)?$/.test(v) && compareVersions(v, OLDEST.join('.')) <= 0).sort(compareVersions);
  const stable = versions.filter((v) => !v.includes('-'));
  const files = new Set(await readdir(cacheDir()).catch(() => [] as string[]));
  return {
    targets: eachTarget(targets).map(({ id, vendor, group, raw }): ElrsTarget => ({
      id, vendor, name: raw.product_name, kind: group.slice(0, 2) as ElrsKind, firmware: raw.firmware, platform: raw.platform,
      minVersion: raw.min_version, methods: raw.upload_methods, inRadio: raw.upload_methods.includes('etx'),
      has24: !group.endsWith('_900'), has900: !group.endsWith('_2400'),
    })).sort((a, b) => a.name.localeCompare(b.name)),
    stable,
    // Only test versions newer than the newest release are worth offering.
    test: versions.filter((v) => v.includes('-') && (!stable[0] || compareVersions(v, stable[0]) < 0)),
    downloaded: versions.filter((v) => files.has(path.basename(versionZip(tags[v]!)))),
    offline,
    checkedAt,
  };
}

export async function findTarget(id: string): Promise<RawTarget> {
  const found = eachTarget((await load()).targets).find((x) => x.id === id);
  if (!found) throw new ElrsError('unknownModel');
  return found.raw;
}

/** The model a device names itself after. Its running firmware decides between models of the same name. */
export async function targetIdFor(product: string, firmware: string): Promise<string | null> {
  if (!product) return null;
  const same = eachTarget((await load()).targets).filter((x) => x.raw.product_name === product);
  const base = firmware.toUpperCase().replace(/_VIA_.*/, '').replace(/_TX$/, '_RX');
  return (same.find((x) => x.raw.firmware.toUpperCase().replace(/_TX$/, '_RX') === base) ?? (same.length === 1 ? same[0] : undefined))?.id ?? null;
}

/** Receivers carry the name from their own firmware's time: the RP4TD of 3.3.1 says "RM RP4-TD 2400", today's list "RM RP4TD 2400". */
const plainName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The receivers that call themselves this on their wires: their short name, or the full one. */
export async function receiversNamed(name: string): Promise<{ id: string; raw: RawTarget }[]> {
  const receivers = eachTarget((await load()).targets).filter((x) => x.group.startsWith('rx'));
  const exact = receivers.filter((x) => x.raw.lua_name === name || x.raw.product_name === name);
  if (exact.length) return exact;
  const plain = plainName(name);
  return plain ? receivers.filter((x) => plainName(x.raw.lua_name ?? '') === plain || plainName(x.raw.product_name) === plain) : [];
}

const downloads = new Map<string, { promise: Promise<Buffer>; listeners: Set<(percent: number) => void> }>();

async function download(hash: string, onPercent: (percent: number) => void): Promise<Buffer> {
  let resp: Response;
  try {
    resp = await fetch(`${SERVER}/${hash}/firmware.zip`);
  } catch (err) {
    throw new ElrsError('offline', err instanceof Error ? err.message : undefined);
  }
  if (!resp.ok || !resp.body) throw new ElrsError('offline', `HTTP ${resp.status}`);
  const total = Number(resp.headers.get('content-length')) || 0;
  const chunks: Uint8Array[] = [];
  let got = 0;
  const reader = resp.body.getReader();
  for (;;) {
    let step: Awaited<ReturnType<typeof reader.read>>;
    try { step = await reader.read(); } catch (err) { throw new ElrsError('offline', err instanceof Error ? err.message : undefined); }
    if (step.done) break;
    chunks.push(step.value);
    got += step.value.length;
    if (total) onPercent(Math.floor((got / total) * 100));
  }
  const data = Buffer.concat(chunks);
  if (total && data.length !== total) throw new ElrsError('badDownload');
  try { if (!new AdmZip(data).getEntries().length) throw new Error('empty'); } catch { throw new ElrsError('badDownload'); }
  await save(versionZip(hash), data);
  return data;
}

/** The firmware package of a version, from this computer when it is already there. */
export async function firmwarePackage(version: string, onPercent: (percent: number) => void = () => {}): Promise<AdmZip> {
  const hash = (await load()).tags[version];
  if (!hash || !HASH.test(hash)) throw new ElrsError('offline', version);
  try {
    const zip = new AdmZip(await readFile(versionZip(hash)));
    if (zip.getEntries().length) return zip;
  } catch { /* not there yet, or damaged: download it */ }
  let running = downloads.get(hash);
  if (!running) {
    const listeners = new Set<(percent: number) => void>();
    running = { listeners, promise: download(hash, (p) => listeners.forEach((l) => l(p))).finally(() => downloads.delete(hash)) };
    downloads.set(hash, running);
  }
  running.listeners.add(onPercent);
  return new AdmZip(await running.promise);
}

export interface FirmwareFiles { firmware: Buffer; bootloader?: Buffer; partitions?: Buffer; bootApp0?: Buffer }

export function firmwareFiles(zip: AdmZip, region: ElrsRegion, firmware: string): FirmwareFiles {
  const read = (folder: string, file: string): Buffer | undefined => {
    const entry = zip.getEntry(`firmware/${folder}/${firmware}/${file}`);
    if (!entry) return undefined;
    // Checks the CRC stored in the package.
    try { return entry.getData(); } catch { throw new ElrsError('badDownload'); }
  };
  // 900 MHz only devices have no separate EU build.
  const folder = read(region, 'firmware.bin') ? region : 'FCC';
  const image = read(folder, 'firmware.bin');
  if (!image) throw new ElrsError('unknownModel', firmware);
  return { firmware: image, bootloader: read(folder, 'bootloader.bin'), partitions: read(folder, 'partitions.bin'), bootApp0: read(folder, 'boot_app0.bin') };
}

export async function hardwareFiles(target: RawTarget): Promise<{ layout: Layout; logo?: Buffer }> {
  const { hardware } = await load();
  const folder = target.firmware.includes('_TX') ? 'TX' : 'RX';
  const text = hardware.readAsText(`${folder}/${target.layout_file}`);
  if (!text) throw new ElrsError('unknownModel', target.layout_file);
  const logo = target.logo_file ? hardware.getEntry(`logo/${target.logo_file}`)?.getData() : undefined;
  if (target.logo_file && !logo) throw new ElrsError('unknownModel', target.logo_file);
  return { layout: JSON.parse(text) as Layout, logo };
}
