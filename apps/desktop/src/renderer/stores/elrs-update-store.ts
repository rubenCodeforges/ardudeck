import { create } from 'zustand';
import type { ElrsCatalog, ElrsChanges, ElrsDevice, ElrsErrorCode, ElrsJob, ElrsKind, ElrsProgress, ElrsRegion, ElrsRxAsTx, ElrsTarget, ElrsWay } from '../../shared/elrs-types';
import { useConnectionStore } from './connection-store';
import { useFlashGuard, whileFlashing } from './flash-guard-store';
import { useTelemetryStore } from './telemetry-store';

export type ElrsGroup = 'rx' | 'module' | 'radio';
export type ElrsWayOrFile = ElrsWay | 'file';

export const WAYS: Record<ElrsGroup, ElrsWayOrFile[]> = {
  // Through the flight controller: only from source until it has updated a real receiver.
  rx: import.meta.env.DEV ? ['wifi', 'fc', 'usb', 'file'] : ['wifi', 'usb', 'file'],
  module: ['usb', 'wifi', 'file'],
  radio: ['etx', 'wifi', 'file'],
};
export const kindOf = (group: ElrsGroup): ElrsKind => (group === 'rx' ? 'rx' : 'tx');

/** What ELRS's own Configurator starts with. */
export const DEFAULTS = { wifiAfter: 60, serialBaud: 420000, lockOnFirst: true, telemetryMs: 240 };

const REGION_KEY = 'ardudeck.elrs.region';
const ADVANCED_KEY = 'ardudeck.elrs.advanced';
const FC_PORT_KEY = 'ardudeck.elrs.fcPort';
const savedRegion = (): ElrsRegion | null => {
  const v = localStorage.getItem(REGION_KEY);
  return v === 'LBT' || v === 'FCC' ? v : null;
};

export interface ElrsFailure { code: ElrsErrorCode; detail?: string }

interface State {
  group: ElrsGroup;
  way: ElrsWayOrFile;
  catalog: ElrsCatalog | null;
  catalogError: ElrsFailure | null;
  version: string | null;
  /** The firmware package of `version` on this computer. */
  firmwareHere: 'loading' | 'ready' | 'failed';
  device: ElrsDevice | null;
  /** Picked by hand where the device cannot say it. */
  targetId: string | null;
  port: string | null;
  /** The flight controller's serial port the receiver is on; null lets ArduDeck look for it. */
  fcPort: number | null;
  region: ElrsRegion | null;
  rxAsTx: ElrsRxAsTx | null;
  changes: ElrsChanges;
  settingsOpen: boolean;
  advancedOpen: boolean;
  busy: 'read' | 'update' | 'save' | 'putBack' | null;
  progress: ElrsProgress | null;
  failure: ElrsFailure | null;
  done: { version: string; again?: boolean; restarts?: 'self' | 'power' | 'none' | 'running'; path?: string } | null;
  misses: number;
  /** A flight controller still has settings of a broken-off update. */
  leftOver: boolean;

  loadCatalog: (refresh?: boolean) => Promise<void>;
  pickGroup: (group: ElrsGroup) => void;
  pickWay: (way: ElrsWayOrFile) => void;
  pickTarget: (id: string) => void;
  pickPort: (port: string) => void;
  pickFcPort: (fcPort: number | null) => void;
  pickVersion: (version: string) => void;
  pickRegion: (region: ElrsRegion) => void;
  pickRxAsTx: (mode: ElrsRxAsTx | null) => void;
  change: (changes: Partial<ElrsChanges>) => void;
  toggleSettings: () => void;
  toggleAdvanced: () => void;
  lookOnWifi: () => Promise<void>;
  readUsb: () => Promise<void>;
  checkLeftOver: () => Promise<void>;
  putBack: () => Promise<void>;
  update: () => Promise<void>;
  save: (name: string) => Promise<void>;
  again: () => void;
}

const freshDevice = { device: null, targetId: null, changes: {}, rxAsTx: null, failure: null, done: null, progress: null, misses: 0, settingsOpen: false };

export const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) >= 0;
export const targetOf = (s: Pick<State, 'catalog' | 'device' | 'targetId'>): ElrsTarget | null =>
  s.catalog?.targets.find((x) => x.id === (s.device?.targetId ?? s.targetId)) ?? null;

