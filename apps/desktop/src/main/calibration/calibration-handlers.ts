/**
 * Calibration Handlers
 *
 * Main process handlers for sensor calibration operations.
 * Supports MSP (iNav/Betaflight) and MAVLink (ArduPilot) protocols.
 * Routes to the correct calibration backend based on the active protocol.
 */

import { ipcMain, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type {
  CalibrationTypeId,
  SensorAvailability,
  CalibrationData,
  CalibrationStartOptions,
  CalibrationResult,
  CalibrationProgressEvent,
  CalibrationCompleteEvent,
} from '../../shared/calibration-types.js';
import {
  initMavlinkCalibration,
  cleanupMavlinkCalibration,
  startMavlinkCalibration,
  confirmMavlinkPosition,
  cancelMavlinkCalibration,
  abortVehicleCalibration,
  isMavlinkCalibrationActive,
  sendFixedMagCalYaw,
  startCompassMot,
  stopCompassMot,
  type MavlinkCalibrationDeps,
} from './mavlink-calibration.js';
import { t } from '../../shared/i18n/index.js';
import { ACCEL_6POINT_POSITIONS } from '../../shared/calibration-types.js';

// =============================================================================
// State
// =============================================================================

let mainWindow: BrowserWindow | null = null;
let currentCalibration: CalibrationTypeId | null = null;
let calibrationTimeout: ReturnType<typeof setTimeout> | null = null;
let activeProtocol: 'msp' | 'mavlink' | null = null;

// =============================================================================
// Helpers
// =============================================================================

function sendLog(level: 'info' | 'warn' | 'error', message: string, details?: string): void {
  if (mainWindow?.webContents) {
    mainWindow.webContents.send(IPC_CHANNELS.CONSOLE_LOG, {
      id: Date.now(),
      timestamp: Date.now(),
      level,
      message: `[Calibration] ${message}`, // i18n-exempt
      details,
    });
  }
}

function sendProgress(event: CalibrationProgressEvent): void {
  if (mainWindow?.webContents) {
    mainWindow.webContents.send(IPC_CHANNELS.CALIBRATION_PROGRESS, event);
  }
}

function sendComplete(event: CalibrationCompleteEvent): void {
  if (mainWindow?.webContents) {
    mainWindow.webContents.send(IPC_CHANNELS.CALIBRATION_COMPLETE, event);
  }
  currentCalibration = null;
  activeProtocol = null;
  if (calibrationTimeout) {
    clearTimeout(calibrationTimeout);
    calibrationTimeout = null;
  }
}

// =============================================================================
// Sensor Configuration
// =============================================================================

async function getSensorConfig(): Promise<SensorAvailability | null> {
  const { readSensorHardware } = await import('../msp/msp-commands.js');
  // Null over MAVLink or when the board does not say: compass is then offered as before
  const board = await readSensorHardware();
  return {
    hasAccel: true,
    hasGyro: true,
    hasCompass: board?.mag ?? true,
    hasBarometer: true,
    hasGps: false,
    hasOpflow: board?.opflow ?? false,
    hasPitot: false,
  };
}

// =============================================================================
// Calibration Data (MSP only)
// =============================================================================

async function getCalibrationData(): Promise<CalibrationData | null> {
  return null;
}

async function setCalibrationData(data: CalibrationData): Promise<{ success: boolean; error?: string }> {
  sendLog('info', 'Saving calibration data'); // i18n-exempt
  return { success: true };
}

// =============================================================================
// Calibration Execution
// =============================================================================

async function startCalibration(options: CalibrationStartOptions): Promise<CalibrationResult> {
  const { type, protocol, firmware } = options;

  if (currentCalibration || isMavlinkCalibrationActive()) {
    return { success: false, error: t('main:calibration.alreadyInProgress') };
  }

  activeProtocol = protocol ?? null;

  // Route to MAVLink path, the firmware decides the dialect (ArduPilot's
  // DO_START_MAG_CAL/ACCELCAL flow vs PX4's PREFLIGHT_CALIBRATION + [cal]).
  if (protocol === 'mavlink') {
    sendLog('info', `Starting ${type} calibration via MAVLink (${firmware ?? 'ardupilot'})`);
    currentCalibration = type;
    return startMavlinkCalibration(type, firmware ?? 'ardupilot');
  }

  // MSP path (iNav / Betaflight)
  currentCalibration = type;
  sendLog('info', `Starting ${type} calibration via MSP`);

  try {
    switch (type) {
      case 'accel-level':
        return await calibrateAccelLevelMsp();

      case 'accel-6point':
        sendProgress({
          type: 'accel-6point',
          progress: 0,
          statusText: 'Place vehicle level (top up)', // i18n-exempt
          currentPosition: 0,
          positionStatus: [false, false, false, false, false, false],
        });
        return { success: true };

      case 'compass':
        return await calibrateCompassMsp();

      case 'opflow':
        return await calibrateOpflow();

      default:
        return { success: false, error: t('main:calibrationHandlers.unknownType', { type }) };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common:unknownError');
    sendLog('error', `Calibration failed: ${message}`);
    currentCalibration = null;
    activeProtocol = null;
    return { success: false, error: message };
  }
}

// =============================================================================
// MSP Calibration Functions
// =============================================================================

async function calibrateAccelLevelMsp(): Promise<CalibrationResult> {
  sendProgress({
    type: 'accel-level',
    progress: 10,
    statusText: t('main:calibrationHandlers.sendingCommand'),
  });

  try {
    sendProgress({
      type: 'accel-level',
      progress: 30,
      statusText: t('main:calibrationHandlers.calibratingAccel'),
    });

    const { calibrateAccFromHandler } = await import('../msp/msp-commands.js');
    const result = await calibrateAccFromHandler();

    sendProgress({
      type: 'accel-level',
      progress: 80,
      statusText: t('main:calibrationHandlers.processing'),
    });

    await new Promise(resolve => setTimeout(resolve, 500));

    if (result) {
      sendComplete({ type: 'accel-level', success: true });
      return { success: true };
    } else {
      sendComplete({
        type: 'accel-level',
        success: false,
        error: t('main:calibrationHandlers.accelFailed'),
      });
      return { success: false, error: t('main:calibrationHandlers.accelFailed') };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common:unknownError');
    sendComplete({
      type: 'accel-level',
      success: false,
      error: message,
    });
    return { success: false, error: message };
  }
}

async function calibrateCompassMsp(): Promise<CalibrationResult> {
  const { getSetting } = await import('../msp/msp-settings.js');
  const duration = Number((await getSetting('mag_calibration_time').catch(() => null))?.value) || 30;

  sendProgress({
    type: 'compass',
    progress: 0,
    statusText: t('main:calibrationHandlers.startingCompass'),
    countdown: duration,
  });

  try {
    const { calibrateMagFromHandler, readCalibrationData, isInavConnected } = await import('../msp/msp-commands.js');
    const before = await readCalibrationData();
    const result = await calibrateMagFromHandler();

    if (!result) {
      sendComplete({
        type: 'compass',
        success: false,
        error: t('main:calibrationHandlers.compassStartFailed'),
      });
      return { success: false, error: t('main:calibrationHandlers.compassStartFailed') };
    }

    let remaining = duration;
    const countdownInterval = setInterval(() => {
      remaining--;
      const progress = ((duration - remaining) / duration) * 100;

      sendProgress({
        type: 'compass',
        progress,
        statusText: t('main:calibrationHandlers.rotateAllDirections'),
        countdown: remaining,
      });

      if (remaining <= 0) {
        clearInterval(countdownInterval);
      }
    }, 1000);

    await new Promise((resolve) => setTimeout(resolve, duration * 1000));
    clearInterval(countdownInterval);

    // Betaflight has no readback: the countdown ending is all there is to report
    if (!isInavConnected()) {
      sendComplete({ type: 'compass', success: true });
      return { success: true };
    }

    // A run without movement leaves zero offsets, so only new non-zero ones count
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const after = await readCalibrationData();
    const moved = !!after && [after.magZero.x, after.magZero.y, after.magZero.z].some((v) => v !== 0);
    const changed = !!before && !!after && JSON.stringify([before.magZero, before.magGain]) !== JSON.stringify([after.magZero, after.magGain]);
    if (!moved || !changed) {
      const error = t('main:calibrationHandlers.compassNotConfirmed');
      sendComplete({ type: 'compass', success: false, error });
      return { success: false, error };
    }
    sendComplete({ type: 'compass', success: true, data: { magZero: after.magZero, magGain: after.magGain } });

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common:unknownError');
    sendComplete({
      type: 'compass',
      success: false,
      error: message,
    });
    return { success: false, error: message };
  }
}

async function calibrateOpflow(): Promise<CalibrationResult> {
  const duration = 30;

  sendProgress({
    type: 'opflow',
    progress: 0,
    statusText: t('main:calibrationHandlers.holdSteadyOpflow'),
    countdown: duration,
  });

  try {
    const { calibrateOpflow: startOpflow, readCalibrationData } = await import('../msp/msp-commands.js');
    const before = await readCalibrationData();
    if (!await startOpflow()) {
      const error = t('main:calibrationHandlers.opflowRejected');
      sendComplete({ type: 'opflow', success: false, error });
      return { success: false, error };
    }
    let remaining = duration;
    const countdownInterval = setInterval(() => {
      remaining--;
      const progress = ((duration - remaining) / duration) * 100;

      sendProgress({
        type: 'opflow',
        progress,
        statusText: t('main:calibrationHandlers.holdSteadyOpflow'),
        countdown: remaining,
      });

      if (remaining <= 0) {
        clearInterval(countdownInterval);
      }
    }, 1000);

    await new Promise((resolve) => setTimeout(resolve, duration * 1000));

    clearInterval(countdownInterval);

    await new Promise((resolve) => setTimeout(resolve, 2000));
    const data = await readCalibrationData();
    if (!before || !data || before.opflowScale === data.opflowScale) {
      const error = t('main:calibrationHandlers.opflowNotConfirmed');
      sendComplete({ type: 'opflow', success: false, error });
      return { success: false, error };
    }
    sendComplete({ type: 'opflow', success: true, data: { opflowScale: data.opflowScale } });

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common:unknownError');
    sendComplete({
      type: 'opflow',
      success: false,
      error: message,
    });
    return { success: false, error: message };
  }
}

// =============================================================================
// MSP 6-point position confirm
// =============================================================================

/**
 * iNav works out the side itself and reports it as a bit: 0 level, 1 inverted, 3 and 5 the nose
 * axis, 2 and 4 the side axis. Indexed by the positions as the screen asks for them.
 */
const SIDE_BITS = [0b000001, 0b010100, 0b010100, 0b101000, 0b101000, 0b000010];
let capturedSides = 0;

async function confirmPositionMsp(position: number): Promise<{ success: boolean; error?: string }> {
  if (currentCalibration !== 'accel-6point') {
    return { success: false, error: t('main:calibration.sixPointNotInProgress') };
  }

  sendLog('info', `Confirming position ${position}, sending MSP_ACC_CALIBRATION`);

  try {
    const { calibrateAccFromHandler, readCalibrationData, saveEeprom } = await import('../msp/msp-commands.js');
    if (!await calibrateAccFromHandler()) {
      return { success: false, error: t('main:calibrationHandlers.accCommandFailed') };
    }

    await new Promise((resolve) => setTimeout(resolve, 2500));

    const calData = await readCalibrationData();
    if (!calData) {
      return { success: false, error: t('main:calibrationHandlers.sideNotCaptured') };
    }
    const mask = calData.positionBitmask & 0b111111;
    sendLog('info', `Calibration data: bitmask=${mask.toString(2).padStart(6, '0')}`);

    // Level starts the run over on the board, so it must leave exactly its own bit
    const added = mask & ~(position === 0 ? 0 : capturedSides);
    const ok = position === 0 ? mask === 0b000001 : (added & SIDE_BITS[position]!) !== 0 && added === mask - capturedSides;
    if (!ok) {
      return { success: false, error: t(position === 0 ? 'main:calibrationHandlers.startLevel' : 'main:calibrationHandlers.sideNotCaptured') };
    }
    capturedSides = mask;
    const positionStatus = ACCEL_6POINT_POSITIONS.map((_, i) => i <= position);

    if (mask !== 0b111111) {
      const next = (position + 1) as 1 | 2 | 3 | 4 | 5;
      sendProgress({
        type: 'accel-6point',
        progress: (next / 6) * 100,
        statusText: `Place vehicle ${ACCEL_6POINT_POSITIONS[next]}`, // i18n-exempt: CalibratingStep matches startsWith('Place vehicle')
        currentPosition: next,
        positionStatus,
      });
      return { success: true };
    }

    if (!await saveEeprom()) {
      return { success: false, error: t('main:calibrationHandlers.saveFailed') };
    }
    sendComplete({ type: 'accel-6point', success: true, data: { accZero: calData.accZero, accGain: calData.accGain } });
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common:unknownError');
    sendLog('error', `Position ${position} failed: ${message}`);
    return { success: false, error: message };
  }
}

// =============================================================================
// Position confirm router
// =============================================================================

async function confirmPosition(position: number): Promise<{ success: boolean; error?: string }> {
  // Route based on active protocol
  if (activeProtocol === 'mavlink') {
    return confirmMavlinkPosition(position);
  }
  return confirmPositionMsp(position);
}

// =============================================================================
// Cancel
// =============================================================================

export function cancelCalibration(reason: string = t('main:calibration.cancelledByUser')): void {
  if (activeProtocol === 'mavlink') {
    // Tell the vehicle to abandon the run BEFORE tearing down local state -
    // otherwise an ArduPilot mag cal (or PX4 cal) keeps running headless on
    // the FC with nobody watching it.
    abortVehicleCalibration();
    cancelMavlinkCalibration();
  }
  if (currentCalibration) {
    sendLog('info', `Cancelling ${currentCalibration} calibration: ${reason}`);
    sendComplete({
      type: currentCalibration,
      success: false,
      error: reason,
    });
  }
  currentCalibration = null;
  activeProtocol = null;
  if (calibrationTimeout) {
    clearTimeout(calibrationTimeout);
    calibrationTimeout = null;
  }
}

// =============================================================================
// IPC Handler Registration
// =============================================================================

export function initCalibrationHandlers(
  window: BrowserWindow,
  mavlinkDeps?: MavlinkCalibrationDeps,
): void {
  mainWindow = window;

  // Initialize MAVLink calibration backend with deps from ipc-handlers.
  // We wrap sendComplete so that whenever the MAVLink module finishes a
  // calibration it ALSO clears this module's local state. Without the wrap,
  // currentCalibration stays set forever after the first MAVLink calibration
  // and every subsequent start fails with "Another calibration is already in
  // progress" — see issue #15 follow-up.
  if (mavlinkDeps) {
    const wrappedDeps: MavlinkCalibrationDeps = {
      ...mavlinkDeps,
      sendComplete: (event) => {
        mavlinkDeps.sendComplete(event);
        currentCalibration = null;
        activeProtocol = null;
        if (calibrationTimeout) {
          clearTimeout(calibrationTimeout);
          calibrationTimeout = null;
        }
      },
    };
    initMavlinkCalibration(wrappedDeps);
  }

  // Sensor config
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_GET_SENSOR_CONFIG, async () => getSensorConfig());

  // Calibration data
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_GET_DATA, async () => getCalibrationData());
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_SET_DATA, async (_event, data: CalibrationData) =>
    setCalibrationData(data)
  );

  // Calibration control
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_START, async (_event, options: CalibrationStartOptions) =>
    startCalibration(options)
  );
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_CONFIRM_POSITION, async (_event, position: number) =>
    confirmPosition(position)
  );
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_CANCEL, async () => cancelCalibration());

  // Large Vehicle MagCal (ArduPilot) - one-shot MAV_CMD_FIXED_MAG_CAL_YAW
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_LARGE_VEHICLE_MAGCAL, async (_event, headingDeg: number) =>
    sendFixedMagCalYaw(headingDeg)
  );

  // Compass/motor calibration (ArduPilot) - start/finish compassmot
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_COMPASSMOT_START, async () => startCompassMot());
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_COMPASSMOT_STOP, async () => stopCompassMot());

  // Persistent storage (MSP/INAV) - saves calibration to bootloader partition via CLI `cali_save`
  // For MAVLink/ArduPilot, the renderer uses writeParamsToFlash() directly (MAV_CMD_PREFLIGHT_STORAGE)
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_SAVE_PERSISTENT, async () => {
    try {
      const { saveCalibrationPersistent } = await import('../msp/msp-commands.js');
      return await saveCalibrationPersistent();
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  console.log('[Calibration] Handlers initialized');
}

export function cleanupCalibrationHandlers(): void {
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_GET_SENSOR_CONFIG);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_GET_DATA);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_SET_DATA);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_START);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_CONFIRM_POSITION);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_CANCEL);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_SAVE_PERSISTENT);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_LARGE_VEHICLE_MAGCAL);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_COMPASSMOT_START);
  ipcMain.removeHandler(IPC_CHANNELS.CALIBRATION_COMPASSMOT_STOP);

  cancelCalibration();
  cleanupMavlinkCalibration();

  mainWindow = null;
  console.log('[Calibration] Handlers cleaned up');
}
