import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import type { PhonePairStatus, RemoteDeckBackground, RemoteDeckLayout, RemoteDeckStatus } from '../../../../shared/ipc-channels';
import { ui } from '../../ui/ui-hooks';
import { useCameraStore } from '../../../stores/camera-store';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { resolveInstrumentVisible, sanitizeLayout } from '../../../stores/map-instruments-store';
import { LinkPopover } from '../../layout/LinkPopover';
import { MAP_INSTRUMENTS, instrumentLabel } from './registry';
import { ROLE_COLOR, ROLE_ORDER, ROLE_TITLE, RoleIcon, roleOf } from './InstrumentsCatalog';
import { OPEN_REMOTE_DECK_EVENT } from './InstrumentsMenu';
import {
  CANVAS_COMMAND_MESSAGE,
  CANVAS_LAYOUT_MESSAGE,
  CANVAS_READY_MESSAGE,
  DEFAULT_PHONE_INSTRUMENTS,
  PHONE_HIDDEN_INSTRUMENTS,
  type CanvasCommandBody,
} from '../../../remote/phone-canvas-protocol';

const QR_PX = 128;
const PHONE_W = 390;
const PHONE_H = 844;
const PREVIEW_SCALE_PORTRAIT = 0.52;
// Landscape is twice as wide; a smaller scale keeps the settings column readable beside it.
const PREVIEW_SCALE_LANDSCAPE = 0.5;
const BACKGROUNDS: RemoteDeckBackground[] = ['svt', 'map', 'none'];

type Orientation = 'portrait' | 'landscape';
type DeckTheme = 'light' | 'dark';

function currentTheme(): DeckTheme {
  return document.documentElement.classList.contains('light') ? 'light' : 'dark';
}

