/**
 * Camera panel — detachable, theme-aware, single- and multi-vehicle aware.
 *
 * View modes (toggleable in the chrome):
 *  - Follow: shows the active vehicle's live feed and auto-switches when the
 *    fleet selection changes. A lock pin freezes the panel to one vehicle, so
 *    you can pop out several windows and lock each = a video wall.
 *  - Grid: tiles every vehicle that has a configured feed; the active one is
 *    highlighted and clicking a tile makes that vehicle active.
 *
 * The detach/pin/dock-back chrome and theme sync come from the existing
 * detached-window system — this component only fills its container.
 */

import { ui } from '../ui/ui-hooks';
import { useEffect, useMemo, useState } from 'react';
import { FcOsdPicker } from './FcOsdPicker';
import { SvtImageryPicker, SvtBuildingsPicker, Svt3dTilesPicker } from './svt/SvtImageryPicker';
import { ArrowLeftRight, Camera, Circle, Columns2, Film, Layers, LayoutGrid, PictureInPicture2, RotateCw, SlidersHorizontal, Square } from 'lucide-react';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useHudStore } from '../../stores/hud-store';
import { useConnectionStore } from '../../stores/connection-store';
import { resolveHudProfile } from './hud/hud-config';
import { useFleetVehicles, type FleetVehicle } from '../../hooks/useFleet';
import { secondaryFeedId, useCameraStore } from '../../stores/camera-store';
import type { OsdLayers, CameraRenderMode, CameraFeedLayout, CameraSourceConfig } from '../../../shared/camera-types';
import { CameraView } from './CameraView';
import { SyntheticVisionView } from './SyntheticVisionView';
import { CameraSourceMenu } from './CameraSourceMenu';
import { CameraSettingsDialog } from './settings/CameraSettingsDialog';
import { GimbalPad } from './GimbalPad';
import { VisionStreamControl } from './VisionStream';
import { VisionSticksToggle } from './VisionSticks';
import { CameraSourceSwitch } from './CameraSourceSwitch';
import { VideoLinkBanner } from './VideoLinkBanner';
import { describePeers } from './webrtc-diag';
import { MediaGallery } from './MediaGallery';
import { Trans, useTranslation } from 'react-i18next';
import { orientationOf } from '../../../shared/camera-orientation';

// Partial: the `waypoints` OSD layer has no toggle here. The 3D waypoints follow the HUD
// widget of the same name, listed with the other world layers below.
const OSD_LABEL_KEYS: Partial<Record<keyof OsdLayers, string>> = {
  cornerTelemetry: 'common:telemetry',
  crosshair: 'camera:panel.osdCrosshair',
  northIndicator: 'common:compass',
  frameCenterCoords: 'camera:panel.osdCenterCoords',
  artificialHorizon: 'camera:panel.osdHorizon',
  hud: 'camera:panel.osdFlightHud',
};

/** What is placed in the world over the picture, video and terrain alike. */
const WORLD_LAYERS = ['waypoints', 'homePath', 'markers', 'guides', 'fenceHome', 'wpTunnel'] as const;

const ICON_BTN =
  'flex h-6 w-6 items-center justify-center rounded text-content-secondary hover:bg-surface-raised disabled:opacity-40';

function MenuItem({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] text-content hover:bg-surface-raised"
    >
      {children}
    </button>
  );
}

