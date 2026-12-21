import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canOfferCargoSuggestion,
  isVehicleArmedOrMoving,
  useCargoSuggestionsStore,
} from '../cargo-suggestions-store';
import {
  CARGO_SUGGESTION_TRIGGERS,
  getCargoSuggestionTrigger,
  isBoatFrame,
  isGridOrUtmCoordinateFormat,
  isInMainlandChinaBounds,
  isUavDevCanNodeName,
  looksLikeGridOrUtmInput,
  MAV_TYPE_GROUND_ROVER,
  MAV_TYPE_SUBMARINE,
  MAV_TYPE_SURFACE_BOAT,
  ROVER_FRAME_CLASS_BOAT,
} from '../../modules/cargo-suggestion-triggers';
import { parsePosition } from '../../utils/coordinate-format';
import { useSettingsStore } from '../settings-store';
import { useTelemetryStore } from '../telemetry-store';
import { useModuleStore } from '../module-store';
import { useToursStore } from '../tours-store';
import { useGuidesStore } from '../guides-store';
import type { InstalledModule, PublicCargo } from '../../../shared/module-types';

const makePublicCargo = (slug: string, name: string): PublicCargo => ({
  slug,
  name,
  description: `${name} description`,
  category: 'tools',
  iconUrl: null,
  deliveryType: 'installable',
  version: '0.1.0',
  downloads: 42,
});

const SONAR_PUBLIC = makePublicCargo('com.ardudeck.sonar', 'Sonar');
const MGRS_PUBLIC = makePublicCargo('com.ardudeck.mgrs', 'MGRS');

const ALL_TEN_PUBLIC: PublicCargo[] = [
  SONAR_PUBLIC,
  makePublicCargo('com.ardudeck.tianditu', 'Tianditu Maps'),
  makePublicCargo('com.ardudeck.weather', 'Pre-Flight Weather Briefing'),
  MGRS_PUBLIC,
  makePublicCargo('com.ardudeck.lua-graph', 'Lua Graph Editor'),
  makePublicCargo('com.ardudeck.mission-library', 'Mission Library'),
  makePublicCargo('com.ardudeck.vault', 'Fleet Vault'),
  makePublicCargo('com.ardudeck.operational-volumes', 'Operational Volumes'),
  makePublicCargo('ardudeck.advisor', 'Claude Advisor'),
  makePublicCargo('com.uav-dev', 'UAV-DEV'),
];

const INSTALLED_SONAR: InstalledModule = {
  slug: 'com.ardudeck.sonar',
  name: 'Sonar',
  version: '0.1.0',
  installedAt: '2026-12-09T00:00:00.000Z',
  licenseKey: 'free',
  licenseType: 'perpetual',
  bundleName: null,
};

describe('CARGO_SUGGESTION_TRIGGERS table', () => {
  it('declares all 10 approved live public Hangar Cargo triggers with unique ids and slugs', () => {
    expect(CARGO_SUGGESTION_TRIGGERS).toHaveLength(10);
    const ids = new Set(CARGO_SUGGESTION_TRIGGERS.map((t) => t.id));
    const slugs = new Set(CARGO_SUGGESTION_TRIGGERS.map((t) => t.slug));
    expect(ids.size).toBe(10);
    expect(slugs.size).toBe(10);
    for (const cargo of ALL_TEN_PUBLIC) {
      expect(slugs.has(cargo.slug)).toBe(true);
    }
  });
});

describe('isVehicleArmedOrMoving', () => {
  it('returns false only when disarmed, not flying, stationary, and on ground', () => {
    expect(isVehicleArmedOrMoving({ armed: false, isFlying: false, groundspeed: 0.2, relativeAlt: 0.5 })).toBe(false);
    expect(isVehicleArmedOrMoving({ armed: true, isFlying: false, groundspeed: 0, relativeAlt: 0 })).toBe(true);
    expect(isVehicleArmedOrMoving({ armed: false, isFlying: true, groundspeed: 0, relativeAlt: 0 })).toBe(true);
    expect(isVehicleArmedOrMoving({ armed: false, isFlying: false, groundspeed: 2.5, relativeAlt: 0 })).toBe(true);
    expect(isVehicleArmedOrMoving({ armed: false, isFlying: false, groundspeed: 0, relativeAlt: 5 })).toBe(true);
  });
});

