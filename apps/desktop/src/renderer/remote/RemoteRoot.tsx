/**
 * RemoteRoot — production mobile/tablet web shell for ArduDeck Remote Deck.
 *
 * URL: http://<lan-ip>:<port>/remote.html?view=<views>[&theme=dark|light][&sat=1][&lang=en][&autostart=1]#k=<secret>
 *
 * Features:
 * - Single (`?view=svt`, `?view=attitude`, `?view=map`) or multi-panel (`?view=svt,battery,altitude`) layouts
 * - Edge-to-edge SyntheticVisionView for `svt` with WebGL context-loss auto-recovery (iOS Safari backgrounding)
 * - Per-panel ErrorBoundary so one failing panel never blanks the rest of the deck
 * - Local-only multi-vehicle selector (reads per-vehicle fleet telemetry without changing the laptop's active vehicle)
 * - Full i18n across all 8 locales + iPhone notch/home-bar safe-area insets
 * - Tap-to-start unlocking keep-awake (Wake Lock / NoSleep) and fullscreen (hidden on iOS where unsupported)
 * - High-contrast IFR stale-telemetry / link-lost / host-disconnected banner
 * - Auto-reconnect with automatic one-shot state re-hydration + MSP/iNav telemetry listeners
 */

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getDetachedComponent } from '../detached/component-registry';
import { useDetachedSubscriptions } from '../detached/useDetachedSubscriptions';
import { SyntheticVisionView } from '../components/camera/SyntheticVisionView';
import { useCameraStore } from '../stores/camera-store';
import { applyActiveSelectionFromBroadcast, useFleetVehicles } from '../hooks/useFleet';
import { initializeSettings } from '../stores/settings-store';
import { useConnectionStore } from '../stores/connection-store';
import { useActiveVehicleStore } from '../stores/active-vehicle-store';
import { useMissionStore } from '../stores/mission-store';
import { setupMspTelemetryListeners } from '../stores/msp-telemetry-store';
import { useTheme } from '../hooks/useTheme';
import { applyViewSettingsMirrorSnapshot } from '../utils/view-settings-mirror';
import { applyMapOverlaysMirror, followMapOverlaysMirror } from '../utils/map-overlays-mirror';
import { GlobalTooltip } from '../components/GlobalTooltip';
import { getRemoteDeckClient, remoteSecret, type RemoteLinkState } from './remote-api';
import {
  createKeepAwake,
  isFullscreenSupported,
  requestFullscreenSafe,
  toggleFullscreenSafe,
} from './nosleep';
import { ResizableDeckLayout } from './ResizableDeckLayout';
import { RemoteInstrumentVariantSlot } from './RemoteInstrumentVariantSlot';
import { PhoneCanvas } from './PhoneCanvas';
import './remote.css';

/** Panels whose internal controls issue flight commands — render strictly read-only on phones. */
const COMMAND_ONLY_PANELS = new Set(['flight-mode', 'flight-control', 'rtk']);

interface RemoteQuery {
  views: string[];
  token: string;
  theme: 'dark' | 'light' | null;
  title: string;
  props: Record<string, unknown>;
  autostart: boolean;
  sat: boolean;
  /** The desktop's own preview frame (it alone may enter edit mode). */
  preview: boolean;
  /** Free-form instrument canvas arranged on the desktop (the map's instrument engine). */
  canvas: boolean;
  /** The canvas as the desktop's editor (only inside the desktop preview). */
  edit: boolean;
}

