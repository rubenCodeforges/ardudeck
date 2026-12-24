// Keeps a display's saved settings (Wi-Fi, pages, screen) through a flash. They live only on the
// board, in its NVS partition, and the merged images cover that range with blank bytes.

import { app } from 'electron';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { connectWatch } from './esp32-flasher.js';

/** For the 20 KB read itself, once the board is connected; starting and connecting have their own limits. */
const READ_TIMEOUT_MS = 20000;
/** Same on every display build: nvs 0x9000..0xe000 in its partition table. */
const SETTINGS_START = 0x9000;
const SETTINGS_END = 0xe000;
const SETTINGS_NAMESPACE = 'ardudeck';

const hex = (n: number) => '0x' + n.toString(16);
const backupDir = () => path.join(app.getPath('userData'), 'display-settings');
const backupPath = (mac: string) => path.join(backupDir(), mac.toLowerCase().replace(/[^0-9a-f]/g, '') + '.bin');

export function hasSettingsBackups(): boolean {
  try { return fs.readdirSync(backupDir()).length > 0; } catch { return false; }
}

export function settingsBackupFor(mac: string): string | null {
  const file = backupPath(mac);
  return fs.existsSync(file) ? file : null;
}

export function dropSettingsBackup(file: string): void {
  fs.rmSync(file, { force: true });
}

/** Copies the board's settings to disk before another firmware takes it over. False when the board could not be read. */
export function backupDisplaySettings(esptoolPath: string, port: string): Promise<boolean> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ardudeck-display-'));
  const dump = path.join(tmpDir, 'settings.bin');
  return new Promise((resolve) => {
    let output = '';
    const finish = (ok: boolean) => {
      watch.stop();
      clearTimeout(readTimer);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      resolve(ok);
    };
    const proc = spawn(esptoolPath, ['--port', port, '--baud', '460800', 'read_flash', hex(SETTINGS_START), hex(SETTINGS_END - SETTINGS_START), dump], { stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => proc.kill('SIGKILL');
    const watch = connectWatch(stop);
    let readTimer: ReturnType<typeof setTimeout> | undefined;
    const onData = (d: Buffer) => {
      output += d.toString();
      watch.line(d.toString());
      if (!readTimer && /^MAC:/m.test(output)) readTimer = setTimeout(stop, READ_TIMEOUT_MS);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (err) => { console.warn('[esp32] esptool did not start:', esptoolPath, err.message); finish(false); }); // i18n-exempt
    proc.on('close', (code) => {
      try {
        const mac = output.match(/^MAC:\s*([\da-f:]+)/im)?.[1];
        if (code !== 0 || !mac) { console.warn('[esp32] reading the settings failed on', port, 'code', code, output.slice(-400)); finish(false); return; } // i18n-exempt
        const bytes = fs.readFileSync(dump);
        // A blank board or one already running other firmware has nothing to keep; leave an older copy alone.
        if (bytes.includes(SETTINGS_NAMESPACE)) {
          fs.mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
          fs.writeFileSync(backupPath(mac), bytes, { mode: 0o600 });
        }
        finish(true);
      } catch {
        finish(false);
      }
    });
  });
}

/** Splits a merged image around the settings, so writing it leaves them on the board or puts the copy back. */
export function splitAroundSettings(imagePath: string, backup: string | null): { binaries: { offset: string; filePath: string }[]; cleanup: () => void } {
  const image = fs.readFileSync(imagePath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ardudeck-display-'));
  const head = path.join(tmpDir, 'head.bin');
  const tail = path.join(tmpDir, 'tail.bin');
  fs.writeFileSync(head, image.subarray(0, SETTINGS_START));
  fs.writeFileSync(tail, image.subarray(SETTINGS_END));
  return {
    binaries: [
      { offset: hex(0), filePath: head },
      ...(backup ? [{ offset: hex(SETTINGS_START), filePath: backup }] : []),
      { offset: hex(SETTINGS_END), filePath: tail },
    ],
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}
