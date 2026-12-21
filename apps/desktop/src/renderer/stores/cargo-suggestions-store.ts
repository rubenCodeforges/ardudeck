import { create } from 'zustand';
import {
  getCargoSuggestionTrigger,
  type CargoSuggestionTrigger,
  type CargoSuggestionTriggerId,
} from '../modules/cargo-suggestion-triggers';
import { useSettingsStore } from './settings-store';
import { useTelemetryStore } from './telemetry-store';
import { useModuleStore } from './module-store';
import { useToursStore } from './tours-store';
import { useGuidesStore } from './guides-store';
import { themeRegistry } from '../modules/module-theme-registry';
import type { InstalledModule, PublicCargo } from '../../shared/module-types';

export type CargoSuggestionInstallState = 'idle' | 'installing' | 'installed' | 'error';

export interface FlightSafetySnapshot {
  armed: boolean;
  isFlying: boolean;
  groundspeed: number;
  relativeAlt: number;
}

export interface CargoSuggestionGateInput {
  trigger: CargoSuggestionTrigger;
  enabled: boolean;
  dismissed: Record<string, 'dismissed' | 'installed'>;
  flight: FlightSafetySnapshot;
  publicCatalog: readonly PublicCargo[];
  installedModules: readonly InstalledModule[];
  /** Slugs loaded via dev/unpacked or runtime host (beyond Hangar moduleList). */
  loadedSlugs?: ReadonlySet<string>;
  shownThisSession: boolean;
  activeTriggerId: CargoSuggestionTriggerId | null;
  uiBusy: boolean;
}

export type CargoSuggestionGateResult =
  | { ok: true; cargo: PublicCargo }
  | {
      ok: false;
      reason:
        | 'disabled'
        | 'already-seen'
        | 'armed-or-flying'
        | 'already-installed'
        | 'not-public-cargo'
        | 'session-limit'
        | 'ui-busy';
    };

/** Hard safety threshold: never show suggestions when armed, flying, or moving. */
export function isVehicleArmedOrMoving(flight: FlightSafetySnapshot): boolean {
  if (flight.armed || flight.isFlying) return true;
  if (Number.isFinite(flight.groundspeed) && flight.groundspeed > 1) return true;
  if (Number.isFinite(flight.relativeAlt) && Math.abs(flight.relativeAlt) > 2) return true;
  return false;
}

/**
 * Pure 5-gate eligibility check for contextual Cargo suggestions:
 * 1. Global opt-out switch (`cargoSuggestionsEnabled`)
 * 2. Once ever per Cargo (`dismissedCargoSuggestions[slug]`)
 * 3. Disarmed & on ground only (`isVehicleArmedOrMoving`)
 * 4. Verified public Hangar Cargo (`publicCatalog`) and not already installed
 * 5. Max 1 suggestion per session & no collision with tours, guides, or modals
 */
export function canOfferCargoSuggestion(
  input: CargoSuggestionGateInput,
): CargoSuggestionGateResult {
  if (!input.enabled) return { ok: false, reason: 'disabled' };
  if (input.dismissed[input.trigger.slug]) return { ok: false, reason: 'already-seen' };
  if (isVehicleArmedOrMoving(input.flight)) return { ok: false, reason: 'armed-or-flying' };
  if (
    input.installedModules.some((m) => m.slug === input.trigger.slug) ||
    input.loadedSlugs?.has(input.trigger.slug)
  ) {
    return { ok: false, reason: 'already-installed' };
  }
  const cargo = input.publicCatalog.find((c) => c.slug === input.trigger.slug);
  if (!cargo) return { ok: false, reason: 'not-public-cargo' };
  if (input.shownThisSession || input.activeTriggerId !== null) {
    return { ok: false, reason: 'session-limit' };
  }
  if (input.uiBusy) return { ok: false, reason: 'ui-busy' };
  return { ok: true, cargo };
}

function readFlightSnapshot(): FlightSafetySnapshot {
  const t = useTelemetryStore.getState();
  return {
    armed: t.flight.armed,
    isFlying: t.flight.isFlying,
    groundspeed: t.vfrHud.groundspeed,
    relativeAlt: t.position.relativeAlt,
  };
}

function isUiBusy(): boolean {
  const tours = useToursStore.getState();
  if (tours.promptTourId || tours.activeTourId || tours.gateTourId || tours.panelGateTourId) {
    return true;
  }
  if (useGuidesStore.getState().queue.length > 0) return true;
  if (themeRegistry.list().some((e) => e.value.claimsAttention?.())) return true;
  return false;
}

async function collectRuntimeLoadedSlugs(): Promise<{ ok: boolean; slugs: Set<string> }> {
  const slugs = new Set<string>();
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return { ok: true, slugs };

  try {
    if (typeof api.moduleList === 'function') {
      const listed = await api.moduleList();
      if (Array.isArray(listed)) {
        for (const m of listed) {
          if (m?.slug) slugs.add(m.slug);
        }
      }
    }
    if (typeof api.moduleHostListLoaded === 'function') {
      const loaded = await api.moduleHostListLoaded();
      if (Array.isArray(loaded)) {
        for (const m of loaded as Array<{ slug?: string }>) {
          if (m?.slug) slugs.add(m.slug);
        }
      }
    }
    if (typeof api.moduleDevList === 'function') {
      const dev = await api.moduleDevList();
      if (Array.isArray(dev)) {
        for (const m of dev as Array<{ slug?: string }>) {
          if (m?.slug) slugs.add(m.slug);
        }
      }
    }
    return { ok: true, slugs };
  } catch {
    // Fail closed: never suggest a Cargo if we cannot verify installed/dev Cargos.
    return { ok: false, slugs };
  }
}

