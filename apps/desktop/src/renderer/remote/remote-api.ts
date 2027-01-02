/**
 * Read-only `window.electronAPI` shim backed by the Remote Deck WebSocket.
 *
 * Wire contract (matches src/main/remote-deck/remote-deck-server.ts):
 *   WS URL:       ws(s)://<host>/ws
 *   Opening:      { t: "nonce", n } from each side, then every message is sealed (deck-secure.ts)
 *   Client hello: { t: "hello", view: "<views>" }, the first sealed message
 *   Server push:  { t: "ev", ch: "<IPC channel>", a: [...args] }
 *   Heartbeat:    { t: "hb", ts: <epochMs> } (every 500 ms)
 *   Client call:  { t: "call", id: <n>, m: "<getter>" }
 *   Server reply: { t: "res", id: <n>, v: <value> }
 *   Close 4001:   Disconnected intentionally by host (do not auto-reconnect)
 *
 * Every mutating / flight-command method on `window.electronAPI` resolves as a
 * harmless no-op so a remote browser can never arm, switch modes, or command
 * the vehicle even if a mounted instrument renders control buttons.
 */

import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import { IDLE_STREAM } from '../../shared/camera-types.js';
import { setRemoteTileFetcher } from '../utils/tile-cache-url';
import { createTileFetcher, DeckChannel, toBase64Url } from './deck-secure';
import { installRemoteLeafletTiles } from './remote-leaflet-tiles';

export type RemoteLinkStatus = 'connecting' | 'connected' | 'reconnecting' | 'kicked' | 'auth-error';

export interface RemoteLinkState {
  status: RemoteLinkStatus;
  /** Epoch ms of the last heartbeat, event, or RPC response received from the host. */
  lastMessageAt: number;
  /** True when >STALE_MS has elapsed since lastMessageAt (or while reconnecting/kicked). */
  stale: boolean;
  /** Milliseconds since lastMessageAt (0 while waiting for first connect). */
  staleMs: number;
  /** Incremented each time a WebSocket opens (triggers store re-hydration). */
  connectCount: number;
}

export const STALE_THRESHOLD_MS = 1000;
const STALE_POLL_MS = 250;
const CALL_TIMEOUT_MS = 5000;
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 5000;
const WS_CLOSE_KICKED = 4001;

/** Maps every `electronAPI.on*` subscription used by instruments to its IPC channel name. */
const EVENT_METHOD_CHANNELS: Record<string, string> = {
  onConnectionState: IPC_CHANNELS.CONNECTION_STATE,
  onTelemetryBatch: IPC_CHANNELS.TELEMETRY_BATCH,
  onTelemetryUpdate: IPC_CHANNELS.TELEMETRY_UPDATE,
  onMspConnectionState: IPC_CHANNELS.MSP_CONNECTION_STATE,
  onMspTelemetryUpdate: IPC_CHANNELS.MSP_TELEMETRY_UPDATE,
  onStatusText: IPC_CHANNELS.MAVLINK_STATUSTEXT,
  onVehicleDiscovered: IPC_CHANNELS.COMMS_VEHICLE_DISCOVERED,
  onVehicleLost: IPC_CHANNELS.COMMS_VEHICLE_LOST,
  onActiveVehicleChanged: IPC_CHANNELS.COMMS_ACTIVE_CHANGED,
  onOrchestrationStatus: IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS,
  onMissionComplete: IPC_CHANNELS.MISSION_COMPLETE,
  onMissionCurrent: IPC_CHANNELS.MISSION_CURRENT,
  onMissionMirror: IPC_CHANNELS.MISSION_MIRROR,
  onMapOverlaysMirror: IPC_CHANNELS.MAP_OVERLAYS_MIRROR,
  onViewSettingsMirror: IPC_CHANNELS.VIEW_SETTINGS_MIRROR,
  onRemoteDeckLayout: IPC_CHANNELS.REMOTE_DECK_LAYOUT,
  onFenceComplete: IPC_CHANNELS.FENCE_COMPLETE,
  onFormationsChanged: IPC_CHANNELS.COMMS_FORMATIONS_CHANGED,
  onTerrainStatus: IPC_CHANNELS.MAVLINK_TERRAIN_STATUS,
  onTerrainUplinkStatus: IPC_CHANNELS.TERRAIN_UPLINK_STATUS,
  onCameraGimbalAttitude: IPC_CHANNELS.CAMERA_GIMBAL_ATTITUDE,
  onCameraGimbalInfo: IPC_CHANNELS.CAMERA_GIMBAL_INFO,
  onCameraVideoStreamInfo: IPC_CHANNELS.CAMERA_VIDEO_STREAM_INFO,
  onMissionVehicleProgress: IPC_CHANNELS.MISSION_VEHICLE_PROGRESS,
  onMissionReached: IPC_CHANNELS.MISSION_REACHED,
  onNtripStatus: IPC_CHANNELS.NTRIP_STATUS,
  onTrafficUpdate: IPC_CHANNELS.TRAFFIC_UPDATE,
  onHazardsChanged: IPC_CHANNELS.HAZARDS_CHANGED,
  onTileSourcesChanged: IPC_CHANNELS.TILE_SOURCES_CHANGED,
  onSceneMeshesChanged: IPC_CHANNELS.SCENE_MESHES_CHANGED,
  onVehicleProfile: IPC_CHANNELS.COMMS_VEHICLE_PROFILE,
  onInspectorBroadcast: IPC_CHANNELS.INSPECTOR_BROADCAST,
};

