// "#AD " text lines to hardware/esp32-display: on USB serial next to MAVLink, or UDP 14560 on Wi-Fi.

import { SerialPort } from 'serialport';
import { createSocket } from 'dgram';
import * as fs from 'fs';
import * as path from 'path';
import { DISPLAY_NEEDS_USB, type DisplayHello, type DisplayConfig, type DisplayTarget, type DisplayWifiNetwork } from '../../shared/instrument-display-types.js';
import { COCKPIT_WAYPOINTS, type CockpitHello, type CockpitWaypoint } from '../../shared/cockpit-types.js';
import { displayAssetRoots } from './housings.js';
import { closePort, releasePort, startBoard, trackPort } from '../firmware/board-port.js';
import { firmwareOf, type BoardFirmware } from '../../shared/board-firmware.js';
import { FeedFilter } from './feed-filter.js';
import { displayKey, hasKeyAt, keyIdOf, newKey, rememberAddress, saveDisplayKey, seal } from './display-keys.js';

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
      // Control bytes are invalid in JSON; a crash record from uninitialised memory can carry them.
      const parsed = JSON.parse(body.replace(/[\x00-\x1f]/g, '')) as DisplayHello & { networks?: DisplayWifiNetwork[]; wifiTest?: { ip: string; rssi: number }; key?: string; nonce?: string };
      if (parsed.key) return { ok: true, hello: null, key: parsed.key };
      if (parsed.nonce) return { ok: true, hello: null, nonce: parsed.nonce, mac: parsed.mac?.toLowerCase() };
      if (Array.isArray(parsed.networks)) return { ok: true, hello: null, networks: parsed.networks };
      if (parsed.wifiTest) return { ok: true, hello: null, wifiTest: parsed.wifiTest };
      if ((parsed.fw as string) === 'ardudeck-cockpit') return { ok: false, hello: null, error: 'cockpit', cockpit: parsed as unknown as CockpitHello };
      if (parsed.fw === 'ardudeck-display') return { ok: true, hello: { ...parsed, mac: parsed.mac?.toLowerCase() } };
    } catch { /* partial line, keep reading */ }
  }
  return null;
}

/** Other firmware than a display or cockpit, which will not answer as one. */
function otherFirmware(line: string): Reply | null {
  const other = firmwareOf(line);
  return other && other.fw !== 'display' && other.fw !== 'cockpit' ? { ok: false, hello: null, error: other.fw, other } : null;
}

type Reply = { ok: boolean; hello: DisplayHello | null; /** The board runs the cockpit firmware instead. */ cockpit?: CockpitHello; other?: BoardFirmware; error?: string; networks?: DisplayWifiNetwork[]; wifiTest?: { ip: string; rssi: number }; key?: string; nonce?: string; mac?: string };

/** Ports the desktop streams vehicle MAVLink into, for displays on the USB input. */
const feeds = new Map<string, SerialPort>();

/** Feeds being opened; everyone who asks meanwhile gets the same answer. */
const opening = new Map<string, Promise<boolean>>();

const PAGE_LINE = /^#AD PAGE ([a-z0-9-]+)\s*$/;
let onPage: ((port: string, page: string | null) => void) | null = null;

/** Boards on a running feed say by themselves which page came on screen. */
export function setPageListener(listener: typeof onPage): void {
  onPage = listener;
}

function watchPages(portPath: string, port: SerialPort): void {
  let rest = '';
  port.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop()!.slice(-256);
    for (const line of lines) {
      const id = PAGE_LINE.exec(line.trim())?.[1];
      if (id) onPage?.(portPath, id === 'none' ? null : id);
    }
  });
}

/** Ports handed to the flasher; the value says whether the feed goes back on afterwards. */
const paused = new Map<string, boolean>();

/** True while the vehicle stream or the flasher holds this port, so nothing else can open it. */
export function hasUsbFeed(portPath: string): boolean {
  return paused.has(portPath) || feeds.get(portPath)?.isOpen === true;
}

export function isUsbFeedPaused(portPath: string): boolean {
  return paused.has(portPath);
}

export function usbFeedPorts(): string[] {
  return [...new Set([...feeds.keys(), ...paused.keys()])];
}

