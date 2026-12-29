// Printable housings and FPV cockpits, from hardware/esp32-display/housings (see tools/import_housings.py).

import * as fs from 'fs';
import * as path from 'path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { HousingCatalog, HousingItem, HousingPart, Vec3 } from '../../shared/instrument-display-types.js';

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

/** A binary STL turned so that `down` faces the bed, resting on it. */
export function laidOnBed(stl: Buffer, down: Vec3): Buffer {
  const count = stl.length >= 84 ? stl.readUInt32LE(80) : 0;
  if (stl.length !== 84 + count * 50) return stl;
  const len = Math.hypot(...down) || 1;
  const [x, y, z] = [down[0] / len, down[1] / len, down[2] / len];
  // Rotation taking (x, y, z) to (0, 0, -1); straight up has no unique axis, so it is turned about X.
  const k = 1 / (1 - z);
  const m = z > 0.999999
    ? [[1, 0, 0], [0, -1, 0], [0, 0, -1]]
    : [[1 - x * x * k, -x * y * k, x], [-x * y * k, 1 - y * y * k, y], [-x, -y, -z]];
  const out = Buffer.from(stl);
  let floor = Infinity;
  for (let t = 0; t < count; t++) {
    for (let v = 0; v < 4; v++) {
      const at = 84 + t * 50 + v * 12;
      const p = [stl.readFloatLE(at), stl.readFloatLE(at + 4), stl.readFloatLE(at + 8)];
      const q = m.map((r) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]!);
      q.forEach((c, a) => out.writeFloatLE(c, at + a * 4));
      if (v > 0) floor = Math.min(floor, q[2]!);
    }
  }
  for (let t = 0; t < count; t++) {
    for (let v = 1; v < 4; v++) {
      const at = 84 + t * 50 + v * 12 + 8;
      out.writeFloatLE(out.readFloatLE(at) - floor, at);
    }
  }
  return out;
}

interface Saved { rel: string; folder: string; down?: Vec3 }

/** The files of one save; a phone mount's go into a folder per material, so nothing is printed in the wrong one. */
function filesOf(item: HousingItem, what: 'stl' | 'cutout'): Saved[] {
  if (what === 'cutout') return (item.cutout?.files ?? []).map((rel) => ({ rel, folder: '' }));
  const saved = (p: HousingPart, folder: string): Saved => ({ rel: path.join(item.dir, p.file), folder, down: p.down });
  if (item.kind !== 'mount') return item.parts.map((p) => saved(p, ''));
  return [
    ...item.parts.map((p) => saved(p, p.filament === 'TPU' ? 'tpu' : 'petg')),
    ...(item.spares ?? []).map((p) => saved(p, p.name.startsWith('Fit gauge') ? 'print-first-fit-gauge' : 'tpu-other-phone-thicknesses')), // i18n-exempt: part names in the model file
    ...(item.metal ?? []).map((p) => ({ rel: path.join(item.dir, p.file), folder: 'metal-do-not-print' })),
  ];
}

/** Save dialog for a folder name; the item's printed STLs, or its cutout templates, are copied into it. */
export async function saveHousingFiles(win: BrowserWindow | null, id: string, what: 'stl' | 'cutout'): Promise<{ success: boolean; folder?: string; count?: number; error?: string }> {
  const item = readHousingCatalog()?.items.find((i) => i.id === id);
  if (!item) return { success: false, error: 'unknown item' };
  const files = filesOf(item, what).flatMap((f) => { const from = inside(f.rel); return from ? [{ ...f, from }] : []; });
  if (files.length === 0) return { success: false, error: 'no files' };
  const name = `${item.id.replace(/[/\\]/g, '-')}-${what === 'stl' ? 'stl' : 'cutout'}`;
  const options = { defaultPath: path.join(app.getPath('downloads'), name), properties: ['createDirectory' as const] };
  const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return { success: false };
  const target = picked.filePath.replace(/\.[^/\\]+$/, '');
  for (const f of files) {
    const dir = path.join(target, f.folder);
    fs.mkdirSync(dir, { recursive: true });
    const to = path.join(dir, path.basename(f.from));
    if (f.down) fs.writeFileSync(to, laidOnBed(fs.readFileSync(f.from), f.down));
    else fs.copyFileSync(f.from, to);
  }
  return { success: true, folder: target, count: files.length };
}
