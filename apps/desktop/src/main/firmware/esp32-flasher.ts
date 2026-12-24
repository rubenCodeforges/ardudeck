/**
 * ESP32 Flasher — one-click firmware flashing for ESP32 family boards.
 *
 * Full flow: ensure esptool → download firmware from GitHub → detect chip → flash.
 * No pre-bundled binaries — everything is fetched on demand and cached locally.
 */

import { execFile, spawn, execSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { mkdir, writeFile, chmod, readFile } from 'fs/promises';
import { app, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { FlashProgress, FlashResult } from '../../shared/firmware-types.js';
import { t } from '../../shared/i18n/index.js';
import { parseBridgeAnnouncement } from '../dronebridge/dronebridge-serial-reader.js';
import { closePort, trackPort } from './board-port.js';
import { backupDisplaySettings, dropSettingsBackup, hasSettingsBackups, settingsBackupFor, splitAroundSettings } from './display-settings-backup.js';

// ─── Chip Variants ──────────────────────────────────────────────────────────

/** Maps user-facing chip names to esptool --chip values */
const ESP32_CHIPS: Record<string, string> = {
  esp32: 'esp32',
  'esp32-s2': 'esp32s2',
  'esp32-s3': 'esp32s3',
  'esp32-c3': 'esp32c3',
  'esp32-c6': 'esp32c6',
  'esp32-h2': 'esp32h2',
};

/** Normalize chip name from esptool detection output (e.g. "ESP32-S3" → "esp32s3") */
export function normalizeChip(raw: string): string {
  const lower = raw.toLowerCase().replace(/[- ]/g, '');
  // Strip revision info like "(revision v0.2)"
  const clean = lower.replace(/\(.*\)/, '').trim();
  // The plain ESP32 reports its package too: ESP32-D0WD-V3, ESP32-PICO-D4, ESP32-U4WDH.
  return /^esp32(?:[schp]\d+)/.exec(clean)?.[0] ?? (clean.startsWith('esp32') ? 'esp32' : clean);
}

// ─── Paths ──────────────────────────────────────────────────────────────────

function getToolsDir(): string {
  return path.join(app.getPath('userData'), 'tools');
}

function getFirmwareCacheDir(): string {
  return path.join(app.getPath('userData'), 'firmware-cache');
}

function getDownloadedEsptoolPath(): string {
  const binaryName = process.platform === 'win32' ? 'esptool.exe' : 'esptool';
  return path.join(getToolsDir(), 'esptool', binaryName);
}

// ─── esptool Download ───────────────────────────────────────────────────────

function getEsptoolAssetName(version: string): string {
  const platform = process.platform;
  const arch = process.arch;
  if (platform === 'win32') return `esptool-${version}-windows-amd64.zip`;
  if (platform === 'darwin') return `esptool-${version}-macos-${arch === 'arm64' ? 'arm64' : 'amd64'}.tar.gz`;
  if (arch === 'arm64') return `esptool-${version}-linux-aarch64.tar.gz`;
  if (arch === 'arm') return `esptool-${version}-linux-armv7.tar.gz`;
  return `esptool-${version}-linux-amd64.tar.gz`;
}

/** Pinned: output parsing is tested against this release (v4 output is parsed too). */
const ESPTOOL_VERSION = 'v5.7.0';

export async function downloadEsptool(): Promise<string> {
  const destDir = path.join(getToolsDir(), 'esptool');
  const binaryPath = getDownloadedEsptoolPath();

  if (fs.existsSync(binaryPath)) return binaryPath;

  const assetName = getEsptoolAssetName(ESPTOOL_VERSION);
  const dlResp = await fetch(`https://github.com/espressif/esptool/releases/download/${ESPTOOL_VERSION}/${assetName}`);
  if (!dlResp.ok) throw new Error(`Failed to download esptool: ${dlResp.status}`); // i18n-exempt
  const buffer = Buffer.from(await dlResp.arrayBuffer());

  await mkdir(destDir, { recursive: true });
  const archivePath = path.join(destDir, assetName);
  await writeFile(archivePath, buffer);

  if (assetName.endsWith('.tar.gz')) {
    execSync(`tar -xzf "${archivePath}" -C "${destDir}" --strip-components=1`, { timeout: 30000 });
  } else {
    execSync(`powershell -Command "Expand-Archive -Force '${archivePath}' '${destDir}'"`, { timeout: 30000 });
    const nested = fs.readdirSync(destDir).find((d) => d.startsWith('esptool-') && fs.statSync(path.join(destDir, d)).isDirectory());
    if (nested) {
      const nestedDir = path.join(destDir, nested);
      for (const file of fs.readdirSync(nestedDir)) {
        fs.renameSync(path.join(nestedDir, file), path.join(destDir, file));
      }
      fs.rmdirSync(nestedDir);
    }
  }

  try { fs.unlinkSync(archivePath); } catch { /* ignore */ }
  if (process.platform !== 'win32') await chmod(binaryPath, 0o755);

  return binaryPath;
}

export function getEsptoolPath(): string {
  const platform = process.platform;
  const binaryName = platform === 'win32' ? 'esptool.exe' : 'esptool';

  const downloadedPath = getDownloadedEsptoolPath();
  if (fs.existsSync(downloadedPath)) return downloadedPath;

  const appPath = app.getAppPath();
  const isAsar = appPath.includes('app.asar');
  const searchPaths = isAsar
    ? [path.join(appPath.replace('app.asar', 'app.asar.unpacked'), 'resources', 'bin', platform, binaryName)]
    : [
        path.join(appPath, 'resources', 'bin', platform, binaryName),
        path.join(appPath, '..', 'resources', 'bin', platform, binaryName),
      ];

  if (platform !== 'win32') {
    searchPaths.push('/usr/local/bin/esptool.py', '/usr/bin/esptool.py');
    searchPaths.push(path.join(process.env['HOME'] ?? '', '.local', 'bin', 'esptool.py'));
  }
  searchPaths.push(binaryName, 'esptool.py');

  for (const binPath of searchPaths) {
    if (binPath !== binaryName && binPath !== 'esptool.py' && fs.existsSync(binPath)) {
      return binPath;
    }
  }
  return binaryName;
}

export async function isEsptoolAvailable(): Promise<boolean> {
  // Starting it just to ask for the version costs another 10 to 19 s on macOS.
  if (fs.existsSync(getDownloadedEsptoolPath())) return true;
  const esptoolPath = getEsptoolPath();
  return new Promise((resolve) => {
    const proc = spawn(esptoolPath, ['version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    proc.on('close', (code) => resolve(code === 0));
    proc.on('error', () => resolve(false));
  });
}

// ─── Firmware Download ──────────────────────────────────────────────────────

/** GitHub release config for known firmware projects */
interface GithubSource {
  owner: string;
  repo: string;
}

/** A release with one zip that has a folder per chip. */
interface ZipSource extends GithubSource {
  /** How to find the right asset in the release (string match on asset name) */
  assetMatch: string;
  /** Map detected chip to subdirectory name inside the zip */
  chipDirMap: Record<string, string>;
}

/** A release with the images as separate files, for one chip. */
interface FilesSource extends GithubSource {
  chip: string;
  files: { name: string; offset: string }[];
}

/** Our own firmware, one merged image per chip, shipped with ArduDeck. */
interface BundledSource {
  /** Folder under hardware/ in the repo and in the app's resources. */
  folder: string;
  /** Chip to image file, all written at 0x0. */
  images: Record<string, string>;
}

type FirmwareSource = ZipSource | FilesSource | BundledSource;

/** Every template that flashes over USB needs an entry here. */
export const FIRMWARE_SOURCES: Record<string, FirmwareSource> = {
  'esp32-cockpit': {
    folder: 'esp32-cockpit',
    images: {
      esp32: 'ardudeck-cockpit-esp32.bin',
      esp32s3: 'ardudeck-cockpit-esp32s3.bin',
      esp32c3: 'ardudeck-cockpit-esp32c3.bin',
    },
  },
  'esp32-mavlink-bridge': {
    folder: 'esp32-mavlink-bridge',
    images: {
      esp32: 'ardudeck-mavlink-bridge-esp32.bin',
      esp32s2: 'ardudeck-mavlink-bridge-esp32s2.bin',
      esp32s3: 'ardudeck-mavlink-bridge-esp32s3.bin',
      esp32c3: 'ardudeck-mavlink-bridge-esp32c3.bin',
      esp32c6: 'ardudeck-mavlink-bridge-esp32c6.bin',
    },
  },
  // Offsets from the release's own partition-table.bin.
  'esp32-xbee-ntrip': {
    owner: 'nebkat',
    repo: 'esp32-xbee',
    chip: 'esp32',
    files: [
      { name: 'bootloader.bin', offset: '0x1000' },
      { name: 'partition-table.bin', offset: '0x8000' },
      { name: 'esp32-xbee.bin', offset: '0x10000' },
      { name: 'www.bin', offset: '0x210000' },
    ],
  },
  'dronebridge-wifi': {
    owner: 'DroneBridge',
    repo: 'ESP32',
    assetMatch: 'stable.zip',
    chipDirMap: {
      esp32: 'esp32',
      esp32s2: 'esp32s2',
      esp32s3: 'esp32s3',
      esp32c3: 'esp32c3',
      esp32c6: 'esp32c6',
    },
  },
  'dronebridge-espnow': {
    owner: 'DroneBridge',
    repo: 'ESP32',
    assetMatch: 'stable.zip',
    chipDirMap: {
      esp32: 'esp32',
      esp32s2: 'esp32s2',
      esp32s3: 'esp32s3',
      esp32c3: 'esp32c3',
    },
  },
};

interface FlashBinary {
  offset: string;
  filePath: string;
}

/**
 * Download firmware from GitHub releases, extract for the target chip.
 * Returns the directory containing the extracted binaries and parsed flash args.
 */
export async function downloadFirmware(
  templateId: string,
  chipKey: string,
  window: BrowserWindow | null,
): Promise<{ binaries: FlashBinary[]; flashMode: string; flashFreq: string; flashSize: string }> {
  const source = FIRMWARE_SOURCES[templateId];
  if (!source) throw new Error(`Unknown firmware template: ${templateId}`);

  if ('images' in source) return bundledFirmware(templateId, source, chipKey);
  if ('files' in source) return downloadFirmwareFiles(templateId, source, chipKey, window);

  const chipDir = source.chipDirMap[chipKey];
  if (!chipDir) throw new Error(`Template ${templateId} doesn't support chip ${chipKey}`);

  sendProgress(window, { state: 'preparing', progress: 0, message: t('main:esp32Flasher.fetchingRelease') });

  // Get latest release
  const releaseResp = await fetch(`https://api.github.com/repos/${source.owner}/${source.repo}/releases/latest`);
  if (!releaseResp.ok) throw new Error(`Failed to fetch release: ${releaseResp.status}`); // i18n-exempt
  const release = await releaseResp.json() as { tag_name: string; assets: Array<{ name: string; browser_download_url: string }> };
  const asset = release.assets.find((a) => a.name.includes(source.assetMatch));
  if (!asset) throw new Error(`No matching asset found in ${source.owner}/${source.repo} ${release.tag_name}`); // i18n-exempt

  // Check cache
  const cacheDir = path.join(getFirmwareCacheDir(), templateId, release.tag_name, chipDir);
  const cacheMarker = path.join(cacheDir, '.complete');
  if (fs.existsSync(cacheMarker)) {
    return parseFirmwareDir(cacheDir);
  }

  sendProgress(window, { state: 'preparing', progress: 10, message: t('main:esp32Flasher.downloadingTag', { tag: release.tag_name }) });

  // Download zip
  const dlResp = await fetch(asset.browser_download_url);
  if (!dlResp.ok) throw new Error(`Failed to download firmware: ${dlResp.status}`); // i18n-exempt
  const zipBuffer = Buffer.from(await dlResp.arrayBuffer());

  sendProgress(window, { state: 'preparing', progress: 40, message: t('main:esp32Flasher.extracting') });

  // Extract using node — zip files from GitHub use backslash paths (Windows-built)
  const tempZip = path.join(app.getPath('temp'), `firmware-${Date.now()}.zip`);
  await writeFile(tempZip, zipBuffer);
  await mkdir(cacheDir, { recursive: true });

  // Use Python zipfile for cross-platform path handling (handles backslash paths)
  const extractScript = `
import zipfile, os, sys
z = zipfile.ZipFile(sys.argv[1])
chip_dir = sys.argv[2]
out_dir = sys.argv[3]
for name in z.namelist():
    # Normalize backslash to forward slash
    norm = name.replace('\\\\', '/')
    parts = norm.split('/')
    # Find the chip directory in the path
    try:
        idx = parts.index(chip_dir)
    except ValueError:
        continue
    # Get relative path after chip dir
    rel = '/'.join(parts[idx+1:])
    if not rel or rel.endswith('/'):
        continue
    dest = os.path.join(out_dir, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, 'wb') as f:
        f.write(z.read(name))
print('OK')
`;
  const extractPy = path.join(app.getPath('temp'), `extract-${Date.now()}.py`);
  await writeFile(extractPy, extractScript);

  try {
    execSync(`python3 "${extractPy}" "${tempZip}" "${chipDir}" "${cacheDir}"`, { timeout: 30000 });
  } catch {
    // Fallback: try python instead of python3
    try {
      execSync(`python "${extractPy}" "${tempZip}" "${chipDir}" "${cacheDir}"`, { timeout: 30000 });
    } catch (e) {
      throw new Error(`Failed to extract firmware: ${e}`); // i18n-exempt
    }
  }

  // Clean up
  try { fs.unlinkSync(tempZip); } catch { /* ignore */ }
  try { fs.unlinkSync(extractPy); } catch { /* ignore */ }

  // Mark cache complete
  await writeFile(cacheMarker, release.tag_name);

  sendProgress(window, { state: 'preparing', progress: 50, message: t('main:esp32Flasher.ready') });

  return parseFirmwareDir(cacheDir);
}

function bundledFirmware(templateId: string, source: BundledSource, chipKey: string): { binaries: FlashBinary[]; flashMode: string; flashFreq: string; flashSize: string } {
  const image = source.images[chipKey];
  if (!image) throw new Error(`Template ${templateId} doesn't support chip ${chipKey}`);
  const appPath = app.getAppPath();
  const filePath = [
    path.join(process.resourcesPath ?? '', source.folder, image),
    path.join(appPath, '..', '..', 'hardware', source.folder, 'images', image),
  ].find((p) => fs.existsSync(p));
  if (!filePath) throw new Error(`Firmware file not found: ${image}`); // i18n-exempt
  // The image already carries the right flash settings for its chip.
  return { binaries: [{ offset: '0x0', filePath }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep' };
}

/** The line our bridge prints over USB every 2 s in its first minute: network, address and pins, named like DroneBridge's. */
async function readBridgeAnnouncement(portPath: string, timeoutMs: number): Promise<FlashResult['serialInfo'] | null> {
  const { SerialPort } = await import('serialport');
  return new Promise((resolve) => {
    const port = trackPort(new SerialPort({ path: portPath, baudRate: 115200, autoOpen: false }));
    let text = '';
    const finish = (found: FlashResult['serialInfo'] | null) => {
      clearTimeout(timer);
      port.removeAllListeners('data');
      void closePort(port).then(() => resolve(found));
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    port.on('error', () => finish(null));
    port.on('data', (data: Buffer) => {
      text += data.toString('utf8');
      const found = parseBridgeAnnouncement(text);
      if (found) finish(found);
    });
    port.open((err) => { if (err) finish(null); });
  });
}

async function downloadFirmwareFiles(templateId: string, source: FilesSource, chipKey: string, window: BrowserWindow | null): Promise<{ binaries: FlashBinary[]; flashMode: string; flashFreq: string; flashSize: string }> {
  if (chipKey !== source.chip) throw new Error(`Template ${templateId} doesn't support chip ${chipKey}`);
  sendProgress(window, { state: 'preparing', progress: 0, message: t('main:esp32Flasher.fetchingRelease') });
  const resp = await fetch(`https://api.github.com/repos/${source.owner}/${source.repo}/releases/latest`);
  if (!resp.ok) throw new Error(`Failed to fetch release: ${resp.status}`); // i18n-exempt
  const release = await resp.json() as { tag_name: string; assets: { name: string; size: number; browser_download_url: string }[] };
  const dir = path.join(getFirmwareCacheDir(), templateId, release.tag_name);
  await mkdir(dir, { recursive: true });
  const binaries: FlashBinary[] = [];
  for (const [i, file] of source.files.entries()) {
    const asset = release.assets.find((a) => a.name === file.name);
    if (!asset) throw new Error(`No ${file.name} in ${source.owner}/${source.repo} ${release.tag_name}`); // i18n-exempt
    const filePath = path.join(dir, file.name);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size !== asset.size) {
      sendProgress(window, { state: 'preparing', progress: 10 + Math.round((i / source.files.length) * 40), message: t('main:esp32Flasher.downloadingTag', { tag: release.tag_name }) });
      const dl = await fetch(asset.browser_download_url);
      if (!dl.ok) throw new Error(`Failed to download firmware: ${dl.status}`); // i18n-exempt
      await writeFile(filePath, Buffer.from(await dl.arrayBuffer()));
    }
    binaries.push({ offset: file.offset, filePath });
  }
  sendProgress(window, { state: 'preparing', progress: 50, message: t('main:esp32Flasher.ready') });
  return { binaries, flashMode: 'dio', flashFreq: '40m', flashSize: '4MB' };
}

/** Parse flash_args.txt and resolve binary paths */
async function parseFirmwareDir(dir: string): Promise<{ binaries: FlashBinary[]; flashMode: string; flashFreq: string; flashSize: string }> {
  const argsPath = path.join(dir, 'flash_args.txt');
  if (!fs.existsSync(argsPath)) {
    // No flash_args.txt — look for a single .bin file
    const bins = fs.readdirSync(dir).filter((f) => f.endsWith('.bin'));
    if (bins.length === 0) throw new Error('No firmware binaries found'); // i18n-exempt
    return {
      binaries: [{ offset: '0x0', filePath: path.join(dir, bins[0]!) }],
      flashMode: 'dio',
      flashFreq: '40m',
      flashSize: '4MB',
    };
  }

  const content = await readFile(argsPath, 'utf8');
  const lines = content.trim().split('\n').map((l) => l.trim()).filter(Boolean);

  // First line: --flash_mode dio --flash_freq 40m --flash_size 2MB
  let flashMode = 'dio';
  let flashFreq = '40m';
  let flashSize = '4MB';

  const firstLine = lines[0] ?? '';
  const modeMatch = firstLine.match(/--flash_mode\s+(\S+)/);
  if (modeMatch) flashMode = modeMatch[1]!;
  const freqMatch = firstLine.match(/--flash_freq\s+(\S+)/);
  if (freqMatch) flashFreq = freqMatch[1]!;
  const sizeMatch = firstLine.match(/--flash_size\s+(\S+)/);
  if (sizeMatch) flashSize = sizeMatch[1]!;

  // Remaining lines: 0x1000 bootloader/bootloader.bin
  const binaries: FlashBinary[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i]!.split(/\s+/);
    if (parts.length < 2) continue;
    const offset = parts[0]!;
    const relPath = parts[1]!;
    // Resolve relative paths — flash_args may reference subdirs like bootloader/ or partition_table/
    let filePath = path.join(dir, relPath);
    // If the file doesn't exist at that path, try the filename directly in the dir
    if (!fs.existsSync(filePath)) {
      filePath = path.join(dir, path.basename(relPath));
    }
    if (fs.existsSync(filePath)) {
      binaries.push({ offset, filePath });
    }
  }

  if (binaries.length === 0) throw new Error('No valid binaries found in flash_args.txt'); // i18n-exempt

  return { binaries, flashMode, flashFreq, flashSize };
}

// ─── Progress Helper ────────────────────────────────────────────────────────

function sendProgress(window: BrowserWindow | null, progress: FlashProgress): void {
  if (window && !window.isDestroyed()) {
    window.webContents.send(IPC_CHANNELS.FIRMWARE_PROGRESS, progress);
  }
}

function parseEsptoolProgress(line: string): { progress: number; state: FlashProgress['state']; message: string } | null {
  const writeMatch = line.match(/Writing at 0x[\da-fA-F]+.*?(\d+(?:\.\d+)?)\s*%/);
  if (writeMatch) {
    const pct = Math.min(100, Math.round(parseFloat(writeMatch[1]!)));
    return { progress: pct, state: 'flashing', message: t('main:esp32Flasher.writing', { percent: pct }) };
  }
  if (line.includes('Erasing flash') || line.includes('Erasing region')) { // i18n-exempt
    return { progress: 0, state: 'erasing', message: t('main:flasher.erasingFlash') };
  }
  if (line.includes('Wrote') && line.includes('bytes')) {
    return { progress: 100, state: 'flashing', message: t('main:esp32Flasher.writeComplete') };
  }
  if (line.includes('Hash of data verified') || line.includes('Leaving...')) { // i18n-exempt
    return { progress: 100, state: 'verifying', message: t('main:esp32Flasher.verified') };
  }
  const chipMatch = line.match(/Chip (?:is|type:)\s*(ESP32\S*)/);
  if (chipMatch) {
    return { progress: 0, state: 'preparing', message: t('main:esp32Flasher.detected', { chip: chipMatch[1] }) };
  }
  if (line.includes('Connecting')) {
    return { progress: 0, state: 'preparing', message: t('main:esp32Flasher.connectingBootloader') };
  }
  return null;
}

// ─── Low-level Flash (multi-binary) ─────────────────────────────────────────

interface MultiBinFlashOptions {
  port: string;
  chipKey: string;  // esptool chip value (e.g. 'esp32', 'esp32s3')
  binaries: FlashBinary[];
  flashMode: string;
  flashFreq: string;
  flashSize: string;
  baudRate?: number;
  eraseAll?: boolean;
  /** Every line esptool prints. */
  onLine?: (line: string) => void;
}

function flashMultiBin(
  options: MultiBinFlashOptions,
  esptoolPath: string,
  window: BrowserWindow | null,
  abortController?: AbortController,
): Promise<FlashResult> {
  const startTime = Date.now();
  const baudRate = options.baudRate ?? 460800;

  return new Promise((resolve) => {
    const args: string[] = [
      '--chip', options.chipKey,
      '--port', options.port,
      '--baud', baudRate.toString(),
    ];

    if (options.eraseAll) {
      args.push('write_flash', '--erase-all');
    } else {
      args.push('write_flash');
    }

    args.push(
      '--flash_mode', options.flashMode,
      '--flash_freq', options.flashFreq,
      '--flash_size', options.flashSize,
    );

    // Add all offset+binary pairs
    for (const bin of options.binaries) {
      args.push(bin.offset, bin.filePath);
    }

    const proc = spawn(esptoolPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let lastProgress = 0;
    // esptool counts every file from 0 to 100 %, so one bar over all of them goes by bytes.
    const sizes = options.binaries.map((b) => { try { return fs.statSync(b.filePath).size; } catch { return 0; } });
    const totalBytes = sizes.reduce((a, b) => a + b, 0) || 1;
    let fileIndex = 0;
    const overall = (pct: number) => Math.min(99, Math.floor((sizes.slice(0, fileIndex).reduce((a, b) => a + b, 0) + (pct / 100) * (sizes[fileIndex] ?? 0)) / totalBytes * 100));
    const lastLines: string[] = [];
    let errorOutput = '';
    let stuck = false;
    sendProgress(window, { state: 'preparing', progress: 0, message: t('main:esp32Flasher.starting', { defaultValue: "Starting the flash tool, this can take 20 seconds" }) });
    const watch = connectWatch(() => { stuck = true; proc.kill('SIGKILL'); });

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      options.onLine?.(trimmed);
      lastLines.push(trimmed);
      if (lastLines.length > 15) lastLines.shift();

      let info = parseEsptoolProgress(trimmed);
      if (info?.state === 'flashing') {
        const percent = overall(info.progress);
        if (/^Wrote \d/.test(trimmed)) fileIndex = Math.min(fileIndex + 1, sizes.length);
        info = { progress: percent, state: 'flashing', message: t('main:esp32Flasher.writing', { percent }) };
      } else if (info?.state === 'verifying') {
        info = fileIndex >= sizes.length ? { ...info, progress: 99 } : null;
      }
      if (info && info.progress >= lastProgress) {
        lastProgress = info.progress;
        sendProgress(window, info);
      }

      if (
        trimmed.toLowerCase().includes('error') ||
        trimmed.toLowerCase().includes('failed') ||
        trimmed.toLowerCase().includes('fatal') ||
        trimmed.includes('A fatal error occurred')
      ) {
        errorOutput += trimmed + '\n';
      }
    };

    // A chunk can end inside a line, and progress lines may end in \r alone.
    const lineReader = () => {
      let rest = '';
      return {
        data: (data: Buffer) => {
          watch.line(data.toString());
          const lines = (rest + data.toString()).split(/[\r\n]+/);
          rest = lines.pop() ?? '';
          lines.forEach(handleLine);
        },
        end: () => { handleLine(rest); rest = ''; },
      };
    };
    const out = lineReader();
    const err = lineReader();
    proc.stdout.on('data', out.data);
    proc.stderr.on('data', err.data);

    proc.on('close', (code) => {
      watch.stop();
      out.end();
      err.end();
      if (code !== 0) console.warn('[esp32] flash failed on', options.port, 'code', code, lastLines.join(' | ')); // i18n-exempt
      const duration = Date.now() - startTime;
      if (stuck) {
        resolve({ success: false, error: t('main:esp32Flasher.connectFailed'), duration });
      } else if (code === 0) {
        sendProgress(window, { state: 'complete', progress: 100, message: t('common:flashComplete') });
        resolve({ success: true, message: t('main:esp32Flasher.success'), duration, verified: true });
      } else {
        let friendlyError = errorOutput;
        if (errorOutput.includes('Failed to connect')) { // i18n-exempt
          friendlyError = t('main:esp32Flasher.connectFailed');
        } else if (errorOutput.includes('Permission denied') || errorOutput.includes('could not open port')) { // i18n-exempt
          friendlyError = t('main:esp32Flasher.cannotOpenPort', { port: options.port });
        } else if (errorOutput.includes('No serial data received')) { // i18n-exempt
          friendlyError = 'No response from ESP32. Check the USB cable and try holding BOOT while connecting.'; // i18n-exempt
        }
        resolve({ success: false, error: friendlyError || `esptool exited with code ${code}`, duration });
      }
    });

    proc.on('error', (err) => {
      const duration = Date.now() - startTime;
      resolve({
        success: false,
        error: err.message.includes('ENOENT')
          ? 'esptool not found. Click "Download esptool" first.'
          : `Failed to start esptool: ${err.message}`,
        duration,
      });
    });

    if (abortController) {
      abortController.signal.addEventListener('abort', () => {
        proc.kill('SIGTERM');
        resolve({ success: false, error: t('main:esp32Flasher.aborted'), duration: Date.now() - startTime });
      });
    }
  });
}

// ─── Port Checks ────────────────────────────────────────────────────────────

const LSOF_TIMEOUT_MS = 3000;
const HOLDER_CHECKS = 4;
const HOLDER_RETRY_MS = 400;
/** esptool itself gives up about 6 s after "Connecting"; with a second reader on the port it can go on for ever. */
const CONNECT_TIMEOUT_MS = 9000;
/** esptool unpacks itself on every start and macOS scans the result: 10 to 19 s before its first line. */
const START_TIMEOUT_MS = 40000;

/** A fresh install has no esptool yet. False when it could not be downloaded. */
export async function ensureEsptool(): Promise<boolean> {
  try {
    if (!(await isEsptoolAvailable())) await downloadEsptool();
    return true;
  } catch (err) {
    console.warn('[esp32] esptool download failed:', err instanceof Error ? err.message : err); // i18n-exempt
    return false;
  }
}

function portHolderNow(port: string): Promise<string | null> {
  return new Promise((resolve) => {
    // macOS has two names for one port, /dev/tty.x and /dev/cu.x, and lsof only reports the one it is asked for.
    const names = [...new Set([port, port.replace('/dev/tty.', '/dev/cu.'), port.replace('/dev/cu.', '/dev/tty.')])];
    execFile('lsof', ['-F', 'pc', ...names], { timeout: LSOF_TIMEOUT_MS }, (_err, stdout) => {
      const pid = /^p(\d+)$/m.exec(stdout ?? '')?.[1];
      if (!pid) { resolve(null); return; }
      resolve(Number(pid) === process.pid ? 'ArduDeck' : `${/^c(.+)$/m.exec(stdout)?.[1] ?? ''} (${pid})`.trim());
    });
  });
}

/** The program that has the port open. macOS and Linux let a second one open it too, and the two then steal each other's replies. */
async function portHolder(port: string): Promise<string | null> {
  if (process.platform === 'win32') return null;
  let holder: string | null = null;
  for (let i = 0; i < HOLDER_CHECKS; i++) {
    holder = await portHolderNow(port);
    // Our own feed can still be closing; another program gets one more look as well.
    if (!holder || (holder !== 'ArduDeck' && i > 0)) return holder;
    await new Promise((r) => setTimeout(r, HOLDER_RETRY_MS));
  }
  return holder;
}

/** Text for the user when the port cannot be flashed right now, null when it is free. */
export async function portProblem(port: string): Promise<string | null> {
  if (process.platform !== 'win32' && !fs.existsSync(port)) return t('main:esp32Flasher.connectFailed');
  const holder = await portHolder(port);
  return holder ? t('main:esp32Flasher.portInUse', { defaultValue: "{{port}} is in use by {{program}}. Close it, then try again.", port, program: holder }) : null;
}

/** Calls onStuck when esptool has not reached the board in time. Feed it every output line. */
export function connectWatch(onStuck: () => void): { line: (text: string) => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(onStuck, START_TIMEOUT_MS);
  let connecting = false;
  const stop = () => { if (timer) clearTimeout(timer); timer = undefined; };
  return {
    stop,
    line: (text) => {
      if (/Connected to|Chip (?:is|type)|Uploading stub|Running stub/.test(text)) { stop(); return; }
      if (!connecting && timer && text.includes('Connecting')) { // i18n-exempt
        connecting = true;
        clearTimeout(timer);
        timer = setTimeout(onStuck, CONNECT_TIMEOUT_MS);
      }
    },
  };
}

// ─── Chip Detection ─────────────────────────────────────────────────────────

export async function detectEsp32Chip(port: string): Promise<{ chip: string; mac: string } | null> {
  if (!(await ensureEsptool())) return null;
  const esptoolPath = getEsptoolPath();

  return new Promise((resolve) => {
    const proc = spawn(esptoolPath, ['--port', port, 'chip_id'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    const watch = connectWatch(() => proc.kill('SIGTERM'));
    const onData = (data: Buffer) => { output += data.toString(); watch.line(data.toString()); };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    proc.on('close', (code) => {
      watch.stop();
      if (code !== 0) { console.warn('[esp32] chip-id failed on', port, 'code', code, output.slice(-400)); resolve(null); return; } // i18n-exempt
      const chipMatch = output.match(/Chip (?:is|type:)\s*(ESP32\S*)/);
      const macMatch = output.match(/^MAC:\s*([\da-f:]+)/im);
      if (chipMatch) {
        resolve({ chip: chipMatch[1]!, mac: macMatch?.[1] ?? 'unknown' });
      } else {
        console.warn('[esp32] chip-id gave no chip on', port, output.slice(-400)); // i18n-exempt
        resolve(null);
      }
    });

    proc.on('error', (err) => { watch.stop(); console.warn('[esp32] esptool did not start:', esptoolPath, err.message); resolve(null); }); // i18n-exempt
  });
}

// ─── One-Click Flash (the main entry point) ─────────────────────────────────

export interface TemplateFlashOptions {
  /** Template ID from companion-templates (e.g. 'dronebridge-wifi') */
  templateId: string;
  /** Serial port */
  port: string;
  /** Detected chip (e.g. 'ESP32-S3') — will be normalized */
  detectedChip?: string;
  /** Erase entire flash first */
  eraseAll?: boolean;
  /** The board is an instrument display: copy its settings first, to put back when it becomes one again. */
  saveDisplay?: boolean;
}

/**
 * One-click flash: ensures esptool → downloads firmware → detects chip → flashes.
 * This is what the UI calls. Everything happens automatically.
 */
export async function flashTemplate(
  options: TemplateFlashOptions,
  window: BrowserWindow | null,
  abortController?: AbortController,
): Promise<FlashResult> {
  try {
    // 1. Ensure esptool is available
    sendProgress(window, { state: 'preparing', progress: 0, message: t('main:esp32Flasher.checkingEsptool') });
    const available = await isEsptoolAvailable();
    let esptoolPath: string;
    if (!available) {
      sendProgress(window, { state: 'preparing', progress: 5, message: t('main:esp32Flasher.downloadingEsptool') });
      esptoolPath = await downloadEsptool();
    } else {
      esptoolPath = getEsptoolPath();
    }

    // 2. Detect chip if not provided
    let chipKey: string;
    if (options.detectedChip) {
      chipKey = normalizeChip(options.detectedChip);
    } else {
      sendProgress(window, { state: 'preparing', progress: 10, message: t('main:esp32Flasher.detectingChip') });
      const detected = await detectEsp32Chip(options.port);
      if (!detected) {
        return {
          success: false,
          error: t('main:esp32Flasher.detectFailed'),
          duration: 0,
        };
      }
      chipKey = normalizeChip(detected.chip);
    }

    // Map to esptool chip value
    const esptoolChip = ESP32_CHIPS[chipKey] ?? chipKey;

    // 3. Download firmware, unless it ships with ArduDeck
    const source = FIRMWARE_SOURCES[options.templateId];
    const bundled = !!source && 'images' in source;
    if (!bundled) sendProgress(window, { state: 'preparing', progress: 15, message: t('main:esp32Flasher.downloadingFirmware') });
    const firmware = await downloadFirmware(options.templateId, esptoolChip, window);

    if (options.saveDisplay && !(await backupDisplaySettings(esptoolPath, options.port))) return { success: false, error: t('main:esp32Flasher.connectFailed'), duration: 0 };

    // 4. Flash
    sendProgress(window, { state: 'preparing', progress: 55, message: t('main:esp32Flasher.startingFlash') });
    const flashResult = await flashMultiBin(
      {
        port: options.port,
        chipKey: esptoolChip,
        binaries: firmware.binaries,
        flashMode: firmware.flashMode,
        flashFreq: firmware.flashFreq,
        flashSize: firmware.flashSize,
        eraseAll: options.eraseAll ?? true,
      },
      esptoolPath,
      window,
      abortController,
    );

    // 5. After successful DroneBridge flash, read boot log over serial to get device info
    if (flashResult.success && options.templateId.startsWith('dronebridge')) {
      sendProgress(window, { state: 'complete', progress: 95, message: t('main:esp32Flasher.readingDeviceInfo') });
      try {
        // Small delay for ESP32 to start booting
        await new Promise((r) => setTimeout(r, 1500));
        const { readDroneBridgeBootLog } = await import('../dronebridge/dronebridge-serial-reader.js');
        const serialInfo = await readDroneBridgeBootLog(options.port, 8000);
        if (serialInfo.settings) {
          flashResult.serialInfo = serialInfo;
        }
      } catch {
        // Non-fatal — device info via serial is optional
      }
    }

    if (flashResult.success && options.templateId === 'esp32-mavlink-bridge') {
      sendProgress(window, { state: 'complete', progress: 95, message: t('main:esp32Flasher.readingDeviceInfo') });
      await new Promise((r) => setTimeout(r, 1500));
      const found = await readBridgeAnnouncement(options.port, 8000).catch(() => null);
      if (found) flashResult.serialInfo = found;
    }

    return flashResult;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendProgress(window, { state: 'complete', progress: 0, message: t('main:esp32Flasher.error', { message }) });
    return { success: false, error: message, duration: 0 };
  }
}

// ─── Legacy single-binary flash (kept for custom firmware) ──────────────────

export interface Esp32FlashOptions {
  port: string;
  chip: string;
  firmwarePath: string;
  flashOffset?: string;
  baudRate?: number;
  eraseAll?: boolean;
  /** 'keep': an instrument display already runs on the board. 'restore': put back the copy taken before another firmware. */
  displaySettings?: 'keep' | 'restore';
  /** The board's address when the caller knows it; saves starting esptool once more to read it. */
  mac?: string;
  onLine?: (line: string) => void;
}

export async function flashEsp32(
  options: Esp32FlashOptions,
  window: BrowserWindow | null,
  abortController?: AbortController,
): Promise<FlashResult> {
  if (!options.port) {
    return { success: false, error: t('main:esp32Flasher.noSerialPort'), duration: 0 };
  }
  if (!fs.existsSync(options.firmwarePath)) {
    return { success: false, error: `Firmware file not found: ${options.firmwarePath}`, duration: 0 };
  }
  const problem = await portProblem(options.port);
  if (problem) return { success: false, error: problem, duration: 0 };
  if (!(await ensureEsptool())) return { success: false, error: t('main:esp32Flasher.toolDownloadFailed'), duration: 0 };

  const esptoolPath = getEsptoolPath();
  // Callers name the chip as ESP32-C3 or esp32c3.
  const chipKey = normalizeChip(options.chip);

  let backup: string | null = null;
  if (options.displaySettings === 'restore' && hasSettingsBackups()) {
    const mac = options.mac ?? (await detectEsp32Chip(options.port))?.mac;
    // Without the board's address its saved settings cannot be found, and a full flash would wipe them.
    if (!mac) return { success: false, error: t('main:esp32Flasher.connectFailed'), duration: 0 };
    backup = settingsBackupFor(mac);
  }
  if (options.displaySettings === 'keep' || backup) {
    const split = splitAroundSettings(options.firmwarePath, backup);
    try {
      const result = await flashMultiBin(
        { port: options.port, chipKey, binaries: split.binaries, flashMode: 'dio', flashFreq: '40m', flashSize: '4MB', baudRate: options.baudRate, eraseAll: false, onLine: options.onLine },
        esptoolPath, window, abortController,
      );
      if (result.success && backup) dropSettingsBackup(backup);
      return { ...result, settingsKept: result.success };
    } finally {
      split.cleanup();
    }
  }

  return flashMultiBin(
    {
      port: options.port,
      chipKey,
      binaries: [{ offset: options.flashOffset ?? '0x0', filePath: options.firmwarePath }],
      flashMode: 'dio',
      flashFreq: '40m',
      flashSize: '4MB',
      baudRate: options.baudRate,
      eraseAll: options.eraseAll,
      onLine: options.onLine,
    },
    esptoolPath,
    window,
    abortController,
  );
}
