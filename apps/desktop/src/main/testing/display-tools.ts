// Flash and talk to an instrument board while ArduDeck keeps the USB port.

import { nativeImage } from 'electron';
import { SerialPort } from 'serialport';
import * as fs from 'fs';
import { homedir } from 'os';
import * as path from 'path';
import { displayFirmwarePath, serialCapture, usbFeedPorts, withFeedPaused } from '../instrument-display/display-link.js';
import { trackFlash } from '../firmware/flash-running.js';
import { detectEsp32Chip, ensureEsptool, flashEsp32, portProblem } from '../firmware/esp32-flasher.js';
import { looksLikeEsp32Port } from '../../shared/esp32-usb.js';

const SHOT_DIR = path.join(homedir(), '.ardudeck', 'display-shots');
const SHOT_SIDE = 240;
const SHOT_WAIT_MS = 20000;
const COLOUR_TEST_WAIT_MS = 7000;
const NETWORK_WAIT_MS = 18000;
const BENCH_COLLECT_MS = 45000;
const PARTITION_TABLE = 0x8000;
const SETTINGS_END = 0xe000;

/** esptool names the plain ESP32 by its die, for example ESP32-D0WDQ6. */
function imageFor(chip: string): string | null {
  const family = /^esp32-([sch]\d+)/i.exec(chip)?.[1]?.toLowerCase();
  if (!family) return displayFirmwarePath('esp32');
  if (family === 'c3') return displayFirmwarePath('c3-supermini');
  return family === 's3' ? displayFirmwarePath('xiao-s3') : null;
}

async function boardPort(wanted?: string): Promise<string> {
  if (wanted) return wanted;
  const feeds = usbFeedPorts();
  if (feeds.length === 1) return feeds[0]!;
  const found = (await SerialPort.list()).filter((p) => looksLikeEsp32Port(p.vendorId, p.productId)).map((p) => p.path);
  if (feeds.length === 0 && found.length === 1) return found[0]!;
  const options = feeds.length > 1 ? feeds : found;
  throw new Error(options.length ? `Several boards, pass port: ${options.join(', ')}` : 'No display board on USB');
}

function rgb565ToPng(raw: Buffer): Buffer {
  const bgra = Buffer.alloc(SHOT_SIDE * SHOT_SIDE * 4);
  for (let i = 0; i < SHOT_SIDE * SHOT_SIDE; i++) {
    const c = raw.readUInt16BE(i * 2);
    const r = c >> 11, g = (c >> 5) & 63, b = c & 31;
    bgra[i * 4] = (b << 3) | (b >> 2);
    bgra[i * 4 + 1] = (g << 2) | (g >> 4);
    bgra[i * 4 + 2] = (r << 3) | (r >> 2);
    bgra[i * 4 + 3] = 255;
  }
  return nativeImage.createFromBitmap(bgra, { width: SHOT_SIDE, height: SHOT_SIDE }).toPNG();
}

const textLines = (text: string) => text.split('\n').map((l) => l.replace(/[^\x20-\x7e]/g, '').trim()).filter(Boolean);

export async function displaySerialTool(params: { command: string; port?: string; collectMs?: number }): Promise<unknown> {
  const body = params.command.trim().replace(/^#AD\s+/, '');
  if (!body || /[\r\n]/.test(body)) throw new Error('Send one command on one line');
  const word = body.split(' ')[0]!;
  const port = await boardPort(params.port);
  const waitMs = word === 'SHOT' ? SHOT_WAIT_MS : word === 'COLOUR_TEST' ? COLOUR_TEST_WAIT_MS : /WIFI/.test(word) ? NETWORK_WAIT_MS : undefined;
  const reply = await serialCapture(port, `#AD ${body}`, { waitMs, collectMs: params.collectMs ?? (word === 'BENCH' ? BENCH_COLLECT_MS : undefined) });
  const out: Record<string, unknown> = { port, viaFeed: reply.viaFeed, lines: textLines(reply.text) };
  if (reply.error) out['error'] = reply.error;
  if (reply.shot) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const file = path.join(SHOT_DIR, `${body.slice(5).replace(/[^a-z0-9-]+/gi, '-') || 'shot'}-${Date.now()}`);
    fs.writeFileSync(`${file}.rgb565`, reply.shot);
    out['raw'] = `${file}.rgb565`;
    if (reply.shot.length === SHOT_SIDE * SHOT_SIDE * 2) {
      fs.writeFileSync(`${file}.png`, rgb565ToPng(reply.shot));
      out['png'] = `${file}.png`;
    }
  }
  return out;
}

/** An app-only image written to 0x0 would leave the board without a bootloader. */
function checkMergedImage(file: string): void {
  if (!path.isAbsolute(file) || !fs.existsSync(file)) throw new Error(`No such file: ${file}`);
  const image = fs.readFileSync(file);
  if (image.length <= SETTINGS_END || image.readUInt16LE(PARTITION_TABLE) !== 0x50aa) {
    throw new Error(`${file} is not a merged image (no partition table at 0x8000). Use the files in hardware/esp32-display/dist`);
  }
}

export async function displayFlashTool(params: { bin?: string; keepSettings?: boolean; port?: string }): Promise<unknown> {
  if (params.bin) checkMergedImage(params.bin);
  const port = await boardPort(params.port);
  const keepSettings = params.keepSettings !== false;
  if (!(await ensureEsptool())) throw new Error('esptool could not be downloaded');

  const { result, feedResumed } = await withFeedPaused(port, async () => {
    const log: string[] = [];
    const problem = await portProblem(port);
    if (problem) return { success: false, error: problem, log };
    const chip = (await detectEsp32Chip(port)) ?? (await detectEsp32Chip(port));
    if (!chip) return { success: false, error: 'No ESP32 answered on this port', log };
    const bin = params.bin ?? imageFor(chip.chip);
    if (!bin) return { success: false, error: `No display image for ${chip.chip}, pass bin`, chip, log };
    checkMergedImage(bin);
    const flash = await trackFlash(() => flashEsp32(
      { port, chip: chip.chip, firmwarePath: bin, flashOffset: '0x0', eraseAll: !keepSettings, ...(keepSettings ? { displaySettings: 'keep' as const } : {}), onLine: (l) => { if (!l.startsWith('Writing at')) log.push(l); } },
      null,
    ));
    if (!flash.success) return { success: false, error: flash.error, chip, bin, log };
    const boot = await serialCapture(port, '#AD HELLO', { duringFlash: true, waitMs: 6000 });
    const bootLog = textLines(boot.text);
    const helloLine = bootLog.find((l) => l.startsWith('#AD {'));
    let hello: unknown = null;
    try { hello = helloLine ? JSON.parse(helloLine.slice(4)) : null; } catch { /* shown in the boot log */ }
    return { success: !!hello, ...(hello ? {} : { error: `Flashed, but the board did not answer HELLO${boot.error ? `: ${boot.error}` : ''}` }), chip, bin, flashMs: flash.duration, settingsKept: flash.settingsKept === true, hello, bootLog, log };
  });
  return { port, feedResumed, ...result };
}
