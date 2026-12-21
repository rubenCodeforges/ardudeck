import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, type ChildProcess } from 'child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ardudeck-flasher-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, getAppPath: () => dir } }));

import { detectEsp32Chip, flashEsp32, portProblem } from './esp32-flasher.js';
import { backupDisplaySettings } from './display-settings-backup.js';

const port = path.join(dir, 'port');
const image = path.join(dir, 'image.bin');
let holder: ChildProcess | null = null;

function esptool(script: string): void {
  const file = path.join(dir, 'tools', 'esptool', 'esptool');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "${dir}/calls"\n${script}\n`, { mode: 0o755 });
}

beforeEach(() => {
  fs.writeFileSync(port, '');
  fs.writeFileSync(image, Buffer.alloc(0x10000));
  fs.rmSync(path.join(dir, 'calls'), { force: true });
  fs.rmSync(path.join(dir, 'display-settings'), { recursive: true, force: true });
});
afterEach(() => { holder?.kill(); holder = null; });

const flash = (extra = {}) => flashEsp32({ port, chip: 'esp32', firmwarePath: image, eraseAll: true, ...extra }, null);

describe.skipIf(process.platform === 'win32')('esp32 flasher', () => {
  it('waits for an esptool that needs longer than 10 s to start', async () => {
    esptool('sleep 11; echo "Connecting..."; echo "Chip type:          ESP32-D0WDQ6 (revision v1.0)"; echo "MAC:                aa:bb:cc:dd:ee:ff"');
    expect(await detectEsp32Chip(port)).toEqual({ chip: 'ESP32-D0WDQ6', mac: 'aa:bb:cc:dd:ee:ff' });
  }, 20000);

  it('gives up on a board that never answers', async () => {
    esptool('echo "Connecting..."; exec sleep 60');
    const started = Date.now();
    const r = await flash();
    expect(r.success).toBe(false);
    expect(r.error).toBeTruthy();
    expect(Date.now() - started).toBeLessThan(12000);
  }, 20000);

  it('does not stop a flash that is connected but slow', async () => {
    esptool('echo "Connecting..."; echo "Connected to ESP32 on port:"; sleep 10; echo "Hash of data verified."');
    expect((await flash()).success).toBe(true);
  }, 20000);

  it('names the program that has the port, without starting esptool', async () => {
    esptool('true');
    holder = spawn('tail', ['-f', port], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 300));
    expect(await portProblem(port)).toContain(`tail (${holder.pid})`);
    const started = Date.now();
    expect((await flash()).success).toBe(false);
    expect(Date.now() - started).toBeLessThan(4000);
    expect(fs.existsSync(path.join(dir, 'calls'))).toBe(false);
  }, 20000);

  it('puts saved display settings back without detecting the board first when its address is known', async () => {
    esptool('echo "Connected to ESP32"');
    const backups = path.join(dir, 'display-settings');
    fs.mkdirSync(backups, { recursive: true });
    fs.writeFileSync(path.join(backups, 'aabbccddeeff.bin'), 'ardudeck');
    const r = await flash({ displaySettings: 'restore', mac: 'aa:bb:cc:dd:ee:ff' });
    expect(r).toMatchObject({ success: true, settingsKept: true });
    const calls = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('0x9000');
    expect(calls[0]).not.toContain('--erase-all');
  }, 20000);

  it('shows one rising bar over all files of a restore, also with cut lines and bare \\r', async () => {
    const image2 = path.join(dir, 'big.bin');
    fs.writeFileSync(image2, Buffer.alloc(0x100000));
    const file = (n: number) => `printf 'Writing at 0x00001000 [=>   ]  50.'; sleep 0.05; printf '0% 1/2 bytes...\\r'; echo; printf 'Writing at 0x00002000 [====] 100.0%% 2/2 bytes...\\r'; echo "Wrote ${n} bytes (10 compressed) at 0x1000"; echo "Hash of data verified."; `;
    esptool(`echo "Connected to ESP32"; ${file(1)}${file(2)}${file(3)}`.replaceAll("50.';", "50.';").replaceAll("printf '0% 1/2", "printf '0%% 1/2"));
    const backups = path.join(dir, 'display-settings');
    fs.mkdirSync(backups, { recursive: true });
    fs.writeFileSync(path.join(backups, 'aabbccddeeff.bin'), 'ardudeck');
    const seen: { progress: number; state: string }[] = [];
    const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (_c: string, p: { progress: number; state: string }) => seen.push(p) } };
    const r = await flashEsp32({ port, chip: 'esp32', firmwarePath: image2, displaySettings: 'restore', mac: 'aa:bb:cc:dd:ee:ff' }, win as never);
    expect(r.success).toBe(true);
    const writing = seen.filter((p) => p.state === 'flashing').map((p) => p.progress);
    expect(writing).toEqual([...writing].sort((a, b) => a - b));
    expect(writing[0]).toBeLessThan(5);
    expect(writing.some((p) => p > 40 && p < 70)).toBe(true);
    expect(seen.findIndex((p) => p.state === 'verifying')).toBeGreaterThan(seen.map((p) => p.state).lastIndexOf('flashing'));
    expect(seen.at(-1)).toMatchObject({ state: 'complete', progress: 100 });
  }, 20000);

  it('waits for a slow esptool when it backs up the settings', async () => {
    esptool('sleep 31; echo "Connecting..."; echo "Connected to ESP32"; echo "MAC:                aa:bb:cc:dd:ee:ff"; for a in "$@"; do last=$a; done; printf ardudeck > "$last"');
    expect(await backupDisplaySettings(path.join(dir, 'tools', 'esptool', 'esptool'), port)).toBe(true);
    expect(fs.existsSync(path.join(dir, 'display-settings', 'aabbccddeeff.bin'))).toBe(true);
  }, 45000);

  it('does not wipe a board whose saved settings it cannot match', async () => {
    esptool('exit 2');
    const backups = path.join(dir, 'display-settings');
    fs.mkdirSync(backups, { recursive: true });
    fs.writeFileSync(path.join(backups, 'aabbccddeeff.bin'), 'ardudeck');
    expect((await flash({ displaySettings: 'restore' })).success).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'calls'), 'utf8')).not.toContain('write_flash');
  }, 20000);
});