function parseRemoteQuery(): RemoteQuery {
  const p = new URLSearchParams(window.location.search);
  const rawView = (p.get('view') ?? p.get('componentId') ?? '').trim();
  const views = rawView
    ? rawView
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const token = remoteSecret(window.location);
  const themeRaw = p.get('theme');
  const theme = themeRaw === 'light' || themeRaw === 'dark' ? themeRaw : null;
  const title = p.get('title') ?? (views.length > 0 ? `ArduDeck · ${views.join(' + ')}` : 'ArduDeck Remote');
  const autostart = p.get('autostart') === '1';
  const sat = p.get('sat') === '1';
  let props: Record<string, unknown> = {};
  const propsRaw = p.get('props');
  if (propsRaw) {
    try {
      const parsed = JSON.parse(propsRaw);
      if (parsed && typeof parsed === 'object') props = parsed as Record<string, unknown>;
    } catch {
      // Ignore malformed JSON props.
    }
  }
  const preview = p.get('preview') === '1';
  const canvas = p.get('canvas') === '1';
  const edit = canvas && preview && p.get('edit') === '1';
  return { views, token, theme, title, props, autostart, sat, preview, canvas, edit };
}

interface ErrorBoundaryProps {
  panelId: string;
  errorTitle: string;
  reloadLabel: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  resetKey: number;
}

/** Isolates crashes in one panel slot (e.g. mobile WebGL loss) so sibling instruments stay live. */
class PanelErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, resetKey: 0 };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(_err: Error, _info: ErrorInfo): void {
    // Error UI provides one-tap reload; nothing to report to main.
  }

  private handleReload = () => {
    this.setState((prev) => ({ hasError: false, resetKey: prev.resetKey + 1 }));
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center gap-2 bg-surface-base text-content p-4 text-center">
          <div className="text-sm font-medium">{this.props.errorTitle}</div>
          <div className="text-xs text-content-tertiary">{this.props.panelId}</div>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-1 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium active:scale-95 transition"
          >
            {this.props.reloadLabel}
          </button>
        </div>
      );
    }
    return <div key={this.state.resetKey} className="h-full w-full">{this.props.children}</div>;
  }
}

/** Edge-to-edge Garmin-SVT 3D view + HUD with automatic WebGL context-loss recovery for iOS Safari. */
function SvtRemotePanel(): JSX.Element {
  const fleet = useFleetVehicles();
  const activeKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const lockedKey = useCameraStore((s) => s.lockedVehicleKey);
  const osd = useCameraStore((s) => s.osd);
  const targetKey = lockedKey ?? activeKey;
  const vehicle = useMemo(() => fleet.find((v) => v.key === targetKey) ?? null, [fleet, targetKey]);
  const hostRef = useRef<HTMLDivElement>(null);
  const [remountKey, setRemountKey] = useState(0);
  const contextLostRef = useRef(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onLost = (e: Event) => {
      e.preventDefault();
      contextLostRef.current = true;
      if (document.visibilityState === 'visible') {
        timer = setTimeout(() => {
          contextLostRef.current = false;
          setRemountKey((k) => k + 1);
        }, 350);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && contextLostRef.current) {
        contextLostRef.current = false;
        setRemountKey((k) => k + 1);
      }
    };
    el.addEventListener('webglcontextlost', onLost, true);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      el.removeEventListener('webglcontextlost', onLost, true);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return (
    <div ref={hostRef} className="h-full w-full overflow-hidden bg-black">
      <SyntheticVisionView key={remountKey} vehicle={vehicle} isPrimary osd={osd} />
    </div>
  );
}

function RemotePanelSlot({
  viewId,
  props,
}: {
  viewId: string;
  props: Record<string, unknown>;
}): JSX.Element {
  const { t } = useTranslation();
  if (viewId === 'svt') {
    return <SvtRemotePanel />;
  }
  const def = getDetachedComponent(viewId);
  if (!def) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-surface-base text-content-secondary p-6 text-center">
        <div>
          <div className="text-base font-medium text-content mb-1">
            {t('map:remoteDeck.phone.unknownInstrument')}
          </div>
          <div className="text-xs text-content-tertiary">
            {t('map:remoteDeck.phone.unknownInstrumentHint', { id: viewId })}
          </div>
        </div>
      </div>
    );
  }
  const PanelComponent = def.Component;
  const readOnly = COMMAND_ONLY_PANELS.has(viewId);
  return (
    <RemoteInstrumentVariantSlot
      viewId={viewId}
      renderPanel={() => (
        <div className={`h-full w-full ${readOnly ? 'remote-deck-readonly-slot' : ''}`}>
          <PanelComponent {...props} />
        </div>
      )}
    />
  );
}