interface CargoSuggestionsState {
  activeTriggerId: CargoSuggestionTriggerId | null;
  shownThisSession: boolean;
  installState: CargoSuggestionInstallState;
  installError: string | null;
  /** Tracks whether we already tried fetching the public catalog once this session. */
  catalogChecked: boolean;

  offer: (triggerId: CargoSuggestionTriggerId) => Promise<boolean>;
  dismissActive: () => void;
  disableAll: () => void;
  installActive: () => Promise<boolean>;
  hideForSafety: () => void;
  resetSession: () => void;
}

export const useCargoSuggestionsStore = create<CargoSuggestionsState>((set, get) => ({
  activeTriggerId: null,
  shownThisSession: false,
  installState: 'idle',
  installError: null,
  catalogChecked: false,

  offer: async (triggerId) => {
    const trigger = getCargoSuggestionTrigger(triggerId);
    if (!trigger) return false;

    const settings = useSettingsStore.getState();
    const state = get();
    const flight = readFlightSnapshot();

    // Fast-fail cheap gates before touching the network for the public catalog.
    if (!settings.cargoSuggestionsEnabled) return false;
    if (settings.dismissedCargoSuggestions[trigger.slug]) return false;
    if (isVehicleArmedOrMoving(flight)) return false;
    if (state.shownThisSession || state.activeTriggerId !== null) return false;
    if (isUiBusy()) return false;

    let mod = useModuleStore.getState();
    if (mod.modules.some((m) => m.slug === trigger.slug)) return false;

    // Always verify live installed + runtime-loaded + dev-unpacked Cargos via IPC
    // so startup races or dev-loaded Cargos can never be re-suggested.
    const runtimeCheck = await collectRuntimeLoadedSlugs();
    if (!runtimeCheck.ok || runtimeCheck.slugs.has(trigger.slug)) return false;

    // Fetch public Hangar catalog lazily once if it hasn't been loaded yet.
    if (mod.catalog.length === 0 && !mod.catalogLoading && !state.catalogChecked) {
      set({ catalogChecked: true });
      try {
        await mod.fetchCatalog();
      } catch {
        return false;
      }
      mod = useModuleStore.getState();
    }

    // Re-evaluate all 5 gates after any async IPC/catalog fetch (vehicle may have armed).
    const freshSettings = useSettingsStore.getState();
    const freshState = get();
    const gate = canOfferCargoSuggestion({
      trigger,
      enabled: freshSettings.cargoSuggestionsEnabled,
      dismissed: freshSettings.dismissedCargoSuggestions,
      flight: readFlightSnapshot(),
      publicCatalog: mod.catalog,
      installedModules: mod.modules,
      loadedSlugs: runtimeCheck.slugs,
      shownThisSession: freshState.shownThisSession,
      activeTriggerId: freshState.activeTriggerId,
      uiBusy: isUiBusy(),
    });
    if (!gate.ok) return false;

    set({
      activeTriggerId: trigger.id,
      shownThisSession: true,
      installState: 'idle',
      installError: null,
    });
    return true;
  },

  dismissActive: () => {
    const id = get().activeTriggerId;
    if (id) {
      const trigger = getCargoSuggestionTrigger(id);
      if (trigger) {
        useSettingsStore.getState().markCargoSuggestionSeen(trigger.slug, 'dismissed');
      }
    }
    set({ activeTriggerId: null, installState: 'idle', installError: null });
  },

  disableAll: () => {
    const id = get().activeTriggerId;
    if (id) {
      const trigger = getCargoSuggestionTrigger(id);
      if (trigger) {
        useSettingsStore.getState().markCargoSuggestionSeen(trigger.slug, 'dismissed');
      }
    }
    useSettingsStore.getState().setCargoSuggestionsEnabled(false);
    set({ activeTriggerId: null, installState: 'idle', installError: null });
  },

  installActive: async () => {
    const id = get().activeTriggerId;
    if (!id) return false;
    const trigger = getCargoSuggestionTrigger(id);
    if (!trigger) return false;

    set({ installState: 'installing', installError: null });
    const res = await useModuleStore.getState().installFree(trigger.slug);
    if (!res.success) {
      set({ installState: 'error', installError: res.error ?? null });
      return false;
    }

    useSettingsStore.getState().markCargoSuggestionSeen(trigger.slug, 'installed');
    set({ installState: 'installed', installError: null });
    return true;
  },

  hideForSafety: () => {
    if (get().activeTriggerId === null) return;
    // Do NOT permanently dismiss when hidden due to arming; just get out of the pilot's way.
    set({ activeTriggerId: null, installState: 'idle', installError: null });
  },

  resetSession: () => {
    set({
      activeTriggerId: null,
      shownThisSession: false,
      installState: 'idle',
      installError: null,
      catalogChecked: false,
    });
  },
}));

/** Fire-and-forget helper for UI trigger call sites. */
export function offerCargoSuggestion(triggerId: CargoSuggestionTriggerId): void {
  void useCargoSuggestionsStore.getState().offer(triggerId);
}
