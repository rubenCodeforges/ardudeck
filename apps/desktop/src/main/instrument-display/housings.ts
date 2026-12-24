// Printable housings and FPV cockpits, from hardware/esp32-display/housings (see tools/import_housings.py).

import * as fs from 'fs';
import * as path from 'path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { HousingCatalog } from '../../shared/instrument-display-types.js';

/** The esp32-display folder shipped with the app, or the repo copy in development. */
export function displayAssetRoots(): string[] {
  const appPath = app.getAppPath();
  return [
    path.join(process.resourcesPath ?? '', 'esp32-display'),
    path.join(appPath.replace('app.asar', 'app.asar.unpacked'), 'resources', 'esp32-display'),
    path.join(appPath, 'resources', 'esp32-display'),
    path.join(appPath, '..', '..', 'hardware', 'esp32-display'),
    path.join(appPath, '..', '..', '..', 'hardware', 'esp32-display'),
  ];
}

function housingRoot(): string | null {
  for (const root of displayAssetRoots()) {
    const dir = path.join(root, 'housings');
    if (fs.existsSync(path.join(dir, 'catalog.json'))) return dir;
  }
  return null;
}

/** A file inside the housings folder; nothing outside it. */
function inside(rel: string): string | null {
  const root = housingRoot();
  if (!root) return null;
  const file = path.resolve(root, rel);
  return file.startsWith(root + path.sep) && fs.existsSync(file) ? file : null;
}

/** Kept until catalog.json changes, so a fresh import shows on the next reload. */
let cached: { at: number; catalog: HousingCatalog } | null = null;
export function readHousingCatalog(): HousingCatalog | null {
  const root = housingRoot();
  if (!root) return null;
  const file = path.join(root, 'catalog.json');
  const at = fs.statSync(file).mtimeMs;
  if (cached?.at === at) return cached.catalog;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as HousingCatalog;
  for (const item of raw.items) {
    const thumb = item.thumb ? inside(path.join(item.dir, item.thumb)) : null;
    item.thumb = thumb ? `data:image/jpeg;base64,${fs.readFileSync(thumb).toString('base64')}` : null;
  }
  cached = { at, catalog: raw };
  return raw;
}

/** Bytes of one model for the 3D view: the light .glb preview, or the STL where there is none. */
export function readHousingFile(rel: string): Uint8Array | null {
  if (!/\.(glb|stl)$/i.test(rel)) return null;
  const file = inside(rel);
  return file ? new Uint8Array(fs.readFileSync(file)) : null;
}

/** Save dialog for a folder name; the item's printed STLs, or its cutout templates, are copied into it. */
export async function saveHousingFiles(win: BrowserWindow | null, id: string, what: 'stl' | 'cutout'): Promise<{ success: boolean; folder?: string; count?: number; error?: string }> {
  const item = readHousingCatalog()?.items.find((i) => i.id === id);
  if (!item) return { success: false, error: 'unknown item' };
  const files = (what === 'stl' ? item.parts.map((p) => path.join(item.dir, p.file)) : item.cutout?.files ?? []).map((rel) => inside(rel)).filter((f): f is string => !!f);
  if (files.length === 0) return { success: false, error: 'no files' };
  const name = `${item.id.replace(/[/\\]/g, '-')}-${what === 'stl' ? 'stl' : 'cutout'}`;
  const options = { defaultPath: path.join(app.getPath('downloads'), name), properties: ['createDirectory' as const] };
  const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return { success: false };
  const target = picked.filePath.replace(/\.[^/\\]+$/, '');
  fs.mkdirSync(target, { recursive: true });
  for (const f of files) fs.copyFileSync(f, path.join(target, path.basename(f)));
  return { success: true, folder: target, count: files.length };
}
