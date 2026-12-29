import { Trans, useTranslation } from 'react-i18next';
import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import {
  DockviewReact,
  DockviewReadyEvent,
  IDockviewPanelProps,
  DockviewApi,
  SerializedDockview,
  themeDark,
  themeLight,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { useResolvedTheme } from '../../hooks/useTheme';

import { MissionToolbar } from './MissionToolbar';
import { MissionStatusBar } from './MissionStatusBar';
import { MissionMapPanel } from './MissionMapPanel';
import { WaypointTablePanel } from './WaypointTablePanel';
import { AltitudeProfilePanel } from './AltitudeProfilePanel';
import { FlightPreviewPanel } from './FlightPreviewPanel';
import { useFlightPreviewStore } from '../../stores/flight-preview-store';
import { FlightInfoPanel } from './FlightInfoPanel';
import { GuidesPanel } from './GuidesPanel';
import { useMissionPanelRequestStore } from '../../stores/mission-panel-request-store';
import { SurveyConfigPanel } from '../survey/SurveyConfigPanel';
import {
  getModuleMissionPanels,
  subscribeModuleMissionPanels,
  takeWantedPanels,
} from '../../modules/module-mission-panel-registry';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { t as translate } from '../../../shared/i18n/index.js';
import { useMissionStore } from '../../stores/mission-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { useFirmwareStore } from '../../stores/firmware-store';
import { useSurveyStore } from '../../stores/survey-store';
import { useToursStore } from '../../stores/tours-store';
import { isUnsupportedF3Board, hasInavF3Support } from '../../../shared/board-mappings';
import { Map, AlertTriangle, Lightbulb, RefreshCw, Plane, Wrench } from 'lucide-react';
import { ui } from '../ui/ui-hooks';

// Reserved layout name for mission view (auto-save/restore)
const MISSION_LAYOUT_NAME = '__mission_autosave';

// Toast type
type ToastType = 'success' | 'error' | 'info';
interface Toast {
  message: string;
  type: ToastType;
}

// Component registry for dockview. Each panel is wrapped in an ErrorBoundary so
// a crash in one (e.g. a render loop on a huge mission) shows an inline message
// in that panel instead of blanking the entire window.
const components: Record<string, React.FC<IDockviewPanelProps>> = {
  MissionMapPanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundaryMap')}><MissionMapPanel /></ErrorBoundary>,
  WaypointTablePanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundaryWaypointList')}><WaypointTablePanel /></ErrorBoundary>,
  AltitudeProfilePanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundaryAltitudeProfile')}><AltitudeProfilePanel /></ErrorBoundary>,
  FlightInfoPanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundaryFlightInfo')}><FlightInfoPanel /></ErrorBoundary>,
  GuidesPanel: () => <ErrorBoundary label={translate('mission:guidesPanel.title')}><GuidesPanel /></ErrorBoundary>,
  SurveyConfigPanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundarySurveyPanel')}><SurveyConfigPanel /></ErrorBoundary>,
  FlightPreviewPanel: () => <ErrorBoundary label={translate('mission:missionPlanningView.boundaryFlightPreview')}><FlightPreviewPanel /></ErrorBoundary>,
};

/** Built-ins plus whatever cargos have registered, for the dockview registry. */
function componentsWithModules(): Record<string, React.FC<IDockviewPanelProps>> {
  const out = { ...components };
  for (const p of getModuleMissionPanels()) {
    const Body = p.component;
    out[p.key] = () => (
      <ErrorBoundary label={p.title}>
        <div style={{ height: '100%', overflow: 'auto' }}>
          <Body />
        </div>
      </ErrorBoundary>
    );
  }
  return out;
}

// Flight Preview tab: opened/closed with the preview store, docked as a
// sibling tab of the Altitude Profile.
const FLIGHT_PREVIEW_PANEL_ID = 'flightPreview';

// Ensure the Flight Info tab exists next to Waypoints. Called for fresh layouts
// and after restoring a saved one (older layouts predate this panel), so the
// panel shows up without forcing a layout reset.
function ensureFlightInfoPanel(api: DockviewApi): void {
  if (api.getPanel('flightInfo')) return;
  const refGroup = api.getPanel('waypointTable')?.group;
  api.addPanel({
    id: 'flightInfo',
    component: 'FlightInfoPanel',
    title: translate('mission:missionPlanningView.tabFlightInfo'),
    ...(refGroup ? { position: { referenceGroup: refGroup } } : {}),
  });
  // Keep Waypoints as the visible tab; Flight Info is a sibling.
  api.getPanel('waypointTable')?.api.setActive();
}

export const GUIDES_PANEL_ID = 'guides';

function ensureGuidesPanel(api: DockviewApi): void {
  if (api.getPanel(GUIDES_PANEL_ID)) return;
  const refGroup = api.getPanel('waypointTable')?.group;
  api.addPanel({
    id: GUIDES_PANEL_ID,
    component: 'GuidesPanel',
    title: translate('mission:guidesPanel.title'),
    ...(refGroup ? { position: { referenceGroup: refGroup } } : {}),
  });
  api.getPanel('waypointTable')?.api.setActive();
}

// Stable panel id for the Survey tab — opened/closed dynamically based on
// whether survey mode is active. Lives as a sibling tab next to Waypoints.
const SURVEY_PANEL_ID = 'surveyConfig';

// Default layout configuration - Map top-left, Waypoints top-right, Altitude Profile bottom
function createDefaultLayout(api: DockviewApi): void {
  // Main group - Mission Map
  const mainGroup = api.addGroup();
  api.addPanel({
    id: 'missionMap',
    component: 'MissionMapPanel',
    title: translate('mission:missionPlanningView.tabMissionMap'),
    position: { referenceGroup: mainGroup },
  });

  // Right group - Waypoint Table
  const rightGroup = api.addGroup({ direction: 'right', initialWidth: 400 });
  api.addPanel({
    id: 'waypointTable',
    component: 'WaypointTablePanel',
    title: translate('common:waypoints'),
    position: { referenceGroup: rightGroup },
  });

  // Bottom group - Altitude Profile (below the map)
  const bottomGroup = api.addGroup({
    direction: 'below',
    initialHeight: 180,
    referenceGroup: mainGroup,
  });
  api.addPanel({
    id: 'altitudeProfile',
    component: 'AltitudeProfilePanel',
    title: translate('common:altitudeProfile'),
    position: { referenceGroup: bottomGroup },
  });

  // Flight Info and Guides as sibling tabs of Waypoints.
  ensureFlightInfoPanel(api);
  ensureGuidesPanel(api);
}

// Component for when mission planning is not available
function MissionNotAvailable({ fcVariant, boardId }: { fcVariant: string; boardId: string }) {
  const { t } = useTranslation();
  const { setView } = useNavigationStore();
  const { setSelectedSource, setPendingBoardMatch } = useFirmwareStore();

  // Check if this is an F3 board (not supported by modern iNav either)
  const isF3Board = isUnsupportedF3Board(boardId);

  const handleFlashInav = async () => {
    // Save the Betaflight board ID to match against iNav boards
    const betaflightBoardId = boardId;

    // Disconnect from current board first (they'll need to reconnect in bootloader mode)
    try {
      await window.electronAPI.disconnect();
    } catch {
      // Ignore disconnect errors
    }

    // Wait for connection state to fully update
    await new Promise(resolve => setTimeout(resolve, 200));

    // Set pending board match BEFORE setting source (so fetchBoards can use it)
    if (betaflightBoardId && betaflightBoardId !== 'Unknown Board') { // i18n-exempt
      setPendingBoardMatch(betaflightBoardId);
    }

    // Pre-select iNav firmware source BEFORE navigating
    // This sets sourceExplicitlySet=true and prevents auto-detect from overriding
    // It also triggers fetchBoards which will auto-match the board
    setSelectedSource('inav');

    // Now navigate - the firmware view will see 'inav' already selected
    setView('firmware');
  };

  // F3 boards with iNav support can flash legacy iNav 2.6.1
  const canUseInavF3 = isF3Board && hasInavF3Support(boardId);

  if (isF3Board && canUseInavF3) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-base p-8">
        <div className="max-w-2xl text-center">
          {/* Icon */}
          <div className="w-24 h-24 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-orange-500/20 to-yellow-600/20 border border-orange-500/30 flex items-center justify-center">
            <Map className="w-12 h-12 text-orange-400" />
          </div>

          {/* Title */}
          <h1 className="text-2xl font-bold text-content mb-3">
            {t('mission:missionPlanningView.legacyTitle')}
          </h1>

          {/* Explanation */}
          <p className="text-content-secondary mb-6 leading-relaxed">
            <Trans
              i18nKey="mission:missionPlanningView.legacyBody"
              values={{ board: boardId }}
              components={{ board: <span className="text-orange-400 font-medium" />, fw: <span className="text-blue-400 font-medium" /> }}
            />
          </p>

          {/* Note about limitations */}
          <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-4 mb-6 text-left">
            <p className="text-yellow-400/90 text-sm">
              <Trans i18nKey="mission:missionPlanningView.legacyNote" components={{ b: <strong /> }} />
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-center gap-3">
            <button {...ui('button', { variant: 'secondary' })}
              onClick={() => setView('telemetry')}
              className="px-4 py-2 bg-surface-raised hover:bg-surface-raised text-content-secondary rounded-lg text-sm transition-colors"
            >
              {t('mission:missionPlanningView.back')}
            </button>
            <button {...ui('button', { variant: 'primary' })}
              onClick={handleFlashInav}
              className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white rounded-lg font-medium transition-all shadow-lg shadow-blue-500/25"
            >
              {t('mission:missionPlanningView.flashLegacy')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // F3 boards WITHOUT iNav support - need hardware upgrade
  if (isF3Board && !canUseInavF3) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-base p-8">
        <div className="max-w-2xl text-center">
          {/* Icon */}
          <div className="w-24 h-24 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-red-500/20 to-orange-600/20 border border-red-500/30 flex items-center justify-center">
            <AlertTriangle className="w-12 h-12 text-red-400" />
          </div>

          {/* Title */}
          <h1 className="text-2xl font-bold text-content mb-3">
            {t('mission:missionPlanningView.upgradeTitle')}
          </h1>

          {/* Explanation */}
          <p className="text-content-secondary mb-6 leading-relaxed">
            <Trans
              i18nKey="mission:missionPlanningView.upgradeBody"
              values={{ board: boardId }}
              components={{ board: <span className="text-red-400 font-medium" /> }}
            />
          </p>

          {/* Upgrade suggestions */}
          <div className="bg-surface rounded-xl border border-subtle p-4 text-left mb-6">
            <p className="text-sm text-content-secondary mb-3">{t('mission:missionPlanningView.recommendedUpgrades')}</p>
            <div className="flex flex-wrap gap-2">
              {['SpeedyBee F405 V3', 'Matek F405-SE', 'Kakute F7'].map((board) => (
                <span key={board} className="px-2 py-1 bg-surface-raised rounded text-content text-xs">
                  {board}
                </span>
              ))}
            </div>
          </div>

          {/* Actions */}
          <button {...ui('button', { variant: 'secondary' })}
            onClick={() => setView('telemetry')}
            className="px-4 py-2 bg-surface-raised hover:bg-surface-raised text-content-secondary rounded-lg text-sm transition-colors"
          >
            {t('mission:missionPlanningView.backToTelemetry')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex items-center justify-center bg-surface-base p-8">
      <div className="max-w-2xl text-center">
        {/* Icon */}
        <div className="w-24 h-24 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-orange-500/20 to-red-600/20 border border-orange-500/30 flex items-center justify-center">
          <Map className="w-12 h-12 text-orange-400" />
        </div>

        {/* Title */}
        <h1 className="text-2xl font-bold text-content mb-3">
          {t('mission:missionPlanningView.unavailableTitle')}
        </h1>

        {/* Explanation */}
        <p className="text-content-secondary mb-6 leading-relaxed">
          <Trans
            i18nKey="mission:missionPlanningView.unavailableBody"
            values={{ fc: fcVariant === 'BTFL' ? 'Betaflight' : fcVariant, board: boardId }}
            components={{ fc: <span className="text-orange-400 font-medium" />, board: <span className="text-blue-400" /> }}
          />
          {fcVariant === 'BTFL' && t('mission:missionPlanningView.betaflightNote')}
        </p>

        {/* What you can do */}
        <div className="bg-surface rounded-xl border border-subtle p-6 text-left mb-6">
          <h3 className="text-sm font-medium text-content mb-4 flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-amber-400 inline" /> {t('mission:missionPlanningView.optionsTitle')}
          </h3>
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-500/20 flex items-center justify-center shrink-0">
                <RefreshCw className="w-5 h-5 text-blue-400" />
              </div>
              <div>
                <h4 className="font-medium text-blue-400">{t('mission:missionPlanningView.flashInavTitle')}</h4>
                <p className="text-sm text-content-secondary">
                  <Trans i18nKey="mission:missionPlanningView.flashInavBody" components={{ hl: <span className="text-content-secondary" /> }} />
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-green-500/20 flex items-center justify-center shrink-0">
                <Plane className="w-5 h-5 text-green-400" />
              </div>
              <div>
                <h4 className="font-medium text-green-400">{t('mission:missionPlanningView.ardupilotTitle')}</h4>
                <p className="text-sm text-content-secondary">
                  {t('mission:missionPlanningView.ardupilotBody')}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Supported boards */}
        <div className="text-sm text-content-secondary">
          <p className="mb-2">{t('mission:missionPlanningView.supportedBoards')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {['Pixhawk', 'Cube', 'Matek F405-WSE', 'Kakute F7', t('mission:missionPlanningView.anyInavBoard')].map((board) => (
              <span key={board} className="px-2 py-1 bg-surface-raised rounded text-content-secondary text-xs">
                {board}
              </span>
            ))}
          </div>
        </div>

        {/* Quick actions */}
        <div className="flex items-center justify-center gap-3 mt-8">
          <button {...ui('button', { variant: 'primary' })}
            onClick={handleFlashInav}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-medium transition-colors"
          >
            {t('mission:missionPlanningView.flashInavTitle')}
          </button>
          <button {...ui('button', { variant: 'secondary' })}
            onClick={() => setView('telemetry')}
            className="px-4 py-2 bg-surface-raised hover:bg-surface-raised text-content-secondary rounded-lg text-sm transition-colors"
          >
            {t('mission:missionPlanningView.backToTelemetry')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MissionPlanningView() {
  const apiRef = useRef<DockviewApi | null>(null);
  const resolvedTheme = useResolvedTheme();
  const { connectionState } = useConnectionStore();
  const { lastSuccessMessage, error, clearLastSuccessMessage, missionItems, fetchMission, isLoading } = useMissionStore();
  const surveyIsActive = useSurveyStore((s) => s.isActive);
  const deactivateSurvey = useSurveyStore((s) => s.deactivateSurvey);
  const surveyGeneratorError = useSurveyStore((s) => s.generatorError);
  const [toast, setToast] = useState<Toast | null>(null);
  const [layoutLoaded, setLayoutLoaded] = useState(false);

  // Check if mission planning is supported
  // Betaflight (BTFL) does NOT support missions
  // iNav (INAV) DOES support missions
  // MAVLink (ArduPilot) DOES support missions
  const isMspBetaflight = connectionState.protocol === 'msp' && connectionState.fcVariant === 'BTFL';
  const isMspCleanflight = connectionState.protocol === 'msp' && connectionState.fcVariant === 'CLFL';
  const missionPlanningUnavailable = isMspBetaflight || isMspCleanflight;

  // ALL HOOKS MUST BE CALLED BEFORE ANY EARLY RETURNS
  // React requires hooks to be called in the same order every render

  // Watch for success messages from store
  useEffect(() => {
    if (lastSuccessMessage) {
      setToast({ message: lastSuccessMessage, type: 'success' });
      clearLastSuccessMessage();
    }
  }, [lastSuccessMessage, clearLastSuccessMessage]);

  // Watch for errors from store
  useEffect(() => {
    if (error) {
      setToast({ message: error, type: 'error' });
    }
  }, [error]);

  // Surface survey generator failures (KML import, area-editor "send", or a
  // drawn polygon) as a toast. A failing engine - e.g. a remote generator with
  // missing credentials - otherwise sets generatorError silently and the mission
  // view just shows nothing, which reads as "import did nothing".
  useEffect(() => {
    if (surveyGeneratorError) {
      setToast({ message: surveyGeneratorError, type: 'error' });
    }
  }, [surveyGeneratorError]);

  // Auto-dismiss the toast. Keyed on the toast itself (not the source message)
  // so clearing lastSuccessMessage can't cancel the timer before it fires -
  // that race left the "Recovered N waypoints" toast stuck on screen.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.type === 'error' ? 5000 : 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Add/remove the Survey panel as a tab next to Waypoints whenever survey
  // mode toggles. We attach it to the same group as the waypoint table so it
  // becomes a sibling tab (user can switch between Waypoints / Survey) rather
  // than carving out additional screen real estate. When survey mode ends we
  // remove the panel and let dockview restore focus to Waypoints.
  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;
    const api = apiRef.current;
    const existing = api.getPanel(SURVEY_PANEL_ID);

    if (surveyIsActive && !existing) {
      const waypointPanel = api.getPanel('waypointTable');
      const refGroup = waypointPanel?.group;
      api.addPanel({
        id: SURVEY_PANEL_ID,
        component: 'SurveyConfigPanel',
        title: translate('common:survey'),
        ...(refGroup ? { position: { referenceGroup: refGroup } } : {}),
      });
      // Focus the new tab so the user lands on it after starting survey mode.
      api.getPanel(SURVEY_PANEL_ID)?.api.setActive();
    } else if (!surveyIsActive && existing) {
      api.removePanel(existing);
    }
  }, [surveyIsActive, layoutLoaded]);

  // Cargo panels: the registry can change at any time (a module installed or
  // removed), so the dockview component map is rebuilt with it.
  const [moduleRev, setModuleRev] = useState(0);
  useEffect(() => subscribeModuleMissionPanels(() => setModuleRev((n) => n + 1)), []);
  const dockComponents = useMemo(
    () => componentsWithModules(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moduleRev],
  );

  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;
    const api = apiRef.current;
    for (const key of takeWantedPanels()) {
      const panel = getModuleMissionPanels().find((p) => p.key === key);
      if (!panel) continue;
      const existing = api.getPanel(key);
      if (existing) {
        existing.api.setActive();
        continue;
      }
      const refGroup = api.getPanel('waypointTable')?.group;
      api.addPanel({
        id: key,
        component: key,
        title: panel.title,
        ...(refGroup ? { position: { referenceGroup: refGroup } } : {}),
      });
      api.getPanel(key)?.api.setActive();
    }
  }, [moduleRev, layoutLoaded]);

  // Closing the Survey tab manually should also exit survey mode — otherwise
  // the add/remove effect above would just re-create it on the next render.
  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;
    const api = apiRef.current;
    const disposable = api.onDidRemovePanel((panel) => {
      if (panel.id === SURVEY_PANEL_ID && useSurveyStore.getState().isActive) {
        deactivateSurvey();
      }
      if (panel.id === FLIGHT_PREVIEW_PANEL_ID && useFlightPreviewStore.getState().isActive) {
        useFlightPreviewStore.getState().close();
      }
    });
    return () => disposable.dispose();
  }, [layoutLoaded, deactivateSurvey]);

  // Flight Preview tab follows the preview store, next to the Altitude Profile.
  const flightPreviewActive = useFlightPreviewStore((s) => s.isActive);
  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;
    const api = apiRef.current;
    const existing = api.getPanel(FLIGHT_PREVIEW_PANEL_ID);
    if (flightPreviewActive && !existing) {
      const refGroup = api.getPanel('altitudeProfile')?.group;
      api.addPanel({
        id: FLIGHT_PREVIEW_PANEL_ID,
        component: 'FlightPreviewPanel',
        title: translate('mission:missionPlanningView.tabFlightPreview'),
        ...(refGroup ? { position: { referenceGroup: refGroup } } : {}),
      });
      api.getPanel(FLIGHT_PREVIEW_PANEL_ID)?.api.setActive();
    } else if (!flightPreviewActive && existing) {
      api.removePanel(existing);
    }
  }, [flightPreviewActive, layoutLoaded]);

  // The Flight Info tour highlights that panel, but dockview drops inactive tab
  // content from the DOM, so bring the tab forward when its tour starts.
  const activeTourId = useToursStore((s) => s.activeTourId);
  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;
    if (activeTourId === 'flight-info-alpha32-5') {
      apiRef.current.getPanel('flightInfo')?.api.setActive();
    }
  }, [activeTourId, layoutLoaded]);

  // Auto-save layout when it changes
  useEffect(() => {
    if (!apiRef.current || !layoutLoaded) return;

    const handleLayoutChange = () => {
      if (apiRef.current) {
        const data = apiRef.current.toJSON();
        window.electronAPI?.saveLayout(MISSION_LAYOUT_NAME, data);
      }
    };

    // Subscribe to layout changes
    const disposable = apiRef.current.onDidLayoutChange(handleLayoutChange);

    return () => {
      disposable.dispose();
    };
  }, [layoutLoaded]);

  // Auto-fetch mission from board when connected (if store is empty)
  // Track previous connection state to detect new connections
  const prevConnectedRef = useRef(false);
  useEffect(() => {
    const isConnected = connectionState.isConnected;
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = isConnected;

    // Only fetch on new connection (transition from disconnected to connected)
    // Don't fetch if we already have mission items (user might be working on something)
    // Don't fetch if Betaflight/Cleanflight (no mission support)
    const shouldFetch = isConnected && !wasConnected &&
                        missionItems.length === 0 &&
                        !isLoading &&
                        !missionPlanningUnavailable;

    if (shouldFetch) {
      // Small delay to let connection stabilize
      const timer = setTimeout(() => {
        fetchMission();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [connectionState.isConnected, missionItems.length, isLoading, missionPlanningUnavailable, fetchMission]);

  const panelRequest = useMissionPanelRequestStore((s) => s.request);
  useEffect(() => {
    const api = apiRef.current;
    if (!panelRequest || !api) return;
    if (panelRequest.id === GUIDES_PANEL_ID) ensureGuidesPanel(api);
    api.getPanel(panelRequest.id)?.api.setActive();
  }, [panelRequest]);

  const onReady = useCallback(async (event: DockviewReadyEvent) => {
    apiRef.current = event.api;

    // Try to load saved mission layout
    try {
      const savedLayout = await window.electronAPI?.getLayout(MISSION_LAYOUT_NAME);
      if (savedLayout?.data) {
        event.api.fromJSON(savedLayout.data as SerializedDockview);
        // Saved layouts from before this panel existed won't include it.
        ensureFlightInfoPanel(event.api);
        ensureGuidesPanel(event.api);
        setLayoutLoaded(true);
        return;
      }
    } catch (e) {
      console.warn('Failed to load saved mission layout:', e);
    }

    // Create default layout if no saved layout
    createDefaultLayout(event.api);
    setLayoutLoaded(true);
  }, []);

  const handleResetLayout = useCallback(() => {
    if (!apiRef.current) return;
    apiRef.current.clear();
    createDefaultLayout(apiRef.current);
    // Save the reset layout
    const data = apiRef.current.toJSON();
    window.electronAPI?.saveLayout(MISSION_LAYOUT_NAME, data);
  }, []);

  // Show toast for file operations
  const showToast = useCallback((message: string, type: ToastType) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // EARLY RETURNS - After all hooks have been called

  // If connected to Betaflight, show "Not Available" message
  if (connectionState.isConnected && missionPlanningUnavailable) {
    return (
      <MissionNotAvailable
        fcVariant={connectionState.fcVariant || translate('common:unknown')}
        boardId={connectionState.boardId || 'Unknown Board'} // i18n-exempt
      />
    );
  }

  return (
    <div className="h-full flex flex-col relative">
      {/* Mission Toolbar */}
      <MissionToolbar onResetLayout={handleResetLayout} showToast={showToast} />

      {/* Dockview container */}
      <div className="flex-1">
        <DockviewReact
          components={dockComponents}
          onReady={onReady}
          theme={resolvedTheme === 'light' ? themeLight : themeDark}
          className="h-full"
        />
      </div>

      {/* Status bar */}
      <MissionStatusBar />

      {/* Toast notification - positioned at top center */}
      {toast && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 z-[1000] pointer-events-none">
          <div className={`px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 pointer-events-auto ${
            toast.type === 'success' ? 'bg-emerald-900/90 border border-emerald-500/50 on-dark text-emerald-300' :
            toast.type === 'error' ? 'bg-red-900/90 border border-red-500/50 on-dark text-red-300' :
            'bg-blue-900/90 border border-blue-500/50 on-dark text-blue-300'
          }`}>
            {toast.type === 'success' && (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            )}
            {toast.type === 'error' && (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            )}
            {toast.type === 'info' && (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
            <span className="text-sm font-medium">{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
