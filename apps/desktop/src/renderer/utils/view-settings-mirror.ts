/**
 * Live view-settings mirror (primary desktop window -> main -> Remote Deck phones).
 *
 * Mirrors the visual/instrument state that lives in renderer stores / localStorage
 * so toggling SVT satellite imagery, imagery provider, 3D buildings, roof imagery,
 * facades, terrain quality, OSD layers, Fighter HUD layout/style/widgets, map
 * instrument preferences, theme, or display units on the laptop updates connected
 * phones immediately (and late-joining phones pull the cached snapshot on connect).
 */

import type { ViewSettingsMirrorSnapshot } from '../../shared/ipc-channels';
import { DEFAULT_OSD_LAYERS, type OsdLayers } from '../../shared/camera-types';
import { normalizeUserUnitPreferences } from '../../shared/user-units';
import { useCameraStore } from '../stores/camera-store';
import { useHudStore } from '../stores/hud-store';
import { useMapInstrumentsStore, type InstrumentDisplayMode } from '../stores/map-instruments-store';
import { useSettingsStore, type ThemePreference } from '../stores/settings-store';
import { validImagery } from '../components/camera/svt/svt-satellite';
import { validBuildings } from '../components/camera/svt/svt-building-sources';
import type { SvtQuality } from '../components/camera/svt/svt-terrain';
import { normalizeHudConfig } from '../components/camera/hud/hud-config';

const VALID_SVT_QUALITIES = new Set<string>(['low', 'medium', 'high']);
const VALID_THEMES = new Set<string>(['dark', 'light', 'system']);
const PUBLISH_DEBOUNCE_MS = 50;

export function buildViewSettingsMirrorSnapshot(): ViewSettingsMirrorSnapshot {
  const cam = useCameraStore.getState();
  const hud = useHudStore.getState();
  const inst = useMapInstrumentsStore.getState();
  const settings = useSettingsStore.getState();

  return {
    camera: {
      svtSatellite: cam.svtSatellite,
      svtImagery: cam.svtImagery,
      svtBuildings: cam.svtBuildings,
      svtRoofImagery: cam.svtRoofImagery,
      svtFacades: cam.svtFacades,
      svtQuality: cam.svtQuality,
      osd: { ...cam.osd },
      showStats: cam.showStats,
    },
    hud: {
      config: hud.config as unknown as Record<string, unknown>,
    },
    instruments: {
      visible: { ...inst.visible },
      scale: { ...inst.scale },
      opacity: inst.opacity,
      instrumentOpacity: { ...inst.instrumentOpacity },
      displayMode: { ...inst.displayMode },
    },
    display: {
      theme: settings.theme,
      unitPreferences: settings.unitPreferences as unknown as Record<string, unknown>,
      coordinateFormat: settings.coordinateFormat,
      coordinatePrecision: { ...settings.coordinatePrecision },
    },
  };
}