describe('trigger predicates', () => {
  it('isBoatFrame detects surface boat, sub, and Rover FRAME_CLASS=2 Boat without matching Copter Hexa', () => {
    expect(isBoatFrame(MAV_TYPE_SURFACE_BOAT, undefined)).toBe(true);
    expect(isBoatFrame(MAV_TYPE_SUBMARINE, undefined)).toBe(true);
    expect(isBoatFrame(MAV_TYPE_GROUND_ROVER, ROVER_FRAME_CLASS_BOAT)).toBe(true);
    expect(isBoatFrame(MAV_TYPE_GROUND_ROVER, 1)).toBe(false);
    expect(isBoatFrame(MAV_TYPE_GROUND_ROVER, undefined)).toBe(false);
    expect(isBoatFrame(2, ROVER_FRAME_CLASS_BOAT)).toBe(false); // Quadrotor
    expect(isBoatFrame(13, ROVER_FRAME_CLASS_BOAT)).toBe(false); // Hexarotor
  });

  it('isInMainlandChinaBounds matches Beijing/Shanghai zoomed in and excludes world view, Europe, Taiwan, HK, Korea', () => {
    // Beijing zoomed in
    expect(isInMainlandChinaBounds({ north: 40.2, south: 39.6, east: 116.8, west: 116.0 })).toBe(true);
    // Shanghai zoomed in
    expect(isInMainlandChinaBounds({ north: 31.4, south: 31.0, east: 121.7, west: 121.2 })).toBe(true);
    // World / continental view (too wide)
    expect(isInMainlandChinaBounds({ north: 55, south: 15, east: 135, west: 70 })).toBe(false);
    // Europe (Germany)
    expect(isInMainlandChinaBounds({ north: 52.6, south: 52.4, east: 13.5, west: 13.2 })).toBe(false);
    // Taipei, Taiwan
    expect(isInMainlandChinaBounds({ north: 25.1, south: 24.9, east: 121.6, west: 121.4 })).toBe(false);
    // Hong Kong
    expect(isInMainlandChinaBounds({ north: 22.4, south: 22.2, east: 114.3, west: 114.1 })).toBe(false);
    // Seoul, Korea
    expect(isInMainlandChinaBounds({ north: 37.6, south: 37.4, east: 127.1, west: 126.8 })).toBe(false);
    expect(isInMainlandChinaBounds(null)).toBe(false);
  });

  it('looksLikeGridOrUtmInput and isGridOrUtmCoordinateFormat recognise MGRS/UTM/grid coordinates', () => {
    expect(looksLikeGridOrUtmInput('32T MT 1234 5678')).toBe(true);
    expect(looksLikeGridOrUtmInput('18SUJ2337106519')).toBe(true);
    expect(looksLikeGridOrUtmInput('32U 548321 5256789')).toBe(true);
    expect(looksLikeGridOrUtmInput('47.476857, 9.663978')).toBe(false);
    expect(looksLikeGridOrUtmInput('hello world')).toBe(false);

    expect(isGridOrUtmCoordinateFormat('decimal')).toBe(false);
    expect(isGridOrUtmCoordinateFormat('')).toBe(false);
    expect(isGridOrUtmCoordinateFormat('dms')).toBe(true);
    expect(isGridOrUtmCoordinateFormat('com.ardudeck.mgrs:mgrs')).toBe(false);
    expect(isGridOrUtmCoordinateFormat('utm')).toBe(true);
  });

  it('isUavDevCanNodeName matches UAV-DEV DroneCAN nodes without false positives', () => {
    expect(isUavDevCanNodeName('com.uav-dev.led')).toBe(true);
    expect(isUavDevCanNodeName('com.uav-dev.led.v2')).toBe(true);
    expect(isUavDevCanNodeName('uav-dev-gps')).toBe(true);
    expect(isUavDevCanNodeName('org.ardupilot.ap_periph')).toBe(false);
    expect(isUavDevCanNodeName(undefined)).toBe(false);
  });
});

