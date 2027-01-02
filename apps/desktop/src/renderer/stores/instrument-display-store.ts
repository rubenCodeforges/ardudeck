import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DisplayConfig, DisplayInputId, DisplayPageId, DisplayWifiState } from '../../shared/instrument-display-types';

export interface InstrumentDisplay {
  /** MAC from esptool or the firmware HELLO. */
  id: string;
  chip: string;
  fw?: string;
  /** Serial port while it is plugged into this computer. */
  port?: string;
  /** USB serial number, to know the board again on another port path. */
  usbSerial?: string;
  ip?: string;
  live?: DisplayInputId | 'none';
  /** It stopped answering while its port or address is still there. */
  silent?: boolean;
  /** It refused a change over Wi-Fi: this computer has to meet it over USB once. */
  needsUsb?: boolean;
  wifi?: DisplayWifiState;
  /** Pages its firmware can draw, from HELLO. */
  fwPages?: string[];
  /** Page on its screen now, as the board reports it. */
  page?: string;
  /** Page change modes its firmware knows, from HELLO. */
  fwPageModes?: string[];
  lastSeen: number;
  config: DisplayConfig;
  /** Set up without a board: saved here and sent when one is flashed or reached on Wi-Fi. */
  pending?: boolean;
}

/** What a real board brings when it takes over a display that waited for one. */
export type DisplayClaim = Pick<InstrumentDisplay, 'id' | 'chip'> & Partial<Pick<InstrumentDisplay, 'port' | 'usbSerial' | 'ip' | 'fw' | 'live' | 'wifi' | 'fwPages' | 'fwPageModes'>>;

export type DisplayNotice =
  | { kind: 'found'; port: string; chip: string; mac: string; usbSerial?: string; at: number }
  | { kind: 'back'; displayId: string; at: number };

/** No port means a display planned without a board. */
export interface DisplaySetup {
  port?: string;
  chip?: string;
  mac?: string;
  usbSerial?: string;
  /** A waiting display to flash onto this board. */
  asId?: string;
  /** Where the saved display opens; left out, at the first step. */
  at?: 'wiring' | 'instruments' | 'flash';
}

interface InstrumentDisplayState {
  displays: InstrumentDisplay[];
  ignoredPorts: string[];
  wifiSsid: string;
  notice: DisplayNotice | null;
  setup: DisplaySetup | null;
  /** Wi-Fi passwords of waiting displays, in memory only. */
  pendingPass: Record<string, string>;

  upsertDisplay: (display: InstrumentDisplay) => void;
  patchDisplay: (id: string, patch: Partial<Omit<InstrumentDisplay, 'id' | 'config'>>) => void;
  patchConfig: (id: string, patch: Partial<DisplayConfig>) => void;
  removeDisplay: (id: string) => void;
  claimDisplay: (pendingId: string, claim: DisplayClaim) => void;
  setPendingPass: (id: string, pass: string) => void;
  showPage: (id: string, page: DisplayPageId, how: 'front' | 'add' | 'only') => void;
  ignorePort: (key: string) => void;
  setWifiSsid: (ssid: string) => void;
  setNotice: (notice: DisplayNotice | null) => void;
  openSetup: (setup: DisplaySetup) => void;
  closeSetup: () => void;
}

export const useInstrumentDisplayStore = create<InstrumentDisplayState>()(
  persist(
    (set) => ({
      displays: [],
      ignoredPorts: [],
      wifiSsid: '',
      notice: null,
      setup: null,
      pendingPass: {},

      upsertDisplay: (display) => set((s) => ({
        displays: s.displays.some((d) => d.id === display.id)
          ? s.displays.map((d) => (d.id === display.id ? display : d))
          : [...s.displays, display],
      })),
      patchDisplay: (id, patch) => set((s) => ({ displays: s.displays.map((d) => (d.id === id ? { ...d, ...patch } : d)) })),
      patchConfig: (id, patch) => set((s) => ({
        displays: s.displays.map((d) => (d.id === id ? { ...d, config: { ...d.config, ...patch } } : d)),
      })),
      removeDisplay: (id) => set((s) => ({ displays: s.displays.filter((d) => d.id !== id) })),
      claimDisplay: (pendingId, claim) => set((s) => {
        const waiting = s.displays.find((d) => d.id === pendingId);
        if (!waiting) return {};
        const { [pendingId]: _p, ...pendingPass } = s.pendingPass;
        const claimed: InstrumentDisplay = { ...waiting, ...claim, pending: undefined, lastSeen: Date.now() };
        return { pendingPass, displays: s.displays.filter((d) => d.id !== claim.id).map((d) => (d.id === pendingId ? claimed : d)) };
      }),
      setPendingPass: (id, pass) => set((s) => ({ pendingPass: { ...s.pendingPass, [id]: pass } })),
      showPage: (id, page, how) => set((s) => ({
        displays: s.displays.map((d) => {
          if (d.id !== id) return d;
          const rest = d.config.pages.filter((p) => p !== page);
          const pages = how === 'only' ? [page] : how === 'front' ? [page, ...rest] : [...rest, page];
          return { ...d, config: { ...d.config, pages } };
        }),
      })),
      ignorePort: (key) => set((s) => ({ ignoredPorts: s.ignoredPorts.includes(key) ? s.ignoredPorts : [...s.ignoredPorts, key], notice: null })),
      setWifiSsid: (wifiSsid) => set({ wifiSsid }),
      setNotice: (notice) => set({ notice }),
      openSetup: (setup) => set({ setup, notice: null }),
      closeSetup: () => set({ setup: null }),
    }),
    {
      name: 'ardudeck-instrument-displays',
      partialize: (s) => ({ displays: s.displays.map(({ page: _page, ...d }) => d), ignoredPorts: s.ignoredPorts, wifiSsid: s.wifiSsid }),
    },
  ),
);
