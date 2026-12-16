// "#AD " text lines to hardware/esp32-display: on USB serial next to MAVLink, or UDP 14560 on Wi-Fi.

import { SerialPort } from 'serialport';
import { createSocket } from 'dgram';
import * as fs from 'fs';
import * as path from 'path';
import type { DisplayHello, DisplayConfig, DisplayTarget, DisplayWifiNetwork } from '../../shared/instrument-display-types.js';
import { displayAssetRoots } from './housings.js';
import { FeedFilter } from './feed-filter.js';

const SERIAL_BAUD = 115200;
const CONFIG_UDP_PORT = 14560;
const BOOT_WAIT_MS = 1600;
const REPLY_TIMEOUT_MS = 2500;
const PREFIX = '#AD ';

const FIRMWARE_ID = /^[a-z0-9-]+$/;

/** The merged image for one board build (ardudeck-display-<id>.bin), shipped with the app or from the repo build. */
export function displayFirmwarePath(firmware = 'esp32'): string | null {
  if (!FIRMWARE_ID.test(firmware)) return null;
  const file = `ardudeck-display-${firmware}.bin`;
  const candidates = displayAssetRoots().flatMap((root) => [path.join(root, file), path.join(root, 'dist', file)]);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function parseReply(line: string): Reply | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(PREFIX)) return null;
  const body = trimmed.slice(PREFIX.length).trim();
  if (body === 'OK') return { ok: true, hello: null };
  if (body.startsWith('ERR')) return { ok: false, hello: null, error: body.slice(3).trim() };
  if (body.startsWith('{')) {
    try {
      const parsed = JSON.parse(body) as DisplayHello & { networks?: DisplayWifiNetwork[]; wifiTest?: { ip: string; rssi: number } };
      if (Array.isArray(parsed.networks)) return { ok: true, hello: null, networks: parsed.networks };
      if (parsed.wifiTest) return { ok: true, hello: null, wifiTest: parsed.wifiTest };
      if (parsed.fw === 'ardudeck-display') return { ok: true, hello: parsed };
    } catch { /* partial line, keep reading */ }
  }
  return null;
}

type Reply = { ok: boolean; hello: DisplayHello | null; error?: string; networks?: DisplayWifiNetwork[]; wifiTest?: { ip: string; rssi: number } };

/** Ports the desktop streams vehicle MAVLink into, for displays on the USB input. */
const feeds = new Map<string, SerialPort>();

const CLOSE_TIMEOUT_MS = 3000;

/** Resolves once the port is closed. A driver that never calls back must not hold up a flash: its port check reports a port that is still open. */
export function closePort(port: SerialPort): Promise<void> {
  if (!port.isOpen) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, CLOSE_TIMEOUT_MS);
    const done = () => { clearTimeout(timer); resolve(); };
    try { port.close(done); } catch { done(); }
  });
}

/** Ports handed to the flasher; the value says whether the feed goes back on afterwards. */
const paused = new Map<string, boolean>();

/** True while the vehicle stream or the flasher holds this port, so nothing else can open it. */
export function hasUsbFeed(portPath: string): boolean {
  return paused.has(portPath) || feeds.get(portPath)?.isOpen === true;
}

export function usbFeedPorts(): string[] {
  return [...new Set([...feeds.keys(), ...paused.keys()])];
}

/** Frees the port for `work`, then puts the feed back if it was on or was asked for meanwhile. */
export async function withFeedPaused<T>(portPath: string, work: () => Promise<T>): Promise<{ result: T; feedResumed: boolean }> {
  if (paused.has(portPath)) throw new Error(`${portPath} is being flashed`);
  const wasOn = feeds.get(portPath)?.isOpen === true;
  await setUsbFeed(portPath, false);
  paused.set(portPath, wasOn);
  let wanted = wasOn;
  let result: T;
  try {
    result = await work();
  } finally {
    wanted = paused.get(portPath) ?? false;
    paused.delete(portPath);
    if (wanted) wanted = await setUsbFeed(portPath, true);
  }
  return { result, feedResumed: wanted };
}