describe('canOfferCargoSuggestion (5 hard gates)', () => {
  const trigger = getCargoSuggestionTrigger('boat-frame-connect')!;
  const baseInput = () => ({
    trigger,
    enabled: true,
    dismissed: {} as Record<string, 'dismissed' | 'installed'>,
    flight: { armed: false, isFlying: false, groundspeed: 0, relativeAlt: 0 },
    publicCatalog: [SONAR_PUBLIC],
    installedModules: [] as InstalledModule[],
    shownThisSession: false,
    activeTriggerId: null,
    uiBusy: false,
  });

  it('passes when all 5 gates succeed', () => {
    const res = canOfferCargoSuggestion(baseInput());
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.cargo.slug).toBe('com.ardudeck.sonar');
  });

  it('blocks when global opt-out is active', () => {
    expect(canOfferCargoSuggestion({ ...baseInput(), enabled: false })).toEqual({ ok: false, reason: 'disabled' });
  });

  it('blocks once-ever dismissed or installed slugs', () => {
    expect(
      canOfferCargoSuggestion({ ...baseInput(), dismissed: { 'com.ardudeck.sonar': 'dismissed' } }),
    ).toEqual({ ok: false, reason: 'already-seen' });
    expect(
      canOfferCargoSuggestion({ ...baseInput(), dismissed: { 'com.ardudeck.sonar': 'installed' } }),
    ).toEqual({ ok: false, reason: 'already-seen' });
  });

  it('blocks when armed or flying', () => {
    expect(
      canOfferCargoSuggestion({ ...baseInput(), flight: { armed: true, isFlying: false, groundspeed: 0, relativeAlt: 0 } }),
    ).toEqual({ ok: false, reason: 'armed-or-flying' });
  });

  it('blocks private or unlisted Cargos absent from public Hangar catalog', () => {
    expect(canOfferCargoSuggestion({ ...baseInput(), publicCatalog: [] })).toEqual({
      ok: false,
      reason: 'not-public-cargo',
    });
  });

  it('blocks already-installed or dev/runtime-loaded Cargos', () => {
    expect(canOfferCargoSuggestion({ ...baseInput(), installedModules: [INSTALLED_SONAR] })).toEqual({
      ok: false,
      reason: 'already-installed',
    });
    expect(
      canOfferCargoSuggestion({ ...baseInput(), loadedSlugs: new Set(['com.ardudeck.sonar']) }),
    ).toEqual({
      ok: false,
      reason: 'already-installed',
    });
  });

  it('blocks second suggestion in the same session or when UI is busy', () => {
    expect(canOfferCargoSuggestion({ ...baseInput(), shownThisSession: true })).toEqual({
      ok: false,
      reason: 'session-limit',
    });
    expect(canOfferCargoSuggestion({ ...baseInput(), uiBusy: true })).toEqual({
      ok: false,
      reason: 'ui-busy',
    });
  });
});

