// Printable housings per display board, from hardware/esp32-display/housings/<board>/.

import * as fs from 'fs';
import * as path from 'path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { DisplayHousing } from '../../shared/instrument-display-types.js';

const RENDER_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const BOARD_ID = /^[a-z0-9-]+$/;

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

function housingDir(board: string): string | null {
  if (!BOARD_ID.test(board)) return null;
  for (const root of displayAssetRoots()) {
    const dir = path.join(root, 'housings', board);
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return null;
}

function stlFiles(dir: string): string[] {
  return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.stl')).sort();
}

export function readHousing(board: string): DisplayHousing | null {
  const dir = housingDir(board);
  if (!dir) return null;
  const files = fs.readdirSync(dir);
  const readmeName = files.find((f) => f.toLowerCase() === 'readme.md');
  const renderName = files.filter((f) => RENDER_TYPES[path.extname(f).toLowerCase()]).sort((a, b) => Number(!/render/i.test(a)) - Number(!/render/i.test(b)))[0];
  const render = renderName
    ? `data:${RENDER_TYPES[path.extname(renderName).toLowerCase()]};base64,${fs.readFileSync(path.join(dir, renderName)).toString('base64')}`
    : undefined;
  return {
    board,
    readme: readmeName ? fs.readFileSync(path.join(dir, readmeName), 'utf8') : '',
    render,
    stls: stlFiles(dir).map((f) => ({ name: f, bytes: fs.statSync(path.join(dir, f)).size })),
  };
}

/** Save dialog for a folder name; the STLs are copied into it. */
export async function saveHousingStls(win: BrowserWindow | null, board: string): Promise<{ success: boolean; folder?: string; count?: number; error?: string }> {
  const dir = housingDir(board);
  if (!dir) return { success: false, error: 'no housing' };
  const stls = stlFiles(dir);
  if (stls.length === 0) return { success: false, error: 'no STL files' };
  const options = { defaultPath: path.join(app.getPath('downloads'), `${board}-housing`), properties: ['createDirectory' as const] };
  const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return { success: false };
  const target = picked.filePath.replace(/\.[^/\\]+$/, '');
  fs.mkdirSync(target, { recursive: true });
  for (const f of stls) fs.copyFileSync(path.join(dir, f), path.join(target, f));
  return { success: true, folder: target, count: stls.length };
}
