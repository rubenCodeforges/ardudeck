import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { writeFile } from 'fs/promises';
import path from 'path';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { EdgeTxResult, ElrsJob, ElrsKind, ElrsProgress, ElrsResult } from '../../shared/elrs-types.js';
import { checkEdgeTx, EdgeTxError, prepareEdgeTx, updateSdCard, writeEdgeTx } from '../edgetx/firmware-updater.js';
import { portProblem } from '../firmware/esp32-flasher.js';
import { trackFlash } from '../firmware/flash-running.js';
import { ElrsError, firmwarePackage, getCatalog } from './catalog.js';
import { findWifiDevice, readUsbDevice } from './device.js';
import { restoreNow, unrestored } from './fc-passthrough.js';
import { readThroughController } from './fc-receiver.js';
import { buildFile, runJob } from './updater.js';

export function registerElrsIpcHandlers(mainWindow: BrowserWindow): void {
  const send = (channel: string, data: unknown) => { if (!mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data); };
  const progress = (p: ElrsProgress) => send(IPC_CHANNELS.ELRS_UPDATE_PROGRESS, p);
  let running: AbortController | null = null;
  /** Only reading can be stopped: a write that breaks off leaves a device that does not start. */
  let reading: AbortController | null = null;

  const answer = async <T>(work: () => Promise<T>): Promise<ElrsResult<T>> => {
    try {
      return { ok: true, value: await work() };
    } catch (err) {
      if (err instanceof ElrsError) {
        console.warn('[elrs] stopped:', err.code, err.detail ?? ''); // i18n-exempt
        return { ok: false, code: err.code, detail: err.detail };
      }
      console.warn('[elrs]', err); // i18n-exempt
      return { ok: false, code: 'other', detail: err instanceof Error ? err.message : String(err) };
    }
  };

  /** One at a time, and with the port free. */
  const onDevice = <T>(port: string | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<ElrsResult<T>> => answer(async () => {
    if (running) throw new ElrsError('busy');
    const mine = new AbortController();
    running = mine;
    try {
      if (!port) return await work(mine.signal);
      const { withFeedPaused } = await import('../instrument-display/display-link.js');
      return (await withFeedPaused(port, async () => {
        const problem = await portProblem(port);
        if (problem) throw new ElrsError('portBusy', problem);
        return work(mine.signal);
      })).result;
    } finally { running = null; }
  });

  ipcMain.handle(IPC_CHANNELS.ELRS_CATALOG, (_e, refresh?: boolean) => answer(() => getCatalog(refresh)));
  ipcMain.handle(IPC_CHANNELS.ELRS_FETCH_FIRMWARE, (_e, version: string) => answer(async () => {
    await firmwarePackage(version, (percent) => { if (!running) progress({ stage: 'download', percent }); });
    return null;
  }));
  ipcMain.handle(IPC_CHANNELS.ELRS_FIND_WIFI, (_e, kind: ElrsKind) => findWifiDevice(kind));
  ipcMain.handle(IPC_CHANNELS.ELRS_READ_USB, (_e, way: 'usb' | 'etx' | 'fc', port: string, fcPort?: number) =>
    onDevice(port, async (signal) => {
      reading = running;
      try {
        if (way === 'fc') return await readThroughController(port, fcPort, progress, signal);
        return await readUsbDevice(way, port, (percent) => progress({ stage: 'read', percent }), signal);
      } finally { reading = null; }
    }));
  ipcMain.handle(IPC_CHANNELS.ELRS_FC_LEFT_OVER, async () => (await unrestored()) !== null);
  ipcMain.handle(IPC_CHANNELS.ELRS_FC_PUT_BACK, (_e, port: string) => onDevice(port, async () => { await restoreNow(port); return null; }));
  ipcMain.handle(IPC_CHANNELS.ELRS_UPDATE, (_e, job: ElrsJob) =>
    trackFlash(() => onDevice(job.way === 'wifi' ? undefined : job.port, (signal) => runJob(job, progress, signal))));
  ipcMain.handle(IPC_CHANNELS.ELRS_SAVE_FILE, (_e, job: ElrsJob, name: string) => onDevice(undefined, async () => {
    const { data, extension } = await buildFile(job, progress);
    const picked = await dialog.showSaveDialog(mainWindow, { defaultPath: path.join(app.getPath('downloads'), `${path.basename(name)}.${extension}`) });
    if (picked.canceled || !picked.filePath) return null;
    await writeFile(picked.filePath, data);
    progress({ stage: 'finish', percent: 100 });
    return { path: picked.filePath };
  }));
  ipcMain.handle(IPC_CHANNELS.ELRS_UPDATE_CANCEL, () => { reading?.abort(); });

  let radio: AbortController | null = null;
  const onRadio = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<EdgeTxResult<T>> => {
    if (radio) return { ok: false, code: 'other' };
    radio = new AbortController();
    try {
      return { ok: true, value: await work(radio.signal) };
    } catch (err) {
      if (err instanceof EdgeTxError) return { ok: false, code: err.code, detail: err.detail };
      console.warn('[edgetx]', err); // i18n-exempt
      return { ok: false, code: 'other', detail: err instanceof Error ? err.message : String(err) };
    } finally { radio = null; }
  };
  const radioProgress = (p: unknown) => send(IPC_CHANNELS.EDGETX_FW_PROGRESS, p);
  ipcMain.handle(IPC_CHANNELS.EDGETX_FW_CHECK, async (_e, version: string | null) => {
    try { return { ok: true, value: await checkEdgeTx(version) }; } catch (err) { return { ok: false, code: 'offline', detail: err instanceof Error ? err.message : undefined }; }
  });
  ipcMain.handle(IPC_CHANNELS.EDGETX_FW_PREPARE, (_e, volumePath: string) => onRadio(() => prepareEdgeTx(volumePath, radioProgress)));
  ipcMain.handle(IPC_CHANNELS.EDGETX_FW_WRITE, () => trackFlash(() => onRadio(async (signal) => { await writeEdgeTx(radioProgress, signal); return null; })));
  ipcMain.handle(IPC_CHANNELS.EDGETX_FW_SDCARD, (_e, volumePath: string) => trackFlash(() => onRadio(() => updateSdCard(volumePath, radioProgress))));
  ipcMain.handle(IPC_CHANNELS.EDGETX_FW_CANCEL, () => { radio?.abort(); });
}