export function setUsbFeed(portPath: string, on: boolean): Promise<boolean> {
  if (paused.has(portPath)) {
    paused.set(portPath, on);
    return Promise.resolve(true);
  }
  const open = feeds.get(portPath);
  if (!on) {
    if (open) {
      feeds.delete(portPath);
      // The next user of the port can only open it once this has closed.
      return closePort(open).then(() => true);
    }
    return Promise.resolve(true);
  }
  if (open) return Promise.resolve(true);
  return new Promise((resolve) => {
    const port = new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false });
    port.on('close', () => { if (feeds.get(portPath) === port) feeds.delete(portPath); });
    port.on('error', () => { if (feeds.get(portPath) === port) feeds.delete(portPath); });
    port.open((err) => {
      if (err) { resolve(false); return; }
      port.set({ dtr: false, rts: false }, () => undefined);
      feeds.set(portPath, port);
      // Opening resets most DevKits: answer once the firmware is up, so the next command lands.
      setTimeout(() => resolve(true), BOOT_WAIT_MS);
    });
  });
}

/** More than this waiting means the board is behind: newer values follow anyway, and a command must not queue behind old ones. */
const FEED_QUEUE_BYTES = 2048;
const streamFilter = new FeedFilter();

function sendToFeeds(packets: Buffer): void {
  if (packets.length === 0) return;
  for (const port of feeds.values()) {
    if (port.isOpen && port.writableLength < FEED_QUEUE_BYTES) port.write(packets);
  }
}

/** Called with every raw chunk from the vehicle link. */
export function forwardToUsbFeeds(data: Uint8Array): void {
  if (feeds.size > 0) sendToFeeds(streamFilter.take(data));
}

/** Called with one complete packet from another link, which must not land inside a half-received chunk. */
export function forwardPacketToUsbFeeds(packet: Uint8Array): void {
  if (feeds.size > 0) sendToFeeds(new FeedFilter().take(packet));
}

function feedCommand(port: SerialPort, line: string, expectHello: boolean, waitMs = REPLY_TIMEOUT_MS): Promise<Reply> {
  return new Promise((resolve) => {
    let buffer = '';
    const finish = (r: Reply) => {
      clearTimeout(timeout);
      port.off('data', onData);
      resolve(r);
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('latin1');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const reply = parseReply(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        // A status check can run beside another command on this feed; each takes only its own kind of answer.
        const data = reply && (reply.hello || reply.networks || reply.wifiTest);
        if (reply && (!reply.ok || expectHello === !!data)) { finish(reply); return; }
        nl = buffer.indexOf('\n');
      }
      if (buffer.length > 8192) buffer = buffer.slice(-2048);
    };
    const timeout = setTimeout(() => finish({ ok: false, hello: null, error: 'timeout' }), waitMs);
    port.on('data', onData);
    port.write('\n' + line + '\n');
  });
}

/** One command over USB serial. Opening the port resets most DevKits, so wait for the boot first. */
function serialCommand(portPath: string, line: string, expectHello: boolean, waitMs = REPLY_TIMEOUT_MS): Promise<Reply> {
  if (paused.has(portPath)) return Promise.resolve({ ok: false, hello: null, error: 'busy' });
  const feed = feeds.get(portPath);
  if (feed?.isOpen) return feedCommand(feed, line, expectHello, waitMs);
  return new Promise((resolve) => {
    const port = new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false });
    let buffer = '';
    let done = false;
    let sendTimer: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: Reply) => {
      if (done) return;
      done = true;
      if (sendTimer) clearTimeout(sendTimer);
      if (timeout) clearTimeout(timeout);
      // Answer only once the port is free: the caller may open the telemetry feed on it next.
      if (port.isOpen) port.close(() => resolve(result));
      else resolve(result);
    };

    port.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('latin1');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const reply = parseReply(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (reply && (!expectHello || reply.hello || reply.networks || reply.wifiTest || !reply.ok)) {
          finish(reply);
          return;
        }
        nl = buffer.indexOf('\n');
      }
      if (buffer.length > 8192) buffer = buffer.slice(-2048);
    });
    port.on('error', (err) => finish({ ok: false, hello: null, error: err.message }));

    port.open((err) => {
      if (err) {
        finish({ ok: false, hello: null, error: err.message });
        return;
      }
      // Release the auto-reset lines so the board boots and stays up.
      port.set({ dtr: false, rts: false }, () => undefined);
      const send = () => port.write(line + '\n');
      sendTimer = setTimeout(() => {
        send();
        // A second try covers a slow boot that missed the first line.
        sendTimer = setTimeout(send, 900);
      }, BOOT_WAIT_MS);
      timeout = setTimeout(() => finish({ ok: false, hello: null, error: 'timeout' }), BOOT_WAIT_MS + waitMs);
    });
  });
}