export type Missing = 'device' | 'model' | 'region' | 'domain' | 'phrase';
/** What is still needed before the button works. */
export function missing(s: State): Missing | null {
  if (s.way !== 'file' && !s.device) return 'device';
  const target = targetOf(s);
  if (!target) return 'model';
  if (target.has24 && !s.region) return 'region';
  if (target.has900 && s.changes.domain === undefined && typeof s.device?.options['domain'] !== 'number') return 'domain';
  if (!s.device && (target.kind === 'tx' || s.rxAsTx) && !s.changes.phrase) return 'phrase';
  return null;
}

function job(s: State): ElrsJob | null {
  const target = targetOf(s);
  if (!target || !s.version) return null;
  const changes: ElrsChanges = { ...(s.device ? {} : DEFAULTS), ...s.changes };
  // A new network never keeps the old one's password.
  if (changes.ssid && changes.ssid !== s.device?.options['wifi-ssid'] && changes.password === undefined) changes.password = '';
  if (changes.password !== undefined && changes.ssid === undefined) changes.ssid = String(s.device?.options['wifi-ssid'] ?? '');
  return { targetId: target.id, version: s.version, region: s.region ?? 'FCC', rxAsTx: s.rxAsTx, changes, device: s.device, way: s.way, port: s.device && s.way !== 'wifi' ? s.device.address : undefined };
}

const samePort = (a: string, b: string) => a.replace('/dev/cu.', '/dev/tty.') === b.replace('/dev/cu.', '/dev/tty.');
/** ArduDeck's own connection to this flight controller has to end first. */
async function freeController(port: string): Promise<void> {
  const { connectionState: c, disconnect } = useConnectionStore.getState();
  // A reconnect under way would take the port at the controller's next restart.
  if (c.isReconnecting || ((c.isConnected || c.isWaitingForHeartbeat) && c.portPath && samePort(c.portPath, port))) await disconnect();
}

const failed = (err: unknown): ElrsFailure => ({ code: 'other', detail: err instanceof Error ? err.message : String(err) });

