/**
 * Camera store — per-vehicle source config, OSD layer toggles, view mode, and
 * the live discovery/session state pushed from the main media engine + MAVLink.
 *
 * Persistence: source configs, OSD layers, view mode and grid density are
 * persisted to localStorage so a detached camera window (its own renderer, its
 * own store instance) restores the same setup. Runtime state (sessions,
 * discovery, engine status) is NOT persisted.
 *
 * Vehicle binding model:
 *  - Each source is owned by a `vehicleKey`.
 *  - `viewMode === 'follow'` shows the active vehicle's selected source, unless
 *    `lockedVehicleKey` is set (pin this window to one vehicle).
 *  - `viewMode === 'grid'` tiles every vehicle that has a selected source.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { SvtQuality } from '../components/camera/svt/svt-terrain';
import { DEFAULT_SVT_IMAGERY, validImagery, type SvtImagery } from '../components/camera/svt/svt-satellite';
import { DEFAULT_SVT_BUILDINGS, validBuildings, type SvtBuildings } from '../components/camera/svt/svt-building-sources';
import { DEFAULT_SVT_3D_TILES_MODE, valid3dTilesMode, type Svt3dTilesMode } from '../components/camera/svt/svt-3d-tiles-sources';
import {
  type CameraSourceConfig,
  type CameraStreamSession,
  type CameraViewMode,
  type CameraFeedLayout,
  type CameraRenderMode,
  type OsdLayers,
  type VideoStreamInfoIpc,
  type GimbalAttitudeIpc,
  type GimbalInfoIpc,
  type GimbalConfig,
  type MediaEngineStatus,
  DEFAULT_OSD_LAYERS,
  DEFAULT_GIMBAL_CONFIG,
} from '../../shared/camera-types';

interface CameraState {
  /** All configured sources, keyed by source id. */
  sources: Record<string, CameraSourceConfig>;
  /** The chosen source id per vehicle. */
  selectedByVehicle: Record<string, string>;
  /** The second feed shown beside or inside the first, per vehicle. */
  secondaryByVehicle: Record<string, string>;
  /** How a vehicle with two or more feeds is shown in follow mode. */
  feedLayout: CameraFeedLayout;

  viewMode: CameraViewMode;
  /** Live link numbers over the feed (bitrate, fps, loss). */
  showStats: boolean;
  setShowStats: (showStats: boolean) => void;
  /** Live camera feed vs. synthetic-vision world. */
  renderMode: CameraRenderMode;
  /** Auto-show synthetic vision when a live feed fails / has no feed configured. */
  syntheticFallback: boolean;
  /** Drape satellite imagery over the synthetic-vision terrain. */
  svtSatellite: boolean;
  /** Which map satellite layer textures the terrain */
  svtImagery: SvtImagery;
  /** Where synthetic-vision buildings come from, or off. */
  svtBuildings: SvtBuildings;
  /** Roofs show the satellite imagery under them. */
  svtRoofImagery: boolean;
  /** Walls get a window pattern per floor. */
  svtFacades: boolean;
  /** Synthetic-vision terrain detail (never the near-field imagery). */
  svtQuality: SvtQuality;
  /** World-scale 3D Tiles overlay in Synthetic Vision (off by default). */
  svt3dTilesMode: Svt3dTilesMode;
  /** Custom OGC 3D Tiles root tileset.json URL (for agency/city models). */
  svtCustomTilesUrl: string;
  /** Optional credit/attribution line shown when Custom 3D Tiles are active. */
  svtCustomTilesAttribution: string;
  /** Optional vertical fine-tune offset in metres for 3D Tiles alignment (-200..200). */
  svt3dTilesHeightOffsetM: number;
  /** Pin this window to one vehicle, ignoring the active selection. Null = follow. */
  lockedVehicleKey: string | null;
  osd: OsdLayers;
  gridCols: number;
  /** Per-vehicle gimbal setup chosen by the operator. */
  gimbalByVehicle: Record<string, GimbalConfig>;

  // Runtime (not persisted)
  sessions: Record<string, CameraStreamSession>;
  videoStreams: Record<string, VideoStreamInfoIpc>;
  gimbalAttitude: Record<string, GimbalAttitudeIpc>;
  gimbalInfo: Record<string, GimbalInfoIpc>;
  engineStatus: MediaEngineStatus | null;
  /** Bumped by the Reconnect button; the player restarts that feed when its count changes. */
  reconnectRequests: Record<string, number>;

  // Config actions
  /** Rebind persisted per-vehicle config from stale vehicle keys (transport id rotates on reconnect) to live ones by sysid suffix. */
  adoptLiveVehicles: (liveKeys: string[]) => void;
  addSource: (source: CameraSourceConfig) => void;
  updateSource: (id: string, patch: Partial<CameraSourceConfig>) => void;
  removeSource: (id: string) => void;
  setSelectedSource: (vehicleKey: string, sourceId: string | null) => void;
  setSecondarySource: (vehicleKey: string, sourceId: string | null) => void;
  /** Exchange the main and second feed of a vehicle. */
  swapFeeds: (vehicleKey: string) => void;
  setFeedLayout: (layout: CameraFeedLayout) => void;

  setViewMode: (mode: CameraViewMode) => void;
  setRenderMode: (mode: CameraRenderMode) => void;
  setSyntheticFallback: (on: boolean) => void;
  setSvtSatellite: (on: boolean) => void;
  setSvtQuality: (quality: SvtQuality) => void;
  setSvtImagery: (imagery: SvtImagery) => void;
  setSvtBuildings: (source: SvtBuildings) => void;
  setSvtRoofImagery: (on: boolean) => void;
  setSvtFacades: (on: boolean) => void;
  setSvt3dTilesMode: (mode: Svt3dTilesMode) => void;
  setSvtCustomTilesUrl: (url: string) => void;
  setSvtCustomTilesAttribution: (attribution: string) => void;
  setSvt3dTilesHeightOffsetM: (offsetM: number) => void;
  setLockedVehicle: (vehicleKey: string | null) => void;
  toggleOsd: (layer: keyof OsdLayers) => void;
  setGridCols: (cols: number) => void;
  setGimbalConfig: (vehicleKey: string, patch: Partial<GimbalConfig>) => void;

  // Runtime actions
  setSession: (session: CameraStreamSession) => void;
  clearSession: (sourceId: string) => void;
  recordVideoStream: (info: VideoStreamInfoIpc) => void;
  recordGimbalAttitude: (att: GimbalAttitudeIpc) => void;
  recordGimbalInfo: (info: GimbalInfoIpc) => void;
  setEngineStatus: (status: MediaEngineStatus) => void;
  requestReconnect: (sourceId: string) => void;
}

