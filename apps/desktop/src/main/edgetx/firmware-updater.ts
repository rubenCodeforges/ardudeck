/**
 * Updates EdgeTX itself. Everything comes from EdgeTX's own GitHub releases and is checked against the SHA-256 GitHub
 * lists for it. The radio's own loader does the writing: newer radios show a drive the file is copied to, older ones
 * pick it from the SD card.
 */

import AdmZip from 'adm-zip';
import { app } from 'electron';
import { createHash } from 'crypto';
import { cp, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { EdgeTxFirmwareInfo, EdgeTxPrepared, EdgeTxUpdateError, EdgeTxUpdateProgress } from '../../shared/elrs-types.js';
import { copyTree, countFiles } from './package-installer.js';
import { candidateVolumes, probeVolume } from './sd-detector.js';

const HEADERS = { 'User-Agent': 'ArduDeck', Accept: 'application/vnd.github+json' };
const LIST_TIMEOUT_MS = 10_000;
const LIST_FRESH_MS = 10 * 60 * 1000;
const WAIT_FOR_RADIO_MS = 10 * 60 * 1000;
const POLL_MS = 1000;
/** Never written by an update: the radio's settings and the models. */
const KEEP = new Set(['RADIO', 'MODELS']);

type OnProgress = (p: EdgeTxUpdateProgress) => void;
interface Asset { name: string; size: number; digest?: string | null; browser_download_url: string }
interface Release { tag_name: string; prerelease: boolean; draft: boolean; assets: Asset[] }

export class EdgeTxError extends Error {
  constructor(readonly code: EdgeTxUpdateError, readonly detail?: string) { super(detail ?? code); }
}

const cache = new Map<string, { at: number; releases: Release[] }>();
async function releases(repo: string): Promise<Release[]> {
  const known = cache.get(repo);
  if (known && Date.now() - known.at < LIST_FRESH_MS) return known.releases;
  let resp: Response;
  try { resp = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, { headers: HEADERS, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) }); }
  catch (err) { throw new EdgeTxError('offline', err instanceof Error ? err.message : undefined); }
  if (!resp.ok) throw new EdgeTxError('offline', `HTTP ${resp.status}`);
  const list = ((await resp.json()) as Release[]).filter((r) => !r.prerelease && !r.draft && /^v\d+\.\d+\.\d+$/.test(r.tag_name));
  list.sort((a, b) => b.tag_name.localeCompare(a.tag_name, 'en', { numeric: true }));
  cache.set(repo, { at: Date.now(), releases: list });
  return list;
}

const line = (version: string) => version.replace(/^v/, '').split('.').slice(0, 2).join('.');

/** Newest firmware, and the newest card content made for the firmware the radio runs, or will run. */
export async function checkEdgeTx(firmwareVersion: string | null): Promise<EdgeTxFirmwareInfo> {
  const [firmware, card] = await Promise.all([releases('EdgeTX/edgetx'), releases('EdgeTX/edgetx-sdcard')]);
  const latest = firmware[0]?.tag_name;
  if (!latest) throw new EdgeTxError('offline');
  const wanted = line(firmwareVersion ?? latest);
  return { latest: latest.slice(1), sdLatest: card.find((r) => line(r.tag_name) === wanted)?.tag_name.slice(1) ?? null };
}

