import type { BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';

/** Flashes running now, of any kind. Closing ArduDeck would leave the board half written. */
let running = 0;
let quitAnyway = false;

export async function trackFlash<T>(work: () => Promise<T>): Promise<T> {
  running++;
  try {
    return await work();
  } finally {
    running--;
  }
}

export function flashRunning(): boolean {
  return running > 0;
}

/** The warning in the window offers this once a flash has shown no progress for a while. */
export function allowQuitDuringFlash(): void {
  quitAnyway = true;
}

/** True when closing has to wait for a flash; the window then says why. */
export function holdCloseForFlash(win: BrowserWindow | null): boolean {
  if (running === 0 || quitAnyway || !win || win.isDestroyed() || win.webContents.isDestroyed()) return false;
  win.show();
  win.webContents.send(IPC_CHANNELS.FLASH_CLOSE_HELD);
  return true;
}
