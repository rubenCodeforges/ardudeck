import { useCallback, useEffect, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { useNavigationStore } from '../../stores/navigation-store';
import { BwGuide } from '../radio-hud/BwGuide';
import type { EdgeTxScanResult, EdgeTxSdCard, EdgeTxPackageInfo, InstallProgress, InstalledPackageRecord, TelemetryScreenSummary } from '../../../shared/edgetx-types';
import { ui } from '../ui/ui-hooks';
import { Activity, Gamepad2, HardDrive, LayoutGrid, Settings2, TriangleAlert, Usb } from 'lucide-react';
import logoImage from '../../assets/logo.png';
import { SCREEN_MODELS, REF_SCREEN } from '../radio-hud/hud-model';
import { HudShowcase } from '../radio-hud/RadioHudView';
import { EdgeTxUpdateCard } from './EdgeTxUpdateCard';
import { CardHead, IconTile, Steps } from './elrs-parts';

const HUD_ID = 'ardudeck-hud';
/** One line per package; what is not listed shows its own description. */
const LINES: Record<string, string> = { [HUD_ID]: 'hudLine', 'yaapu-telemetry': 'yaapuLine' };

/**
 * Radio (EdgeTX) tab: installs curated SD-card packages (Yaapu telemetry,
 * etc.) onto an EdgeTX radio mounted in USB Storage mode. Pure file
 * management - no MAVLink connection involved.
 */
export function RadioSdView() {
  const { t } = useTranslation();
  const [scan, setScan] = useState<EdgeTxScanResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedVolume, setSelectedVolume] = useState<string | null>(null);
  const [variantId, setVariantId] = useState('c480x320');
  const [variantTouched, setVariantTouched] = useState(false);
  const [busyPackageId, setBusyPackageId] = useState<string | null>(null);
  const [progress, setProgress] = useState<(InstallProgress & { packageId: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; dropSettings: boolean } | null>(null);
  const [screens, setScreens] = useState<TelemetryScreenSummary | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const rescan = useCallback(async () => {
    setIsScanning(true);
    setError(null);
    try {
      const result = await window.electronAPI.edgetxScan();
      setScan(result);
      setSelectedVolume((prev) => {
        if (prev && result.cards.some((c) => c.volumePath === prev)) return prev;
        return result.cards[0]?.volumePath ?? null;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    rescan();
    const cleanup = window.electronAPI.onEdgetxProgress?.((p) => setProgress(p));
    return cleanup;
  }, [rescan]);

  const card: EdgeTxSdCard | null = scan?.cards.find((c) => c.volumePath === selectedVolume) ?? null;
  const installed: Record<string, InstalledPackageRecord> = (card && scan?.installed[card.volumePath]) || {};
  const isBw = variantId.startsWith('bw');

  // The card's RADIO/radio.yml names the radio, so the screen variant is a
  // detection, not a question - until the user overrides it by hand.
  const suggestedVariantId = card?.suggestedVariantId ?? null;
  useEffect(() => {
    if (variantTouched || !suggestedVariantId) return;
    setVariantId(suggestedVariantId);
  }, [suggestedVariantId, variantTouched]);

  const openHudSetup = () => useNavigationStore.getState().setView('radio-hud');

  const handleInstall = async (pkg: EdgeTxPackageInfo) => {
    if (!card) return;
    setBusyPackageId(pkg.id);
    setProgress(null);
    setError(null);
    const result = await window.electronAPI.edgetxInstall(card.volumePath, pkg.id, variantId);
    if (!result.success) setError(result.error ?? t('firmware:radioSdView.installFailed'));
    setScreens(result.screens ?? null);
    setBusyPackageId(null);
    setProgress(null);
    // The pilot sets it up next. A monochrome radio with no free screen is something to read here first.
    if (result.success && pkg.id === HUD_ID && !result.screens?.full.length) { openHudSetup(); return; }
    await rescan();
  };

  const handleRemove = async (pkg: EdgeTxPackageInfo, dropSettings: boolean) => {
    if (!card) return;
    setRemoving(null);
    setProgress(null);
    setBusyPackageId(pkg.id);
    setError(null);
    const result = await window.electronAPI.edgetxRemove(card.volumePath, pkg.id, dropSettings);
    if (!result.success) setError(result.error ?? t('firmware:radioSdView.removeFailed'));
    setBusyPackageId(null);
    setProgress(null);
    await rescan();
  };

  const screen = SCREEN_MODELS.find((m) => m.variant === variantId) ?? REF_SCREEN;

  const packageButtons = (pkg: EdgeTxPackageInfo) => {
    const record = installed[pkg.id];
    const busy = busyPackageId === pkg.id;
    const ours = pkg.id === HUD_ID;
    const variantSupported = pkg.variants.some((v) => v.id === variantId);
    if (!card) return <p className="inline-flex items-center gap-2 text-sm text-content-secondary"><Usb className="w-4 h-4 shrink-0" aria-hidden />{t('firmware:radioSdView.connectToSee')}</p>;
    if (removing?.id === pkg.id) return (
      <div className="w-full rounded-xl border border-red-500/30 bg-red-500/10 p-4 space-y-3">
        <p className="text-sm font-semibold text-content">{t('firmware:radioSdView.removeAsk', { name: pkg.name })}</p>
        <label className="flex items-center gap-2.5 text-sm text-content">
          <input type="checkbox" checked={removing.dropSettings} onChange={(e) => setRemoving({ id: pkg.id, dropSettings: e.target.checked })} className="w-4 h-4 rounded border bg-surface-input text-blue-500" />
          {t('firmware:radioSdView.removeSettings')}
        </label>
        <div className="flex flex-wrap gap-2">
          <button {...ui('button', { variant: 'danger' })} onClick={() => void handleRemove(pkg, removing.dropSettings)} className="h-10 px-4 text-sm font-semibold rounded-lg bg-red-700 hover:bg-red-600 text-white transition-colors">{t('common:remove')}</button>
          <button {...ui('button', { variant: 'secondary' })} onClick={() => setRemoving(null)} className="h-10 px-4 text-sm font-medium rounded-lg border border-subtle bg-surface-input text-content hover:bg-surface-raised transition-colors">{t('common:cancel')}</button>
        </div>
      </div>
    );
    return (
      <div className="flex flex-wrap items-center gap-2">
        {ours && record && (
          <button {...ui('button', { variant: 'primary' })} onClick={openHudSetup} className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-600 text-white transition-colors">
            <Settings2 className="w-4 h-4" aria-hidden />{t('firmware:radioSdView.setUp')}
          </button>
        )}
        <button {...ui('button', { variant: ours && record ? 'secondary' : 'primary' })}
          onClick={() => handleInstall(pkg)}
          disabled={!!busyPackageId || !variantSupported}
          data-tip={!variantSupported
            ? t('firmware:radioSdView.notAvailableForScreen')
            : record ? t('firmware:radioSdView.reinstallTip') : t('firmware:radioSdView.installTip')}
          className={`h-10 px-4 text-sm font-semibold rounded-lg transition-colors disabled:bg-surface-raised disabled:text-content-secondary ${ours && record ? 'border border-subtle bg-surface-input text-content hover:bg-surface-raised' : ours ? 'bg-teal-700 hover:bg-teal-600 text-white' : 'bg-blue-600 hover:bg-blue-500 text-white'}`}
        >
          {busy ? t('firmware:radioSdView.working') : record ? t('firmware:radioSdView.update') : t(ours ? 'firmware:radioSdView.installAndSetUp' : 'common:install')}
        </button>
        {record && !busyPackageId && (
          <button {...ui('button', { variant: 'danger' })}
            onClick={() => setRemoving({ id: pkg.id, dropSettings: false })}
            data-tip={t('firmware:radioSdView.removeTip')}
            className="h-10 px-3 text-sm text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors"
          >
            {t('common:remove')}
          </button>
        )}
      </div>
    );
  };

  const packageProgress = (pkg: EdgeTxPackageInfo) => busyPackageId === pkg.id && progress?.packageId === pkg.id && (
    <div>
      <div className="flex items-center justify-between text-xs text-content-secondary mb-1">
        <span>
          {progress.phase === 'resolve' && t('firmware:radioSdView.phaseResolve')}
          {progress.phase === 'download' && t('firmware:radioSdView.phaseDownload', { detail: progress.detail ?? '' })}
          {progress.phase === 'extract' && t('firmware:radioSdView.phaseExtract')}
          {progress.phase === 'copy' && t('firmware:radioSdView.phaseCopy')}
          {progress.phase === 'remove' && t('firmware:radioSdView.phaseRemove', { left: progress.left ?? 0 })}
          {progress.phase === 'done' && t('common:done')}
        </span>
        {progress.percent >= 0 && <span>{progress.percent}%</span>}
      </div>
      <div className="h-1.5 bg-surface-input rounded overflow-hidden">
        <div
          className={`h-full bg-blue-500 transition-all ${progress.percent < 0 ? 'w-1/3 animate-pulse' : ''}`}
          style={progress.percent >= 0 ? { width: `${progress.percent}%` } : undefined}
        />
      </div>
    </div>
  );

  const installedBadge = (pkg: EdgeTxPackageInfo) => installed[pkg.id] && (
    <span className="px-2 py-0.5 text-xs rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">{installed[pkg.id]!.version} · {installed[pkg.id]!.variantId}</span>
  );
  const line = (pkg: EdgeTxPackageInfo) => (LINES[pkg.id] ? t(`firmware:radioSdView.${LINES[pkg.id]}`) : pkg.description);
  const source = (pkg: EdgeTxPackageInfo) => (
    <p className="text-xs text-content-secondary">
      <a href={pkg.homepage} target="_blank" rel="noreferrer" className="hover:text-content underline">{pkg.homepage.replace(/^https:\/\/(github\.com\/)?/, '')}</a>
      {' · '}{pkg.license}
    </p>
  );

  const hud = scan?.catalog.find((p) => p.id === HUD_ID);
  const others = (scan?.catalog ?? []).filter((p) => p.id !== HUD_ID);

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-5 space-y-4">
        {/* Detected radio card */}
        <div className="bg-surface border border-subtle rounded-2xl p-5 space-y-4">
          <CardHead icon={HardDrive} tone="violet" title={t('firmware:radioSdView.title')} sub={card ? undefined : t('firmware:radioSdView.noCard')}>
            <button {...ui('button', { variant: 'secondary' })}
              onClick={rescan}
              disabled={isScanning}
              className="h-9 px-3 text-sm font-medium text-content bg-surface-input hover:bg-surface-raised border border-subtle rounded-lg transition-colors disabled:opacity-50"
            >
              {isScanning ? t('common:scanning') : t('common:rescan')}
            </button>
          </CardHead>

          {!card && (
            <Steps tone="violet" steps={[
              { icon: Usb, text: t('firmware:radioSdView.noCardStep1') },
              { icon: Gamepad2, text: <Trans i18nKey="firmware:radioSdView.noCardStep2" components={{ b: <strong className="font-semibold" /> }} /> },
              { icon: HardDrive, text: t('firmware:radioSdView.noCardStep3') },
            ]} />
          )}

          {card && (
            <div className="space-y-3">
              {scan!.cards.length > 1 && (
                <select
                  value={card.volumePath}
                  onChange={(e) => setSelectedVolume(e.target.value)}
                  className="w-full px-2 py-1.5 text-sm bg-surface-input border border-subtle rounded text-content"
                >
                  {scan!.cards.map((c) => (
                    <option key={c.volumePath} value={c.volumePath}>{c.volumeName}</option>
                  ))}
                </select>
              )}
              <div className="flex items-center justify-between text-sm">
                <span className="text-content font-medium">
                  {card.radioLabel ?? card.volumeName}
                  {card.radioLabel && <span className="ml-2 text-xs text-content-secondary">{card.volumeName}</span>}
                </span>
                <span className="text-content-secondary text-xs">
                  {card.firmwareVersion ? `EdgeTX ${card.firmwareVersion}` : card.sdCardVersion ? `EdgeTX SD ${card.sdCardVersion}` : t('firmware:radioSdView.versionUnknown')}
                  {' · '}
                  {t('firmware:radioSdView.mbFree', { mb: (card.freeBytes / 1e6).toFixed(0) })}
                </span>
              </div>
              <label className="block max-w-2xl">
                <span className="text-xs text-content-secondary">
                  {t('firmware:radioSdView.radioScreen')}
                  {suggestedVariantId && !variantTouched && t('firmware:radioSdView.detectedFromCard')}
                </span>
                <select
                  value={variantId}
                  onChange={(e) => { setVariantTouched(true); setVariantId(e.target.value); }}
                  className="mt-1 w-full px-2 py-1.5 text-sm bg-surface-input border border-subtle rounded text-content"
                >
                  {(scan?.catalog[0]?.variants ?? []).map((v) => (
                    <option key={v.id} value={v.id}>{v.label}, {v.radios}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>

        <EdgeTxUpdateCard card={card} onChanged={rescan} />

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 text-sm text-red-400 flex items-start justify-between gap-3">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="text-red-300 hover:text-red-200 leading-none">×</button>
          </div>
        )}

        {hud && (
          <section className="relative overflow-hidden rounded-2xl border border-teal-500/40 bg-surface">
            <div className="absolute inset-0 bg-gradient-to-br from-teal-500/15 via-teal-500/5 to-blue-500/15" aria-hidden />
            <div className="relative grid gap-6 p-5 items-center lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <div className="space-y-4 min-w-0">
                <div className="flex items-center gap-3">
                  <img src={logoImage} alt="" className="w-12 h-12 rounded-xl object-cover" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="text-xl font-semibold text-content">{hud.name}</h3>{installedBadge(hud)}</div>
                    {source(hud)}
                  </div>
                </div>
                <p className="text-base text-content">{line(hud)}</p>
                <ul className="space-y-2">
                  {([[Activity, 'hudLive', 'teal'], [TriangleAlert, 'hudWhy', 'amber'], [LayoutGrid, 'hudOwn', 'blue']] as const).map(([icon, key, tone]) => (
                    <li key={key} className="flex items-center gap-3 text-sm text-content"><IconTile icon={icon} tone={tone} size="sm" />{t(`firmware:radioSdView.${key}`)}</li>
                  ))}
                </ul>
                {packageButtons(hud)}
                {packageProgress(hud)}
              </div>
              <div className="pointer-events-none select-none" aria-hidden {...{ inert: '' }}>
                {isBw
                  ? <div className="mx-auto max-w-md"><HudShowcase screen={screen} page="flight" /></div>
                  : <div className="relative pb-6 pr-[12%]">
                      <div className="absolute right-0 bottom-0 w-[52%] rounded-xl border border-gray-600 bg-gray-900 p-1.5 shadow-xl"><HudShowcase screen={screen} page="systems" /></div>
                      <div className="relative w-[82%] rounded-2xl border border-gray-600 bg-gray-900 p-2.5 shadow-2xl"><HudShowcase screen={screen} page="flight" /></div>
                    </div>}
              </div>
            </div>
          </section>
        )}

        <div className="grid items-start gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,400px),1fr))]">
          {others.map((pkg) => (
            <div key={pkg.id} className="bg-surface border border-subtle rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center gap-4">
                <IconTile icon={LayoutGrid} tone="blue" />
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2"><h4 className="text-base font-semibold text-content">{pkg.name}</h4>{installedBadge(pkg)}</div>
                  <p className="text-sm text-content-secondary">{line(pkg)}</p>
                  {source(pkg)}
                </div>
                {packageButtons(pkg)}
              </div>
              {packageProgress(pkg)}
            </div>
          ))}
        </div>

        {card && (
          isBw ? (
            <div className="text-[11px] text-content-secondary space-y-1">
              {screens ? (
                <>
                  <p className="text-content">
                    {t('firmware:radioSdView.screensSetUp', { count: screens.added + screens.already })}
                  </p>
                  <p><Trans i18nKey="firmware:radioSdView.ejectPressPage" components={{ b: <span className="text-content" /> }} /></p>
                  {screens.full.length > 0 && (
                    <p className="text-amber-400">
                      {t('firmware:radioSdView.noFreeScreen', { models: screens.full.join(', ') })}
                    </p>
                  )}
                </>
              ) : (
                <p>
                  <Trans i18nKey="firmware:radioSdView.bwInstallNote" components={{ b: <span className="text-content" /> }} />
                </p>
              )}
              <button
                onClick={() => setGuideOpen(true)}
                className="mt-1 text-teal-400 hover:text-teal-300 underline"
              >
                {t('firmware:radioSdView.readBwGuide')}
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-content-secondary">
              {t('firmware:radioSdView.afterInstallNote')}
            </p>
          )
        )}
      </div>
      {guideOpen && <BwGuide onClose={() => setGuideOpen(false)} />}
    </div>
  );
}