export interface SerialCapture {
  /** Text from the board, without the pixels of a SHOT. */
  text: string;
  /** Raw RGB565 of a SHOT, high byte first. */
  shot?: Buffer;
  viaFeed: boolean;
  error?: string;
}

const QUIET_MS = 400;
const SHOT_HEADER = /#AD SHOT (\d+)\r?\n/;
const captures = new Map<string, Promise<unknown>>();

/** Sends one "#AD" line and returns what the board wrote back. `collectMs` keeps reading that long, for replies of many lines. */
export function serialCapture(portPath: string, line: string | null, opts: { waitMs?: number; collectMs?: number; reset?: boolean; duringFlash?: boolean } = {}): Promise<SerialCapture> {
  const before = captures.get(portPath) ?? Promise.resolve();
  const run = before.then(() => captureNow(portPath, line, opts));
  captures.set(portPath, run.catch(() => undefined));
  return run;
}

async function captureNow(portPath: string, line: string | null, opts: { waitMs?: number; collectMs?: number; reset?: boolean; duringFlash?: boolean }): Promise<SerialCapture> {
  if (paused.has(portPath) && !opts.duringFlash) return { text: '', viaFeed: false, error: 'the board is being flashed' };
  const feed = feeds.get(portPath);
  if (feed?.isOpen) return { ...await readReply(feed, line, opts, 0), viaFeed: true };

  const port = new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false });
  port.on('error', () => undefined);
  const openError = await new Promise<Error | null>((resolve) => port.open((err) => resolve(err)));
  if (openError) return { text: '', viaFeed: false, error: openError.message };
  try {
    const reading = readReply(port, line, opts, BOOT_WAIT_MS);
    if (opts.reset) {
      await new Promise<void>((resolve) => port.set({ dtr: false, rts: true }, () => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    port.set({ dtr: false, rts: false }, () => undefined);
    return { ...await reading, viaFeed: false };
  } finally {
    if (port.isOpen) await new Promise<void>((resolve) => port.close(() => resolve()));
  }
}

function readReply(port: SerialPort, line: string | null, opts: { waitMs?: number; collectMs?: number }, sendAfterMs: number): Promise<{ text: string; shot?: Buffer; error?: string }> {
  return new Promise((resolve) => {
    let bytes = Buffer.alloc(0);
    let sentAt = -1;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const finish = (error?: string) => {
      timers.forEach(clearTimeout);
      if (quiet) clearTimeout(quiet);
      port.off('data', onData);
      port.off('close', onClose);
      const raw = bytes.toString('latin1');
      const header = SHOT_HEADER.exec(raw);
      if (!header) { resolve({ text: raw, error }); return; }
      const from = header.index + header[0].length;
      const size = Number(header[1]);
      const shot = bytes.subarray(from, from + size);
      const text = raw.slice(0, from) + raw.slice(from + size);
      resolve(shot.length === size ? { text, shot } : { text, error: `SHOT stopped at ${shot.length} of ${size} bytes` });
    };
    const onClose = () => finish('the port closed');
    const onData = (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk]);
      if (sentAt < 0 || opts.collectMs) return;
      const reply = bytes.toString('latin1', sentAt);
      const header = SHOT_HEADER.exec(reply);
      if (header ? bytes.length - sentAt < header.index + header[0].length + Number(header[1]) : !/#AD [^\n]*\n/.test(reply)) return;
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => finish(), header ? 0 : QUIET_MS);
    };
    port.on('data', onData);
    port.on('close', onClose);
    timers.push(setTimeout(() => {
      sentAt = bytes.length;
      if (line) port.write('\n' + line + '\n');
      const ms = opts.collectMs ?? opts.waitMs ?? REPLY_TIMEOUT_MS;
      timers.push(setTimeout(() => finish(opts.collectMs || !line ? undefined : 'the board did not answer'), ms));
    }, sendAfterMs));
  });
}