export const useCameraStore = create<CameraState>()(
  persist(
    (set, get) => ({
      sources: {},
      selectedByVehicle: {},
      secondaryByVehicle: {},
      feedLayout: 'single',
      viewMode: 'follow',
      showStats: false,
      setShowStats: (showStats) => set({ showStats }),
      renderMode: 'live',
      syntheticFallback: true,
      svtSatellite: false,
      svtImagery: DEFAULT_SVT_IMAGERY,
      svtBuildings: DEFAULT_SVT_BUILDINGS,
      svtRoofImagery: true,
      svtFacades: true,
      svtQuality: 'medium',
      svt3dTilesMode: DEFAULT_SVT_3D_TILES_MODE,
      svtCustomTilesUrl: '',
      svtCustomTilesAttribution: '',
      svt3dTilesHeightOffsetM: 0,
      lockedVehicleKey: null,
      osd: { ...DEFAULT_OSD_LAYERS },
      gridCols: 2,
      gimbalByVehicle: {},

      sessions: {},
      videoStreams: {},
      reconnectRequests: {},
      gimbalAttitude: {},
      gimbalInfo: {},
      engineStatus: null,

      adoptLiveVehicles: (liveKeys) =>
        set((s) => {
          const suffix = (k: string) => k.slice(k.indexOf(':'));
          const live = new Set(liveKeys);
          const staleKeys = new Set(
            [
              ...Object.values(s.sources).map((src) => src.vehicleKey),
              ...Object.keys(s.selectedByVehicle),
              ...Object.keys(s.secondaryByVehicle),
              ...Object.keys(s.gimbalByVehicle),
              ...(s.lockedVehicleKey ? [s.lockedVehicleKey] : []),
            ].filter((k) => !live.has(k)),
          );
          // Rebind only unambiguous sysid matches.
          const rebind = new Map<string, string>();
          for (const stale of staleKeys) {
            const matches = liveKeys.filter((lk) => suffix(lk) === suffix(stale));
            if (matches.length === 1) rebind.set(stale, matches[0]!);
          }
          if (rebind.size === 0) return {};
          const mapKey = (k: string) => rebind.get(k) ?? k;
          return {
            sources: Object.fromEntries(
              Object.entries(s.sources).map(([id, src]) => [id, { ...src, vehicleKey: mapKey(src.vehicleKey) }]),
            ),
            selectedByVehicle: Object.fromEntries(
              Object.entries(s.selectedByVehicle).map(([k, v]) => [mapKey(k), v]),
            ),
            secondaryByVehicle: Object.fromEntries(
              Object.entries(s.secondaryByVehicle).map(([k, v]) => [mapKey(k), v]),
            ),
            gimbalByVehicle: Object.fromEntries(
              Object.entries(s.gimbalByVehicle).map(([k, v]) => [mapKey(k), v]),
            ),
            lockedVehicleKey: s.lockedVehicleKey ? mapKey(s.lockedVehicleKey) : s.lockedVehicleKey,
          };
        }),

      addSource: (source) =>
        set((s) => ({
          sources: { ...s.sources, [source.id]: source },
          // First source for a vehicle becomes its selection automatically.
          selectedByVehicle: s.selectedByVehicle[source.vehicleKey]
            ? s.selectedByVehicle
            : { ...s.selectedByVehicle, [source.vehicleKey]: source.id },
        })),

      updateSource: (id, patch) =>
        set((s) => {
          const existing = s.sources[id];
          if (!existing) return s;
          return { sources: { ...s.sources, [id]: { ...existing, ...patch } } };
        }),

      removeSource: (id) =>
        set((s) => {
          const next = { ...s.sources };
          const removed = next[id];
          delete next[id];
          const selected = { ...s.selectedByVehicle };
          if (removed && selected[removed.vehicleKey] === id) {
            // Fall back to any other source owned by the same vehicle.
            const fallback = Object.values(next).find((x) => x.vehicleKey === removed.vehicleKey);
            if (fallback) selected[removed.vehicleKey] = fallback.id;
            else delete selected[removed.vehicleKey];
          }
          return { sources: next, selectedByVehicle: selected };
        }),

      setSelectedSource: (vehicleKey, sourceId) =>
        set((s) => {
          const selected = { ...s.selectedByVehicle };
          if (sourceId) selected[vehicleKey] = sourceId;
          else delete selected[vehicleKey];
          return { selectedByVehicle: selected };
        }),

      setSecondarySource: (vehicleKey, sourceId) =>
        set((s) => {
          const secondary = { ...s.secondaryByVehicle };
          if (sourceId) secondary[vehicleKey] = sourceId;
          else delete secondary[vehicleKey];
          return { secondaryByVehicle: secondary };
        }),

      swapFeeds: (vehicleKey) =>
        set((s) => {
          const main = s.selectedByVehicle[vehicleKey];
          const second = secondaryFeedId(s, vehicleKey);
          if (!main || !second) return {};
          return {
            selectedByVehicle: { ...s.selectedByVehicle, [vehicleKey]: second },
            secondaryByVehicle: { ...s.secondaryByVehicle, [vehicleKey]: main },
          };
        }),

      setFeedLayout: (feedLayout) => set({ feedLayout }),

      setViewMode: (viewMode) => set({ viewMode }),
      setRenderMode: (renderMode) => set({ renderMode }),
      setSyntheticFallback: (syntheticFallback) => set({ syntheticFallback }),
      setSvtSatellite: (svtSatellite) => set({ svtSatellite }),
      setSvtQuality: (svtQuality) => set({ svtQuality }),
      setSvtImagery: (svtImagery) => set({ svtImagery: validImagery(svtImagery) }),
      setSvtBuildings: (svtBuildings) => set({ svtBuildings: validBuildings(svtBuildings) }),
      setSvtRoofImagery: (svtRoofImagery) => set({ svtRoofImagery }),
      setSvtFacades: (svtFacades) => set({ svtFacades }),
      setSvt3dTilesMode: (svt3dTilesMode) => set({ svt3dTilesMode: valid3dTilesMode(svt3dTilesMode) }),
      setSvtCustomTilesUrl: (svtCustomTilesUrl) => set({ svtCustomTilesUrl: svtCustomTilesUrl.trim() }),
      setSvtCustomTilesAttribution: (svtCustomTilesAttribution) => set({ svtCustomTilesAttribution: svtCustomTilesAttribution.trim() }),
      setSvt3dTilesHeightOffsetM: (offsetM) =>
        set({ svt3dTilesHeightOffsetM: Number.isFinite(offsetM) ? Math.max(-200, Math.min(200, Math.round(offsetM * 10) / 10)) : 0 }),
      setLockedVehicle: (lockedVehicleKey) => set({ lockedVehicleKey }),
      toggleOsd: (layer) => set((s) => ({ osd: { ...s.osd, [layer]: !s.osd[layer] } })),
      setGridCols: (gridCols) => set({ gridCols: Math.max(1, Math.min(4, gridCols)) }),

      setGimbalConfig: (vehicleKey, patch) =>
        set((s) => ({
          gimbalByVehicle: {
            ...s.gimbalByVehicle,
            [vehicleKey]: { ...DEFAULT_GIMBAL_CONFIG, ...s.gimbalByVehicle[vehicleKey], ...patch },
          },
        })),

      setSession: (session) =>
        set((s) => ({ sessions: { ...s.sessions, [session.sourceId]: session } })),
      clearSession: (sourceId) =>
        set((s) => {
          const next = { ...s.sessions };
          delete next[sourceId];
          return { sessions: next };
        }),

      recordVideoStream: (info) =>
        set((s) => ({ videoStreams: { ...s.videoStreams, [info.vehicleKey]: info } })),
      requestReconnect: (sourceId) =>
        set((s) => ({ reconnectRequests: { ...s.reconnectRequests, [sourceId]: (s.reconnectRequests[sourceId] ?? 0) + 1 } })),
      recordGimbalAttitude: (att) =>
        set((s) => ({ gimbalAttitude: { ...s.gimbalAttitude, [att.vehicleKey]: att } })),
      recordGimbalInfo: (info) =>
        set((s) => ({ gimbalInfo: { ...s.gimbalInfo, [info.vehicleKey]: info } })),
      setEngineStatus: (engineStatus) => set({ engineStatus }),
    }),
    {
      name: 'ardudeck-camera',
      storage: createJSONStorage(() => localStorage),
      // Persist config only — never the volatile runtime maps.
      partialize: (s) => ({
        sources: s.sources,
        selectedByVehicle: s.selectedByVehicle,
        secondaryByVehicle: s.secondaryByVehicle,
        feedLayout: s.feedLayout,
        viewMode: s.viewMode,
        showStats: s.showStats,
        renderMode: s.renderMode,
        syntheticFallback: s.syntheticFallback,
        svtSatellite: s.svtSatellite,
        svtImagery: s.svtImagery,
        svtBuildings: s.svtBuildings,
        svtRoofImagery: s.svtRoofImagery,
        svtFacades: s.svtFacades,
        svtQuality: s.svtQuality,
        svt3dTilesMode: s.svt3dTilesMode,
        svtCustomTilesUrl: s.svtCustomTilesUrl,
        svtCustomTilesAttribution: s.svtCustomTilesAttribution,
        svt3dTilesHeightOffsetM: s.svt3dTilesHeightOffsetM,
        osd: s.osd,
        gridCols: s.gridCols,
        gimbalByVehicle: s.gimbalByVehicle,
      }),
    },
  ),
);

