/**
 * Downloads, installs, and removes EdgeTX SD-card packages.
 *
 * Install flow: resolve latest GitHub release -> download zipball (cached in
 * userData so repeat installs work offline) -> extract to temp -> merge-copy
 * the variant's mapped folders onto the SD root -> record every written file
 * in a manifest on the card. Remove deletes the manifest-listed files and what
 * the radio and macOS made from them. The user's settings stay unless they ask.
 */

import AdmZip from 'adm-zip';
import { app } from 'electron';
import { mkdir, readFile, writeFile, readdir, rm, rmdir, stat, unlink } from 'fs/promises';
import path from 'path';
import { EdgeTxPackage, getPackage, resolveMappings } from './package-registry.js';
import type { InstalledPackageRecord, InstallProgress } from '../../shared/edgetx-types.js';

const MANIFEST_DIR = '.ardudeck';
const MANIFEST_NAME = 'edgetx-packages.json';
const GITHUB_HEADERS = { 'User-Agent': 'ArduDeck', Accept: 'application/vnd.github+json' };

export type { InstalledPackageRecord, InstallProgress };

export interface SdManifest {
  packages: Record<string, InstalledPackageRecord>;
}

export type ProgressFn = (p: InstallProgress) => void;

export interface ReleaseInfo {
  tag: string;
  zipUrl: string;
}

export async function readManifest(volumePath: string): Promise<SdManifest> {
  try {
    const raw = await readFile(path.join(volumePath, MANIFEST_DIR, MANIFEST_NAME), 'utf8');
    const parsed = JSON.parse(raw) as SdManifest;
    return parsed.packages ? parsed : { packages: {} };
  } catch {
    return { packages: {} };
  }
}

async function writeManifest(volumePath: string, manifest: SdManifest): Promise<void> {
  const dir = path.join(volumePath, MANIFEST_DIR);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2), 'utf8');
}

/** Resolve the newest release; falls back to the default-branch snapshot. */
export async function resolveLatestRelease(repo: string): Promise<ReleaseInfo> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: GITHUB_HEADERS,
  });
  if (res.ok) {
    const body = (await res.json()) as { tag_name?: string; zipball_url?: string };
    if (body.tag_name && body.zipball_url) {
      return { tag: body.tag_name, zipUrl: body.zipball_url };
    }
  }
  // No releases published: install the default branch head, versioned by date
  // so update checks still have something monotonic to compare.
  return {
    tag: `snapshot-${new Date().toISOString().slice(0, 10)}`,
    zipUrl: `https://api.github.com/repos/${repo}/zipball`,
  };
}