describe('useCargoSuggestionsStore runtime lifecycle', () => {
  beforeEach(() => {
    useCargoSuggestionsStore.getState().resetSession();
    useSettingsStore.setState({
      cargoSuggestionsEnabled: true,
      dismissedCargoSuggestions: {},
      _isInitialized: false,
    });
    useTelemetryStore.getState().reset();
    useToursStore.setState({
      promptTourId: null,
      activeTourId: null,
      gateTourId: null,
      panelGateTourId: null,
    });
    useGuidesStore.setState({ queue: [] });
    useModuleStore.setState({
      catalog: ALL_TEN_PUBLIC,
      catalogLoading: false,
      modules: [],
      installingSlug: null,
      progress: null,
    });
  });

  it('offers every one of the 10 approved triggers when its Cargo is in the live public catalog', async () => {
    for (const trigger of CARGO_SUGGESTION_TRIGGERS) {
      useCargoSuggestionsStore.getState().resetSession();
      const shown = await useCargoSuggestionsStore.getState().offer(trigger.id);
      expect(shown).toBe(true);
      expect(useCargoSuggestionsStore.getState().activeTriggerId).toBe(trigger.id);
    }
  });

  it('offers MGRS Cargo when parsePosition receives an unrecognized MGRS string', async () => {
    const parsed = parsePosition('32T MT 1234 5678');
    expect(parsed).toBeNull();
    // Flush microtasks for async offer
    await Promise.resolve();
    expect(useCargoSuggestionsStore.getState().activeTriggerId).toBe('grid-coords-used');
  });

  it('never suggests a Cargo reported by moduleList, moduleHostListLoaded, or moduleDevList even if store modules is empty', async () => {
    const origApi = (globalThis as { window?: { electronAPI?: unknown } }).window?.electronAPI;
    const makeWindow = (api: Record<string, unknown>) => {
      (globalThis as unknown as { window: { electronAPI?: unknown } }).window = { electronAPI: api };
    };
    try {
      // 1) Startup race: useModuleStore.modules is still [] but moduleList reports MGRS installed
      makeWindow({
        moduleList: vi.fn().mockResolvedValue([{ slug: 'com.ardudeck.mgrs' }]),
        moduleHostListLoaded: vi.fn().mockResolvedValue([]),
        moduleDevList: vi.fn().mockResolvedValue([]),
      });
      expect(await useCargoSuggestionsStore.getState().offer('grid-coords-used')).toBe(false);

      // 2) Dev-unpacked module loaded via moduleDevList
      makeWindow({
        moduleList: vi.fn().mockResolvedValue([]),
        moduleHostListLoaded: vi.fn().mockResolvedValue([]),
        moduleDevList: vi.fn().mockResolvedValue([{ slug: 'com.ardudeck.mgrs' }]),
      });
      expect(await useCargoSuggestionsStore.getState().offer('grid-coords-used')).toBe(false);

      // 3) Runtime host reports module loaded
      makeWindow({
        moduleList: vi.fn().mockResolvedValue([]),
        moduleHostListLoaded: vi.fn().mockResolvedValue([{ slug: 'com.ardudeck.mgrs' }]),
        moduleDevList: vi.fn().mockResolvedValue([]),
      });
      expect(await useCargoSuggestionsStore.getState().offer('grid-coords-used')).toBe(false);

      // 4) Fails closed if IPC check errors
      makeWindow({
        moduleList: vi.fn().mockRejectedValue(new Error('IPC unavailable')),
      });
      expect(await useCargoSuggestionsStore.getState().offer('grid-coords-used')).toBe(false);
    } finally {
      if (origApi === undefined) {
        delete (globalThis as { window?: { electronAPI?: unknown } }).window;
      } else {
        (globalThis as unknown as { window: { electronAPI?: unknown } }).window.electronAPI = origApi;
      }
    }
  });

  it('offers once and permanently suppresses after dismissActive', async () => {
    const shown = await useCargoSuggestionsStore.getState().offer('boat-frame-connect');
    expect(shown).toBe(true);
    expect(useCargoSuggestionsStore.getState().activeTriggerId).toBe('boat-frame-connect');

    useCargoSuggestionsStore.getState().dismissActive();
    expect(useCargoSuggestionsStore.getState().activeTriggerId).toBeNull();
    expect(useSettingsStore.getState().dismissedCargoSuggestions['com.ardudeck.sonar']).toBe('dismissed');

    // Even in a new session, the dismissed Cargo never re-appears.
    useCargoSuggestionsStore.getState().resetSession();
    const again = await useCargoSuggestionsStore.getState().offer('boat-frame-connect');
    expect(again).toBe(false);
  });

  it('hides immediately on arming without permanently dismissing', async () => {
    await useCargoSuggestionsStore.getState().offer('boat-frame-connect');
    useCargoSuggestionsStore.getState().hideForSafety();
    expect(useCargoSuggestionsStore.getState().activeTriggerId).toBeNull();
    expect(useSettingsStore.getState().dismissedCargoSuggestions['com.ardudeck.sonar']).toBeUndefined();
  });

  it('disableAll turns off the global setting and clears active card', async () => {
    await useCargoSuggestionsStore.getState().offer('boat-frame-connect');
    useCargoSuggestionsStore.getState().disableAll();
    expect(useCargoSuggestionsStore.getState().activeTriggerId).toBeNull();
    expect(useSettingsStore.getState().cargoSuggestionsEnabled).toBe(false);
  });

  it('installActive calls useModuleStore.installFree and marks Cargo installed', async () => {
    const installSpy = vi.fn().mockResolvedValue({ success: true });
    useModuleStore.setState({ installFree: installSpy });

    await useCargoSuggestionsStore.getState().offer('boat-frame-connect');
    const ok = await useCargoSuggestionsStore.getState().installActive();
    expect(ok).toBe(true);
    expect(installSpy).toHaveBeenCalledWith('com.ardudeck.sonar');
    expect(useCargoSuggestionsStore.getState().installState).toBe('installed');
    expect(useSettingsStore.getState().dismissedCargoSuggestions['com.ardudeck.sonar']).toBe('installed');
  });
});
