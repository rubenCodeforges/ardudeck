/** Builds the firmware for one device and brings it there, or saves it as a file. */

import { randomInt } from 'crypto';
import { request } from 'http';
import { writeFile } from 'fs/promises';
import path from 'path';
import { gzipSync } from 'zlib';
import type { ElrsDevice, ElrsJob, ElrsOptions, ElrsProgress, ElrsWritten } from '../../shared/elrs-types.js';
import { compareVersions, ElrsError, findTarget, firmwareFiles, firmwarePackage, hardwareFiles, type FirmwareFiles, type RawTarget } from './catalog.js';
import { probeWifi, withTemp } from './device.js';
import { updateThroughController } from './fc-receiver.js';
import { runEsptool } from './esptool-run.js';
import { buildFirmware, firmwareName, ImageError, imageIntact, phraseToUid, sameFirmware } from './firmware-image.js';

export type OnProgress = (p: ElrsProgress) => void;

const has = (v: unknown) => v !== undefined && v !== null;

/**
 * The settings for the new firmware: all of the device's own, with the user's changes. They get a new mark
 * ("flash-discriminator"), so the device takes them over the copy in its file system, which 4.x wipes when it follows 3.x.
 *
 * The binding of a receiver is not one of them. It lives in its own memory, and a binding in the firmware replaces it,
 * on a change of the main version even without a new mark. So the firmware gets the binding the receiver uses now, or
 * none, and then the receiver keeps its own.
 */
export function newOptions(job: ElrsJob, isTx: boolean): ElrsOptions {
  const { changes: c, device } = job;
  if (device && !has(device.options['flash-discriminator'])) throw new ElrsError('unreadable');
  const out: ElrsOptions = { ...device?.options };
  if (c.phrase) {
    if (c.phrase !== c.phrase.trim()) throw new ElrsError('badPhrase');
    out['uid'] = phraseToUid(c.phrase);
  } else if (!isTx && device) {
    if (device.binding === 'known' && device.boundUid) out['uid'] = device.boundUid;
    else if (device.binding === 'own') {
      // An older version cannot read the newer memory and starts empty.
      if (device.version && compareVersions(job.version, device.version) > 0) throw new ElrsError('phraseForOlder');
      delete out['uid'];
    }
  }
  if (c.ssid !== undefined) {
    if (Buffer.byteLength(c.ssid) > 32 || Buffer.byteLength(c.password ?? '') > 64) throw new ElrsError('settingsTooLong');
    if (c.ssid) {
      out['wifi-ssid'] = c.ssid;
      if (c.password !== undefined) out['wifi-password'] = c.password;
    } else {
      delete out['wifi-ssid'];
      delete out['wifi-password'];
    }
  }
  if (c.wifiAfter !== undefined) out['wifi-on-interval'] = c.wifiAfter;
  if (isTx) {
    if (c.telemetryMs !== undefined) out['tlm-interval'] = c.telemetryMs;
  } else {
    if (c.serialBaud !== undefined) out['rcvr-uart-baud'] = c.serialBaud;
    if (c.lockOnFirst !== undefined) out['lock-on-first-connection'] = c.lockOnFirst;
  }
  if (c.domain !== undefined) out['domain'] = c.domain;
  // A loaned receiver goes back to the binding in its firmware; with a new mark it would do so now.
  if (!(device?.binding === 'loaned' && !c.phrase)) {
    delete out['flash-discriminator'];
    out['flash-discriminator'] = randomInt(1, 2 ** 32 - 1);
  }
  return out;
}

export interface Built { target: RawTarget; files: FirmwareFiles; image: Buffer; firmware: string; is8285: boolean }

