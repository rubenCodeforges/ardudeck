/**
 * iNav motor test. The board holds a test value until told otherwise, and its
 * stop value differs per board, so every start is checked and every stop confirmed.
 */
import { MSP, MSP2, buildMspV1RequestWithPayload, deserializeInavStatus, isArmed } from '@ardudeck/msp-ts';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { MotorTestResult } from '../../shared/msp-motor-test-types.js';
import { isCliModeActive } from '../cli/cli-handlers.js';
import { ctx } from './msp-context.js';
import { getFeatures } from './msp-modes.js';
import { getSetting } from './msp-settings.js';
import { sendMspRequest, sendMspV2Request } from './msp-transport.js';

const FEATURE_REVERSIBLE_MOTORS = 1 << 12;
const ARMED_FLAG = 1 << 2;
/** Shorter than this and the status carries no flight mode flags, so arming is unknown. */
const MIN_STATUS_BYTES = 15;
const MAX_PULSE = 1300;
const TEST_MS = 2000;

interface Run {
  transport: NonNullable<typeof ctx.currentTransport>;
  stop: number;
}

let active: Run | null = null;
let stopping: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const linkOpen = (run: Run) => ctx.currentTransport === run.transport && run.transport.isOpen;
const report = (unsafe: boolean) => ctx.safeSend(IPC_CHANNELS.MSP_MOTOR_TEST_STATE, unsafe);

/** Written past the request queue, so nothing waiting there can delay a stop. */
async function writeMotors(run: Run, motor: number | null, pulse: number): Promise<boolean> {
  if (!linkOpen(run) || ctx.servoCliModeActive || ctx.tuningCliModeActive || isCliModeActive()) return false;
  const payload = new Uint8Array(16);
  const view = new DataView(payload.buffer);
  for (let i = 0; i < 8; i++) view.setUint16(i * 2, i === motor ? pulse : run.stop, true);
  try {
    await run.transport.write(buildMspV1RequestWithPayload(MSP.SET_MOTOR, payload));
    return true;
  } catch (error) {
    console.error('[MSP] Motor test write failed:', error);
    return false;
  }
}

async function confirmedStopped(run: Run): Promise<boolean> {
  try {
    const reply = await sendMspRequest(MSP.MOTOR, 500);
    const view = new DataView(reply.buffer, reply.byteOffset, reply.byteLength);
    for (let i = 0; i + 1 < reply.byteLength; i += 2) if (view.getUint16(i, true) > run.stop) return false;
    return reply.byteLength >= 2;
  } catch {
    return false;
  }
}

async function holdStop(run: Run): Promise<void> {
  for (let attempt = 1; linkOpen(run); attempt++) {
    if (await writeMotors(run, null, run.stop)) {
      await sleep(50);
      if (await confirmedStopped(run)) {
        active = null;
        report(false);
        return;
      }
    }
    if (attempt === 3) report(true);
    await sleep(attempt < 3 ? 100 : 500);
  }
  // The link is gone with no confirmation, and a later link may be another board
  active = null;
  report(true);
}

/** Stops a test if one was started. `waitMs` bounds the wait, the retries go on. */
export async function stopMotorTest(waitMs?: number): Promise<void> {
  generation++;
  if (timer) clearTimeout(timer);
  timer = null;
  if (!active) return;
  stopping ??= holdStop(active).finally(() => { stopping = null; });
  await (waitMs === undefined ? stopping : Promise.race([stopping, sleep(waitMs)]));
}

export async function testMotor(motor: number | null, pulse: number): Promise<MotorTestResult> {
  if (motor === null || motor < 0 || motor > 7) {
    await stopMotorTest(1500);
    return 'ok';
  }
  if (stopping) return 'stopPending';
  const turn = ++generation;
  const transport = ctx.currentTransport;
  if (!transport?.isOpen || !ctx.isInavFirmware) return 'unreadable';

  let stop: number;
  try {
    const features = await getFeatures();
    if (features === null) return 'unreadable';
    if (features & FEATURE_REVERSIBLE_MOTORS) return 'reversible';
    const minCommand = Number((await getSetting('min_command'))?.value);
    if (!Number.isFinite(minCommand) || minCommand <= 0) return 'unreadable';
    stop = minCommand;
    const payload = await sendMspV2Request(MSP2.INAV_STATUS, 500);
    if (payload.length < MIN_STATUS_BYTES) return 'unreadable';
    const status = deserializeInavStatus(payload);
    if ((status.armingDisableFlags ?? 0) & ARMED_FLAG || isArmed(status.flightModeFlags)) return 'armed';
  } catch (error) {
    console.error('[MSP] Motor test check failed:', error);
    return 'unreadable';
  }
  // A stop or a new link arrived while the board was being asked
  if (turn !== generation || ctx.currentTransport !== transport) return 'ok';

  if (timer) clearTimeout(timer);
  const run: Run = { transport, stop };
  active = run;
  timer = setTimeout(() => void stopMotorTest(), TEST_MS);
  const value = Math.round(Math.min(MAX_PULSE, Math.max(stop, pulse)));
  if (await writeMotors(run, motor, value)) return 'ok';
  void stopMotorTest();
  return 'unreadable';
}
