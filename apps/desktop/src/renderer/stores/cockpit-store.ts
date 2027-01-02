import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { PRESETS, type Cockpit } from '../components/cockpit/cockpit-model';

/** The board the cockpit was flashed to. */
export interface CockpitBoardLink { mac: string; chip: string; ver?: string; /** See CockpitHello. */ areas?: number; usbSerial?: string; /** While it is plugged into this computer. */ port?: string }

/** A picture of the real panel; `w`, `x`, `y` in millimetres from the panel's top left. */
export interface PanelPhoto { src: string; /** Height over width. */ ratio: number; w: number; x: number; y: number }

interface CockpitState {
  kit: Cockpit;
  /** The one display planned in the display setup, apart from the cockpit. */
  single: (Pick<Cockpit, 'screens' | 'source' | 'extras'> & { /** The ESP32 board it was planned for. */ board?: string }) | null;
  board: CockpitBoardLink | null;
  /** The settings the board has, to know when the cockpit on screen is newer. */
  sent: string;
  /** Where the board's data comes from, while the Cockpit page watches it. */
  data?: 'usb' | 'fc' | 'bridge' | 'net' | 'none' | 'silent';
  wifiSsid: string;
  /** Network of the bridge in the aircraft. */
  bridgeSsid: string;
  /** Physical pixels per millimetre of each monitor matched so far, by its size in points. */
  monitors: Record<string, number>;
  photo: PanelPhoto | null;
  setKit: (next: Cockpit | ((kit: Cockpit) => Cockpit)) => void;
  setSingle: (single: CockpitState['single']) => void;
  setBoard: (board: CockpitBoardLink | null) => void;
  setSent: (sent: string) => void;
  setWifiSsid: (ssid: string) => void;
  setBridgeSsid: (ssid: string) => void;
  setMonitor: (key: string, pxPerMm: number) => void;
  setPhoto: (photo: PanelPhoto | null) => void;
}

export const useCockpitStore = create<CockpitState>()(
  persist(
    (set) => ({
      kit: PRESETS[0]!.cockpit,
      single: null,
      board: null,
      sent: '',
      wifiSsid: '',
      bridgeSsid: '',
      monitors: {},
      photo: null,
      setKit: (next) => set((s) => ({ kit: typeof next === 'function' ? next(s.kit) : next })),
      setSingle: (single) => set({ single }),
      setBoard: (board) => set({ board }),
      setSent: (sent) => set({ sent }),
      setWifiSsid: (wifiSsid) => set({ wifiSsid }),
      setBridgeSsid: (bridgeSsid) => set({ bridgeSsid }),
      setMonitor: (key, pxPerMm) => set((s) => ({ monitors: { ...s.monitors, [key]: pxPerMm } })),
      setPhoto: (photo) => set({ photo }),
    }),
    {
      name: 'ardudeck-cockpit',
      version: 1,
      // Before version 1 every cabin kept the jet's HUD.
      migrate: (old, version) => { const was = old as { kit?: Cockpit }; return (version < 1 && was?.kit && was.kit.cabin !== 'fighter' ? { ...was, kit: { ...was.kit, hud: null } } : was) as never; },
      partialize: ({ kit, single, board, sent, wifiSsid, bridgeSsid, monitors, photo }) => ({ kit, single, board: board && { ...board, port: undefined }, sent, wifiSsid, bridgeSsid, monitors, photo }),
    },
  ),
);