/** Frees the port for `work`, then puts the feed back if it was on or was asked for meanwhile. */
export async function withFeedPaused<T>(portPath: string, work: () => Promise<T>): Promise<{ result: T; feedResumed: boolean }> {
  if (paused.has(portPath)) throw new Error(`${portPath} is being flashed`);
  const wasOn = feeds.get(portPath)?.isOpen === true || opening.has(portPath);
  // From here on nothing new opens the port; then everything that has it open is closed.
  paused.set(portPath, wasOn);
  feeds.delete(portPath);
  await releasePort(portPath);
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

export async function setUsbFeed(portPath: string, on: boolean): Promise<boolean> {
  if (paused.has(portPath)) {
    paused.set(portPath, on);
    return true;
  }
  if (!on) {
    await opening.get(portPath);
    const open = feeds.get(portPath);
    feeds.delete(portPath);
    // The next user of the port can only open it once this has closed.
    if (open) await closePort(open);
    return true;
  }
  if (feeds.get(portPath)) return true;
  const started = opening.get(portPath) ?? openFeed(portPath).finally(() => opening.delete(portPath));
  opening.set(portPath, started);
  return started;
}

function openFeed(portPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const port = trackPort(new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false, hupcl: false }));
    closesOnError(port);
    port.open(async (err) => {
      if (err) { resolve(false); return; }
      if (!paused.has(portPath)) await startBoard(port);
      if (paused.has(portPath) || !port.isOpen) { void closePort(port).then(() => resolve(false)); return; }
      becomeFeed(port);
      // Answer once the firmware is up, so the next command lands.
      setTimeout(() => resolve(true), BOOT_WAIT_MS);
    });
  });
}

