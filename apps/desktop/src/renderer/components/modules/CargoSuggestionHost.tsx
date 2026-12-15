import { useEffect, useRef } from 'react';
import {
  getCargoSuggestionTrigger,
  isBoatFrame,
  isGridOrUtmCoordinateFormat,
  isInMainlandChinaBounds,
  isUavDevCanNodeName,
} from '../../modules/cargo-suggestion-triggers';
import {
  isVehicleArmedOrMoving,
  offerCargoSuggestion,
  useCargoSuggestionsStore,
} from '../../stores/cargo-suggestions-store';
import { useModuleStore } from '../../stores/module-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useParameterStore } from '../../stores/parameter-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { useTelemMapBoundsStore } from '../../stores/telem-map-bounds-store';
import { useWeatherStore } from '../../stores/weather-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useLuaGraphStore } from '../../stores/lua-graph-store';
import { useMissionLibraryStore } from '../../stores/mission-library-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useFenceStore } from '../../stores/fence-store';
import { useDroneCanStore } from '../../stores/dronecan-store';
import { CargoSuggestionCard } from './CargoSuggestionCard';

const AUTO_CLOSE_INSTALLED_MS = 6000;

/**
 * Mounts beside TourManager: observes declarative triggers for public Hangar
 * Cargos, enforces live armed/flying suppression, and renders the single
 * CargoSuggestionCard when all 5 gates pass.
 */
