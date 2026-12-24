import * as nodeFs from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractAppArchive } from './app-extract';
import { cleanupStaleAppDirs } from './app-manager';
import { loadRawFs, rawFsPromises } from './raw-fs';

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);

/** Write a fake Electron app tree containing a binary `resources/app.asar` file. */
async function writeFakeElectronApp(dir: string, versionTag: string): Promise<void> {
  const resources = join(dir, 'resources');
  await mkdir(resources, { recursive: true });
  // Valid ASAR header pickle prefix + payload so this looks like a real app.asar on disk.
  const header = JSON.stringify({ files: { 'version.txt': { size: versionTag.length, offset: '0' } } });
  const buf = Buffer.concat([Buffer.from([4, 0, 0, 0, 0, 0, 0, 0]), Buffer.from(header), Buffer.from(versionTag)]);
  await writeFile(join(resources, 'app.asar'), buf);
  await writeFile(join(dir, 'ArduDeck Locus.exe'), `bin:${versionTag}`);
}

describe('raw-fs / original-fs loader', () => {
  it('prefers original-fs when Electron exposes it', () => {
    const fakeOriginal = {
      ...nodeFs,
      promises: { ...nodeFs.promises },
    };
    const warn = vi.fn();
    const loaded = loadRawFs({
      req: (id) => {
        if (id === 'original-fs') return fakeOriginal;
        throw new Error(`unexpected require: ${id}`);
      },
      isElectron: true,
      warn,
    });
    expect(loaded).toBe(fakeOriginal);
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back silently to node:fs outside Electron', () => {
    const warn = vi.fn();
    const loaded = loadRawFs({
      req: () => {
        throw new Error('Cannot find module original-fs');
      },
      isElectron: false,
      warn,
    });
    expect(loaded).toBe(nodeFs);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a warning when original-fs fails to load inside Electron', () => {
    const warn = vi.fn();
    const loaded = loadRawFs({
      req: () => {
        throw new Error('original-fs unavailable');
      },
      isElectron: true,
      warn,
    });
    expect(loaded).toBe(nodeFs);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/original-fs.*Electron/i);
  });

  it('routes all app-extract and app-manager fs ops through raw-fs (no direct node:fs imports)', async () => {
    for (const file of ['app-extract.ts', 'app-manager.ts']) {
      const src = await readFile(join(__dirname, file), 'utf-8');
      expect(src).not.toMatch(/from\s+['"](?:node:)?fs(?:\/promises)?['"]/);
    }
  });
});

describe('extractAppArchive (app.asar recovery & rollback)', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ardudeck-app-extract-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('recovers when stuck current.new and current.old both contain resources/app.asar', async () => {
    const slugDir = join(root, 'com.ardudeck.locus');
    const current = join(slugDir, 'current');
    const stuckNew = `${current}.new`;
    const stuckOld = `${current}.old`;

    await writeFakeElectronApp(current, '0.1.11');
    await writeFakeElectronApp(stuckNew, '0.1.12-stuck');
    await writeFakeElectronApp(stuckOld, '0.1.10-stuck');

    await extractAppArchive(join(slugDir, 'download.zip'), current, {
      unpackFn: async (_zip, dest) => {
        await writeFakeElectronApp(dest, '0.1.12');
      },
    });

    expect(await exists(stuckNew)).toBe(false);
    expect(await exists(stuckOld)).toBe(false);
    expect(await readFile(join(current, 'ArduDeck Locus.exe'), 'utf-8')).toBe('bin:0.1.12');
    expect((await readFile(join(current, 'resources', 'app.asar'))).toString('utf-8')).toContain('0.1.12');
  });

  it('rolls back current.old -> current and wipes current.new if final rename fails', async () => {
    const slugDir = join(root, 'com.ardudeck.locus');
    const current = join(slugDir, 'current');
    const fresh = `${current}.new`;
    const old = `${current}.old`;

    await writeFakeElectronApp(current, '0.1.11');

    let renameCalls = 0;
    const flakyFs = {
      access: rawFsPromises.access,
      mkdir: rawFsPromises.mkdir,
      rm: rawFsPromises.rm,
      rename: async (src: Parameters<typeof rawFsPromises.rename>[0], dst: Parameters<typeof rawFsPromises.rename>[1]) => {
        renameCalls++;
        // Call 1: current -> current.old succeeds; Call 2: current.new -> current fails with EPERM.
        if (renameCalls === 2) {
          const err = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
          throw err;
        }
        return rawFsPromises.rename(src, dst);
      },
    };

    await expect(
      extractAppArchive(join(slugDir, 'download.zip'), current, {
        fs: flakyFs,
        unpackFn: async (_zip, dest) => {
          await writeFakeElectronApp(dest, '0.1.12');
        },
      }),
    ).rejects.toThrow(/Close the app/i);

    expect(await exists(fresh)).toBe(false);
    expect(await exists(old)).toBe(false);
    expect(await readFile(join(current, 'ArduDeck Locus.exe'), 'utf-8')).toBe('bin:0.1.11');
    expect((await readFile(join(current, 'resources', 'app.asar'))).toString('utf-8')).toContain('0.1.11');
  });

  it('wipes current.new and throws a close-app error when current is locked with EBUSY', async () => {
    const slugDir = join(root, 'com.ardudeck.locus');
    const current = join(slugDir, 'current');
    const fresh = `${current}.new`;

    await writeFakeElectronApp(current, '0.1.11');

    const busyFs = {
      access: rawFsPromises.access,
      mkdir: rawFsPromises.mkdir,
      rm: rawFsPromises.rm,
      rename: async () => {
        throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
      },
    };

    await expect(
      extractAppArchive(join(slugDir, 'download.zip'), current, {
        fs: busyFs,
        unpackFn: async (_zip, dest) => {
          await writeFakeElectronApp(dest, '0.1.12');
        },
      }),
    ).rejects.toThrow(/EBUSY.*Close the app/i);

    expect(await exists(fresh)).toBe(false);
    expect(await readFile(join(current, 'ArduDeck Locus.exe'), 'utf-8')).toBe('bin:0.1.11');
  });

  it('wipes current.new when unpack fails, keeping current intact', async () => {
    const slugDir = join(root, 'com.ardudeck.locus');
    const current = join(slugDir, 'current');
    const fresh = `${current}.new`;

    await writeFakeElectronApp(current, '0.1.11');

    await expect(
      extractAppArchive(join(slugDir, 'download.zip'), current, {
        unpackFn: async (_zip, dest) => {
          await writeFakeElectronApp(dest, 'partial');
          throw new Error('corrupt archive');
        },
      }),
    ).rejects.toThrow(/corrupt archive/);

    expect(await exists(fresh)).toBe(false);
    expect(await readFile(join(current, 'ArduDeck Locus.exe'), 'utf-8')).toBe('bin:0.1.11');
  });
});

