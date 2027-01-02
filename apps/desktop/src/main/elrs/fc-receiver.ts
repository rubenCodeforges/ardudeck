/** An ELRS receiver on an ArduPilot flight controller: read and updated through the controller's USB. */

import type { ElrsDevice, ElrsJob, ElrsWritten } from '../../shared/elrs-types.js';
import { ElrsError, findTarget, receiversNamed } from './catalog.js';
import { readUsbDevice } from './device.js';
import { QUIET, talkingMavlinkPort, throughController } from './fc-passthrough.js';
import { sameFirmware } from './firmware-image.js';
import { askReceiver, inMavlinkMode, startLoader, writeEsp32 } from './receiver-line.js';
import { build, writeSerial, type OnProgress } from './updater.js';

const ESP32_DEFAULTS = { wifiAfter: 60, serialBaud: 420000, lockOnFirst: true };
/** New firmware on an ESP8285 is unpacked and its settings moved before it talks. */
const ROUNDS_AFTER = 40;

/** Only asks for its name and version. Nothing is written to the receiver. */
export async function readThroughController(port: string, only: number | undefined, onProgress: OnProgress, signal: AbortSignal): Promise<ElrsDevice> {
  const onPercent = (percent: number) => onProgress({ stage: 'read', percent });
  // A receiver in MAVLink mode does not answer here, so that comes before any searching.
  const talking = await talkingMavlinkPort(port, only);
  if (talking !== null) {
    const look = await throughController({ port, only: talking, signal, quiet: QUIET.ask }, async (line) => ({ mavlink: await inMavlinkMode(line) }));
    if (look.value.mavlink) throw new ElrsError('rxMavlink', String(talking));
  }
  const { value: found, at } = await throughController({ port, only, signal, quiet: QUIET.ask, onReady: () => onPercent(50) }, async (line) => {
    const r = await askReceiver(line, signal, 4);
    if (r) onPercent(80);
    return r;
  });
  const models = await receiversNamed(found.name);
  return {
    way: 'fc', address: port, kind: 'rx', product: models.length === 1 ? models[0]!.raw.product_name : found.name,
    firmware: models.length === 1 ? models[0]!.raw.firmware : '', version: found.version,
    targetId: models.length === 1 ? models[0]!.id : null, candidates: models.map((m) => m.id),
    region: null, options: {}, rxAsTx: null, binding: 'own', boundUid: null, fcPort: at,
  };
}

export async function updateThroughController(job: ElrsJob, onProgress: OnProgress, signal: AbortSignal): Promise<ElrsWritten> {
  const { device, port } = job;
  if (!device || !port || device.address !== port || job.rxAsTx) throw new ElrsError('noDevice');
  const target = await findTarget(job.targetId);
  const fits = (await receiversNamed(device.product)).some((m) => m.id === job.targetId);
  if (!fits) throw new ElrsError('modelUnknown', device.product);
  const is8285 = target.platform === 'esp8285';
  // The ESP32 update mode cannot be read, so its settings are the ones picked here.
  const blind = { ...job, device: null, changes: { ...ESP32_DEFAULTS, ...job.changes } };
  // Also for the ESP8285: a download that fails must do so before anything is touched.
  const ready = await build(blind, onProgress);
  const { value, restored } = await throughController({ port, only: device.fcPort, signal, quiet: QUIET.write, onReady: () => onProgress({ stage: 'check', percent: 100 }) }, async (line): Promise<ElrsWritten | null> => {
    const now = await askReceiver(line, signal, 4);
    if (!now) return null;
    if (now.name !== device.product && !(await receiversNamed(now.name)).some((m) => m.id === job.targetId)) throw new ElrsError('wrongFirmware', now.name);
    const firmware = await startLoader(line, signal);
    if (![target.firmware, target.prior_target_name ?? ''].some((n) => n && sameFirmware(n, firmware))) throw new ElrsError('wrongFirmware', firmware);
    if (is8285) {
      const full = await readUsbDevice('fc', line, (percent) => onProgress({ stage: 'check', percent }), signal);
      const whole = { ...job, device: full };
      await writeSerial(await build(whole, (p) => { if (p.stage !== 'download' && p.stage !== 'check') onProgress(p); }), whole, line, (p) => { if (p.stage !== 'finish') onProgress(p); }, signal);
    } else {
      onProgress({ stage: 'write', percent: 0 });
      await writeEsp32(line, ready.image, (percent) => onProgress({ stage: 'write', percent }));
    }
    onProgress({ stage: 'finish', percent: 10 });
    const after = await askReceiver(line, signal, ROUNDS_AFTER).catch(() => null);
    onProgress({ stage: 'finish', percent: 50 });
    return { restarts: after && after.version === job.version.split('-')[0] ? 'running' : 'power' };
  });
  onProgress({ stage: 'finish', percent: 100 });
  if (!restored) console.warn('[elrs] the flight controller still has the settings of the update'); // i18n-exempt
  return value;
}
