import type { DoomFrame, DoomGameData, DoomPrepareProgress, DoomPrepareResult } from '../../../../shared/doom-types';
import type { FlashResult } from '../../../../shared/firmware-types';

interface DoomApi {
  doomFirmwareAvailable(): Promise<boolean>;
  doomGameData(): Promise<DoomGameData | null>;
  doomPrepare(source: 'file' | 'shareware'): Promise<DoomPrepareResult>;
  onDoomProgress(cb: (p: DoomPrepareProgress) => void): () => void;
  doomFlash(port: string, part: 'firmware' | 'data', chip?: string): Promise<FlashResult>;
  doomWad(): Promise<Uint8Array | null>;
  doomOpen(port: string): Promise<boolean>;
  doomSend(body: string): Promise<boolean>;
  doomClose(): Promise<void>;
  onDoomFrame(cb: (f: DoomFrame) => void): () => void;
}

/** The Doom bridge, or null while the running app predates it (main and preload load at app start). */
export function doomApi(): DoomApi | null {
  const api = window.electronAPI as unknown as Partial<DoomApi> | undefined;
  return api && typeof api.doomPrepare === 'function' ? (api as DoomApi) : null;
}

let playing = false;

/** Set while the Doom dialog owns the serial link, so the USB watcher leaves it alone. */
export function setDoomPlaying(on: boolean): void {
  playing = on;
}

/** True when the board on this port answers the Doom ping. Null when it cannot be asked. */
export async function doomHello(port: string, timeoutMs = 5000): Promise<boolean | null> {
  const api = doomApi();
  if (!api || playing) return null;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      off();
      void api.doomClose();
      resolve(v);
    };
    const off = api.onDoomFrame((f) => { if (f.type === 'HELLO' && f.fields[0] === 'doom-esp32') finish(true); });
    const timer = setTimeout(() => finish(false), timeoutMs);
    void api.doomOpen(port).then((ok) => { if (!ok) finish(false); });
  });
}