export function CameraPanel() {
  const { t } = useTranslation();
  const activeVehicleKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const setActive = useActiveVehicleStore((s) => s.setActive);
  const fleet = useFleetVehicles();

  const store = useCameraStore();
  const { viewMode, renderMode, syntheticFallback, lockedVehicleKey, osd, gridCols } = store;

  const [showSources, setShowSources] = useState(false);
  const [settingsSourceId, setSettingsSourceId] = useState<string | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showOsdMenu, setShowOsdMenu] = useState(false);
  const hudOverlays = useHudStore((st) => st.config.overlays);
  const setHudOverlay = useHudStore((st) => st.setOverlay);
  const toggleWidget = useHudStore((st) => st.toggleWidget);
  const hudProfile = useHudStore((st) => st.config.profile);
  const mavType = useConnectionStore((st) => st.connectionState.mavType);
  const groundHud = resolveHudProfile(hudProfile, mavType) === 'ground';
  const worldLayers = useHudStore((st) => (groundHud ? st.config.widgetsGround : st.config.widgets));
  const [recordingSourceId, setRecordingSourceId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; filePath?: string } | null>(null);
  const [showGallery, setShowGallery] = useState(false);
  const [mediaCount, setMediaCount] = useState(0);
  const refreshMediaCount = () => { void window.electronAPI.cameraMediaList().then((l) => setMediaCount(l.length)); };
  useEffect(refreshMediaCount, []);
  const [installing, setInstalling] = useState(false);
  const [installLog, setInstallLog] = useState<string | null>(null);

  const handleInstallEngine = async () => {
    setInstalling(true);
    const off = window.electronAPI.onCameraEngineInstallLog((line) => setInstallLog(line));
    try {
      const status = await window.electronAPI.cameraEngineInstall();
      store.setEngineStatus(status);
    } finally {
      off();
      setInstalling(false);
      setInstallLog(null);
    }
  };

  // Mirror MAVLink camera/gimbal discovery into the store.
  useEffect(() => {
    const offVid = window.electronAPI.onCameraVideoStreamInfo((i) => store.recordVideoStream(i));
    const offAtt = window.electronAPI.onCameraGimbalAttitude((a) => store.recordGimbalAttitude(a));
    const offInfo = window.electronAPI.onCameraGimbalInfo((i) => store.recordGimbalInfo(i));
    void window.electronAPI.cameraEngineStatus().then((s) => store.setEngineStatus(s));
    return () => { offVid(); offAtt(); offInfo(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Transport ids rotate on reconnect, orphaning exact-key lookups.
  const fleetKeys = useMemo(() => fleet.map((v) => v.key).sort().join('|'), [fleet]);
  useEffect(() => {
    if (fleetKeys.length > 0) useCameraStore.getState().adoptLiveVehicles(fleetKeys.split('|'));
  }, [fleetKeys]);

  // The vehicle this panel is bound to (lock wins, else the active selection).
  const targetKey = lockedVehicleKey ?? activeVehicleKey;
  const targetVehicle = useMemo(() => fleet.find((v) => v.key === targetKey) ?? null, [fleet, targetKey]);

  const vehiclesWithFeeds = useMemo(
    () => fleet.filter((v) => store.selectedByVehicle[v.key]),
    [fleet, store.selectedByVehicle],
  );
  // Synthetic vision needs no feed — tile every vehicle instead.
  const gridVehicles = renderMode === 'synthetic' ? fleet : vehiclesWithFeeds;

  const flash = (text: string, filePath?: string) => {
    setToast({ text, filePath });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), filePath ? 6000 : 2500);
  };

  const liveSourceId = targetKey ? store.selectedByVehicle[targetKey] : undefined;
  const secondId = targetKey ? secondaryFeedId(store, targetKey) : null;
  const liveSource = liveSourceId ? store.sources[liveSourceId] : undefined;
  const settingsSource = settingsSourceId ? store.sources[settingsSourceId] : undefined;

  const handleSnapshot = async () => {
    if (!liveSourceId) return;
    const r = await window.electronAPI.cameraSnapshot(liveSourceId, orientationOf(liveSource));
    if (r.ok) { flash(t('camera:panel.snapshotSaved'), r.filePath); refreshMediaCount(); }
    else flash(t('camera:panel.snapshotFailed', { error: r.error ?? '' }));
  };

  const handleRecord = async () => {
    if (!liveSourceId) return;
    const r = await window.electronAPI.cameraRecordToggle(liveSourceId, orientationOf(liveSource));
    if (!r.ok) { flash(t('camera:panel.recordFailed', { error: r.error ?? '' })); return; }
    if (recordingSourceId === liveSourceId) { setRecordingSourceId(null); flash(t('camera:panel.recordingSaved', { folder: navigator.userAgent.includes('Macintosh') ? 'Movies' : 'Videos' }), r.filePath); refreshMediaCount(); }
    else { setRecordingSourceId(liveSourceId); flash(t('camera:panel.recording')); }
  };

  const engine = store.engineStatus;

  return (
    <div className="relative flex h-full flex-col bg-surface">
      {/* Chrome */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-subtle bg-surface px-2 py-1.5">
        <span className="text-xs font-medium text-content">{t('common:vision')}</span>
        {targetVehicle && <span className="text-[11px] text-content-secondary">· {targetVehicle.label}</span>}

        {/* Live feed / Synthetic vision toggle */}
        <div {...ui('segmented')} className="ml-1 flex overflow-hidden rounded-md border border-subtle">
          {(['live', 'synthetic'] as const).map((m) => (
            <button
              {...ui('segment', { active: renderMode === m })}
              key={m}
              onClick={() => store.setRenderMode(m)}
              className={`px-2 py-0.5 text-[11px] transition-colors ${renderMode === m ? 'bg-surface-raised text-content' : 'text-content-secondary hover:bg-surface-raised'}`}
              title={m === 'live' ? t('camera:panel.liveTip') : t('camera:panel.syntheticTip')}
            >{m === 'live' ? t('common:live') : t('camera:panel.synthetic')}</button>
          ))}
        </div>

        {renderMode === 'live' && viewMode === 'follow' && targetKey && <CameraSourceSwitch vehicleKey={targetKey} />}
        {renderMode === 'live' && viewMode === 'follow' && secondId && <FeedLayoutSwitch />}

        {/* Follow / Grid toggle */}
        {fleet.length > 1 && (
          <div {...ui('segmented')} className="ml-1 flex overflow-hidden rounded-md border border-subtle">
            {(['follow', 'grid'] as const).map((m) => (
              <button
                {...ui('segment', { active: viewMode === m })}
                key={m}
                onClick={() => store.setViewMode(m)}
                className={`px-2 py-0.5 text-[11px] capitalize transition-colors ${viewMode === m ? 'bg-surface-raised text-content' : 'text-content-secondary hover:bg-surface-raised'}`}
              >{m === 'follow' ? t('camera:panel.follow') : t('camera:panel.grid')}</button>
            ))}
          </div>
        )}

        {/* Lock to vehicle (follow mode) */}
        {viewMode === 'follow' && (
          <button
            {...ui('chip', { active: !!lockedVehicleKey })}
            onClick={() => store.setLockedVehicle(lockedVehicleKey ? null : activeVehicleKey)}
            className={`rounded px-1.5 py-0.5 text-[11px] ${lockedVehicleKey ? 'bg-blue-500/20 text-blue-300' : 'text-content-secondary hover:bg-surface-raised'}`}
            title={lockedVehicleKey ? t('camera:panel.lockedTip') : t('camera:panel.lockTip')}
          >{lockedVehicleKey ? t('camera:panel.locked') : t('camera:panel.follow')}</button>
        )}

        {viewMode === 'grid' && (
          <select
            value={gridCols}
            onChange={(e) => store.setGridCols(Number(e.target.value))}
            className="rounded border border-subtle bg-surface-input px-1 py-0.5 text-[11px] text-content"
            title={t('camera:panel.gridColumns')}
          >
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}×</option>)}
          </select>
        )}

        <div className="flex-1" />

        {/* Capture — live feed only */}
        {renderMode === 'live' && (
          <>
            <button
              {...ui('icon-button')}
              onClick={() => { if (liveSourceId) store.requestReconnect(liveSourceId); }}
              disabled={!liveSourceId}
              className={ICON_BTN}
              data-tip={t('camera:panel.reconnectTip')}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button {...ui('icon-button')} onClick={handleSnapshot} disabled={!liveSourceId} className={ICON_BTN} data-tip={t('camera:panel.snapshot')}>
              <Camera className="h-3.5 w-3.5" />
            </button>
            <button
              {...ui('icon-button', { active: !!recordingSourceId })}
              onClick={handleRecord}
              disabled={!liveSourceId}
              className={`${ICON_BTN} ${recordingSourceId ? 'bg-red-500/20 text-red-300' : ''}`}
              data-tip={recordingSourceId === liveSourceId ? t('camera:panel.stopRecording') : t('camera:panel.record')}
            >
              <Circle className={`h-3 w-3 ${recordingSourceId === liveSourceId ? 'fill-current' : ''}`} />
            </button>
          </>
        )}

        <button
          {...ui('icon-button')}
          onClick={() => setShowGallery(true)}
          className={`${ICON_BTN} relative`}
          data-tip={t('camera:gallery.openTip')}
        >
          <Film className="h-3.5 w-3.5" />
          {mediaCount > 0 && (
            <span className="absolute -right-1 -top-1 min-w-[14px] rounded-full bg-blue-500 px-1 text-center text-[9px] font-semibold leading-[14px] text-white">
              {mediaCount > 99 ? '99+' : mediaCount}
            </span>
          )}
        </button>

        {renderMode === 'synthetic' && <VisionStreamControl />}
        <VisionSticksToggle className={ICON_BTN} />

        {/* What is drawn over the feed */}
        <div className="relative flex items-center">
          <button
            {...ui('icon-button', { active: showOsdMenu })}
            onClick={() => setShowOsdMenu((v) => !v)}
            className={`${ICON_BTN} ${store.showStats ? 'text-emerald-300' : ''}`}
            data-tip={t('camera:panel.overlaysTip')}
          >
            <Layers className="h-3.5 w-3.5" />
          </button>
          {showOsdMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowOsdMenu(false)} />
              <div className="absolute right-0 top-7 z-40 w-60 max-h-[min(520px,calc(100vh-180px))] overflow-y-auto overscroll-contain rounded-lg border border-default bg-surface-solid p-1.5 shadow-xl">
                <div className="px-1.5 pb-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:panel.osdLayers')}</div>
                {(Object.keys(OSD_LABEL_KEYS) as (keyof OsdLayers)[]).map((k) => (
                  <label key={k} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised">
                    <input type="checkbox" checked={osd[k]} onChange={() => store.toggleOsd(k)} className="accent-blue-500" />
                    {t(OSD_LABEL_KEYS[k]!)}
                  </label>
                ))}

                <div className="mt-1 border-t border-subtle pt-1">
                  {WORLD_LAYERS.map((k) => (
                    <label key={k} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised">
                      <input type="checkbox" checked={!!worldLayers[k]} onChange={() => toggleWidget(k, groundHud)} className="accent-blue-500" />
                      {t(`camera:hudWidgets.${k}`)}
                    </label>
                  ))}
                </div>

                {osd.hud && (
                  <div className="mt-1 border-t border-subtle pt-1">
                    <div className="px-1.5 pb-1 pt-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:panel.hudPanels')}</div>
                    {(['guidePanel', 'roiPanel', 'fps'] as const).map((k) => (
                      <label key={k} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised">
                        <input type="checkbox" checked={hudOverlays[k]} onChange={() => setHudOverlay(k, !hudOverlays[k])} className="accent-blue-500" />
                        {t(`camera:panel.hudPanel.${k}`)}
                      </label>
                    ))}
                  </div>
                )}

                <div className="mt-1 border-t border-subtle pt-1">
                  <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised">
                    <input
                      type="checkbox"
                      checked={store.showStats}
                      onChange={() => store.setShowStats(!store.showStats)}
                      className="accent-blue-500"
                    />
                    {t('camera:panel.linkStats')}
                  </label>
                  <div className="px-1.5 pb-1 text-[10px] leading-snug text-content-tertiary">
                    {t('camera:panel.linkStatsHint')}
                  </div>
                </div>

                {renderMode === 'synthetic' && (
                  <div className="mt-1 border-t border-subtle pt-1">
                    <FcOsdPicker />
                    <Svt3dTilesPicker onOpenSettings={() => setShowOsdMenu(false)} />
                    <label className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised ${store.svt3dTilesMode === 'google' ? 'pointer-events-none opacity-50' : ''}`}>
                      <input
                        type="checkbox"
                        checked={store.svtSatellite}
                        onChange={(e) => store.setSvtSatellite(e.target.checked)}
                        className="accent-blue-500"
                      />
                      {t('camera:panel.satelliteImagery')}
                    </label>
                    <SvtImageryPicker disabled={!store.svtSatellite || store.svt3dTilesMode === 'google'} />
                    <SvtBuildingsPicker disabled={store.svt3dTilesMode === 'google'} />
                    <div className="px-1.5 pb-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:panel.terrainDetail')}</div>
                    <div {...ui('segmented')} className="flex overflow-hidden rounded-md border border-subtle">
                      {(['low', 'medium', 'high'] as const).map((q) => (
                        <button
                          {...ui('segment', { active: store.svtQuality === q })}
                          key={q}
                          onClick={() => store.setSvtQuality(q)}
                          className={`flex-1 px-1.5 py-0.5 text-[11px] capitalize transition-colors ${store.svtQuality === q ? 'bg-surface-raised text-content' : 'text-content-secondary hover:bg-surface-raised'}`}
                          title={q === 'low' ? t('camera:panel.qualityLowTip') : q === 'high' ? t('camera:panel.qualityHighTip') : t('camera:panel.qualityMediumTip')}
                        >{t(`camera:panel.quality.${q}`)}</button>
                      ))}
                    </div>
                    <div className="px-1.5 pt-1 text-[10px] leading-snug text-content-tertiary">
                      {t('camera:panel.terrainHint')}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Setup and support */}
        <div className="relative flex items-center">
          <button
            {...ui('icon-button', { active: showMoreMenu })}
            onClick={() => setShowMoreMenu((v) => !v)}
            className={ICON_BTN}
            data-tip={t('camera:panel.feedsDiagTip')}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          {showMoreMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowMoreMenu(false)} />
              <div className="absolute right-0 top-7 z-40 w-48 rounded-lg border border-default bg-surface-solid p-1.5 shadow-xl">
                {liveSource?.kind === 'wfbng' && (
                  <MenuItem
                    onClick={() => {
                      setShowMoreMenu(false);
                      setSettingsSourceId(liveSource.id);
                    }}
                  >
                    {t('camera:sourceMenu.cameraSettings')}
                  </MenuItem>
                )}
                <MenuItem
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowSources(true);
                  }}
                >
                  {t('camera:panel.configureFeeds')}
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowGallery(true);
                  }}
                >
                  {t('camera:gallery.menuItem')}
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setShowMoreMenu(false);
                    void window.electronAPI.cameraMediaOpenFolder('video');
                  }}
                >
                  {t('camera:gallery.openVideosFolder')}
                </MenuItem>
                <MenuItem
                  onClick={async () => {
                    setShowMoreMenu(false);
                    const text = await window.electronAPI.cameraDiagnostics();
                    await navigator.clipboard.writeText(`${text}\n--- webrtc (this window) ---\n${await describePeers()}`);
                    flash(t('camera:panel.diagCopied'));
                  }}
                >
                  {t('camera:panel.copyDiagnostics')}
                </MenuItem>
                <div className="px-1.5 pt-1 text-[10px] leading-snug text-content-tertiary">
                  {t('camera:panel.copyDiagnosticsHint')}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {engine && !engine.hubReady && engine.detail && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
          <span className="flex-1">{installing ? (installLog ?? t('camera:panel.installingEngine')) : engine.detail}</span>
          <button
            {...ui('button', { variant: 'secondary' })}
            onClick={handleInstallEngine}
            disabled={installing}
            className="shrink-0 rounded bg-amber-500/20 px-2 py-0.5 font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
          >{installing ? '…' : t('common:install')}</button>
        </div>
      )}

      {/* Body */}
      <div className="relative min-h-0 flex-1">
        {viewMode === 'follow' ? (
          <FollowBody renderMode={renderMode} syntheticFallback={syntheticFallback} targetVehicle={targetVehicle} targetKey={targetKey} activeKey={activeVehicleKey} osd={osd} liveSourceId={liveSourceId} secondId={store.feedLayout === 'single' ? null : secondId} feedLayout={store.feedLayout} onAddSource={() => setShowSources(true)} />
        ) : (
          <GridBody renderMode={renderMode} syntheticFallback={syntheticFallback} vehicles={gridVehicles} activeKey={activeVehicleKey} osd={osd} gridCols={gridCols} onActivate={(v) => setActive(v.transportId, v.key)} />
        )}

        {showSources && (
          <CameraSourceMenu
            vehicleKey={targetKey}
            onClose={() => setShowSources(false)}
            onOpenSettings={(id) => { setShowSources(false); setSettingsSourceId(id); }}
          />
        )}
        {settingsSource && (
          <CameraSettingsDialog key={settingsSource.id} source={settingsSource} onClose={() => setSettingsSourceId(null)} />
        )}
        {showGallery && <MediaGallery onClose={() => setShowGallery(false)} onChanged={setMediaCount} />}
        {toast && (
          <div className="absolute bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded bg-black/75 px-3 py-1 text-[11px] text-white">
            {toast.text}
            {toast.filePath && (
              <button
                onClick={() => { void window.electronAPI.cameraRevealMedia(toast.filePath!); setToast(null); }}
                className="font-medium text-blue-300 hover:text-blue-200"
              >{t('common:show')}</button>
            )}
            {toast.filePath && (
              <button
                onClick={() => { setShowGallery(true); setToast(null); }}
                className="font-medium text-blue-300 hover:text-blue-200"
              >{t('camera:gallery.toastLink')}</button>
            )}
          </div>
        )}
      </div>

      {/* Gimbal footer — live feed only (synthetic vision has no physical mount) */}
      {renderMode === 'live' && targetVehicle && (store.gimbalByVehicle[targetVehicle.key]?.mode ?? 'auto') !== 'off' && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-t border-subtle bg-surface px-2 py-1.5">
          <GimbalPad vehicleKey={targetKey} />
        </div>
      )}
    </div>
  );
}

function FollowBody({ renderMode, syntheticFallback, targetVehicle, targetKey, activeKey, osd, liveSourceId, secondId, feedLayout, onAddSource }: {
  renderMode: CameraRenderMode;
  syntheticFallback: boolean;
  targetVehicle: FleetVehicle | null;
  targetKey: string | null;
  activeKey: string | null;
  osd: OsdLayers;
  liveSourceId: string | undefined;
  secondId: string | null;
  feedLayout: CameraFeedLayout;
  onAddSource: () => void;
}) {
  const { t } = useTranslation();
  const source = useCameraStore((s) => (liveSourceId ? s.sources[liveSourceId] : undefined));
  const second = useCameraStore((s) => (secondId ? s.sources[secondId] : undefined));
  const allSources = useCameraStore((s) => s.sources);
  const setSelectedSource = useCameraStore((s) => s.setSelectedSource);
  // Grid: the main feed first, then the vehicle's other feeds, four at most.
  const gridOthers = useMemo(
    () => (feedLayout === 'grid' && targetKey ? Object.values(allSources).filter((f) => f.vehicleKey === targetKey && f.id !== liveSourceId).slice(0, 3) : []),
    [feedLayout, allSources, targetKey, liveSourceId],
  );
  const [erroredId, setErroredId] = useState<string | null>(null);
  const [lostAt, setLostAt] = useState<number | null>(null);
  // Re-arm the live feed whenever the source or the mode changes.
  useEffect(() => { setErroredId(null); setLostAt(null); }, [source?.id, renderMode]);

  if (!targetKey) {
    return <Empty>{t('camera:panel.noVehicle')}</Empty>;
  }

  const isPrimary = targetKey === activeKey;

  // Live mode with no configured feed → prompt to add one. Do NOT silently show
  // synthetic here; that only happens in Synthetic mode or when a real feed fails.
  if (renderMode === 'live' && !source) {
    return (
      <Empty>
        <Trans
          i18nKey="camera:panel.noFeedConfigured"
          values={{ vehicle: targetVehicle?.label ?? t('camera:panel.thisVehicle') }}
          components={{
            add: <button onClick={onAddSource} className="ml-1 text-blue-400 hover:underline" />,
            muted: <span className="mx-1 text-content-tertiary" />,
            mode: <span className="text-content-secondary" />,
          }}
        />
      </Empty>
    );
  }

  // Synthetic mode always; Live mode only falls back to synthetic when the
  // configured feed actually errored AND the vehicle has a position fix -
  // otherwise synthetic just shows a "needs GPS" dead end that hides the real
  // camera error, so keep the CameraView's own error state instead.
  if (renderMode === 'synthetic' || !source) {
    return <SyntheticVisionView vehicle={targetVehicle} isPrimary={isPrimary} osd={osd} />;
  }

  // The feed stays mounted under the fallback so it keeps retrying; its first frame lifts it.
  // A dropout at range shows synthetic vision too: it is what gets the pilot home.
  const feedErrored = erroredId === source.id;
  const showFallback = syntheticFallback && (feedErrored || lostAt !== null) && !!targetVehicle?.position;
  const mainFeed = (
    <div className="relative h-full w-full">
      <CameraView
        source={source}
        vehicle={targetVehicle}
        isPrimary={isPrimary}
        osd={osd}
        onError={() => { if (syntheticFallback) setErroredId(source.id); }}
        onLive={() => { setErroredId(null); setLostAt(null); }}
        onSignalLost={() => setLostAt((t) => t ?? Date.now())}
      />
      {showFallback && (
        <div className="absolute inset-0">
          <SyntheticVisionView vehicle={targetVehicle} isPrimary={isPrimary} osd={osd} />
          <VideoLinkBanner lostAt={lostAt} />
        </div>
      )}
    </div>
  );
  if (!second || !targetKey) return mainFeed;
  if (feedLayout === 'grid') {
    return (
      <div className="grid h-full w-full grid-cols-2 gap-1 bg-black" style={{ gridAutoRows: '1fr' }}>
        <div className="relative min-h-0 min-w-0">{mainFeed}</div>
        {gridOthers.map((f) => (
          <div key={f.id} className="relative min-h-0 min-w-0">
            <SecondFeed source={f} vehicle={targetVehicle} vehicleKey={targetKey} osd={osd} onPick={() => setSelectedSource(targetKey, f.id)} />
          </div>
        ))}
      </div>
    );
  }
  const secondFeed = <SecondFeed source={second} vehicle={targetVehicle} vehicleKey={targetKey} osd={osd} />;
  if (feedLayout === 'split') {
    return (
      <div className="flex h-full w-full gap-1 bg-black">
        <div className="relative min-w-0 flex-1">{mainFeed}</div>
        <div className="relative min-w-0 flex-1">{secondFeed}</div>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      {mainFeed}
      <div className="absolute bottom-3 right-3 z-10 aspect-video w-[32%] min-w-[160px] overflow-hidden rounded-md shadow-xl ring-1 ring-white/25">
        {secondFeed}
      </div>
    </div>
  );
}

const NO_OSD = (osd: OsdLayers): OsdLayers =>
  Object.fromEntries(Object.keys(osd).map((k) => [k, false])) as unknown as OsdLayers;

/** One / picture-in-picture / side by side, for a vehicle with two or more feeds. */
function FeedLayoutSwitch() {
  const { t } = useTranslation();
  const layout = useCameraStore((s) => s.feedLayout);
  const setLayout = useCameraStore((s) => s.setFeedLayout);
  const options: Array<{ id: CameraFeedLayout; Icon: typeof Square; tip: string }> = [
    { id: 'single', Icon: Square, tip: t('camera:panel.layoutSingle') },
    { id: 'pip', Icon: PictureInPicture2, tip: t('camera:panel.layoutPip') },
    { id: 'split', Icon: Columns2, tip: t('camera:panel.layoutSplit') },
    { id: 'grid', Icon: LayoutGrid, tip: t('camera:panel.layoutGrid') },
  ];
  return (
    <div {...ui('segmented')} className="ml-1 flex overflow-hidden rounded-md border border-subtle">
      {options.map(({ id, Icon, tip }) => (
        <button
          {...ui('segment', { active: layout === id })}
          key={id}
          onClick={() => setLayout(id)}
          className={`px-1.5 py-0.5 transition-colors ${layout === id ? 'bg-surface-raised text-content' : 'text-content-secondary hover:bg-surface-raised'}`}
          data-tip={tip}
          aria-label={tip}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}

/** The vehicle's second feed: no OSD, a click or the swap button makes it the main one. */
function SecondFeed({ source, vehicle, vehicleKey, osd, onPick }: {
  source: CameraSourceConfig;
  vehicle: FleetVehicle | null;
  vehicleKey: string;
  osd: OsdLayers;
  /** Grid tiles: make this the main feed (instead of swapping with the second one). */
  onPick?: () => void;
}) {
  const { t } = useTranslation();
  const swapFeeds = useCameraStore((s) => s.swapFeeds);
  const setSecondary = useCameraStore((s) => s.setSecondarySource);
  const mainId = useCameraStore((s) => s.selectedByVehicle[vehicleKey]);
  const allSources = useCameraStore((s) => s.sources);
  const others = useMemo(
    () => Object.values(allSources).filter((s) => s.vehicleKey === vehicleKey && s.id !== mainId),
    [allSources, vehicleKey, mainId],
  );
  const quiet = useMemo(() => NO_OSD(osd), [osd]);
  const promote = onPick ?? (() => swapFeeds(vehicleKey));
  return (
    <div className="relative h-full w-full bg-black">
      <CameraView source={source} vehicle={vehicle} isPrimary={false} osd={quiet} onActivate={promote} />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 bg-gradient-to-b from-black/70 to-transparent px-1.5 py-1">
        {!onPick && others.length > 1 ? (
          <select
            value={source.id}
            onChange={(e) => setSecondary(vehicleKey, e.target.value)}
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto max-w-[70%] truncate rounded bg-black/50 px-1 py-0.5 text-[10px] text-white outline-none"
            data-tip={t('camera:panel.secondFeedPick')}
          >
            {others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        ) : (
          <span className="truncate text-[10px] font-medium text-white/90">{source.label}</span>
        )}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); promote(); }}
          className="pointer-events-auto ml-auto grid h-5 w-5 place-items-center rounded bg-black/50 text-white/90 hover:bg-black/70"
          data-tip={t('camera:panel.swapFeeds')}
          aria-label={t('camera:panel.swapFeeds')}
        >
          <ArrowLeftRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

function GridBody({ renderMode, syntheticFallback, vehicles, activeKey, osd, gridCols, onActivate }: {
  renderMode: CameraRenderMode;
  syntheticFallback: boolean;
  vehicles: FleetVehicle[];
  activeKey: string | null;
  osd: OsdLayers;
  gridCols: number;
  onActivate: (v: FleetVehicle) => void;
}) {
  const { t } = useTranslation();
  if (vehicles.length === 0) {
    return (
      <Empty>
        {renderMode === 'synthetic'
          ? t('camera:panel.noVehicles')
          : t('camera:panel.noFeeds')}
      </Empty>
    );
  }
  return (
    <div className="grid h-full w-full gap-1 p-1" style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
      {vehicles.map((v) => (
        <GridTile key={v.key} renderMode={renderMode} syntheticFallback={syntheticFallback} vehicle={v} isActive={v.key === activeKey} osd={osd} onActivate={() => onActivate(v)} />
      ))}
    </div>
  );
}

function GridTile({ renderMode, syntheticFallback, vehicle, isActive, osd, onActivate }: {
  renderMode: CameraRenderMode;
  syntheticFallback: boolean;
  vehicle: FleetVehicle;
  isActive: boolean;
  osd: OsdLayers;
  onActivate: () => void;
}) {
  const sourceId = useCameraStore((s) => s.selectedByVehicle[vehicle.key]);
  const source = useCameraStore((s) => (sourceId ? s.sources[sourceId] : undefined));
  const [errored, setErrored] = useState(false);
  const [lostAt, setLostAt] = useState<number | null>(null);
  useEffect(() => { setErrored(false); setLostAt(null); }, [source?.id, renderMode]);

  // Live tile with no feed: render nothing rather than silently swapping to synthetic.
  if (renderMode === 'live' && !source) return null;

  // Same GPS-fix guard as the follow view: don't swap a failed feed for a
  // GPS-less synthetic tile.
  const showFallback = syntheticFallback && (errored || lostAt !== null) && !!vehicle.position;
  return (
    <div className={`relative overflow-hidden rounded ${isActive ? 'ring-2 ring-blue-500' : 'ring-1 ring-white/10'}`}>
      {renderMode === 'synthetic' || !source ? (
        <SyntheticVisionView vehicle={vehicle} isPrimary={isActive} osd={osd} onActivate={onActivate} />
      ) : (
        <>
          <CameraView
            source={source}
            vehicle={vehicle}
            isPrimary={isActive}
            osd={osd}
            onActivate={onActivate}
            onError={() => { if (syntheticFallback) setErrored(true); }}
            onLive={() => { setErrored(false); setLostAt(null); }}
            onSignalLost={() => setLostAt((t) => t ?? Date.now())}
          />
          {showFallback && (
            <div className="absolute inset-0">
              <SyntheticVisionView vehicle={vehicle} isPrimary={isActive} osd={osd} onActivate={onActivate} />
              <VideoLinkBanner lostAt={lostAt} compact />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-content-secondary">
      <div>{children}</div>
    </div>
  );
}