// A Remote Deck canvas keeps its own instrument layout, so it takes the view settings without the laptop's instruments.
export function applyViewSettingsMirrorSnapshot(snapshot: ViewSettingsMirrorSnapshot | null | undefined, { instruments = true }: { instruments?: boolean } = {}): void {
  if (!snapshot || typeof snapshot !== 'object') return;

  if (snapshot.camera && typeof snapshot.camera === 'object') {
    const c = snapshot.camera;
    const patch: Record<string, unknown> = {};
    if (typeof c.svtSatellite === 'boolean') patch.svtSatellite = c.svtSatellite;
    if (typeof c.svtImagery === 'string') patch.svtImagery = validImagery(c.svtImagery);
    if (typeof c.svtBuildings === 'string') patch.svtBuildings = validBuildings(c.svtBuildings);
    if (typeof c.svtRoofImagery === 'boolean') patch.svtRoofImagery = c.svtRoofImagery;
    if (typeof c.svtFacades === 'boolean') patch.svtFacades = c.svtFacades;
    if (typeof c.svtQuality === 'string' && VALID_SVT_QUALITIES.has(c.svtQuality)) {
      patch.svtQuality = c.svtQuality as SvtQuality;
    }
    if (typeof c.showStats === 'boolean') patch.showStats = c.showStats;
    if (c.osd && typeof c.osd === 'object') {
      const nextOsd: OsdLayers = { ...DEFAULT_OSD_LAYERS, ...useCameraStore.getState().osd };
      for (const key of Object.keys(DEFAULT_OSD_LAYERS) as Array<keyof OsdLayers>) {
        if (typeof c.osd[key] === 'boolean') nextOsd[key] = c.osd[key]!;
      }
      patch.osd = nextOsd;
    }
    if (Object.keys(patch).length > 0) {
      useCameraStore.setState(patch);
    }
  }

  if (snapshot.hud?.config && typeof snapshot.hud.config === 'object') {
    useHudStore.setState({ config: normalizeHudConfig(snapshot.hud.config) });
  }

  if (instruments && snapshot.instruments && typeof snapshot.instruments === 'object') {
    const ins = snapshot.instruments;
    const patch: Record<string, unknown> = {};
    if (ins.visible && typeof ins.visible === 'object') patch.visible = { ...ins.visible };
    if (ins.scale && typeof ins.scale === 'object') patch.scale = { ...ins.scale };
    if (typeof ins.opacity === 'number' && Number.isFinite(ins.opacity)) {
      patch.opacity = Math.max(0.25, Math.min(1, ins.opacity));
    }
    if (ins.instrumentOpacity && typeof ins.instrumentOpacity === 'object') {
      patch.instrumentOpacity = { ...ins.instrumentOpacity };
    }
    if (ins.displayMode && typeof ins.displayMode === 'object') {
      patch.displayMode = { ...ins.displayMode } as Record<string, InstrumentDisplayMode>;
    }
    if (Object.keys(patch).length > 0) {
      useMapInstrumentsStore.setState(patch);
    }
  }

  if (snapshot.display && typeof snapshot.display === 'object') {
    const d = snapshot.display;
    const patch: Record<string, unknown> = {};
    if (typeof d.theme === 'string' && VALID_THEMES.has(d.theme)) {
      patch.theme = d.theme as ThemePreference;
    }
    if (d.unitPreferences && typeof d.unitPreferences === 'object') {
      patch.unitPreferences = normalizeUserUnitPreferences(d.unitPreferences);
    }
    if (typeof d.coordinateFormat === 'string' && d.coordinateFormat.length > 0) {
      patch.coordinateFormat = d.coordinateFormat;
    }
    if (d.coordinatePrecision && typeof d.coordinatePrecision === 'object') {
      patch.coordinatePrecision = { ...d.coordinatePrecision };
    }
    if (Object.keys(patch).length > 0) {
      useSettingsStore.setState(patch);
    }
  }
}

/**
 * Subscribe to the primary desktop window's view/instrument stores and publish
 * snapshots to main whenever any mirrored field changes. Returns a cleanup fn.
 */
export function startViewSettingsMirrorPublisher(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const publishNow = () => {
    timer = null;
    void window.electronAPI?.publishViewSettingsMirror?.(buildViewSettingsMirrorSnapshot()).catch(() => {});
  };

  const schedulePublish = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(publishNow, PUBLISH_DEBOUNCE_MS);
  };

  // Seed main's cache immediately so phones scanning before the first edit get current settings.
  publishNow();

  let prevCam = useCameraStore.getState();
  const offCam = useCameraStore.subscribe((s) => {
    const changed =
      s.svtSatellite !== prevCam.svtSatellite ||
      s.svtImagery !== prevCam.svtImagery ||
      s.svtBuildings !== prevCam.svtBuildings ||
      s.svtRoofImagery !== prevCam.svtRoofImagery ||
      s.svtFacades !== prevCam.svtFacades ||
      s.svtQuality !== prevCam.svtQuality ||
      s.osd !== prevCam.osd ||
      s.showStats !== prevCam.showStats;
    prevCam = s;
    if (changed) schedulePublish();
  });

  let prevHudConfig = useHudStore.getState().config;
  const offHud = useHudStore.subscribe((s) => {
    if (s.config === prevHudConfig) return;
    prevHudConfig = s.config;
    schedulePublish();
  });

  let prevInst = useMapInstrumentsStore.getState();
  const offInst = useMapInstrumentsStore.subscribe((s) => {
    const changed =
      s.visible !== prevInst.visible ||
      s.scale !== prevInst.scale ||
      s.opacity !== prevInst.opacity ||
      s.instrumentOpacity !== prevInst.instrumentOpacity ||
      s.displayMode !== prevInst.displayMode;
    prevInst = s;
    if (changed) schedulePublish();
  });

  let prevSettings = useSettingsStore.getState();
  const offSettings = useSettingsStore.subscribe((s) => {
    const changed =
      s.theme !== prevSettings.theme ||
      s.unitPreferences !== prevSettings.unitPreferences ||
      s.coordinateFormat !== prevSettings.coordinateFormat ||
      s.coordinatePrecision !== prevSettings.coordinatePrecision;
    prevSettings = s;
    if (changed) schedulePublish();
  });

  return () => {
    if (timer !== null) clearTimeout(timer);
    offCam();
    offHud();
    offInst();
    offSettings();
  };
}