export async function build(job: ElrsJob, onProgress: OnProgress, options?: ElrsOptions): Promise<Built> {
  const target = await findTarget(job.targetId);
  const is8285 = target.platform === 'esp8285';
  if (job.rxAsTx && (!target.firmware.includes('_RX') || (is8285 && job.rxAsTx === 'external'))) throw new ElrsError('unknownModel');
  const firmware = job.rxAsTx ? target.firmware.replace('_RX', '_TX') : target.firmware;
  const isTx = firmware.includes('_TX');
  // A transmitter without a phrase would answer to nobody, so it is never written blind.
  if (!job.device && isTx && !job.changes.phrase) throw new ElrsError('needSettings');
  onProgress({ stage: 'download', percent: 0 });
  const zip = await firmwarePackage(job.version, (percent) => onProgress({ stage: 'download', percent }));
  onProgress({ stage: 'check', percent: 0 });
  const files = firmwareFiles(zip, job.region, firmware);
  if (!imageIntact(files.firmware) || !sameFirmware(firmwareName(files.firmware), firmware)) throw new ElrsError('badDownload');
  if (!is8285 && (!files.bootloader || !files.partitions || !files.bootApp0)) throw new ElrsError('badDownload');
  const { layout, logo } = await hardwareFiles(target);
  try {
    const image = buildFirmware({
      image: files.firmware, productName: target.product_name, luaName: target.lua_name, options: options ?? newOptions(job, isTx),
      layout, overlay: target.overlay, rxAsTx: job.rxAsTx, logo, priorTargetName: target.prior_target_name,
    });
    onProgress({ stage: 'check', percent: 100 });
    return { target, files, image, firmware, is8285 };
  } catch (err) {
    if (err instanceof ImageError) throw new ElrsError(err.code);
    throw err;
  }
}

/** Refuses another device's firmware. ELRS itself does not look at packed files, so this check is the only one there. */
function checkMatches(built: Built, job: ElrsJob, device: ElrsDevice): void {
  if (device.targetId) {
    // It named itself, so only its own model fits.
    if (device.targetId !== job.targetId) throw new ElrsError('wrongFirmware', device.product);
    return;
  }
  const accepted = [built.target.firmware, built.target.prior_target_name ?? ''];
  if (!accepted.some((name) => name && sameFirmware(name, device.firmware))) throw new ElrsError('wrongFirmware', device.firmware);
}