export function RemoteRoot(): JSX.Element {
  const { t } = useTranslation();
  const query = useMemo(parseRemoteQuery, []);
  const client = getRemoteDeckClient();
  const [link, setLink] = useState<RemoteLinkState>(() =>
    client?.getLinkState() ?? {
      status: query.token ? 'connecting' : 'auth-error',
      lastMessageAt: 0,
      stale: false,
      staleMs: 0,
      connectCount: 0,
    },
  );
  const [started, setStarted] = useState<boolean>(query.autostart);
  const [showConnectHint, setShowConnectHint] = useState(false);
  const svtSatellite = useCameraStore((s) => s.svtSatellite);
  const vehicles = useFleetVehicles();
  const activeVehicleKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const keepAwakeRef = useRef(createKeepAwake());
  const prevConnectCount = useRef(0);
  const canFullscreen = useMemo(isFullscreenSupported, []);

  // Apply URL theme and optional satellite flag immediately so there is no flash.
  useEffect(() => {
    if (query.theme === 'light') document.documentElement.classList.add('light');
    else if (query.theme === 'dark') document.documentElement.classList.remove('light');
    if (query.sat) useCameraStore.getState().setSvtSatellite(true);
  }, [query.theme, query.sat]);

  useEffect(() => {
    document.title = query.title;
  }, [query.title]);

  useEffect(() => {
    initializeSettings();
  }, []);

  useTheme();
  useDetachedSubscriptions();

  // Mirror MSP/iNav telemetry updates alongside MAVLink subscriptions.
  useEffect(() => setupMspTelemetryListeners(), []);

  // Apply live SVT/HUD/instrument/display setting updates pushed from the laptop.
  useEffect(() => {
    const off = window.electronAPI?.onViewSettingsMirror?.((snap) => {
      applyViewSettingsMirrorSnapshot(snap, { instruments: !query.canvas });
    });
    return () => {
      off?.();
    };
  }, []);

  // Subscribe to WebSocket link health / staleness updates.
  useEffect(() => {
    if (!client) return;
    return client.subscribeLink(setLink);
  }, [client]);

  // If the phone still hasn't reached the laptop after 10s (e.g. guest WiFi client isolation),
  // explain how to fix it by switching to the phone's hotspot.
  useEffect(() => {
    if (link.status === 'connected' || link.lastMessageAt > 0 || link.status === 'kicked' || !query.token) {
      setShowConnectHint(false);
      return;
    }
    const timer = setTimeout(() => setShowConnectHint(true), 10_000);
    return () => clearTimeout(timer);
  }, [link.status, link.lastMessageAt, query.token]);

  // Re-hydrate one-shot stores whenever the WebSocket reconnects.
  useEffect(() => {
    if (link.connectCount === 0 || link.connectCount === prevConnectCount.current) return;
    prevConnectCount.current = link.connectCount;
    const api = window.electronAPI;
    if (!api) return;
    void api.getConnectionState?.().then((state) => {
      if (state) useConnectionStore.getState().setConnectionState(state);
    }).catch(() => {});
    void api.listVehicles?.().then((v) => {
      useActiveVehicleStore.getState().hydrate(v);
    }).catch(() => {});
    void api.requestMissionMirror?.().then((snap) => {
      if (snap) useMissionStore.getState().applyMissionMirror(snap);
    }).catch(() => {});
    void api.requestViewSettingsMirror?.().then((snap) => {
      if (snap) applyViewSettingsMirrorSnapshot(snap, { instruments: !query.canvas });
    }).catch(() => {});
    void (api as { requestMapOverlaysMirror?: () => Promise<unknown> }).requestMapOverlaysMirror?.().then(applyMapOverlaysMirror).catch(() => {});
  }, [link.connectCount]);

  useEffect(() => followMapOverlaysMirror(), []);

  // Clean up keep-awake on unmount.
  useEffect(() => {
    const controller = keepAwakeRef.current;
    return () => controller.disable();
  }, []);

  const handleStart = useCallback(() => {
    setStarted(true);
    void keepAwakeRef.current.enable();
    void requestFullscreenSafe();
  }, []);

  // Local-only vehicle switch: updates ONLY this phone's store & seeds flat telemetry from
  // useFleetTelemetryStore. Never calls setActiveVehicle so the laptop's active vehicle is untouched.
  const handleSelectLocalVehicle = useCallback(
    (key: string) => {
      const target = vehicles.find((v) => v.key === key);
      if (!target) return;
      applyActiveSelectionFromBroadcast(target.transportId, target.key);
    },
    [vehicles],
  );

  const views = query.views;

  if (!query.token) {
    return (
      <div className="remote-deck-root h-dvh w-screen flex items-center justify-center bg-surface-base text-content p-6 text-center">
        <div className="max-w-sm space-y-2">
          <div className="text-lg font-semibold">{t('map:remoteDeck.phone.missingTokenTitle')}</div>
          <div className="text-sm text-content-secondary">{t('map:remoteDeck.phone.missingTokenHint')}</div>
        </div>
      </div>
    );
  }

  if (views.length === 0 && !query.canvas) {
    return (
      <div className="remote-deck-root h-dvh w-screen flex items-center justify-center bg-surface-base text-content p-6 text-center">
        <div className="max-w-sm space-y-2">
          <div className="text-lg font-semibold">{t('map:remoteDeck.phone.noViewTitle')}</div>
          <div className="text-sm text-content-secondary">{t('map:remoteDeck.phone.noViewHint')}</div>
        </div>
      </div>
    );
  }

  const renderPanel = (viewId: string, idx: number) => (
    <div key={`${viewId}-${idx}`} className="h-full w-full bg-surface-base relative overflow-hidden">
      <PanelErrorBoundary
        panelId={viewId}
        errorTitle={t('map:remoteDeck.phone.panelErrorTitle')}
        reloadLabel={t('map:remoteDeck.phone.reloadPanel')}
      >
        <RemotePanelSlot viewId={viewId} props={views.length === 1 ? query.props : {}} />
      </PanelErrorBoundary>
    </div>
  );

  const showStaleBanner = link.stale || link.status === 'reconnecting' || link.status === 'kicked' || showConnectHint;
  const staleSec = (link.staleMs / 1000).toFixed(1);

  return (
    <div className="remote-deck-root h-dvh w-screen overflow-hidden bg-surface-base text-content relative flex flex-col">
      {/* High-contrast IFR warning whenever >1s elapses without a server heartbeat or host disconnects. */}
      {showStaleBanner && (
        <div
          role="alert"
          className="z-[3000] flex-shrink-0 bg-red-600 text-white px-3 pb-2 text-center text-xs sm:text-sm font-semibold tracking-wide flex flex-col items-center justify-center gap-1 shadow-lg"
          style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))' }}
        >
          <div className="flex items-center justify-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-white animate-pulse" />
            <span>
              {link.status === 'kicked'
                ? t('map:remoteDeck.phone.disconnectedByHost')
                : link.status === 'reconnecting' || showConnectHint
                  ? link.lastMessageAt > 0
                    ? t('map:remoteDeck.phone.linkLostAge', { seconds: staleSec })
                    : t('map:remoteDeck.phone.reconnecting')
                  : t('map:remoteDeck.phone.telemetryStale', { seconds: staleSec })}
            </span>
            {link.status === 'kicked' && client && (
              <button
                type="button"
                onClick={() => client.reconnect()}
                className="ml-2 px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white text-xs font-medium"
              >
                {t('map:remoteDeck.phone.reconnect')}
              </button>
            )}
          </div>
          {showConnectHint && (
            <div className="text-[11px] font-normal text-white/90 max-w-md leading-snug">
              {t('map:remoteDeck.phone.connectHint')}
            </div>
          )}
        </div>
      )}

      {/* The desktop-arranged rows when the link carries a layout, otherwise the automatic touch-resizable composition. */}
      {query.canvas ? (
        <PhoneCanvas
          edit={query.edit}
          renderBackground={(bg) => (bg === 'none' ? null : renderPanel(bg, 0))}
        />
      ) : (
        <ResizableDeckLayout views={views} resizeLabel={t('map:remoteDeck.phone.resizePanel')} renderPanel={renderPanel} />
      )}

      {/* Compact top-right corner controls (status dot, local vehicle picker, SAT toggle, fullscreen). */}
      {started && (
        <div
          className="fixed z-[2500] flex items-center gap-1.5 pointer-events-auto"
          style={{
            top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
            right: 'calc(env(safe-area-inset-right, 0px) + 8px)',
          }}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              link.status === 'connected' && !link.stale
                ? 'bg-emerald-500'
                : link.status === 'connecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-red-500 animate-pulse'
            }`}
            title={
              link.status === 'connected' && !link.stale
                ? t('map:remoteDeck.phone.liveTelemetry')
                : t('map:remoteDeck.phone.delayedTelemetry')
            }
          />
          {vehicles.length > 1 && (
            <select
              aria-label={t('map:remoteDeck.phone.vehicleLabel')}
              value={activeVehicleKey ?? vehicles[0]?.key ?? ''}
              onChange={(e) => handleSelectLocalVehicle(e.target.value)}
              className="h-7 px-1.5 rounded-md bg-black/60 text-white text-[11px] font-medium backdrop-blur-sm border border-white/20 outline-none"
            >
              {vehicles.map((v) => (
                <option key={v.key} value={v.key} className="bg-neutral-900 text-white">
                  {v.label}
                </option>
              ))}
            </select>
          )}
          {(views.includes('svt') || query.canvas) && (
            <button
              type="button"
              onClick={() => useCameraStore.getState().setSvtSatellite(!svtSatellite)}
              aria-label={t('map:remoteDeck.phone.toggleSatellite')}
              className={`h-7 px-2 rounded-md text-[10px] font-semibold tracking-wide backdrop-blur-sm border transition-colors ${
                svtSatellite
                  ? 'bg-blue-600/85 text-white border-blue-400/50'
                  : 'bg-black/50 text-white/80 hover:text-white hover:bg-black/75 border-white/15'
              }`}
            >
              {t('map:remoteDeck.phone.satelliteShort')}
            </button>
          )}
          {canFullscreen && (
            <button
              type="button"
              onClick={() => void toggleFullscreenSafe()}
              aria-label={t('map:remoteDeck.phone.toggleFullscreen')}
              className="h-7 w-7 rounded-md bg-black/50 text-white/80 hover:text-white hover:bg-black/75 backdrop-blur-sm border border-white/15 flex items-center justify-center transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"
                />
              </svg>
            </button>
          )}
        </div>
      )}

      {/* Tap-to-start overlay: required by mobile browsers to unlock keep-awake + fullscreen. */}
      {!started && (
        <button
          type="button"
          onClick={handleStart}
          className="fixed inset-0 z-[2800] bg-black/70 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-white cursor-pointer"
        >
          <div className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 transition font-semibold text-base shadow-xl">
            {t('map:remoteDeck.phone.tapToStart')}
          </div>
          <div className="text-xs text-white/75 max-w-xs text-center">
            {t('map:remoteDeck.phone.tapSubtitle', { views: query.canvas ? t('map:remoteDeck.title') : views.join(' + ') })}
          </div>
        </button>
      )}

      <GlobalTooltip />
    </div>
  );
}