async function downloadZip(pkgId: string, release: ReleaseInfo, onProgress: ProgressFn): Promise<string> {
  const cacheDir = path.join(app.getPath('userData'), 'edgetx-cache');
  await mkdir(cacheDir, { recursive: true });
  // Rolling tags (Yaapu uses "etx-otx-ethos-latest") point at moving content;
  // date-scope their cache entry so a stale zip is at most a day old.
  const cacheKey = /latest|snapshot/.test(release.tag)
    ? `${release.tag}-${new Date().toISOString().slice(0, 10)}`
    : release.tag;
  const zipPath = path.join(cacheDir, `${pkgId}-${cacheKey.replace(/[^\w.-]/g, '_')}.zip`);

  try {
    await stat(zipPath);
    return zipPath; // cached from a previous install
  } catch {
    // not cached; download below
  }

  onProgress({ phase: 'download', percent: -1, detail: release.tag });
  const res = await fetch(release.zipUrl, { headers: GITHUB_HEADERS, redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} for ${release.zipUrl}`);
  }
  const data = Buffer.from(await res.arrayBuffer());
  // Write via temp name so an interrupted download never poisons the cache.
  const tmpPath = `${zipPath}.part`;
  await writeFile(tmpPath, data);
  await rm(zipPath, { force: true });
  const { rename } = await import('fs/promises');
  await rename(tmpPath, zipPath);
  return zipPath;
}

/** GitHub zipballs wrap everything in a single "<owner>-<repo>-<sha>" dir. */
async function findArchiveRoot(extractDir: string): Promise<string> {
  const entries = await readdir(extractDir);
  const dirs: string[] = [];
  for (const e of entries) {
    if ((await stat(path.join(extractDir, e))).isDirectory()) dirs.push(e);
  }
  if (dirs.length === 1) return path.join(extractDir, dirs[0]!);
  return extractDir;
}

export async function copyTree(
  srcDir: string,
  destDir: string,
  sdRelativeBase: string,
  written: string[],
  onFile: () => void,
): Promise<void> {
  const entries = await readdir(srcDir, { withFileTypes: true });
  // One listing of the destination beats two speculative unlinks per file:
  // every syscall here is a USB round trip to a slow FAT card.
  const present = new Set<string>(await readdir(destDir).catch(() => []));
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    const rel = path.posix.join(sdRelativeBase, entry.name);
    if (entry.isDirectory()) {
      await mkdir(dest, { recursive: true });
      await copyTree(src, dest, rel, written, onFile);
    } else if (entry.isFile()) {
      // Copy CONTENTS only: copyFile() carries macOS extended attributes
      // across, and on the card's FAT volume every xattr spawns a "._name"
      // AppleDouble sidecar that clutters the radio's file pickers.
      await writeFile(dest, await readFile(src));
      if (present.has(`._${entry.name}`)) {
        await rm(path.join(destDir, `._${entry.name}`), { force: true });
      }
      // EdgeTX compiles scripts to .luac on the card and runs the bytecode
      // in preference to the source: a stale twin would shadow this update.
      if (entry.name.endsWith('.lua') && present.has(`${entry.name}c`)) {
        await rm(path.join(destDir, `${entry.name}c`), { force: true });
      }
      written.push(rel);
      onFile();
    }
  }
}

export async function countFiles(dir: string): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true });
  let n = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) n += await countFiles(path.join(dir, entry.name));
    else if (entry.isFile()) n++;
  }
  return n;
}

export async function installPackage(
  volumePath: string,
  pkg: EdgeTxPackage,
  variantId: string,
  freeBytes: number,
  onProgress: ProgressFn,
): Promise<InstalledPackageRecord> {
  const mappings = resolveMappings(pkg, variantId);
  if (mappings.length === 0) {
    throw new Error(`${pkg.name} has no files for radio variant ${variantId}`);
  }

  onProgress({ phase: 'resolve', percent: -1 });

  let root: string;
  let versionTag: string;
  let extractDir: string | null = null;

  if (pkg.source.kind === 'bundled') {
    // Shipped inside the app; no network, no archive.
    root = path.join(app.getAppPath(), 'resources', 'edgetx', pkg.source.dir);
    versionTag = pkg.source.version;
  } else {
    const release = await resolveLatestRelease(pkg.source.repo);
    versionTag = release.tag;
    const zipPath = await downloadZip(pkg.id, release, onProgress);

    onProgress({ phase: 'extract', percent: -1 });
    extractDir = path.join(app.getPath('temp'), `ardudeck-edgetx-${Date.now()}`);
    await mkdir(extractDir, { recursive: true });

    const zip = new AdmZip(zipPath);
    const uncompressed = zip.getEntries().reduce((sum, e) => sum + e.header.size, 0);
    if (freeBytes > 0 && uncompressed > freeBytes) {
      throw new Error(
        `Not enough space on SD card: need ~${Math.ceil(uncompressed / 1e6)}MB, ` +
        `${Math.floor(freeBytes / 1e6)}MB free`,
      );
    }
    zip.extractAllTo(extractDir, true);
    root = await findArchiveRoot(extractDir);
  }

  try {

    const manifest = await readManifest(volumePath);
    const previous = manifest.packages[pkg.id];

    const written: string[] = [];
    let total = 0;
    const sources: Array<{ src: string }> = [];
    for (const m of mappings) {
      const src = path.join(root, m.archivePath);
      try {
        await stat(src);
      } catch {
        throw new Error(`Archive layout changed: ${m.archivePath} not found in ${versionTag}`);
      }
      sources.push({ src });
      total += await countFiles(src);
    }

    let copied = 0;
    for (const { src } of sources) {
      await copyTree(src, volumePath, '', written, () => {
        copied++;
        onProgress({ phase: 'copy', percent: Math.round((copied / total) * 100) });
      });
    }

    // Overwriting in place means only what the previous install left behind
    // and this one does not write (a variant switch, a dropped file) still
    // needs deleting - that is a handful of unlinks instead of every file.
    if (previous) {
      const fresh = new Set(written);
      const stale = previous.files.filter((f) => !fresh.has(f));
      if (stale.length > 0) await deleteManifestFiles(volumePath, stale);
    }

    const record: InstalledPackageRecord = {
      version: versionTag,
      variantId,
      installedAt: new Date().toISOString(),
      files: written,
    };
    manifest.packages[pkg.id] = record;
    await writeManifest(volumePath, manifest);
    onProgress({ phase: 'done', percent: 100 });
    return record;
  } finally {
    if (extractDir) await rm(extractDir, { recursive: true, force: true });
  }
}

const REMOVE_AT_ONCE = 6;
const PROGRESS_EVERY_MS = 150;
/** Files macOS leaves next to the real ones. */
const isSidecar = (name: string) => name.startsWith('._') || name === '.DS_Store';
const unlinkIfThere = (file: string) => unlink(file).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') throw err; });

async function deleteManifestFiles(volumePath: string, files: string[], onLeft: (left: number) => void = () => {}): Promise<void> {
  const byDir = new Map<string, string[]>();
  const dirs = new Set<string>();
  let left = 0;
  for (const rel of files) {
    // Manifest paths are SD-relative; refuse anything that escapes the card.
    const clean = path.posix.normalize(rel);
    if (path.posix.isAbsolute(clean) || clean.split(/[\\/]/).includes('..')) continue;
    const dir = path.posix.dirname(clean);
    byDir.set(dir, [...(byDir.get(dir) ?? []), path.posix.basename(clean)]);
    left++;
    for (let parent = dir; parent !== '.'; parent = path.posix.dirname(parent)) dirs.add(parent);
  }
  onLeft(left);

  const queue = [...byDir];
  const work = async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [dir, names] = next;
      const abs = path.join(volumePath, dir);
      // One listing per folder tells what is there, instead of asking the slow card for every possible file.
      // The card ignores upper and lower case, so its spelling can differ from the manifest's.
      const present = new Map((await readdir(abs).catch(() => [] as string[])).map((n) => [n.toLowerCase(), n]));
      for (const name of names) {
        // The radio compiles scripts to .luac next to the source.
        const twins = name.endsWith('.lua') ? [name, `${name}c`] : [name];
        for (const twin of twins.flatMap((n) => [n, `._${n}`])) {
          const real = present.get(twin.toLowerCase());
          if (real) await unlinkIfThere(path.join(abs, real));
        }
        onLeft(--left);
      }
    }
  };
  await Promise.all(Array.from({ length: REMOVE_AT_ONCE }, work));

  // Prune now-empty directories, deepest first. rmdir refuses non-empty
  // dirs, which is exactly the safety we want for shared folders like
  // WIDGETS or SCRIPTS.
  for (const rel of [...dirs].sort((a, b) => b.length - a.length)) {
    const abs = path.join(volumePath, rel);
    try {
      const rest = await readdir(abs);
      if (!rest.every(isSidecar)) continue;
      for (const name of rest) await unlinkIfThere(path.join(abs, name));
      await rmdir(abs);
      await unlinkIfThere(path.join(path.dirname(abs), `._${path.basename(abs)}`));
    } catch {
      // non-empty or already gone; leave it
    }
  }
}

export async function removePackage(
  volumePath: string,
  pkgId: string,
  { dropSettings = false, onProgress = () => {} }: { dropSettings?: boolean; onProgress?: ProgressFn } = {},
): Promise<void> {
  const manifest = await readManifest(volumePath);
  const record = manifest.packages[pkgId];
  if (!record) return;
  const total = record.files.length || 1;
  let last = 0;
  await deleteManifestFiles(volumePath, record.files, (left) => {
    if (left > 0 && Date.now() - last < PROGRESS_EVERY_MS) return;
    last = Date.now();
    onProgress({ phase: 'remove', percent: Math.floor(((total - left) / total) * 100), left });
  });
  if (dropSettings) {
    for (const folder of getPackage(pkgId)?.ownFolders ?? []) await rm(path.join(volumePath, folder), { recursive: true, force: true });
  }
  // Last, so a removal that breaks off can be started again.
  delete manifest.packages[pkgId];
  await writeManifest(volumePath, manifest);
}