const dropFeed = (port: SerialPort) => { if (feeds.get(port.path) === port) feeds.delete(port.path); };
function closesOnError(port: SerialPort): void {
  port.on('close', () => dropFeed(port));
  // A failed write leaves the port open: without closing it, nobody could open it again until ArduDeck restarts.
  port.on('error', () => { dropFeed(port); void closePort(port); });
}
function becomeFeed(port: SerialPort): void {
  feeds.set(port.path, port);
  watchPages(port.path, port);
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

const ROI_REPEAT_MS = 2000;
let roi: { lat: number; lon: number } | null = null;
let roiTimer: ReturnType<typeof setInterval> | undefined;
/** Boards that do not know the line would answer it with an error, which a waiting command could take for its own. */
function sendRoi(): void {
  const line = `\n${PREFIX}ROI ${JSON.stringify(roi)}\n`;
  for (const [path, port] of feeds) if (cockpitAnswers.get(path)?.bearings && port.isOpen && port.writableLength < FEED_QUEUE_BYTES) port.write(line);
}
/** What the camera was told to look at, for cockpit boards. They forget it when it stops coming, so a set one is repeated. */
export function setFeedRoi(next: { lat: number; lon: number } | null): void {
  roi = next && Number.isFinite(next.lat) && Number.isFinite(next.lon) ? { lat: next.lat, lon: next.lon } : null;
  clearInterval(roiTimer); roiTimer = roi ? setInterval(sendRoi, ROI_REPEAT_MS) : undefined;
  sendRoi();
}

const MISSION_REPEAT_MS = 5000;
let missionLine = '';
let missionTimer: ReturnType<typeof setInterval> | undefined;
function sendMission(): void {
  for (const [path, port] of feeds) if (cockpitAnswers.get(path)?.mission && port.isOpen && port.writableLength < FEED_QUEUE_BYTES) port.write(missionLine);
}
/** The vehicle's waypoints, for cockpit boards: the feed only goes one way, so they cannot ask. Repeated, as a board may restart. */
export function setFeedMission(points: CockpitWaypoint[]): void {
  const good = Array.isArray(points) ? points.filter((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isInteger)).slice(0, COCKPIT_WAYPOINTS) : [];
  missionLine = `\n${PREFIX}MISSION ${JSON.stringify(good)}\n`;
  clearInterval(missionTimer); missionTimer = setInterval(sendMission, MISSION_REPEAT_MS);
  sendMission();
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
function serialCommand(portPath: string, line: string, expectHello: boolean, waitMs = REPLY_TIMEOUT_MS, keepOpen = false, restart = false): Promise<Reply> {
  if (paused.has(portPath)) return Promise.resolve({ ok: false, hello: null, error: 'busy' });
  const feed = feeds.get(portPath);
  if (feed?.isOpen) return feedCommand(feed, line, expectHello, waitMs);
  return new Promise((resolve) => {
    const port = trackPort(new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false }));
    let buffer = '';
    let done = false;
    let sendTimer: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: Reply) => {
      if (done) return;
      done = true;
      if (sendTimer) clearTimeout(sendTimer);
      if (timeout) clearTimeout(timeout);
      // One of our boards keeps its port: closing and opening it again would restart it.
      if (keepOpen && (result.hello || result.cockpit) && port.isOpen && !paused.has(portPath) && !feeds.has(portPath)) {
        port.off('data', onData);
        closesOnError(port);
        becomeFeed(port);
        resolve(result);
        return;
      }
      // Answer only once the port is free: the caller may open the telemetry feed on it next.
      void closePort(port).then(() => resolve(result));
    };

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('latin1');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const text = buffer.slice(0, nl);
        const reply = parseReply(text) ?? (expectHello ? otherFirmware(text) : null);
        buffer = buffer.slice(nl + 1);
        if (reply && (!expectHello || reply.hello || reply.networks || reply.wifiTest || !reply.ok)) {
          finish(reply);
          return;
        }
        nl = buffer.indexOf('\n');
      }
      if (buffer.length > 8192) buffer = buffer.slice(-2048);
    };
    port.on('data', onData);
    port.on('error', (err) => finish({ ok: false, hello: null, error: err.message }));
    port.on('close', () => finish({ ok: false, hello: null, error: 'closed' }));

    port.open((err) => {
      if (err) {
        finish({ ok: false, hello: null, error: err.message });
        return;
      }
      void startBoard(port, restart);
      const send = () => port.write('\n' + line + '\n');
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
export function serialCapture(portPath: string, line: string | null, opts: { waitMs?: number; collectMs?: number; duringFlash?: boolean } = {}): Promise<SerialCapture> {
  const before = captures.get(portPath) ?? Promise.resolve();
  const run = before.then(() => captureNow(portPath, line, opts));
  captures.set(portPath, run.catch(() => undefined));
  return run;
}

async function captureNow(portPath: string, line: string | null, opts: { waitMs?: number; collectMs?: number; duringFlash?: boolean }): Promise<SerialCapture> {
  if (paused.has(portPath) && !opts.duringFlash) return { text: '', viaFeed: false, error: 'the board is being flashed' };
  const feed = feeds.get(portPath);
  if (feed?.isOpen) return { ...await readReply(feed, line, opts, 0), viaFeed: true };

  const port = trackPort(new SerialPort({ path: portPath, baudRate: SERIAL_BAUD, autoOpen: false }));
  port.on('error', () => undefined);
  const openError = await new Promise<Error | null>((resolve) => port.open((err) => resolve(err)));
  if (openError) return { text: '', viaFeed: false, error: openError.message };
  try {
    const reading = readReply(port, line, opts, BOOT_WAIT_MS);
    await startBoard(port);
    return { ...await reading, viaFeed: false };
  } finally {
    await closePort(port);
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
      if (header ? bytes.length - sentAt < header.index + header[0].length + Number(header[1]) : !/#AD (?!PAGE )[^\n]*\n/.test(reply)) return;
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

function udpSend(host: string, packet: string | Buffer, expectHello: boolean, waitMs = REPLY_TIMEOUT_MS): Promise<Reply> {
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
    const timeout = setTimeout(() => finish({ ok: false, hello: null, error: 'timeout' }), waitMs);
    socket.on('message', (msg) => {
      for (const l of msg.toString('utf8').split('\n')) {
        const reply = parseReply(l);
        if (reply && (!expectHello || reply.hello || reply.networks || reply.wifiTest || !reply.ok)) {
          if (reply.hello && !reply.hello.ip) reply.hello.ip = host;
          finish(reply);
          return;
        }
      }
    });
    socket.on('error', (err) => finish({ ok: false, hello: null, error: err.message }));
    socket.bind(0, () => {
      socket.send(packet, CONFIG_UDP_PORT, host, (err) => {
        if (err) finish({ ok: false, hello: null, error: err.message });
      });
    });
  });
}

const NEEDS_USB: Reply = { ok: false, hello: null, error: DISPLAY_NEEDS_USB };

async function udpCommand(host: string, line: string, expectHello: boolean, waitMs?: number): Promise<Reply> {
  if (line === PREFIX + 'HELLO') return udpSend(host, line + '\n', expectHello);
  const asked = await udpSend(host, PREFIX + 'NONCE\n', false);
  if (asked.nonce && asked.mac) {
    const key = displayKey(asked.mac);
    if (!key) return NEEDS_USB;
    rememberAddress(asked.mac, host);
    const reply = await udpSend(host, Buffer.concat([Buffer.from(PREFIX + 'BOX '), seal(key, asked.nonce, line)]), expectHello, waitMs);
    return reply.error === 'sealed' ? NEEDS_USB : reply;
  }
  if (asked.error !== 'unknown command') return asked;
  // Firmware from before the sealed commands. A saved password is never sent to it in plain text.
  if (hasKeyAt(host)) return NEEDS_USB;
  if (!line.startsWith(PREFIX + 'SET ')) return udpSend(host, line + '\n', expectHello, waitMs);
  const config = JSON.parse(line.slice(PREFIX.length + 4)) as Partial<DisplayConfig>;
  if (config.wifi) {
    const board = (await udpSend(host, PREFIX + 'HELLO\n', true)).hello;
    if (board?.cfg?.wifi?.ssid !== config.wifi.ssid) return NEEDS_USB;
    delete config.wifi;
  }
  return udpSend(host, PREFIX + 'SET ' + JSON.stringify(config) + '\n', expectHello, waitMs);
}

/** Over USB the board and this computer agree on the key for later commands over Wi-Fi. */
async function shareKey(port: string, hello: DisplayHello): Promise<void> {
  if (!hello.sealed || !hello.mac) return;
  const known = displayKey(hello.mac);
  if (known && hello.keyId === keyIdOf(known)) return;
  const { key } = await serialCommand(port, PREFIX + 'KEY ' + (known ?? newKey()), false, undefined, true);
  if (key && /^[0-9a-f]{64}$/.test(key)) saveDisplayKey(hello.mac, key);
}

function command(target: DisplayTarget, line: string, expectHello: boolean, waitMs?: number, keepOpen = false): Promise<Reply> {
  if (target.port) return serialCommand(target.port, line, expectHello, waitMs, keepOpen);
  if (target.ip) return udpCommand(target.ip, line, expectHello, waitMs);
  return Promise.resolve({ ok: false, hello: null, error: 'no target' });
}

/** What a cockpit board answered when it was asked as an instrument display, so it is not asked twice. */
export const cockpitAnswers = new Map<string, CockpitHello>();
/** Other firmware heard while asked as a display. */
export const otherAnswers = new Map<string, BoardFirmware>();

const HELLO_TRIES = 5;
const HELLO_AGAIN_MS = 700;
const RESTART_AGAIN_MS = 60_000;
const restartedAt = new Map<string, number>();
/**
 * A board that was just plugged in may refuse its port or lose it once more while it starts, and one on its own USB can be
 * left waiting for a flash tool. So it counts as silent only after a second full wait, from a clean start.
 */
async function askAgain(port: string, first: Reply): Promise<Reply> {
  let reply = first;
  let waits = 0;
  for (let i = 1; i < HELLO_TRIES; i++) {
    if (reply.hello || reply.cockpit || reply.other || paused.has(port)) break;
    if (reply.error === 'timeout' && ++waits === 2) break;
    if (feeds.has(port)) await setUsbFeed(port, false);
    await new Promise((r) => setTimeout(r, HELLO_AGAIN_MS));
    // A restart can make the port come back as if it was just plugged in, so not every time.
    const restart = waits > 0 && Date.now() - (restartedAt.get(port) ?? -Infinity) > RESTART_AGAIN_MS;
    if (restart) restartedAt.set(port, Date.now());
    reply = await serialCommand(port, PREFIX + 'HELLO', true, undefined, true, restart);
  }
  return reply;
}

export const NO_OPEN_FEED = 'no open feed'; // i18n-exempt: internal
export async function displayHello(target: DisplayTarget): Promise<DisplayHello | null> {
  // Opening the port resets most boards, so a background check only uses a feed that is running. A flash or Doom may have the port.
  if (target.port && target.openOnly && (paused.has(target.port) || !feeds.get(target.port)?.isOpen)) throw new Error(NO_OPEN_FEED);
  const first = await command(target, PREFIX + 'HELLO', true, undefined, true);
  const reply = target.port && !target.openOnly ? await askAgain(target.port, first) : first;
  if (target.port && reply.other) otherAnswers.set(target.port, reply.other);
  else if (target.port) otherAnswers.delete(target.port);
  if (target.port && reply.cockpit) cockpitAnswers.set(target.port, reply.cockpit);
  else if (target.port) cockpitAnswers.delete(target.port);
  if (target.port && reply.hello) await shareKey(target.port, reply.hello);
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