/** Follows the app theme, so the QR link and the preview match what the pilot sees. */
function useDeckTheme(): DeckTheme {
  const [theme, setTheme] = useState<DeckTheme>(currentTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(currentTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function deckUrl(status: RemoteDeckStatus, address: string, satellite: boolean, lang: string, theme: DeckTheme): string {
  const params = new URLSearchParams({ view: 'canvas', canvas: '1', theme });
  if (satellite) params.set('sat', '1');
  if (lang) params.set('lang', lang);
  return `http://${address}:${status.port}/remote.html?${params.toString()}#k=${status.token}`;
}

type PairTarget = 'web' | 'app';

export function RemoteDeckPane(): JSX.Element {
  const { t } = useTranslation();
  const [target, setTarget] = useState<PairTarget>('web');
  return (
    <div className="p-4 space-y-3">
      <div {...ui('segmented')} className="inline-flex rounded-md border border-subtle bg-surface p-0.5">
        {(['web', 'app'] as const).map((id) => (
          <button
            key={id}
            {...ui('segment', { active: target === id })}
            type="button"
            onClick={() => setTarget(id)}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors ${target === id ? 'bg-blue-600/80 text-white' : 'text-content-secondary hover:text-content'}`}
          >
            {t(id === 'web' ? 'map:phonePair.targetWeb' : 'map:phonePair.targetApp')}
          </button>
        ))}
      </div>
      {target === 'web' ? <WebDeckPane /> : <AppLinkTab />}
    </div>
  );
}

function AppLinkTab(): JSX.Element {
  const [status, setStatus] = useState<PhonePairStatus | null>(null);
  useEffect(() => {
    let mounted = true;
    void window.electronAPI?.phonePairStatus?.().then((s) => { if (mounted) setStatus(s); }).catch(() => {});
    const off = window.electronAPI?.onPhonePairStatusChanged?.((s) => { if (mounted) setStatus(s); });
    return () => {
      mounted = false;
      off?.();
    };
  }, []);
  return <LinkPopover status={status} onStatus={setStatus} embedded />;
}

function Switch({ on, busy, label, onToggle }: { on: boolean; busy: boolean; label: string; onToggle: () => void }): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      onClick={onToggle}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-emerald-500' : 'border border-subtle bg-surface-inset'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full border border-strong bg-white shadow-sm transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

/** Which instruments are on the phone for an orientation; a phone with nothing arranged shows the default set. */
function phoneVisibleSet(deck: RemoteDeckLayout | null, orientation: Orientation): Set<string> {
  const snap = sanitizeLayout(deck ? (deck[orientation] ?? deck[orientation === 'portrait' ? 'landscape' : 'portrait']) : null);
  if (!snap) return new Set(DEFAULT_PHONE_INSTRUMENTS);
  return new Set(MAP_INSTRUMENTS.filter((i) => resolveInstrumentVisible(snap.visible, i.id)).map((i) => i.id));
}

/** `compact` is the top-bar popup: switch, QR and devices, with the editor one click away. */
export function WebDeckPane({ compact = false }: { compact?: boolean }): JSX.Element {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<RemoteDeckStatus | null>(null);
  const [deck, setDeck] = useState<RemoteDeckLayout | null>(null);
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const svtSatellite = useCameraStore((s) => s.svtSatellite);
  const theme = useDeckTheme();

  const refresh = useCallback(async () => {
    try {
      setStatus(await window.electronAPI.remoteDeckStatus());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void window.electronAPI?.remoteDeckGetLayout?.().then((l) => setDeck(l ?? null)).catch(() => {});
    const off = window.electronAPI?.onRemoteDeckStatusChanged?.((next) => setStatus(next));
    return () => {
      off?.();
    };
  }, [refresh]);

  const running = status?.running ?? false;
  const addresses = status?.addresses ?? [];
  const chosenAddress = running ? (address && addresses.includes(address) ? address : addresses[0] ?? null) : null;
  const url = useMemo(
    () => (running && status && chosenAddress ? deckUrl(status, chosenAddress, svtSatellite, i18n.language, theme) : null),
    [running, status, chosenAddress, svtSatellite, i18n.language, theme],
  );
  const previewSrc = useMemo(
    () => (running && status ? `${deckUrl(status, '127.0.0.1', svtSatellite, i18n.language, theme)}&autostart=1&preview=1&edit=1` : null),
    [running, status?.token, status?.port, svtSatellite, i18n.language, theme],
  );

  // The editor frame reports every arrangement; main keeps it and pushes it to phones.
  useEffect(() => {
    if (!previewSrc) return;
    const origin = new URL(previewSrc).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      const data = e.data as { type?: unknown; layout?: RemoteDeckLayout };
      if (data?.type !== CANVAS_LAYOUT_MESSAGE || !data.layout || data.layout.v !== 1) return;
      setDeck(data.layout);
      void window.electronAPI.remoteDeckSetLayout(data.layout);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [previewSrc]);

  const send = useCallback((cmd: CanvasCommandBody) => {
    if (!previewSrc) return;
    frameRef.current?.contentWindow?.postMessage({ type: CANVAS_COMMAND_MESSAGE, ...cmd }, new URL(previewSrc).origin);
  }, [previewSrc]);

  useEffect(() => {
    if (!url) {
      setQr(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(url, { margin: 1, width: QR_PX, errorCorrectionLevel: 'M' })
      .then((data) => { if (!cancelled) setQr(data); })
      .catch(() => { if (!cancelled) setQr(null); });
    return () => { cancelled = true; };
  }, [url]);

  const toggleRunning = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(running ? await window.electronAPI.remoteDeckStop() : await window.electronAPI.remoteDeckStart());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const kickDevice = async (clientId: string) => {
    try {
      setStatus(await window.electronAPI.remoteDeckKick(clientId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyLink = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission failures.
    }
  };

  const devices = status?.devices ?? [];

  return (
    <div className="flex items-start gap-5">
      <div className="min-w-0 flex-1 rounded-lg border border-subtle bg-surface-solid overflow-hidden">
        <div className="flex items-center gap-3 px-3 py-2.5 border-b border-subtle">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${running ? 'bg-emerald-500/15 text-emerald-500' : 'bg-surface-raised text-content-tertiary'}`}>
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
              <rect x="3" y="4" width="18" height="12" rx="1.5" />
              <path d="M8 20h8M12 16v4" strokeLinecap="round" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-content">{t('map:remoteDeck.title')}</div>
            <div className="text-[11px] text-content-tertiary truncate">
              {running ? t('map:remoteDeck.servingStatus', { count: devices.length, max: status?.maxClients ?? 8 }) : t('map:remoteDeck.offHint')}
            </div>
          </div>
          <Switch on={running} busy={busy} label={running ? t('map:remoteDeck.stop') : t('map:remoteDeck.start')} onToggle={() => void toggleRunning()} />
        </div>

        <div className="p-3 space-y-3">
          {running && (
            <div className="flex items-start gap-3 pt-3 border-t border-subtle">
              <div className="rounded-md bg-white p-1.5 shrink-0" style={{ width: QR_PX + 12, height: QR_PX + 12 }}>
                {qr && <img src={qr} width={QR_PX} height={QR_PX} alt={t('map:remoteDeck.qrAlt')} />}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                <p className="text-content-secondary">{t('map:remoteDeck.scanHint')}</p>
                <p className="text-content-tertiary" data-tip={t('map:remoteDeck.firewallHint')}>{t('map:phonePair.sameNetworkShort')}</p>
                {addresses.length === 0 && <p className="text-amber-500">{t('map:remoteDeck.noNetwork')}</p>}
                {addresses.length > 1 && (
                  <select
                    {...ui('input')}
                    aria-label={t('map:remoteDeck.network')}
                    value={chosenAddress ?? ''}
                    onChange={(e) => setAddress(e.target.value)}
                    className="bg-surface-input border border-subtle rounded px-2 py-0.5 font-mono text-content"
                  >
                    {addresses.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                )}
                {url && (
                  <button
                    {...ui('button', { variant: 'ghost' })}
                    type="button"
                    onClick={() => void copyLink()}
                    className="px-2 py-0.5 rounded border border-subtle text-content-secondary hover:text-content"
                  >
                    {copied ? t('map:remoteDeck.copied') : t('map:remoteDeck.copyLink')}
                  </button>
                )}
              </div>
            </div>
          )}

          {running && (
            <div className="space-y-1 pt-2 border-t border-subtle">
              {devices.length === 0 ? (
                <div className="text-[11px] text-content-tertiary">{t('map:remoteDeck.noDevicesYet')}</div>
              ) : (
                devices.map((d) => (
                  <div key={d.id} className="flex items-center gap-2 text-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="font-medium text-content">{d.device}</span>
                    <span className="text-[11px] text-content-tertiary truncate">{d.address}</span>
                    <button
                      type="button"
                      onClick={() => void kickDevice(d.id)}
                      data-tip={t('map:remoteDeck.disconnectDevice')}
                      aria-label={t('map:remoteDeck.disconnectDevice')}
                      className="ml-auto shrink-0 p-1 rounded text-content-tertiary hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {compact ? (
            <button
              {...ui('button', { variant: 'secondary' })}
              type="button"
              onClick={() => window.dispatchEvent(new Event(OPEN_REMOTE_DECK_EVENT))}
              className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-md border border-subtle bg-surface text-xs font-medium text-content hover:bg-surface-raised transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                <rect x="7" y="2.5" width="10" height="19" rx="2" />
                <path d="M10 8h4M10 12h4" strokeLinecap="round" />
              </svg>
              {t('map:remoteDeck.arrangeOnPhone')}
            </button>
          ) : (
            <CanvasControls
              deck={deck}
              orientation={orientation}
              editable={running}
              onBackground={(bg) => send({ action: 'bg', bg })}
              onToggle={(id) => send({ action: 'toggle', id })}
              onArrange={() => send({ action: 'arrange' })}
              onReset={() => send({ action: 'reset' })}
            />
          )}

          {error && <p className="text-[11px] text-red-500">{error}</p>}
        </div>
      </div>

      {!compact && <DeckPreview src={previewSrc} frameRef={frameRef} orientation={orientation} onOrientation={setOrientation} />}
    </div>
  );
}

/** The side panel of the phone editor: background, the instruments on the phone, and an add menu for the rest. */
function CanvasControls({
  deck,
  orientation,
  editable,
  onBackground,
  onToggle,
  onArrange,
  onReset,
}: {
  deck: RemoteDeckLayout | null;
  orientation: Orientation;
  editable: boolean;
  onBackground: (bg: RemoteDeckBackground) => void;
  onToggle: (id: string) => void;
  onArrange: () => void;
  onReset: () => void;
}): JSX.Element {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const batteryCount = useTelemetryStore((s) => Object.keys(s.batteries).length);
  const bg = deck?.bg ?? 'svt';
  const on = phoneVisibleSet(deck, orientation);
  const offerable = MAP_INSTRUMENTS.filter((i) => !PHONE_HIDDEN_INSTRUMENTS.has(i.id) && (i.monitorId === undefined || batteryCount > 1));
  const active = offerable.filter((i) => on.has(i.id));
  const addable = ROLE_ORDER.map((role) => ({ role, items: offerable.filter((i) => !on.has(i.id) && roleOf(i.id) === role) })).filter((g) => g.items.length > 0);
  const bgLabel: Record<RemoteDeckBackground, string> = {
    svt: t('map:remoteDeck.bgSvt'),
    map: t('map:remoteDeck.bgMap'),
    none: t('map:remoteDeck.bgNone'),
  };

  useEffect(() => {
    if (!adding) return;
    const onDown = (e: MouseEvent) => {
      if (addRef.current && !addRef.current.contains(e.target as Node)) setAdding(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [adding]);

  return (
    <div className={`space-y-2.5 pt-3 border-t border-subtle ${editable ? '' : 'opacity-60 pointer-events-none'}`}>
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-content-secondary flex-1">{t('map:remoteDeck.background')}</span>
        <div {...ui('segmented')} className="inline-flex rounded-md border border-subtle bg-surface p-0.5">
          {BACKGROUNDS.map((b) => (
            <button
              key={b}
              {...ui('segment', { active: bg === b })}
              type="button"
              onClick={() => onBackground(b)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${bg === b ? 'bg-blue-600/80 text-white' : 'text-content-secondary hover:text-content'}`}
            >
              {bgLabel[b]}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-content-secondary flex-1">{t('map:remoteDeck.onPhone')}</span>
        <button type="button" onClick={onArrange} className="px-2 py-0.5 rounded border border-subtle text-[11px] text-content-secondary hover:text-content">
          {t('map:remoteDeck.autoArrange')}
        </button>
        <button type="button" onClick={onReset} className="px-2 py-0.5 rounded border border-subtle text-[11px] text-content-secondary hover:text-content">
          {t('map:remoteDeck.resetPhone')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {active.map((def) => {
          const color = ROLE_COLOR[roleOf(def.id)];
          return (
            <span
              key={def.id}
              className="inline-flex items-center gap-1 pl-2 pr-0.5 py-0.5 rounded-full text-[11px] text-content border"
              style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
            >
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: color }} />
              {instrumentLabel(def, t)}
              <button
                type="button"
                onClick={() => onToggle(def.id)}
                aria-label={t('map:remoteDeck.removeFromPhone')}
                data-tip={t('map:remoteDeck.removeFromPhone')}
                className="w-4 h-4 rounded-full flex items-center justify-center text-content-tertiary hover:text-content hover:bg-surface-raised"
              >
                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </span>
          );
        })}
        <div ref={addRef} className="relative">
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed border-subtle text-[11px] text-content-secondary hover:text-content hover:border-content-tertiary"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path strokeLinecap="round" d="M12 5v14M5 12h14" /></svg>
            {t('map:remoteDeck.addToPhone')}
          </button>
          {adding && (
            <div className="absolute left-0 top-full mt-1 z-[60] w-64 max-h-72 overflow-y-auto rounded-lg bg-surface-solid border border-subtle shadow-xl py-1">
              {addable.map(({ role, items }) => (
                <div key={role}>
                  <div className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: ROLE_COLOR[role] }}>
                    <RoleIcon role={role} className="w-3 h-3" />
                    {t(ROLE_TITLE[role])}
                  </div>
                  {items.map((def) => (
                    <button
                      key={def.id}
                      type="button"
                      onClick={() => {
                        onToggle(def.id);
                        setAdding(false);
                      }}
                      className="w-full text-left px-3 py-1 text-xs text-content hover:bg-surface-raised transition-colors"
                    >
                      {instrumentLabel(def, t)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="text-[10px] text-content-tertiary">{t('map:remoteDeck.canvasHint')}</p>
    </div>
  );
}

/** The real phone page in edit mode: drag, dock, resize and pick variants exactly as on the map. */
function DeckPreview({
  src,
  frameRef,
  orientation,
  onOrientation,
}: {
  src: string | null;
  frameRef: RefObject<HTMLIFrameElement>;
  orientation: Orientation;
  onOrientation: (o: Orientation) => void;
}): JSX.Element {
  const { t } = useTranslation();
  const landscape = orientation === 'landscape';
  const frameKey = src ? `${src}|${orientation}` : '';
  const [loadedKey, setLoadedKey] = useState('');

  // The frame's load event fires long before the 3D background and instruments are drawn; wait for the page to say so.
  useEffect(() => {
    if (!src) return;
    const origin = new URL(src).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      if ((e.data as { type?: unknown })?.type === CANVAS_READY_MESSAGE) setLoadedKey(frameKey);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [src, frameKey, frameRef]);
  const scale = landscape ? PREVIEW_SCALE_LANDSCAPE : PREVIEW_SCALE_PORTRAIT;
  const w = (landscape ? PHONE_H : PHONE_W) * scale;
  const h = (landscape ? PHONE_W : PHONE_H) * scale;

  return (
    <div className="shrink-0 flex flex-col gap-2" style={{ width: w + 10 }}>
      <div className="rounded-[22px] border-[5px] border-neutral-800 bg-black shadow-xl overflow-hidden" style={{ width: w + 10, height: h + 10 }}>
        <div className="relative overflow-hidden" style={{ width: w, height: h }}>
          {src ? (
            <iframe
              ref={frameRef}
              key={frameKey}
              src={src}
              title={t('map:remoteDeck.previewTitle')}
              className="absolute left-0 top-0 border-0 origin-top-left"
              style={{ width: w / scale, height: h / scale, transform: `scale(${scale})` }}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-5 text-center text-[11px] leading-snug text-neutral-400">
              {t('map:remoteDeck.previewOff')}
            </div>
          )}
          {src && loadedKey !== frameKey && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black text-[11px] text-neutral-400">
              <span className="w-5 h-5 rounded-full border-2 border-neutral-500 border-t-transparent animate-spin" />
              {t('map:remoteDeck.previewLoading')}
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center">
        <span className="text-[11px] font-medium text-content-secondary flex-1">{t('map:remoteDeck.previewTitle')}</span>
        <div {...ui('segmented')} className="inline-flex rounded-md border border-subtle bg-surface p-0.5">
          {(['portrait', 'landscape'] as const).map((o) => {
            const active = orientation === o;
            const label = o === 'landscape' ? t('map:remoteDeck.previewLandscape') : t('map:remoteDeck.previewPortrait');
            return (
              <button
                key={o}
                {...ui('segment', { active })}
                type="button"
                onClick={() => onOrientation(o)}
                data-tip={label}
                aria-label={label}
                aria-pressed={active}
                className={`p-1 rounded transition-colors ${active ? 'bg-blue-600/80 text-white' : 'text-content-tertiary hover:text-content'}`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  {o === 'landscape' ? <rect x="2.5" y="7" width="19" height="10" rx="2" /> : <rect x="7" y="2.5" width="10" height="19" rx="2" />}
                </svg>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
