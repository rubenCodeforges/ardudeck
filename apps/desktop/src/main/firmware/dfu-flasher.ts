/**
 * DFU Flasher
 * Native STM32 DFU flashing using @ardudeck/stm32-dfu
 */

import { writeFile } from 'fs/promises';
import { listSerialPorts } from '@ardudeck/comms';
import * as fs from 'fs/promises';
import * as zlib from 'zlib';
import { BrowserWindow, dialog } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { DetectedBoard, FlashOptions, FlashProgress, FlashResult } from '../../shared/firmware-types.js';
import {
  DfuDevice,
  parseDfuFile,
  parseHexFile,
  loadBinFile,
  isDfuFile,
  isHexFile,
  STM32_FLASH_START,
  type FirmwareImage,
  type FlashProgress as DfuProgress,
} from '@ardudeck/stm32-dfu';
import { rebootToBootloaderCli, rebootToBootloaderMavlink } from './msp-detector.js';
import { acquireFlashLock, releaseFlashLock } from './flash-guard.js';
import { t } from '../../shared/i18n/index.js';

/**
 * Send progress update to renderer
 */
function sendProgress(window: BrowserWindow | null, progress: FlashProgress): void {
  if (window && !window.isDestroyed()) {
    window.webContents.send(IPC_CHANNELS.FIRMWARE_PROGRESS, progress);
  }
}

/**
 * Send log message to renderer console
 */
let logId = Date.now(); // Use timestamp base to avoid duplicate keys across sessions
function sendLog(window: BrowserWindow | null, level: 'info' | 'warn' | 'error', message: string, details?: string): void {
  const fullMessage = details ? `${message}: ${details}` : message;
  if (window && !window.isDestroyed()) {
    window.webContents.send(IPC_CHANNELS.CONSOLE_LOG, {
      id: ++logId,
      timestamp: Date.now(),
      level,
      message: fullMessage,
    });
  }
}

/**
 * Convert DFU progress phase to our flash state
 */
function phaseToState(phase: DfuProgress['phase']): FlashProgress['state'] {
  switch (phase) {
    case 'erase':
      return 'erasing';
    case 'download':
      return 'flashing';
    case 'verify':
      return 'verifying';
    case 'manifest':
      return 'rebooting';
    default:
      return 'flashing';
  }
}

/**
 * Parse ArduPilot APJ file (JSON with base64 zlib-compressed image)
 * Used for cross-flashing iNav/Betaflight boards to ArduPilot via DFU
 */
async function parseApjForDfu(buffer: Buffer): Promise<FirmwareImage> {
  const json = JSON.parse(buffer.toString('utf-8')) as { image?: string; image_size?: number };
  if (!json.image || !json.image_size) {
    throw new Error('Invalid APJ file: missing image or image_size'); // i18n-exempt
  }

  const compressed = Buffer.from(json.image, 'base64');
  const decompressed = await new Promise<Buffer>((resolve, reject) => {
    zlib.inflate(compressed, (err, result) => {
      if (err) reject(new Error(`APJ decompression failed: ${err.message}`)); // i18n-exempt
      else resolve(result);
    });
  });

  return loadBinFile(new Uint8Array(decompressed.buffer, decompressed.byteOffset, decompressed.length), STM32_FLASH_START);
}

/**
 * Load firmware from file based on extension
 */
async function loadFirmware(firmwarePath: string): Promise<FirmwareImage> {
  const buffer = await fs.readFile(firmwarePath);

  // Check for ArduPilot APJ file (JSON with compressed firmware)
  if (firmwarePath.toLowerCase().endsWith('.apj')) {
    return parseApjForDfu(buffer);
  }

  // Check for DfuSe .dfu file
  if (firmwarePath.toLowerCase().endsWith('.dfu') || isDfuFile(buffer)) {
    return parseDfuFile(buffer);
  }

  // Check for Intel HEX file
  if (firmwarePath.toLowerCase().endsWith('.hex')) {
    const content = buffer.toString('utf-8');
    if (isHexFile(content)) {
      return parseHexFile(content);
    }
  }

  // Default to raw binary
  return loadBinFile(buffer, STM32_FLASH_START);
}