describe('cleanupStaleAppDirs (startup recovery)', () => {
  let appsRoot: string;

  beforeEach(async () => {
    appsRoot = await mkdtemp(join(tmpdir(), 'ardudeck-apps-root-'));
  });

  afterEach(async () => {
    await rm(appsRoot, { recursive: true, force: true });
  });

  it('removes stuck current.new, current.old (with app.asar) and download.zip when current exists', async () => {
    const slugDir = join(appsRoot, 'com.ardudeck.locus');
    await writeFakeElectronApp(join(slugDir, 'current'), '0.1.11');
    await writeFakeElectronApp(join(slugDir, 'current.new'), '0.1.12-stuck');
    await writeFakeElectronApp(join(slugDir, 'current.old'), '0.1.10-stuck');
    await writeFile(join(slugDir, 'download.zip'), 'stale-zip');

    await cleanupStaleAppDirs(appsRoot);

    expect(await exists(join(slugDir, 'current', 'resources', 'app.asar'))).toBe(true);
    expect(await exists(join(slugDir, 'current.new'))).toBe(false);
    expect(await exists(join(slugDir, 'current.old'))).toBe(false);
    expect(await exists(join(slugDir, 'download.zip'))).toBe(false);
  });

  it('restores current.old (with app.asar) to current when current is missing after a crash', async () => {
    const slugDir = join(appsRoot, 'com.ardudeck.locus');
    await writeFakeElectronApp(join(slugDir, 'current.old'), '0.1.11');
    await writeFakeElectronApp(join(slugDir, 'current.new'), '0.1.12-partial');

    await cleanupStaleAppDirs(appsRoot);

    expect(await exists(join(slugDir, 'current.old'))).toBe(false);
    expect(await exists(join(slugDir, 'current.new'))).toBe(false);
    expect(await readFile(join(slugDir, 'current', 'ArduDeck Locus.exe'), 'utf-8')).toBe('bin:0.1.11');
    expect((await readFile(join(slugDir, 'current', 'resources', 'app.asar'))).toString('utf-8')).toContain('0.1.11');
  });
});