const stripTags = (html: string) => html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function upload(address: string, name: string, data: Buffer, force: boolean, onPercent: (p: number) => void, signal: AbortSignal): Promise<{ status: string; msg: string }> {
  const boundary = `----ArduDeck${randomInt(1e9, 2e9)}`;
  const field = force ? `--${boundary}\r\nContent-Disposition: form-data; name="force"\r\n\r\n1\r\n` : '';
  const head = Buffer.from(`${field}--${boundary}\r\nContent-Disposition: form-data; name="data"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return new Promise((resolve, reject) => {
    const req = request(`http://${address}/update`, {
      method: 'POST', signal, timeout: 60_000,
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': head.length + data.length + tail.length, 'X-FileSize': data.length },
    }, (resp) => {
      let body = '';
      resp.on('data', (d: Buffer) => { body += d.toString('utf8'); });
      resp.on('error', (err) => reject(new ElrsError('writeFailed', err.message)));
      resp.on('end', () => {
        try {
          const reply = JSON.parse(body) as { status?: string; msg?: string };
          resolve({ status: reply.status ?? '', msg: stripTags(reply.msg ?? '') });
        } catch { reject(new ElrsError('writeFailed', `HTTP ${resp.statusCode}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer'))); // i18n-exempt
    req.on('error', (err) => reject(new ElrsError(signal.aborted ? 'cancelled' : 'writeFailed', err.message)));
    const CHUNK = 4096;
    let at = 0;
    const next = () => {
      while (at < data.length) {
        const more = req.write(data.subarray(at, at + CHUNK));
        at = Math.min(data.length, at + CHUNK);
        onPercent(Math.floor((at / data.length) * 100));
        if (!more) { req.once('drain', next); return; }
      }
      req.end(tail);
    };
    req.write(head);
    next();
  });
}

async function writeWifi(built: Built, job: ElrsJob, device: ElrsDevice, onProgress: OnProgress, signal: AbortSignal): Promise<ElrsWritten> {
  // Another device can have joined or taken the address since it was found.
  const now = await probeWifi(device.address).catch(() => null);
  if (!now || now.product !== device.product || now.firmware !== device.firmware || now.options['flash-discriminator'] !== device.options['flash-discriminator']) throw new ElrsError('noDevice');
  checkMatches(built, job, device);
  // Changing between receiver and transmitter firmware is a "mismatch" to the device, and here it is meant.
  const force = !sameFirmware(built.firmware, device.firmware);
  const data = built.is8285 ? gzipSync(built.image, { level: 9 }) : built.image;
  const reply = await upload(device.address, built.is8285 ? 'firmware.bin.gz' : 'firmware.bin', data, force, (percent) => onProgress({ stage: 'write', percent }), signal);
  if (reply.status !== 'ok') throw new ElrsError('rejected', reply.msg);
  onProgress({ stage: 'finish', percent: 100 });
  return { restarts: 'self' };
}

export async function writeSerial(built: Built, job: ElrsJob, port: string, onProgress: OnProgress, signal: AbortSignal): Promise<ElrsWritten> {
  // Never written blind: without a look at the device its settings would be gone.
  if (!job.device || job.device.address !== port) throw new ElrsError('noDevice');
  checkMatches(built, job, job.device);
  return withTemp(async (dir) => {
    const put = async (name: string, data: Buffer) => {
      const file = path.join(dir, name);
      await writeFile(file, data);
      return file;
    };
    const app = await put('firmware.bin', built.image);
    const chip = built.is8285 ? 'esp8266' : built.target.platform.replace('-', '');
    const args = ['--chip', chip, '--port', port, '--baud', '460800', '--before', job.way === 'usb' ? 'default-reset' : 'no-reset', '--after', built.is8285 ? 'soft-reset' : 'hard-reset', 'write-flash'];
    const sizes: number[] = [];
    if (built.is8285) {
      args.push('0x0', app);
      sizes.push(built.image.length);
    } else {
      const { bootloader, partitions, bootApp0 } = built.files;
      args.push('-z', '--flash-mode', 'dio', '--flash-freq', '40m', '--flash-size', 'detect');
      const add = async (at: string, name: string, data: Buffer) => { args.push(at, await put(name, data)); sizes.push(data.length); };
      await add(built.target.platform === 'esp32' ? '0x1000' : '0x0', 'bootloader.bin', bootloader!);
      await add('0x8000', 'partitions.bin', partitions!);
      // Starts the slot written here, also when the last update came over Wi-Fi and went into the other one.
      await add('0xe000', 'boot_app0.bin', bootApp0!);
      args.push('0x10000', app);
      sizes.push(built.image.length);
    }
    onProgress({ stage: 'write', percent: 0 });
    await runEsptool(args, (percent) => onProgress({ stage: 'write', percent }), signal, sizes);
    onProgress({ stage: 'finish', percent: 100 });
    return { restarts: job.way === 'usb' && !built.is8285 ? 'self' : 'power' };
  });
}

export async function runJob(job: ElrsJob, onProgress: OnProgress, signal: AbortSignal): Promise<ElrsWritten> {
  if (job.way === 'fc') return updateThroughController(job, onProgress, signal);
  const built = await build(job, onProgress);
  if (signal.aborted) throw new ElrsError('cancelled');
  if (job.way === 'wifi') {
    if (!job.device) throw new ElrsError('noDevice');
    return writeWifi(built, job, job.device, onProgress, signal);
  }
  if (job.way === 'file' || !job.port) throw new ElrsError('noDevice');
  return writeSerial(built, job, job.port, onProgress, signal);
}

/** What the device's web page takes: packed for ESP8285, plain for ESP32. */
export async function buildFile(job: ElrsJob, onProgress: OnProgress): Promise<{ data: Buffer; extension: string }> {
  const built = await build(job, onProgress);
  return built.is8285 ? { data: gzipSync(built.image, { level: 9 }), extension: 'bin.gz' } : { data: built.image, extension: 'bin' };
}