/**
 * Flash firmware using native DFU library
 */
export async function flashWithDfu(
  firmwarePath: string,
  board: DetectedBoard,
  window: BrowserWindow | null,
  abortController?: AbortController,
  options?: FlashOptions,
): Promise<FlashResult> {
  const startTime = Date.now();
  let device: DfuDevice | null = null;
  const fullErase = !!options?.fullChipErase;

  // BSOD FIX: Acquire flash lock to prevent concurrent operations
  if (!acquireFlashLock('dfu')) {
    return {
      success: false,
      error: t('main:flasher.anotherInProgress'),
      duration: Date.now() - startTime,
    };
  }

  sendLog(window, 'info', `Starting DFU flash: ${firmwarePath}`);

  try {
    sendProgress(window, {
      state: 'preparing',
      progress: 0,
      message: t('main:flasher.loadingFirmwareFile'),
    });

    // Load firmware
    const firmware = await loadFirmware(firmwarePath);
    sendLog(window, 'info', `Loaded firmware: ${firmware.totalSize} bytes, ${firmware.segments.length} segment(s)`);

    // Mass erase removes the bootloader: only a hex that starts at flash start may follow (downloads are renamed, so check the image)
    const startsAtFlashStart = /\.hex$/i.test(firmwarePath) && Math.min(...firmware.segments.map((s) => s.address)) === 0x08000000;
    if (fullErase && !startsAtFlashStart) {
      return { success: false, error: t('main:flasher.fullEraseNeedsBootloaderImage'), duration: Date.now() - startTime };
    }

    let verifiedSegments = 0;

    // Check for abort
    if (abortController?.signal.aborted) {
      return {
        success: false,
        error: t('main:flasher.operationAborted'),
        duration: Date.now() - startTime,
      };
    }

    sendProgress(window, {
      state: 'preparing',
      progress: 5,
      message: t('main:flasher.findingDfu'),
    });
    sendLog(window, 'info', 'Searching for DFU device...'); // i18n-exempt

    // ST's DFU ID is shared with radios: never pick one of several. Alt 0 is one entry per device
    const stDfuCount = () => DfuDevice.findAll(0x0483).filter((d) => d.info.alternateSetting === 0).length;
    const refuse = (key: string): FlashResult => ({ success: false, error: t(key), duration: Date.now() - startTime });
    const portStillThere = !!board.port && (await listSerialPorts()).some((p) => p.path === board.port);
    if (stDfuCount() > (portStillThere ? 0 : 1)) return refuse('main:flasher.otherDfuDevice');

    let backupFirst = false;
    if (fullErase && window && board.port && board.detectionMethod === 'msp') {
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        message: t('main:flasher.eraseAsk'),
        buttons: [t('common:cancel'), t('main:flasher.eraseBackupFirst'), t('main:flasher.eraseWithoutBackup')],
        defaultId: 1,
        cancelId: 0,
      });
      if (response === 0) return refuse('main:flasher.operationAborted');
      backupFirst = response === 1;
    }
    let backupRefused = false;
    const saveBackup = async (diff: string | null): Promise<boolean> => {
      if (diff && window) {
        const result = await dialog.showSaveDialog(window, {
          title: t('main:cliHandlers.backupTitle'),
          defaultPath: `settings-backup-${new Date().toISOString().slice(0, 10)}.txt`,
          filters: [{ name: t('main:fileFilters.textFiles'), extensions: ['txt'] }],
        });
        if (!result.canceled && result.filePath) {
          await writeFile(result.filePath, diff, 'utf-8');
          return true;
        }
      }
      backupRefused = true;
      return false;
    };

    // Find DFU device
    if (board.usbVid && board.usbPid) {
      device = DfuDevice.findByIds(board.usbVid, board.usbPid);
      if (device) {
        sendLog(window, 'info', `Found DFU device by VID:PID ${board.usbVid.toString(16)}:${board.usbPid.toString(16)}`);
      }
    }

    if (!device) {
      device = DfuDevice.findFirst();
      if (device) {
        sendLog(window, 'info', 'Found DFU device (first available)'); // i18n-exempt
      }
    }

    // If no DFU device found, try rebooting into bootloader via the detected protocol
    if (!device && board.port && (board.detectionMethod === 'msp' || board.detectionMethod === 'mavlink')) {
      const protocol = board.detectionMethod === 'mavlink' ? 'MAVLink' : 'MSP';
      sendLog(window, 'info', `Board detected via ${protocol} - sending reboot to bootloader command on ${board.port}`);
      sendProgress(window, {
        state: 'entering-bootloader',
        progress: 8,
        message: t('main:flasher.rebootingIntoDfu'),
      });

      const rebooted = board.detectionMethod === 'mavlink'
        ? await rebootToBootloaderMavlink(board.port)
        : await rebootToBootloaderCli(board.port, 115200, (msg) => sendLog(window, 'info', msg), backupFirst ? saveBackup : undefined);
      if (backupRefused) return refuse('main:flasher.backupNotSaved');

      if (rebooted) {
        sendLog(window, 'info', 'Reboot command sent, waiting for DFU device to appear...'); // i18n-exempt
        sendProgress(window, {
          state: 'preparing',
          progress: 10,
          message: t('main:flasher.waitingDfu'),
        });
        // Wait for device to appear in DFU mode
        device = await DfuDevice.waitForDevice(8000);
        if (device) {
          sendLog(window, 'info', 'DFU device appeared after reboot');
        } else {
          sendLog(window, 'warn', 'DFU device did not appear after reboot');
        }
      } else {
        sendLog(window, 'error', 'Failed to send reboot command'); // i18n-exempt
      }
    }

    if (!device) {
      // Try waiting for device one more time
      sendLog(window, 'info', 'No DFU device found, waiting 5 more seconds...');
      sendProgress(window, {
        state: 'preparing',
        progress: 10,
        message: t('main:flasher.waitingDfu'),
      });
      device = await DfuDevice.waitForDevice(5000);
    }

    if (!device) {
      sendLog(window, 'error', 'No DFU device found - board may need manual bootloader entry');

      // Detect cross-flashing (MSP board + ArduPilot firmware) and give specific instructions
      const isCrossFlash = board.detectionMethod === 'msp' && firmwarePath.toLowerCase().endsWith('.apj');
      const errorMsg = isCrossFlash
        ? 'Cross-flashing from iNav/Betaflight to ArduPilot requires manual DFU mode.\n\n' +
          '1. Disconnect USB\n' +
          '2. Hold the BOOT button (or short the boot pads)\n' +
          '3. While holding BOOT, connect USB\n' +
          '4. Release BOOT after connecting\n' +
          '5. Click Flash again\n\n' +
          'The BOOT button/pads are usually near the MCU chip on the board.' // i18n-exempt
        : 'No STM32 DFU device found. Make sure the board is in DFU/bootloader mode (hold BOOT button while connecting).'; // i18n-exempt

      return {
        success: false,
        error: errorMsg,
        duration: Date.now() - startTime,
      };
    }

    sendLog(window, 'info', `DFU device ready: VID:PID ${device.info.vendorId.toString(16)}:${device.info.productId.toString(16)}`);

    // Check for abort
    if (abortController?.signal.aborted) {
      return {
        success: false,
        error: t('main:flasher.operationAborted'),
        duration: Date.now() - startTime,
      };
    }

    sendProgress(window, {
      state: 'preparing',
      progress: 15,
      message: t('main:flasher.openingDfu'),
    });
    sendLog(window, 'info', 'Opening DFU device...'); // i18n-exempt

    // Open device
    await device.open();
    sendLog(window, 'info', `Device opened, transfer size: ${device.transferSize} bytes`);

    if (device.memoryLayout) {
      sendLog(window, 'info', `Memory: ${device.memoryLayout.name}, ${device.memoryLayout.totalSize} bytes`);
    }

    // Flash with progress callback
    sendLog(window, 'info', 'Starting flash operation...'); // i18n-exempt
    if (fullErase) sendLog(window, 'warn', 'Full chip erase: bootloader and parameter storage are wiped'); // i18n-exempt
    if (stDfuCount() > 1) return refuse('main:flasher.otherDfuDevice');

    const flashEnd = Math.max(0, ...(device.memoryLayout?.segments ?? []).map((s) => s.address + s.pageCount * s.pageSize));
    const imageEnd = Math.max(...firmware.segments.filter((s) => s.address < 0x10000000).map((s) => s.address + s.data.length));
    if (flashEnd > 0x08000000 && imageEnd > flashEnd) return refuse('main:flasher.imageTooBig');

    // Found already in DFU: nothing has said what this device is
    if (!board.port && window) {
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        message: t('main:flasher.dfuRadioWarning'),
        detail: fullErase ? t('main:flasher.dfuEraseNoBackup') : undefined,
        buttons: [t('common:cancel'), t('main:flasher.dfuContinue')],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return refuse('main:flasher.operationAborted');
    }

    await device.flash(firmware, {
      verify: true,
      forceFullErase: fullErase,
      onProgress: (progress) => {
        // Map progress phases to overall percentage
        let overallProgress = 15;
        switch (progress.phase) {
          case 'erase':
            overallProgress = 15 + (progress.percent * 0.20);
            break;
          case 'download':
            overallProgress = 35 + (progress.percent * 0.45);
            break;
          case 'verify':
            if (progress.current === progress.total) verifiedSegments++;
            overallProgress = 80 + (progress.percent * 0.15);
            break;
          case 'manifest':
            overallProgress = 95 + (progress.percent * 0.05);
            break;
        }

        sendProgress(window, {
          state: phaseToState(progress.phase),
          progress: Math.round(overallProgress),
          message: progress.message || `${progress.phase}: ${progress.percent}%`,
        });
      },
    });

    // Close device
    await device.close();
    sendLog(window, 'info', 'Flash complete! Rebooting board...');

    sendProgress(window, {
      state: 'rebooting',
      progress: 100,
      message: t('main:flasher.completeRebooting'),
    });

    const duration = Date.now() - startTime;
    sendLog(window, 'info', `Firmware flashed successfully in ${(duration / 1000).toFixed(1)}s`);

    return {
      success: true,
      message: t('main:flasher.flashedSuccessfully'),
      duration,
      // One full read-back per segment, or the image was only written
      verified: verifiedSegments === firmware.segments.length,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    sendLog(window, 'error', 'Flash failed', errorMessage); // i18n-exempt

    return {
      success: false,
      error: t('main:flasher.flashFailed', { error: errorMessage }),
      duration: Date.now() - startTime,
    };
  } finally {
    // BSOD FIX: Always release flash lock
    releaseFlashLock();

    // Make sure device is closed
    if (device?.isOpen) {
      try {
        await device.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

/**
 * List DFU devices
 */
export async function listDfuDevices(): Promise<string[]> {
  try {
    const devices = DfuDevice.findAll();
    return devices.map((d) => {
      const vid = d.info.vendorId.toString(16).padStart(4, '0');
      const pid = d.info.productId.toString(16).padStart(4, '0');
      return `[${vid}:${pid}] alt=${d.info.alternateSetting}`;
    });
  } catch (error) {
    console.error('[DFU] List devices error:', error);
    return [];
  }
}

/**
 * Check if native DFU is available
 * (Always true now since we use the built-in library)
 */
export async function isDfuUtilAvailable(): Promise<boolean> {
  return true;
}
