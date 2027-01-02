import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { FcOsdFrame, FcOsdLink, FcOsdStatus } from '../../shared/fc-osd-types';

interface FcOsdStore {
  kind: FcOsdLink['kind'];
  port: string;
  baud: number;
  host: string;
  tcpPort: number;
  /** Our own HUD makes room while the flight controller's OSD is there. */
  hideOwnHud: boolean;
  status: FcOsdStatus;
  patch: (next: Partial<Pick<FcOsdStore, 'kind' | 'port' | 'baud' | 'host' | 'tcpPort' | 'hideOwnHud'>>) => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export const useFcOsdStore = create<FcOsdStore>()(
  persist(
    (set, get) => ({
      kind: 'serial',
      port: '',
      baud: 115200,
      host: '127.0.0.1',
      tcpPort: 5762,
      hideOwnHud: true,
      status: { state: 'off' },
      patch: (next) => set(next),
      start: async () => {
        const s = get();
        set({ status: await window.electronAPI.fcOsdStart(s.kind === 'serial' ? { kind: 'serial', port: s.port, baud: s.baud } : { kind: 'tcp', host: s.host.trim(), tcpPort: s.tcpPort }) });
      },
      stop: async () => { await window.electronAPI.fcOsdStop(); },
    }),
    {
      name: 'ardudeck-fc-osd',
      storage: createJSONStorage(() => localStorage),
      partialize: ({ kind, port, baud, host, tcpPort, hideOwnHud }) => ({ kind, port, baud, host, tcpPort, hideOwnHud }),
    },
  ),
);

/** The newest picture, kept out of the store so 30 a second redraw a canvas and nothing else. */
let latest: FcOsdFrame | null = null;
const listeners = new Set<(f: FcOsdFrame) => void>();
export const latestFcOsdFrame = (): FcOsdFrame | null => latest;
export function onFcOsdFrame(listener: (f: FcOsdFrame) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

if (typeof window !== 'undefined' && window.electronAPI?.onFcOsdFrame) {
  window.electronAPI.onFcOsdFrame((f) => { latest = f; listeners.forEach((l) => l(f)); });
  window.electronAPI.onFcOsdStatus((status) => useFcOsdStore.setState({ status }));
  void window.electronAPI.fcOsdStatus().then((status) => useFcOsdStore.setState({ status })).catch(() => {});
  // The Vision stream runs in a window of its own.
  window.addEventListener('storage', (e) => { if (e.key === 'ardudeck-fc-osd') void useFcOsdStore.persist.rehydrate(); });
}