function udpCommand(host: string, line: string, expectHello: boolean): Promise<Reply> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let done = false;
    const finish = (result: Reply) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      try { socket.close(); } catch { /* already closed */ }
      resolve(result);
    };
    const timeout = setTimeout(() => finish({ ok: false, hello: null, error: 'timeout' }), REPLY_TIMEOUT_MS);
    socket.on('message', (msg) => {
      for (const l of msg.toString('utf8').split('\n')) {
        const reply = parseReply(l);
        if (reply && (!expectHello || reply.hello || !reply.ok)) {
          if (reply.hello && !reply.hello.ip) reply.hello.ip = host;
          finish(reply);
          return;
        }
      }
    });
    socket.on('error', (err) => finish({ ok: false, hello: null, error: err.message }));
    socket.bind(0, () => {
      socket.send(line + '\n', CONFIG_UDP_PORT, host, (err) => {
        if (err) finish({ ok: false, hello: null, error: err.message });
      });
    });
  });
}

function command(target: DisplayTarget, line: string, expectHello: boolean, waitMs?: number) {
  if (target.port) return serialCommand(target.port, line, expectHello, waitMs);
  if (target.ip) return udpCommand(target.ip, line, expectHello);
  return Promise.resolve({ ok: false, hello: null, error: 'no target' });
}

export async function displayHello(target: DisplayTarget): Promise<DisplayHello | null> {
  // Opening the port resets most boards, so a background check only uses a feed that is running. A flash or Doom may have the port.
  if (target.port && target.openOnly && (paused.has(target.port) || !feeds.get(target.port)?.isOpen)) throw new Error('no open feed'); // i18n-exempt: internal
  const reply = await command(target, PREFIX + 'HELLO', true);
  return reply.hello;
}

export async function displaySet(target: DisplayTarget, config: DisplayConfig): Promise<{ ok: boolean; error?: string }> {
  const reply = await command(target, PREFIX + 'SET ' + JSON.stringify(config), false);
  return { ok: reply.ok, error: reply.error };
}

export async function displayIdentify(target: DisplayTarget): Promise<{ ok: boolean; error?: string }> {
  const reply = await command(target, PREFIX + 'IDENTIFY', false);
  return { ok: reply.ok, error: reply.error };
}

/** Shows one alert now; used by the Test buttons. An empty word clears it. */
export async function displayAlert(target: DisplayTarget, word: string, detail: string): Promise<{ ok: boolean; error?: string }> {
  const reply = await command(target, PREFIX + 'ALERT ' + JSON.stringify({ word, detail }), false);
  return { ok: reply.ok, error: reply.error };
}

/** Red, green, blue, white on the screen; the board answers OK once it has shown all four (about 3 s). */
export async function displayColourTest(target: DisplayTarget): Promise<{ ok: boolean; error?: string }> {
  const reply = await command(target, PREFIX + 'COLOUR_TEST', false, 7000);
  return { ok: reply.ok, error: reply.error };
}

/** The board joins the network once (15 s at most) and reports how it went; the saved settings stay as they were. */
export async function displayWifiTest(target: DisplayTarget, ssid: string, pass: string): Promise<{ ok: boolean; ip?: string; rssi?: number; error?: string }> {
  const reply: Reply = await command(target, PREFIX + 'WIFI_TEST ' + JSON.stringify({ ssid, pass }), true, 18000);
  if (reply.wifiTest) return { ok: true, ip: reply.wifiTest.ip, rssi: reply.wifiTest.rssi };
  return { ok: false, error: reply.error ?? 'timeout' };
}

/** Jumps the screen to one page, so a click in the wizard shows it on the real display. */
export async function displayShow(target: DisplayTarget, page: string): Promise<{ ok: boolean; error?: string }> {
  const reply = await command(target, PREFIX + 'SHOW ' + page, false);
  return { ok: reply.ok, error: reply.error };
}

/** Networks the board itself can see (2.4 GHz), strongest first. Null when it did not answer. */
export async function displayScanWifi(target: DisplayTarget): Promise<DisplayWifiNetwork[] | null> {
  const reply: Reply = await command(target, PREFIX + 'SCAN_WIFI', true, 9000);
  if (!reply.networks) return null;
  return [...reply.networks].filter((n) => n.ssid).sort((a, b) => b.rssi - a.rssi);
}