export function CargoSuggestionHost() {
  const activeTriggerId = useCargoSuggestionsStore((s) => s.activeTriggerId);
  const installState = useCargoSuggestionsStore((s) => s.installState);
  const installError = useCargoSuggestionsStore((s) => s.installError);
  const dismissActive = useCargoSuggestionsStore((s) => s.dismissActive);
  const disableAll = useCargoSuggestionsStore((s) => s.disableAll);
  const installActive = useCargoSuggestionsStore((s) => s.installActive);
  const hideForSafety = useCargoSuggestionsStore((s) => s.hideForSafety);

  const catalog = useModuleStore((s) => s.catalog);
  const installedModules = useModuleStore((s) => s.modules);
  const progress = useModuleStore((s) => s.progress);
  const currentView = useNavigationStore((s) => s.currentView);
  const setView = useNavigationStore((s) => s.setView);

  // Immediately clear any active suggestion if its Cargo is already installed.
  useEffect(() => {
    if (!activeTriggerId || installState === 'installed') return;
    const active = getCargoSuggestionTrigger(activeTriggerId);
    if (active && installedModules.some((m) => m.slug === active.slug)) {
      useCargoSuggestionsStore.setState({ activeTriggerId: null, installState: 'idle', installError: null });
    }
  }, [activeTriggerId, installState, installedModules]);

  // Never evaluate any trigger until persisted settings have finished hydrating,
  // so startup hydration (e.g. decimal -> saved coordinateFormat) never looks
  // like a user action on the welcome screen.
  const settingsInitialized = useSettingsStore((s) => s._isInitialized);

  // Immediately hide any visible suggestion the moment the vehicle arms or moves.
  const armed = useTelemetryStore((s) => s.flight.armed);
  const isFlying = useTelemetryStore((s) => s.flight.isFlying);
  const groundspeed = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const relativeAlt = useTelemetryStore((s) => s.position.relativeAlt);

  useEffect(() => {
    if (!activeTriggerId) return;
    if (isVehicleArmedOrMoving({ armed, isFlying, groundspeed, relativeAlt })) {
      hideForSafety();
    }
  }, [activeTriggerId, armed, isFlying, groundspeed, relativeAlt, hideForSafety]);

  // 1. Boat vehicle connected -> Sonar Cargo
  const isConnected = useConnectionStore((s) => s.connectionState.isConnected);
  const mavType = useConnectionStore((s) => s.connectionState.mavType);
  const frameClass = useParameterStore((s) => s.parameters.get('FRAME_CLASS')?.value);
  useEffect(() => {
    if (!settingsInitialized || !isConnected) return;
    if (isBoatFrame(mavType, frameClass)) {
      offerCargoSuggestion('boat-frame-connect');
    }
  }, [settingsInitialized, isConnected, mavType, frameClass]);

  // 2. Map used in China -> Tianditu Maps Cargo (only when a map view is active)
  const mapBounds = useTelemMapBoundsStore((s) => s.bounds);
  useEffect(() => {
    if (!settingsInitialized) return;
    if (!isConnected && currentView === 'telemetry') return;
    if (isInMainlandChinaBounds(mapBounds)) {
      offerCargoSuggestion('china-map-region');
    }
  }, [settingsInitialized, isConnected, currentView, mapBounds]);

  // 3. Weather or preflight opened -> Pre-Flight Weather Briefing Cargo
  const weatherLastFetchMs = useWeatherStore((s) => s.lastFetchMs);
  useEffect(() => {
    if (!settingsInitialized) return;
    if (currentView === 'weather' || (weatherLastFetchMs !== null && isConnected)) {
      offerCargoSuggestion('weather-view-opened');
    }
  }, [settingsInitialized, currentView, weatherLastFetchMs, isConnected]);

  // 4. Grid or UTM coordinates used -> MGRS Cargo
  // Only fires on an explicit user switch in Settings after hydration (never on
  // startup hydration, and never when format is already provided by MGRS Cargo).
  // Also fired from parsePosition when a user types/pastes an unrecognized MGRS/UTM string.
  const coordinateFormat = useSettingsStore((s) => s.coordinateFormat);
  const coordBaselineRef = useRef<string | null>(null);
  useEffect(() => {
    if (!settingsInitialized) {
      coordBaselineRef.current = null;
      return;
    }
    if (coordBaselineRef.current === null) {
      coordBaselineRef.current = coordinateFormat;
      return;
    }
    const prev = coordBaselineRef.current;
    coordBaselineRef.current = coordinateFormat;
    if (prev !== coordinateFormat && isGridOrUtmCoordinateFormat(coordinateFormat)) {
      offerCargoSuggestion('grid-coords-used');
    }
  }, [settingsInitialized, coordinateFormat]);

  // 5. Empty Lua view -> Lua Graph Editor Cargo
  const luaNodeCount = useLuaGraphStore((s) => s.nodes.length);
  useEffect(() => {
    if (!settingsInitialized) return;
    if (currentView === 'lua-graph' && luaNodeCount === 0) {
      offerCargoSuggestion('lua-view-empty');
    }
  }, [settingsInitialized, currentView, luaNodeCount]);

  // 6. Second mission created -> Mission Library Cargo
  const missionCount = useMissionLibraryStore((s) => s.missions.length);
  const prevMissionCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (!settingsInitialized) {
      prevMissionCountRef.current = null;
      return;
    }
    if (prevMissionCountRef.current === null) {
      prevMissionCountRef.current = missionCount;
      return;
    }
    const grew = missionCount > prevMissionCountRef.current;
    prevMissionCountRef.current = missionCount;
    if (missionCount >= 2 && (grew || currentView === 'mission' || currentView === 'library')) {
      offerCargoSuggestion('second-mission-created');
    }
  }, [settingsInitialized, missionCount, currentView]);

  // 7. Second vehicle connected -> Fleet Vault Cargo
  const knownVehicleCount = useActiveVehicleStore((s) => Object.keys(s.knownVehicles).length);
  useEffect(() => {
    if (!settingsInitialized) return;
    if (knownVehicleCount >= 2) {
      offerCargoSuggestion('second-vehicle-connected');
    }
  }, [settingsInitialized, knownVehicleCount]);

  // 8. Geofence drawn -> Operational Volumes Cargo
  const fenceCount = useFenceStore((s) => s.polygons.length + s.circles.length);
  const fenceDirty = useFenceStore((s) => s.isDirty);
  const prevFenceCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (!settingsInitialized) {
      prevFenceCountRef.current = null;
      return;
    }
    if (prevFenceCountRef.current === null) {
      prevFenceCountRef.current = fenceCount;
      return;
    }
    const added = fenceCount > prevFenceCountRef.current;
    prevFenceCountRef.current = fenceCount;
    if (fenceCount > 0 && (added || (fenceDirty && currentView === 'mission'))) {
      offerCargoSuggestion('geofence-drawn');
    }
  }, [settingsInitialized, fenceCount, fenceDirty, currentView]);

  // 9. Log Analyzer opened -> Claude Advisor Cargo
  useEffect(() => {
    if (!settingsInitialized) return;
    if (currentView === 'logs') {
      offerCargoSuggestion('log-analyzer-opened');
    }
  }, [settingsInitialized, currentView]);

  // 10. UAV-DEV CAN node detected -> UAV-DEV Cargo
  const hasUavDevCanNode = useDroneCanStore((s) =>
    Boolean(s.state?.nodes.some((n) => n.online && isUavDevCanNodeName(n.name))),
  );
  useEffect(() => {
    if (!settingsInitialized || !isConnected) return;
    if (hasUavDevCanNode) {
      offerCargoSuggestion('uavdev-can-node');
    }
  }, [settingsInitialized, isConnected, hasUavDevCanNode]);

  // Auto-close after successful install.
  useEffect(() => {
    if (installState !== 'installed') return;
    const id = window.setTimeout(() => {
      useCargoSuggestionsStore.setState({ activeTriggerId: null, installState: 'idle', installError: null });
    }, AUTO_CLOSE_INSTALLED_MS);
    return () => window.clearTimeout(id);
  }, [installState]);

  if (!activeTriggerId) return null;
  const trigger = getCargoSuggestionTrigger(activeTriggerId);
  if (!trigger) return null;
  const cargo = catalog.find((c) => c.slug === trigger.slug);
  if (!cargo) return null;

  return (
    <CargoSuggestionCard
      trigger={trigger}
      cargo={cargo}
      installState={installState}
      installError={installError}
      progress={progress}
      onInstall={() => { void installActive(); }}
      onDismiss={dismissActive}
      onDisableAll={disableAll}
      onOpenHangar={() => {
        useCargoSuggestionsStore.setState({ activeTriggerId: null, installState: 'idle', installError: null });
        setView('modules');
      }}
    />
  );
}