async function downloadChecked(asset: Asset, tag: string, onPercent: (p: number) => void): Promise<Buffer> {
  const expected = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1];
  if (!expected) throw new EdgeTxError('badDownload', asset.name);
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const file = path.join(app.getPath('userData'), 'edgetx-cache', `${tag}-${asset.name}`);
  try {
    const known = await readFile(file);
    if (sha(known) === expected) return known;
  } catch { /* not there yet */ }
  const chunks: Uint8Array[] = [];
  let got = 0;
  try {
    const resp = await fetch(asset.browser_download_url, { headers: { 'User-Agent': HEADERS['User-Agent'] } });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
    const reader = resp.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onPercent(Math.min(100, Math.floor((got / asset.size) * 100)));
    }
  } catch (err) { throw new EdgeTxError('offline', err instanceof Error ? err.message : undefined); }
  const data = Buffer.concat(chunks);
  if (sha(data) !== expected) throw new EdgeTxError('badDownload', asset.name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.part`, data);
  await rename(`${file}.part`, file);
  return data;
}

/** "x9d+2019" on the card is "x9dp2019" in the release. */
const fileBoard = (board: string) => board.toLowerCase().replace('+', 'p');

async function saveModels(volumePath: string, board: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  // i18n-exempt: folder name, the same in every language
  const target = path.join(app.getPath('documents'), 'ArduDeck', 'Radio backups', `${fileBoard(board)}-${stamp}`);
  for (const folder of KEEP) {
    const from = path.join(volumePath, folder);
    if (await stat(from).then((s) => s.isDirectory(), () => false)) await cp(from, path.join(target, folder), { recursive: true });
  }
  return target;
}

let prepared: { info: EdgeTxPrepared; image: Buffer } | null = null;

export async function prepareEdgeTx(volumePath: string, onProgress: OnProgress): Promise<EdgeTxPrepared> {
  prepared = null;
  const card = await probeVolume(volumePath);
  if (!card) throw new EdgeTxError('noCard');
  if (!card.board) throw new EdgeTxError('boardUnknown');
  onProgress({ step: 'backup', percent: 0 });
  const backup = await saveModels(volumePath, card.board);
  onProgress({ step: 'download', percent: 0 });
  const release = (await releases('EdgeTX/edgetx'))[0];
  const asset = release?.assets.find((a) => /^edgetx-firmware-v[\d.]+\.zip$/.test(a.name));
  if (!release || !asset) throw new EdgeTxError('offline');
  const zip = new AdmZip(await downloadChecked(asset, release.tag_name, (percent) => onProgress({ step: 'download', percent })));
  onProgress({ step: 'check', percent: 0 });
  const board = fileBoard(card.board);
  const entry = zip.getEntries().find((e) => new RegExp(`^${board.replace(/[^a-z0-9-]/g, '')}-[0-9a-f]+\\.(uf2|bin)$`).test(path.posix.basename(e.entryName)));
  if (!entry) throw new EdgeTxError('boardUnknown', card.board);
  const image = entry.getData();
  const kind = entry.entryName.endsWith('.uf2') ? 'uf2' : 'bin';
  const file = `${board}-${release.tag_name}.${kind}`;
  if (kind === 'bin') {
    if (card.freeBytes > 0 && image.length > card.freeBytes) throw new EdgeTxError('noSpace');
    await mkdir(path.join(volumePath, 'FIRMWARE'), { recursive: true });
    const onCard = path.join(volumePath, 'FIRMWARE', file);
    await writeFile(onCard, image);
    if (!(await readFile(onCard)).equals(image)) throw new EdgeTxError('other', onCard);
  }
  onProgress({ step: 'check', percent: 100 });
  const info: EdgeTxPrepared = { kind, file, board, backup };
  prepared = { info, image };
  return info;
}

/** The drive of a radio in update mode, and which radio it is. */
async function updateDrive(expected: string): Promise<{ volume: string; board: string } | null> {
  for (const volume of await candidateVolumes()) {
    const text = await readFile(path.join(volume, 'INFO_UF2.TXT'), 'utf8').catch(() => '');
    const board = /^Board-ID:\s*(\S+)/m.exec(text)?.[1];
    // Other boards show such a drive too; only an EdgeTX one is worth naming as the wrong radio.
    if (board && (fileBoard(board) === expected || /edgetx/i.test(path.basename(volume)))) return { volume, board: fileBoard(board) };
  }
  return null;
}

const present = (p: string) => stat(p).then(() => true, () => false);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function writeEdgeTx(onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  if (!prepared || prepared.info.kind !== 'uf2') throw new EdgeTxError('other');
  const { info, image } = prepared;
  onProgress({ step: 'wait', percent: 0 });
  let drive: Awaited<ReturnType<typeof updateDrive>> = null;
  for (const deadline = Date.now() + WAIT_FOR_RADIO_MS; !drive; ) {
    if (signal.aborted) throw new EdgeTxError('cancelled');
    if (Date.now() > deadline) throw new EdgeTxError('timeout');
    drive = await updateDrive(info.board);
    if (!drive) await wait(POLL_MS);
  }
  if (drive.board !== info.board) throw new EdgeTxError('wrongBoard', drive.board);
  onProgress({ step: 'write', percent: 0 });
  let written = 0;
  try {
    const out = await open(path.join(drive.volume, info.file), 'w');
    try {
      const CHUNK = 64 * 1024;
      while (written < image.length) {
        const { bytesWritten } = await out.write(image, written, Math.min(CHUNK, image.length - written));
        written += bytesWritten;
        onProgress({ step: 'write', percent: Math.floor((written / image.length) * 95) });
      }
      await out.sync();
    } finally { await out.close().catch(() => undefined); }
  } catch (err) {
    // The radio restarts by itself with the last block, which looks like a pulled drive.
    if (written < image.length) {
      const code = (err as NodeJS.ErrnoException).code;
      throw new EdgeTxError(code === 'ENOSPC' ? 'noSpace' : 'other', err instanceof Error ? err.message : undefined);
    }
  }
  for (let i = 0; i < 60; i++) {
    if (!(await present(path.join(drive.volume, 'INFO_UF2.TXT')))) { onProgress({ step: 'write', percent: 100 }); prepared = null; return; }
    await wait(POLL_MS);
  }
  throw new EdgeTxError('timeout');
}

/** Copies the matching card content over the old one. Nothing is deleted, models and radio settings are not touched. */
export async function updateSdCard(volumePath: string, onProgress: OnProgress): Promise<{ version: string }> {
  const card = await probeVolume(volumePath);
  if (!card) throw new EdgeTxError('noCard');
  if (!card.board || !card.firmwareVersion) throw new EdgeTxError('boardUnknown');
  const release = (await releases('EdgeTX/edgetx-sdcard')).find((r) => line(r.tag_name) === line(card.firmwareVersion!));
  const list = release?.assets.find((a) => a.name === 'sdcard.json');
  if (!release || !list) throw new EdgeTxError('offline');
  onProgress({ step: 'download', percent: 0 });
  const { targets } = JSON.parse((await downloadChecked(list, release.tag_name, () => {})).toString('utf8')) as { targets: [string, string, string][] };
  const variant = targets.find(([, prefix]) => prefix === `${fileBoard(card.board!)}-`)?.[2];
  const asset = release.assets.find((a) => a.name === `${variant}.zip`);
  if (!asset) throw new EdgeTxError('boardUnknown', card.board);
  const zip = new AdmZip(await downloadChecked(asset, release.tag_name, (percent) => onProgress({ step: 'download', percent })));
  const size = zip.getEntries().reduce((sum, e) => sum + e.header.size, 0);
  if (card.freeBytes > 0 && size > card.freeBytes) throw new EdgeTxError('noSpace');
  const dir = await mkdtemp(path.join(tmpdir(), 'ardudeck-edgetx-'));
  try {
    zip.extractAllTo(dir, true);
    for (const folder of KEEP) await rm(path.join(dir, folder), { recursive: true, force: true });
    // The version goes last: a copy that breaks off still shows the old one.
    const versionFile = path.join(dir, 'edgetx.sdcard.version');
    const version = await readFile(versionFile);
    await rm(versionFile);
    const total = await countFiles(dir) || 1;
    let copied = 0;
    await copyTree(dir, volumePath, '', [], () => { copied++; onProgress({ step: 'card', percent: Math.floor((copied / total) * 100) }); });
    await writeFile(path.join(volumePath, 'edgetx.sdcard.version'), version);
    return { version: release.tag_name.slice(1) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