export const useElrsUpdate = create<State>((set, get) => {
  const fetchFirmware = async (version: string) => {
    if (get().catalog?.downloaded.includes(version)) { set({ firmwareHere: 'ready' }); return; }
    set({ firmwareHere: 'loading', progress: null });
    const r = await window.electronAPI.elrsFetchFirmware(version);
    if (r.ok) set((s) => ({ catalog: s.catalog && { ...s.catalog, downloaded: [...s.catalog.downloaded, version] } }));
    if (get().version === version) set((s) => ({ firmwareHere: r.ok ? 'ready' : 'failed', progress: s.busy ? s.progress : null }));
  };
  // Nothing typed for another device, and no guessed region, may end up in this one.
  const found = (device: ElrsDevice) => {
    const target = get().catalog?.targets.find((x) => x.id === device.targetId);
    set({ ...freshDevice, device, region: device.region, rxAsTx: device.rxAsTx, settingsOpen: !target || (target.has24 && !device.region) });
  };

  return {
    group: 'rx', way: 'wifi', catalog: null, catalogError: null, version: null, firmwareHere: 'loading', port: null, fcPort: Number(localStorage.getItem(FC_PORT_KEY)) || null,
    region: savedRegion(), advancedOpen: localStorage.getItem(ADVANCED_KEY) === '1', busy: null, leftOver: false, ...freshDevice,

    loadCatalog: async (refresh) => {
      if (get().busy) return;
      const r = await window.electronAPI.elrsCatalog(refresh);
      if (!r.ok) { set({ catalogError: { code: r.code, detail: r.detail } }); return; }
      // Whoever had the newest one selected gets the newer one; a version picked by hand stays.
      const { version: picked, catalog: old } = get();
      const version = picked && picked !== old?.stable[0] ? picked : r.value.stable[0] ?? null;
      set({ catalog: r.value, catalogError: null, version });
      if (version) await fetchFirmware(version);
    },
    pickGroup: (group) => { if (!get().busy) set({ group, way: WAYS[group][0]!, port: null, ...freshDevice, region: savedRegion() }); },
    pickWay: (way) => {
      const s = get();
      if (s.busy || way === s.way) return;
      set({ way, port: null, ...freshDevice, region: savedRegion() });
    },
    pickTarget: (targetId) => set({ targetId, failure: null, done: null }),
    pickPort: (port) => set({ port, device: null, failure: null, done: null }),
    pickFcPort: (fcPort) => { if (fcPort) localStorage.setItem(FC_PORT_KEY, String(fcPort)); else localStorage.removeItem(FC_PORT_KEY); set({ fcPort }); },
    pickVersion: (version) => { set({ version, failure: null, done: null }); void fetchFirmware(version); },
    pickRegion: (region) => { localStorage.setItem(REGION_KEY, region); set({ region, failure: null, done: null }); },
    pickRxAsTx: (rxAsTx) => set({ rxAsTx, failure: null, done: null }),
    change: (changes) => set((s) => ({ changes: { ...s.changes, ...changes }, failure: null, done: null })),
    toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
    toggleAdvanced: () => set((s) => { localStorage.setItem(ADVANCED_KEY, s.advancedOpen ? '0' : '1'); return { advancedOpen: !s.advancedOpen }; }),

    lookOnWifi: async () => {
      const { group, way, busy, done } = get();
      if (way !== 'wifi' || busy || done) return;
      const device = await window.electronAPI.elrsFindWifi(kindOf(group));
      const now = get();
      if (now.group !== group || now.way !== 'wifi' || now.busy || now.done) return;
      if (device) {
        const same = now.device && now.device.product === device.product && now.device.version === device.version && now.device.options['flash-discriminator'] === device.options['flash-discriminator'];
        if (same) set({ misses: 0 }); else found(device);
      } else if (now.device) {
        // One missed answer is normal on a weak link.
        if (now.misses >= 2) set({ ...freshDevice }); else set({ misses: now.misses + 1 });
      }
    },
    checkLeftOver: async () => { set({ leftOver: await window.electronAPI.elrsFcLeftOver().catch(() => false) }); },
    putBack: async () => {
      const { port, busy } = get();
      if (busy || !port) return;
      set({ busy: 'putBack', failure: null });
      try {
        await freeController(port);
        const r = await window.electronAPI.elrsFcPutBack(port);
        set({ busy: null, failure: r.ok ? null : r });
      } catch (err) { set({ busy: null, failure: failed(err) }); }
      await get().checkLeftOver();
    },
    readUsb: async () => {
      const { way, port, busy, fcPort } = get();
      if (busy || !port || (way !== 'usb' && way !== 'etx' && way !== 'fc')) return;
      if (way === 'fc' && useConnectionStore.getState().connectionState.isConnected && useTelemetryStore.getState().flight.armed) { set({ failure: { code: 'fcArmed' } }); return; }
      set({ ...freshDevice, busy: 'read', progress: { stage: 'read', percent: 0 } });
      try {
        if (way === 'fc') await freeController(port);
        const r = await window.electronAPI.elrsReadUsb(way, port, fcPort ?? undefined);
        set({ busy: null, progress: null });
        if (r.ok) found(r.value); else if (r.code !== 'cancelled') set({ failure: r });
        const at = r.ok ? r.value.fcPort : r.code === 'rxMavlink' ? Number(r.detail) : undefined;
        if (at) get().pickFcPort(at);
      } catch (err) { set({ busy: null, progress: null, failure: failed(err) }); }
      if (way === 'fc') await get().checkLeftOver();
    },
    update: async () => {
      const s = get();
      const j = job(s);
      if (s.busy || !j || missing(s)) return;
      set({ busy: 'update', failure: null, done: null, progress: { stage: 'download', percent: 0 } });
      try {
        if (s.way === 'fc' && s.port) await freeController(s.port);
        const r = await whileFlashing(() => window.electronAPI.elrsUpdate(j));
        if (r.ok) set({ busy: null, done: { version: j.version, again: s.device?.version === j.version, restarts: r.value.restarts }, device: null, changes: {}, settingsOpen: false });
        else set({ busy: null, progress: null, failure: r.code === 'cancelled' ? null : r });
      } catch (err) { set({ busy: null, progress: null, failure: failed(err) }); }
      if (s.way === 'fc') await get().checkLeftOver();
    },
    save: async (name) => {
      const s = get();
      const j = job(s);
      if (s.busy || !j || missing(s)) return;
      set({ busy: 'save', failure: null, done: null, progress: { stage: 'download', percent: 0 } });
      try {
        const r = await window.electronAPI.elrsSaveFile({ ...j, way: 'file', device: null }, name);
        if (!r.ok) set({ busy: null, progress: null, failure: r });
        else if (!r.value) set({ busy: null, progress: null });
        else set({ busy: null, done: { version: j.version, path: r.value.path } });
      } catch (err) { set({ busy: null, progress: null, failure: failed(err) }); }
    },
    again: () => set({ ...freshDevice }),
  };
});

let listening = false;
/** Progress arrives also while another page is open. */
export function listenToElrs(): void {
  if (listening) return;
  listening = true;
  window.electronAPI.onElrsUpdateProgress((progress) => {
    useFlashGuard.getState().sign();
    const s = useElrsUpdate.getState();
    if (s.busy || s.firmwareHere === 'loading') useElrsUpdate.setState({ progress });
  });
}