type EventListener = (...args: unknown[]) => void;

interface PendingCall {
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WsLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  binaryType?: string;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

const WS_OPEN = 1;

export interface RemoteClientOptions {
  wsUrl: string;
  token: string;
  view?: string;
  theme?: 'dark' | 'light' | null;
  lang?: string | null;
  createWebSocket?: (url: string) => WsLike;
}

export interface RemoteDeckClient {
  /** Read-only `window.electronAPI` proxy. */
  api: Record<string, unknown>;
  /** Subscribe to link / staleness updates. Fires immediately with current state. */
  subscribeLink(listener: (state: RemoteLinkState) => void): () => void;
  /** Read current link state synchronously. */
  getLinkState(): RemoteLinkState;
  /** Explicitly invoke one of the server's read-only getters. */
  call<T = unknown>(method: string): Promise<T | null>;
  /** Trigger an immediate manual reconnect (e.g. after being disconnected by host). */
  reconnect(): void;
  /** Pause and close the socket cleanly (e.g. on pagehide / BFCache) without reconnecting. */
  pause(): void;
  /** Cleanly close socket and timers. */
  dispose(): void;
}

/** The link's secret sits behind the #, which browsers keep to themselves. */
export function remoteSecret(loc: Pick<Location, 'hash'>): string {
  return new URLSearchParams(loc.hash.replace(/^#/, '')).get('k') ?? '';
}

export function buildRemoteWsUrl(loc: Pick<Location, 'protocol' | 'host' | 'search' | 'hash'>): {
  wsUrl: string;
  token: string;
  view: string;
} {
  const params = new URLSearchParams(loc.search);
  const token = remoteSecret(loc);
  const view = (params.get('view') ?? params.get('componentId') ?? '').trim();
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${loc.host}/ws${params.get('preview') === '1' ? '?preview=1' : ''}`;
  return { wsUrl, token, view };
}

export function createRemoteDeckClient(options: RemoteClientOptions): RemoteDeckClient {
  const listeners = new Map<string, Set<EventListener>>();
  const linkListeners = new Set<(state: RemoteLinkState) => void>();
  const pendingCalls = new Map<number, PendingCall>();
  const queuedCalls: Array<{ id: number; m: string }> = [];

  let nextCallId = 1;
  let ws: WsLike | null = null;
  let channel: DeckChannel | null = null;
  let disposed = false;
  let paused = false;
  let backoffMs = RECONNECT_MIN_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  let linkState: RemoteLinkState = {
    status: options.token ? 'connecting' : 'auth-error',
    lastMessageAt: 0,
    stale: false,
    staleMs: 0,
    connectCount: 0,
  };

  function emitLink(): void {
    const snapshot = { ...linkState };
    for (const fn of linkListeners) {
      try {
        fn(snapshot);
      } catch {
        // Ignore subscriber errors.
      }
    }
  }

  function updateStale(): void {
    if (linkState.status === 'auth-error' || linkState.status === 'kicked') return;
    const now = Date.now();
    if (linkState.lastMessageAt > 0) {
      const staleMs = Math.max(0, now - linkState.lastMessageAt);
      const stale = linkState.status !== 'connected' || staleMs > STALE_THRESHOLD_MS;
      if (stale !== linkState.stale || (stale && Math.abs(staleMs - linkState.staleMs) >= 200)) {
        linkState = { ...linkState, stale, staleMs };
        emitLink();
      }
    } else if (linkState.status === 'reconnecting' && !linkState.stale) {
      linkState = { ...linkState, stale: true };
      emitLink();
    }
  }

  const staleTimer = setInterval(updateStale, STALE_POLL_MS);

  function dispatchEvent(channel: string, args: unknown[]): void {
    const set = listeners.get(channel);
    if (!set || set.size === 0) return;
    for (const fn of set) {
      try {
        fn(...args);
      } catch {
        // Isolate misbehaving panel subscribers.
      }
    }
  }

  function subscribeChannel(channel: string, cb: EventListener): () => void {
    let set = listeners.get(channel);
    if (!set) {
      set = new Set();
      listeners.set(channel, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
      if (set && set.size === 0) listeners.delete(channel);
    };
  }

  function flushQueuedCalls(): void {
    if (!ws || ws.readyState !== WS_OPEN || !channel) return;
    while (queuedCalls.length > 0) {
      const item = queuedCalls.shift()!;
      if (!pendingCalls.has(item.id)) continue;
      try {
        ws.send(channel.seal(JSON.stringify({ t: 'call', id: item.id, m: item.m })));
      } catch {
        // Socket failed mid-flush; pending call will time out cleanly.
      }
    }
  }

  function call<T = unknown>(method: string): Promise<T | null> {
    if (disposed || !options.token) return Promise.resolve(null);
    return new Promise<T | null>((resolve) => {
      const id = nextCallId++;
      const timer = setTimeout(() => {
        pendingCalls.delete(id);
        resolve(null);
      }, CALL_TIMEOUT_MS);
      pendingCalls.set(id, {
        resolve: (v) => resolve((v ?? null) as T | null),
        timer,
      });
      if (ws && ws.readyState === WS_OPEN && channel) {
        try {
          ws.send(channel.seal(JSON.stringify({ t: 'call', id, m: method })));
        } catch {
          clearTimeout(timer);
          pendingCalls.delete(id);
          resolve(null);
        }
      } else {
        queuedCalls.push({ id, m: method });
      }
    });
  }

  function scheduleReconnect(): void {
    if (disposed || paused || reconnectTimer !== null || !options.token) return;
    const delay = backoffMs;
    backoffMs = Math.min(RECONNECT_MAX_MS, backoffMs * 2);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect(): void {
    if (disposed || !options.token) return;
    const factory = options.createWebSocket ?? ((url: string) => new WebSocket(url) as unknown as WsLike);
    let socket: WsLike;
    try {
      socket = factory(options.wsUrl);
    } catch {
      linkState = { ...linkState, status: 'reconnecting', stale: true };
      emitLink();
      scheduleReconnect();
      return;
    }
    ws = socket;
    channel = null;
    socket.binaryType = 'arraybuffer';
    let proven = false;

    // The first message that opens proves the other side is our ArduDeck.
    const onProven = () => {
      proven = true;
      backoffMs = RECONNECT_MIN_MS;
      const now = Date.now();
      linkState = {
        status: 'connected',
        lastMessageAt: now,
        stale: false,
        staleMs: 0,
        connectCount: linkState.connectCount + 1,
      };
      emitLink();
      flushQueuedCalls();
    };

    socket.onmessage = (ev) => {
      if (disposed || ws !== socket) return;
      if (!channel) {
        try {
          const first = JSON.parse(String(ev.data)) as { t?: string; n?: string };
          if (first.t !== 'nonce' || typeof first.n !== 'string') return;
          const next = new DeckChannel(options.token, first.n);
          socket.send(JSON.stringify({ t: 'nonce', n: toBase64Url(next.nonce) }));
          socket.send(next.seal(JSON.stringify({ t: 'hello', view: options.view ?? '' })));
          channel = next;
        } catch {
          socket.close();
        }
        return;
      }
      let text: string;
      try {
        text = channel.open(new Uint8Array(ev.data as ArrayBuffer));
      } catch {
        socket.close();
        return;
      }
      if (!proven) onProven();
      let msg: { t?: string; ch?: string; a?: unknown[]; id?: number; v?: unknown; ts?: number };
      try {
        msg = JSON.parse(text) as typeof msg;
      } catch {
        return;
      }
      const now = Date.now();
      const wasStale = linkState.stale;
      linkState = { ...linkState, lastMessageAt: now, stale: false, staleMs: 0 };
      if (wasStale) emitLink();

      if (msg.t === 'ev' && typeof msg.ch === 'string') {
        dispatchEvent(msg.ch, Array.isArray(msg.a) ? msg.a : []);
      } else if (msg.t === 'res' && typeof msg.id === 'number') {
        const pending = pendingCalls.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          pendingCalls.delete(msg.id);
          pending.resolve(msg.v);
        }
      }
    };

    socket.onerror = () => {
      // Close handler manages reconnect and status transitions.
    };

    socket.onclose = (ev) => {
      // A socket replaced by reconnect() must not start another connection of its own.
      if (ws !== socket) return;
      ws = null;
      channel = null;
      if (disposed || paused) return;
      // Reject in-flight calls with null so callers don't hang during drops.
      for (const [id, pending] of pendingCalls) {
        if (!queuedCalls.some((q) => q.id === id)) {
          clearTimeout(pending.timer);
          pendingCalls.delete(id);
          pending.resolve(null);
        }
      }
      const now = Date.now();
      const staleMs = linkState.lastMessageAt > 0 ? Math.max(0, now - linkState.lastMessageAt) : 0;
      if (ev?.code === WS_CLOSE_KICKED) {
        linkState = { ...linkState, status: 'kicked', stale: true, staleMs };
        emitLink();
        return;
      }
      linkState = { ...linkState, status: 'reconnecting', stale: true, staleMs };
      emitLink();
      scheduleReconnect();
    };
  }

  const fetchTile = createTileFetcher(options.token);

  // Build explicit read-only methods on the API object.
  const baseApi: Record<string, unknown> = {
    isDev: false,
    isRemoteDeck: true,

    getConnectionState: () => call('getConnectionState'),
    listVehicles: () => call('listVehicles').then((v) => (Array.isArray(v) ? v : [])),
    requestMissionMirror: () => call('requestMissionMirror'),
    requestMapOverlaysMirror: () => call('requestMapOverlaysMirror'),
    requestViewSettingsMirror: () => call('requestViewSettingsMirror'),
    requestRemoteDeckLayout: () => call('requestRemoteDeckLayout'),
    getDisplaySettings: () => call('getDisplaySettings'),

    // Hydrate display-only settings (units, visibility, experience level + URL theme)
    // without exposing sensitive desktop settings (connection memory, profiles, stats).
    getSettings: async () => {
      const display = (await call<Record<string, unknown>>('getDisplaySettings')) ?? {};
      const out: Record<string, unknown> = {};
      if (display.unitPreferences) out.unitPreferences = display.unitPreferences;
      if (display.experienceLevel !== undefined) out.experienceLevel = display.experienceLevel;
      if (display.uiVisibility) out.uiVisibility = display.uiVisibility;
      if (options.theme === 'light' || options.theme === 'dark') out.theme = options.theme;
      return out;
    },

    getLanguage: () =>
      Promise.resolve({
        language:
          options.lang ||
          (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en'),
      }),

    // Safe read-only defaults for panels that probe optional desktop subsystems on mount.
    getSelfAlwaysOnTop: () => Promise.resolve(false),
    getFormations: () => Promise.resolve({}),
    listTransports: () => Promise.resolve([]),
    listTileSources: () => Promise.resolve([]),
    listSceneMeshes: () => Promise.resolve([]),
    listBasemaps: () => Promise.resolve([]),
    getHazards: () => Promise.resolve([]),
    listDetachedWindows: () => Promise.resolve([]),
    getOsIntegration: () => Promise.resolve({ available: false }),
    getTileCacheSettings: () => Promise.resolve({ enabled: true }),
    tileCacheGetSettings: () => Promise.resolve({ enabled: true, maxSizeMb: 500 }),
    tileCacheGetRegions: () => Promise.resolve([]),
    tileCacheGetStats: () => Promise.resolve({ totalTiles: 0, totalSizeBytes: 0, layers: {} }),
    cameraMediaList: () => Promise.resolve([]),
    cameraEngineStatus: () => Promise.resolve({ installed: false, running: false }),
    visionStreamGet: () => Promise.resolve(IDLE_STREAM),
    canvasStreamStatus: () => Promise.resolve(IDLE_STREAM),
    buildingsGetTile: () => Promise.resolve(null),
    ntripGetStatus: () => Promise.resolve({ state: 'disconnected', bytesReceived: 0, messageCount: 0, error: null }),
    trafficGetConfig: () => Promise.resolve({ enabled: false, sources: [] }),
    wfbngLocalIps: () => Promise.resolve([]),
    tileCacheGetTile: async (url: string): Promise<ArrayBuffer | null> => {
      if (!options.token || !url.startsWith('tile-cache://')) return null;
      return fetchTile(url.slice('tile-cache://'.length));
    },
    userModels: {
      list: () => Promise.resolve([]),
      onChanged: () => () => {},
    },
  };

  for (const [methodName, channel] of Object.entries(EVENT_METHOD_CHANNELS)) {
    baseApi[methodName] = (cb: EventListener) => subscribeChannel(channel, cb);
  }

  // Proxy catches any remaining `on*` listeners (returning an inert unsubscribe),
  // list-style getters (returning `[]`), and turns every other method into a read-only async no-op.
  const api = new Proxy(baseApi, {
    get(target, prop, receiver) {
      if (typeof prop !== 'string') return Reflect.get(target, prop, receiver);
      if (prop in target) return target[prop];
      if (prop.startsWith('on') && prop.length > 2 && prop[2] === prop[2]!.toUpperCase()) {
        return () => () => {};
      }
      if (
        (prop.startsWith('list') && prop.length > 4 && prop[4] === prop[4]!.toUpperCase()) ||
        prop.endsWith('List') ||
        prop.endsWith('Items') ||
        prop.endsWith('Ips') ||
        prop.endsWith('Regions') ||
        prop.endsWith('Zones') ||
        prop.endsWith('Sources')
      ) {
        return () => Promise.resolve([]);
      }
      return () => Promise.resolve(undefined);
    },
  });

  if (options.token) connect();

  return {
    api,
    subscribeLink(listener) {
      linkListeners.add(listener);
      listener({ ...linkState });
      return () => {
        linkListeners.delete(listener);
      };
    },
    getLinkState: () => ({ ...linkState }),
    call,
    reconnect() {
      if (disposed || !options.token) return;
      paused = false;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      backoffMs = RECONNECT_MIN_MS;
      ws?.close();
      ws = null;
      linkState = { ...linkState, status: 'connecting' };
      emitLink();
      connect();
    },
    pause() {
      if (disposed) return;
      paused = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      ws?.close(1000, 'pagehide');
      ws = null;
    },
    dispose() {
      disposed = true;
      clearInterval(staleTimer);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      for (const [, pending] of pendingCalls) {
        clearTimeout(pending.timer);
        pending.resolve(null);
      }
      pendingCalls.clear();
      queuedCalls.length = 0;
      ws?.close();
      ws = null;
      listeners.clear();
      linkListeners.clear();
    },
  };
}

let activeClient: RemoteDeckClient | null = null;

/** Install the WebSocket-backed `window.electronAPI` shim once at remote boot. */
export function installRemoteElectronAPI(): RemoteDeckClient {
  if (activeClient) return activeClient;
  const { wsUrl, token, view } = buildRemoteWsUrl(window.location);
  const params = new URLSearchParams(window.location.search);
  const themeParam = params.get('theme');
  const theme = themeParam === 'light' || themeParam === 'dark' ? themeParam : null;
  const lang = params.get('lang');
  const client = createRemoteDeckClient({ wsUrl, token, view, theme, lang });
  setRemoteTileFetcher(createTileFetcher(token));
  installRemoteLeafletTiles();
  const win = window as unknown as {
    electronAPI?: Record<string, unknown>;
    __ardudeckRemoteApi?: Record<string, unknown>;
  };
  win.__ardudeckRemoteApi = client.api;
  if (!win.electronAPI) win.electronAPI = client.api;

  // Release the WS slot immediately on tab close, refresh, or BFCache freeze (Safari/Chrome)
  // so repeated reloads never leave ghost clients on the host.
  let hidden = false;
  window.addEventListener('pagehide', () => {
    hidden = true;
    client.pause?.();
  });
  window.addEventListener('pageshow', (ev) => {
    if (hidden || ev.persisted) {
      hidden = false;
      client.reconnect();
    }
  });

  activeClient = client;
  return client;
}

export function getRemoteDeckClient(): RemoteDeckClient | null {
  return activeClient;
}