/** Sources owned by a given vehicle. */
// The Vision stream renders in its own window: pick up settings changed in another window.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'ardudeck-camera') void useCameraStore.persist.rehydrate();
  });
}

/**
 * The vehicle's second feed: the one picked for it, else the first other feed
 * the vehicle has. Null when it has only one, so a single feed never doubles.
 */
export function secondaryFeedId(
  state: Pick<CameraState, 'sources' | 'selectedByVehicle' | 'secondaryByVehicle'>,
  vehicleKey: string,
): string | null {
  const main = state.selectedByVehicle[vehicleKey];
  if (!main) return null;
  const picked = state.secondaryByVehicle[vehicleKey];
  if (picked && picked !== main && state.sources[picked]?.vehicleKey === vehicleKey) return picked;
  return Object.values(state.sources).find((src) => src.vehicleKey === vehicleKey && src.id !== main)?.id ?? null;
}

export function sourcesForVehicle(state: CameraState, vehicleKey: string): CameraSourceConfig[] {
  return Object.values(state.sources).filter((s) => s.vehicleKey === vehicleKey);
}

/**
 * The configured live source to show behind the OSD preview for a target
 * vehicle, or null when nothing is set up. Shares the exact same config the
 * telemetry camera panel uses (same `selectedByVehicle` map).
 */
export function osdBackdropSource(
  state: Pick<CameraState, 'sources' | 'selectedByVehicle'>,
  targetKey: string | null,
): CameraSourceConfig | null {
  if (!targetKey) return null;
  const id = state.selectedByVehicle[targetKey];
  if (!id) return null;
  return state.sources[id] ?? null;
}
