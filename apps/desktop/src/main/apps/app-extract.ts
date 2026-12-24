import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { isBusyFsError, rawFsPromises, wipeAppDir, type RawFsPromises } from './raw-fs.js';

export interface ExtractAppOptions {
  fs?: Pick<RawFsPromises, 'access' | 'mkdir' | 'rename' | 'rm'>;
  unpackFn?: (zipPath: string, destDir: string) => Promise<void>;
}

/**
 * Unpack an app archive.
 *
 * NOT `module-extract`'s adm-zip path, for two reasons that both silently produce a broken
 * install rather than an error:
 *
 *  - adm-zip reads the WHOLE archive into a Buffer. A cargo bundle is a few megabytes of
 *    JavaScript; an app is the entire program, which for the Trainer is ~500 MB compressed.
 *  - adm-zip writes a stored SYMLINK as a regular file containing its target path. The Trainer
 *    ships a conda environment whose `bin/python` is a symlink to `python3.11`, so extracting
 *    it that way yields a toolchain that cannot start and an error that points nowhere near
 *    the extractor.
 *
 * Each platform's own tool handles both correctly, streams from disk, and is already installed.
 *
 * Every filesystem call here goes through `original-fs` (`rawFsPromises`) so Electron never
 * intercepts nested `resources/app.asar` files inside companion apps (e.g. ArduDeck Locus) as
 * virtual directories, which causes `EBUSY: rmdir '...\app.asar'` on Windows.
 */
export async function extractAppArchive(
  zipPath: string,
  targetDir: string,
  opts?: ExtractAppOptions,
): Promise<void> {
  const fs = opts?.fs ?? rawFsPromises;
  const doUnpack = opts?.unpackFn ?? unpack;
  const abs = resolve(targetDir);
  // Unpack beside the current install and swap afterwards: a delete-then-unpack on a bundle
  // this size races on macOS (ENOTEMPTY mid-rmdir) and, worse, leaves no app at all when the
  // unpack fails. Deletes retry for the same reason.
  const wipe = (dir: string) => wipeAppDir(dir, fs);
  const exists = (p: string) => fs.access(p).then(() => true, () => false);
  const fresh = `${abs}.new`;
  const old = `${abs}.old`;

  await wipe(fresh);
  await fs.mkdir(fresh, { recursive: true });
  try {
    await doUnpack(zipPath, fresh);
  } catch (err) {
    await wipe(fresh).catch(() => undefined);
    throw err;
  }

  // If a prior crash left `current.old` without `current`, do not delete the only remaining copy
  // before the new one is in place; otherwise clear any stray `current.old` before swapping.
  const hasCurrent = await exists(abs);
  let movedCurrent = false;
  try {
    if (hasCurrent) {
      await wipe(old);
      await fs.rename(abs, old);
      movedCurrent = true;
    }
    await fs.rename(fresh, abs);
  } catch (err) {
    // Roll back so an interrupted or locked swap never leaves the user without an app,
    // and remove `current.new` so a failed update never leaves a wedged staging directory behind.
    if (movedCurrent && !(await exists(abs)) && (await exists(old))) {
      await fs.rename(old, abs).catch(() => undefined);
    }
    await wipe(fresh).catch(() => undefined);
    if (isBusyFsError(err)) {
      const code = (err as NodeJS.ErrnoException).code ?? 'EBUSY';
      throw new Error(
        `App files are in use (${code}). Close the app and try updating again.`, // i18n-exempt
      );
    }
    throw err;
  }

  await wipe(old).catch(() => undefined);
}

async function unpack(zipPath: string, abs: string): Promise<void> {
  const [cmd, args] =
    process.platform === 'darwin'
      // ditto, not unzip: it is the only one that also carries an app bundle's extended
      // attributes across, and a quarantined .app that loses them fails to launch with a
      // Gatekeeper error rather than an extraction one.
      ? ['ditto', ['-x', '-k', zipPath, abs]]
      : process.platform === 'win32'
        ? ['powershell', [
            '-NoProfile', '-NonInteractive', '-Command',
            `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' ` +
            `-DestinationPath '${abs.replace(/'/g, "''")}' -Force`,
          ]]
        : ['unzip', ['-q', '-o', zipPath, '-d', abs]];

  await new Promise<void>((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr?.on('data', (d) => { err += String(d); });
    p.on('error', fail);
    p.on('close', (code) =>
      code === 0 ? ok() : fail(new Error(`${cmd} failed (${code}): ${err.trim()}`)), // i18n-exempt
    );
  });
}
