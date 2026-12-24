/**
 * Unpatched filesystem access (`original-fs`) for installed companion app folders.
 *
 * Electron patches `node:fs` and `node:fs/promises` with its ASAR virtual filesystem.
 * Companion apps installed under `<userData>/apps/<slug>` (such as ArduDeck Locus) are
 * themselves Electron apps containing `resources/app.asar`. Calling patched `rm(..., { recursive: true })`
 * on a directory holding a foreign `.asar` causes Electron to treat `app.asar` as a virtual
 * directory and attempt `rmdir '.../app.asar'`, which fails with `EBUSY` on Windows and leaves
 * `current.new` / `current.old` permanently stuck.
 *
 * Loading `'original-fs'` through a dynamic `createRequire` specifier keeps it external to the
 * bundler and falls back cleanly to `node:fs` when running under plain Node (e.g. Vitest).
 */

import * as nodeFs from 'node:fs';
import { createRequire } from 'node:module';

export type RawFs = typeof nodeFs;
export type RawFsPromises = typeof nodeFs.promises;

const ORIGINAL_FS_MODULE = 'original-fs';

export interface LoadRawFsOptions {
  req?: (id: string) => unknown;
  isElectron?: boolean;
  warn?: (...args: unknown[]) => void;
}

export function loadRawFs(opts: LoadRawFsOptions = {}): RawFs {
  const req = opts.req ?? createRequire(import.meta.url);
  const isElectron = opts.isElectron ?? Boolean(process.versions?.electron);
  const warn = opts.warn ?? console.warn;
  try {
    const mod = req(ORIGINAL_FS_MODULE) as Partial<RawFs> | undefined;
    if (mod && typeof mod.promises?.rm === 'function' && typeof mod.createWriteStream === 'function') {
      return mod as RawFs;
    }
    if (isElectron) {
      warn('[RawFs] original-fs loaded without expected fs API inside Electron; falling back to patched node:fs');
    }
  } catch (err) {
    // Plain Node (tests, scripts) has no Electron `original-fs` module; `node:fs` is already unpatched.
    if (isElectron) {
      warn('[RawFs] Failed to load original-fs inside Electron; falling back to patched node:fs:', err);
    }
  }
  return nodeFs;
}

export const rawFs: RawFs = loadRawFs();
export const rawFsPromises: RawFsPromises = rawFs.promises;

export function wipeAppDir(
  dir: string,
  fsPromises: Pick<RawFsPromises, 'rm'> = rawFsPromises,
): Promise<void> {
  return fsPromises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}

export function isBusyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
}
