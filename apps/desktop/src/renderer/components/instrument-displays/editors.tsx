import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { ArrowDown, ArrowUp, Cable, CheckCircle2, Loader2, Plus, RefreshCw, Usb, Wifi, X, Zap } from 'lucide-react';
import type { CockpitStyle, DisplayAlertId, DisplayConfig, DisplayInputId, DisplayPageId } from '../../../shared/instrument-display-types';
import { COCKPIT_GAUGES, COCKPIT_STYLES, DISPLAY_ALERTS, DISPLAY_PAGES, NOT_ON_DISPLAY, NOT_YET_PAGES, cockpitOf, cockpitPage, findBoard } from './catalog';
import { CockpitThumb } from './depth/DepthFace';
import { PageChange } from './PageChange';
import { RoundPreview } from './RoundPreview';

const INPUT_ICON: Record<DisplayInputId, typeof Usb> = { can: Cable, usb: Usb, net: Wifi };

export function move<T>(list: T[], index: number, delta: number): T[] {
  const next = [...list];
  const to = index + delta;
  if (to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** Cycles through the chosen pages like the display does on "Every 6 s". */
export function usePageCycle(pages: DisplayPageId[], ms = 3000): DisplayPageId {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (pages.length < 2) return;
    const id = setInterval(() => setI((v) => v + 1), ms);
    return () => clearInterval(id);
  }, [pages.length, ms]);
  return pages[i % Math.max(1, pages.length)] ?? 'attitude';
}

export function PagesEditor({ config, onChange, previewSize = 180, draws = () => true, port, canRc = true, input, shown, onShow }: { config: DisplayConfig; shown?: string; onShow?: (id: DisplayPageId) => Promise<boolean>; input?: DisplayInputId | 'none'; onChange: (patch: Partial<DisplayConfig>) => void; previewSize?: number; draws?: (id: DisplayPageId) => boolean; port?: string; canRc?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const cycling = usePageCycle(config.pages);
  // A click in the list holds that page in the preview and on the board; a second click lets it cycle again.
  const [picked, setPicked] = useState<DisplayPageId | null>(null);
  const [style, setStyle] = useState<CockpitStyle | null>(() => cockpitOf(config.pages[0] ?? '')?.style ?? null);
  // A gauge this board's firmware cannot draw yet can still be looked at here.
  const [tried, setTried] = useState<DisplayPageId | null>(null);
  const onBoard = config.pages.find((p) => p === shown);
  const [noShow, setNoShow] = useState(false);
  const current = tried ?? (picked && config.pages.includes(picked) ? picked : onBoard ?? cycling);
  const pick = (id: DisplayPageId) => {
    if (onShow) {
      // The row lights at once; after the board's answer the list follows the board again.
      setPicked(id);
      setTried(null);
      setNoShow(false);
      void onShow(id).then((ok) => {
        setPicked((p) => (p === id ? null : p));
        setNoShow(!ok);
      });
      return;
    }
    const next = picked === id ? null : id;
    setPicked(next);
    setTried(null);
    const api = window.electronAPI as unknown as { instrumentDisplayShow?: (target: { port: string }, page: string) => Promise<unknown> };
    if (port && next && api.instrumentDisplayShow) void api.instrumentDisplayShow({ port }, next).catch(() => undefined);
  };
  const roles = ['flight', 'nav', 'power', 'status'] as const;
  // Like the map catalogue, a pack gauge is offered only for monitors the vehicle reports.
  const packs = useTelemetryStore((s) => Object.keys(s.batteries).map(Number).join(',')).split(',').filter(Boolean).map(Number);
  const toggle = (id: DisplayPageId) => onChange({ pages: config.pages.includes(id) ? config.pages.filter((p) => p !== id) : [...config.pages, id] });

  return (
    <div className="grid grid-cols-[1fr_220px_auto] gap-5">
      <div className="space-y-3">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">{t('displays:cockpit.style')}</div>
        <div className="flex w-fit rounded-lg border border-subtle p-0.5">
          {([null, ...COCKPIT_STYLES] as const).map((s) => (
            <button key={s ?? 'ardudeck'} type="button" aria-pressed={style === s} onClick={() => { setStyle(s); setTried(null); }}
              className={`rounded-md px-3 py-1 text-xs ${style === s ? 'bg-surface-raised font-medium text-content' : 'text-content-secondary hover:text-content'}`}>
              {s ? t(`displays:cockpit.${s}`) : 'ArduDeck' /* i18n-exempt: brand */}
            </button>
          ))}
        </div>
        {style && <CockpitGauges style={style} config={config} draws={draws} tried={tried} onTry={setTried} onChange={onChange} />}
        {!style && roles.map((role) => {
          const pages = DISPLAY_PAGES.filter((p) => p.role === role && (!/^battery\d$/.test(p.id) || packs.includes(Number(p.id.slice(7)) - 1) || config.pages.includes(p.id)));
          const later = NOT_YET_PAGES.filter((p) => p.role === role);
          if (pages.length + later.length === 0) return null;
          return (
            <div key={role}>
              <div className="text-[11px] text-content-secondary mb-1.5">{t(`displays:pages.role.${role}`)}</div>
              <div className="flex flex-wrap gap-1.5">
                {pages.map((p) => {
                  const on = config.pages.includes(p.id);
                  if (!draws(p.id)) {
                    return <span key={p.id} data-tip={t('displays:pages.needsFirmware')} className="rounded-lg border border-dashed border-amber-500/50 px-2.5 py-1 text-xs text-amber-600 dark:text-amber-400">{t(p.labelKey, p.labelValues)}</span>;
                  }
                  return (
                    <button key={p.id} type="button" onClick={() => toggle(p.id)}
                      className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition-colors ${on ? 'border-blue-500 bg-blue-600/15 text-content' : 'border-subtle text-content-secondary hover:text-content hover:bg-surface-raised'}`}>
                      {on ? <span className="h-1.5 w-1.5 rounded-full bg-blue-500" /> : <Plus className="h-3 w-3" />}
                      {t(p.labelKey, p.labelValues)}
                    </button>
                  );
                })}
                {later.map((p) => (
                  <span key={p.labelKey} data-tip={t('displays:pages.notYet')} className="rounded-lg border border-dashed border-subtle px-2.5 py-1 text-xs text-content-tertiary opacity-60">{t(p.labelKey)}</span>
                ))}
              </div>
            </div>
          );
        })}
        {!style && <div>
          <div className="text-[11px] text-content-secondary mb-1.5">{t('displays:pages.notOnDisplay')}</div>
          <div className="flex flex-wrap gap-1.5">
            {NOT_ON_DISPLAY.map((k) => <span key={k} className="rounded-lg px-2 py-0.5 text-[11px] text-content-tertiary">{t(k)}</span>)}
          </div>
        </div>}
      </div>
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary mb-2">{t('displays:pages.onDisplay', { count: config.pages.length })}</div>
        <div className="space-y-1">
          {config.pages.map((id, i) => {
            const def = DISPLAY_PAGES.find((p) => p.id === id);
            const cockpit = cockpitOf(id);
            return (
              <div key={id} className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${id === current ? 'border-blue-500/60 bg-blue-600/10' : 'border-subtle bg-surface'}`}>
                <span className="w-4 text-[10px] font-mono text-content-tertiary">{i + 1}</span>
                <button type="button" onClick={() => pick(id)} aria-current={id === current} data-tip={t('displays:pages.showThis', 'Show this page')}
                  className="flex-1 truncate text-left text-xs text-content hover:text-blue-600 dark:hover:text-blue-400">{cockpit ? `${t(cockpit.gauge.labelKey)}, ${t(`displays:cockpit.${cockpit.style}`)}` : def ? t(def.labelKey, def.labelValues) : id}</button>
                <button type="button" aria-label={t('displays:moveUp')} disabled={i === 0} onClick={() => onChange({ pages: move(config.pages, i, -1) })} className="p-0.5 text-content-tertiary hover:text-content disabled:opacity-30"><ArrowUp className="h-3 w-3" /></button>
                <button type="button" aria-label={t('displays:moveDown')} disabled={i === config.pages.length - 1} onClick={() => onChange({ pages: move(config.pages, i, 1) })} className="p-0.5 text-content-tertiary hover:text-content disabled:opacity-30"><ArrowDown className="h-3 w-3" /></button>
                <button type="button" aria-label={t('displays:remove')} onClick={() => toggle(id)} className="p-0.5 text-content-tertiary hover:text-red-500"><X className="h-3 w-3" /></button>
              </div>
            );
          })}
          {noShow && <p className="pt-1 text-[11px] text-amber-600 dark:text-amber-400">{t('displays:pages.noShow')}</p>}
          {config.pages.length === 0 && <p className="text-xs text-content-tertiary">{t('displays:pages.empty')}</p>}
        </div>
        <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary mt-4 mb-1.5">{t('displays:pages.change')}</div>
        <PageChange config={config} onChange={onChange} canRc={canRc} />
      </div>
      <div className="flex flex-col items-center gap-2">
        <RoundPreview page={current} size={previewSize} input={input ?? config.order.find((i) => !config.off.includes(i)) ?? 'none'} board={!!input && input !== 'none'} />
        <span className="max-w-[180px] text-center text-[10px] text-content-tertiary">{tried ? t('displays:pages.needsFirmware') : onBoard ? t('displays:pages.follows') : picked && current === picked ? t('displays:pages.held', 'Held on this page. Click it again to cycle.') : t('displays:preview')}</span>
      </div>
    </div>
  );
}

function CockpitGauges({ style, config, draws, tried, onTry, onChange }: {
  style: CockpitStyle;
  config: DisplayConfig;
  draws: (id: DisplayPageId) => boolean;
  tried: DisplayPageId | null;
  onTry: (id: DisplayPageId | null) => void;
  onChange: (patch: Partial<DisplayConfig>) => void;
}): JSX.Element {
  const { t } = useTranslation();
  const pages = COCKPIT_GAUGES.map((g) => cockpitPage(style, g.id));
  const ready = pages.every(draws);
  const click = (id: DisplayPageId) => {
    if (!draws(id)) { onTry(tried === id ? null : id); return; }
    onTry(null);
    onChange({ pages: config.pages.includes(id) ? config.pages.filter((p) => p !== id) : [...config.pages, id] });
  };
  return (
    <div className="space-y-2">
      <p className="text-[11px] text-content-secondary">{t(`displays:cockpit.${style}Text`)}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
        {COCKPIT_GAUGES.map((g, i) => {
          const id = pages[i]!;
          const on = config.pages.includes(id);
          return (
            <button key={id} type="button" aria-pressed={on} onClick={() => click(id)}
              className={`flex flex-col items-center gap-1.5 rounded-lg border p-2 text-[11px] transition-colors ${on ? 'border-blue-500 bg-blue-600/15 text-content' : tried === id ? 'border-amber-500 text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised hover:text-content'}`}>
              <CockpitThumb page={id} size={68} />
              <span className="max-w-full truncate">{t(g.labelKey)}</span>
            </button>
          );
        })}
      </div>
      {ready ? (
        <button type="button" onClick={() => onChange({ pages })} className="rounded-lg border border-subtle px-2.5 py-1 text-xs text-content-secondary hover:bg-surface-raised hover:text-content">{t('displays:cockpit.useAll')}</button>
      ) : (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">{t('displays:cockpit.previewOnly')}</p>
      )}
    </div>
  );
}

export function InputsEditor({ config, onChange, live, wifi }: {
  config: DisplayConfig;
  onChange: (patch: Partial<DisplayConfig>) => void;
  live?: DisplayInputId | 'none';
  wifi?: { ssid: string; pass: string; onSsid: (v: string) => void; onPass: (v: string) => void; port?: string };
}): JSX.Element {
  const { t } = useTranslation();
  const off = new Set(config.off);
  return (
    <div className="grid grid-cols-[1fr_auto] gap-6">
      <div className="space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">{t('displays:inputs.order')}</div>
        {config.order.map((id, i) => {
          const Icon = INPUT_ICON[id];
          const isOff = off.has(id);
          const isLive = !!live && live !== 'none';
          const inUse = isLive && live === id;
          const toggle = () => onChange({ off: isOff ? config.off.filter((x) => x !== id) : [...config.off, id] });
          return (
            <div key={id} className={`rounded-xl border p-3 transition-colors ${isOff ? 'border-subtle bg-transparent' : inUse ? 'border-green-500/50 bg-green-500/5' : 'border-subtle bg-surface'}`}>
              <div className="flex items-center gap-3">
                <button type="button" role="switch" aria-checked={!isOff} aria-label={t(isOff ? 'displays:inputs.turnOn' : 'displays:inputs.turnOff')} onClick={toggle}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${isOff ? 'bg-surface-raised border border-subtle' : 'bg-blue-600'}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${isOff ? 'left-0.5' : 'left-[18px]'}`} />
                </button>
                <span className={`w-4 text-center text-sm font-mono ${isOff ? 'text-content-tertiary/50' : 'text-content-tertiary'}`}>{i + 1}</span>
                <Icon className={`h-4 w-4 ${isOff ? 'text-content-tertiary' : 'text-content-secondary'}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`text-sm font-medium ${isOff ? 'text-content-tertiary' : 'text-content'}`}>{t(`displays:inputs.${id}.name`)}</span>
                    {id === 'net' && <span className="rounded-full bg-blue-600/15 px-2 py-0.5 text-[10px] font-semibold text-blue-500">{t('displays:inputs.recommended', 'Recommended')}</span>}
                    {id === 'can' && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">{t('displays:inputs.advanced', 'Advanced: needs wiring to the vehicle')}</span>}
                  </div>
                  {!isOff && <div className="text-[11px] text-content-tertiary">{t(`displays:inputs.${id}.hint`)}</div>}
                </div>
                {isLive && !isOff && (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${inUse ? 'bg-green-500/15 text-green-500' : 'bg-surface-raised text-content-secondary'}`}>
                    {inUse ? t('displays:inputs.status.inUse', 'In use') : t('displays:inputs.status.backup', 'Backup')}
                  </span>
                )}
                <button type="button" aria-label={t('displays:moveUp')} disabled={i === 0} onClick={() => onChange({ order: move(config.order, i, -1) })} className="p-1 text-content-tertiary hover:text-content disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={t('displays:moveDown')} disabled={i === config.order.length - 1} onClick={() => onChange({ order: move(config.order, i, 1) })} className="p-1 text-content-tertiary hover:text-content disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
              </div>
              {id === 'net' && wifi && !isOff && (
                <div className="mt-3 grid grid-cols-2 gap-2 pl-8">
                  {wifi.port ? <WifiNetworkPicker port={wifi.port} ssid={wifi.ssid} onSsid={wifi.onSsid} /> : (
                  <input value={wifi.ssid} onChange={(e) => wifi.onSsid(e.target.value)} placeholder={t('displays:inputs.net.ssid')}
                    className="rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content" />
                  )}
                  <input type="password" value={wifi.pass} onChange={(e) => wifi.onPass(e.target.value)} placeholder={t('displays:inputs.net.pass')}
                    className="rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content" />
                  {wifi.port && <WifiTestButton key={`${wifi.ssid}\n${wifi.pass}`} port={wifi.port} ssid={wifi.ssid} pass={wifi.pass} />}
                  <p className="col-span-2 text-[11px] text-content-tertiary">{t('displays:inputs.net.band')}</p>
                </div>
              )}
              {id === 'can' && !isOff && (
                <div className="mt-2 space-y-1 pl-8 text-[11px]">
                  {findBoard(config.screen.board) && (
                    <p className="text-content-tertiary">{t('displays:inputs.can.wiring', { board: findBoard(config.screen.board)!.name, tx: findBoard(config.screen.board)!.can.tx, rx: findBoard(config.screen.board)!.can.rx })}</p>
                  )}
                  <p className="text-amber-600 dark:text-amber-400">{t('displays:screen.canWarn')}</p>
                </div>
              )}
            </div>
          );
        })}
        <div className="flex items-center gap-2 pt-1 text-[11px] text-content-tertiary">
          <Zap className="h-3.5 w-3.5" />
          {t('displays:inputs.rules')}
        </div>
      </div>
      <div className="w-56 space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">{t('displays:inputs.vehicle')}</div>
        <div className="flex rounded-lg border border-subtle p-0.5">
          <button type="button" onClick={() => onChange({ sysid: 0 })} className={`flex-1 rounded-md px-2 py-1 text-[11px] ${config.sysid === 0 ? 'bg-surface-raised text-content font-medium' : 'text-content-secondary'}`}>{t('displays:inputs.anyVehicle')}</button>
          <button type="button" onClick={() => onChange({ sysid: config.sysid || 1 })} className={`flex-1 rounded-md px-2 py-1 text-[11px] ${config.sysid !== 0 ? 'bg-surface-raised text-content font-medium' : 'text-content-secondary'}`}>{t('displays:inputs.oneVehicle')}</button>
        </div>
        {config.sysid !== 0 && (
          <label className="flex items-center gap-2 text-xs text-content-secondary">
            {t('displays:inputs.sysid')}
            <input type="number" min={1} max={255} value={config.sysid}
              onChange={(e) => onChange({ sysid: Math.max(1, Math.min(255, Number(e.target.value) || 1)) })}
              className="w-16 rounded-lg border border-subtle bg-surface-input px-2 py-1 text-xs text-content" />
          </label>
        )}
      </div>
    </div>
  );
}

export function AlertsEditor({ config, onChange, onTest }: { config: DisplayConfig; onChange: (patch: Partial<DisplayConfig>) => void; onTest?: (id: DisplayAlertId) => void }): JSX.Element {
  const { t } = useTranslation();
  const [testing, setTesting] = useState<DisplayAlertId | null>(null);
  useEffect(() => {
    if (!testing) return;
    const id = setTimeout(() => setTesting(null), 4000);
    return () => clearTimeout(id);
  }, [testing]);
  const shown = DISPLAY_ALERTS.find((a) => a.id === testing);
  return (
    <div className="grid grid-cols-[1fr_auto] gap-6">
      <div className="space-y-1">
        {DISPLAY_ALERTS.map((a) => {
          const on = config.alerts[a.id];
          return (
            <div key={a.id} className="flex items-center gap-3 rounded-lg border border-subtle bg-surface px-3 py-2">
              <button type="button" role="switch" aria-checked={on} onClick={() => onChange({ alerts: { ...config.alerts, [a.id]: !on } })}
                className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${on ? 'bg-blue-600' : 'bg-surface-raised'}`}>
                <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${on ? 'left-3.5' : 'left-0.5'}`} />
              </button>
              <div className="flex-1 min-w-0">
                <div className="text-sm text-content">{t(`displays:alerts.${a.id}`)}</div>
                <div className="text-[10px] font-mono text-content-tertiary">{a.source}</div>
              </div>
              <button type="button" disabled={!on} onClick={() => { setTesting(a.id); onTest?.(a.id); }}
                className="rounded-md border border-subtle px-2 py-0.5 text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised disabled:opacity-40">
                {t('displays:alerts.test')}
              </button>
            </div>
          );
        })}
        <p className="pt-2 text-[11px] text-content-tertiary">{t('displays:alerts.rules')}</p>
      </div>
      <div className="flex flex-col items-center gap-2">
        <RoundPreview page={config.pages[0] ?? 'attitude'} size={170} alert={shown ? { word: shown.word, detail: shown.detail } : undefined} />
        <span className="text-[10px] text-content-tertiary">{t('displays:preview')}</span>
      </div>
    </div>
  );
}

interface WifiNetwork { ssid: string; rssi: number; channel: number; secured: boolean }
const OTHER = '\u0000other';

/** Networks the board itself sees (2.4 GHz only), strongest first, plus manual entry for hidden ones. */
type WifiTestResult = { ok: boolean; ip?: string; rssi?: number; error?: string };

/** Joins the network once from the board itself, so a wrong password shows here instead of after setup. */
function WifiTestButton({ port, ssid, pass }: { port: string; ssid: string; pass: string }): JSX.Element | null {
  const { t } = useTranslation();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<WifiTestResult | null>(null);
  const api = window.electronAPI as unknown as { instrumentDisplayWifiTest?: (target: { port: string }, ssid: string, pass: string) => Promise<WifiTestResult> };
  if (!api.instrumentDisplayWifiTest) return null;
  const run = async () => {
    setTesting(true);
    setResult(null);
    const r = await api.instrumentDisplayWifiTest!({ port }, ssid, pass).catch((): WifiTestResult => ({ ok: false, error: 'timeout' }));
    setTesting(false);
    setResult(r);
  };
  const reason = (error?: string) => {
    const e = (error ?? '').toLowerCase();
    if (e.includes('password')) return t('displays:inputs.net.test.wrongPassword', 'Wrong password');
    if (e.includes('not found')) return t('displays:inputs.net.test.notFound', 'The board cannot see this network. It must be 2.4 GHz and in range.');
    return t('displays:inputs.net.test.timeout', 'The board could not join within 15 seconds');
  };
  return (
    <div className="col-span-2 flex items-center gap-3">
      <button type="button" onClick={() => void run()} disabled={testing || !ssid}
        className="flex items-center gap-1.5 rounded-lg border border-subtle px-2.5 py-1 text-xs text-content hover:bg-surface-raised disabled:opacity-50">
        {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
        {testing ? t('displays:inputs.net.test.running', 'Testing...') : t('displays:inputs.net.test.button', 'Test connection')}
      </button>
      {result?.ok && (
        <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t('displays:inputs.net.test.ok', { ip: result.ip ?? '', defaultValue: 'Connected, {{ip}}' })}
        </span>
      )}
      {result && !result.ok && <span className="text-xs text-red-600 dark:text-red-400">{reason(result.error)}</span>}
    </div>
  );
}

function WifiNetworkPicker({ port, ssid, onSsid }: { port: string; ssid: string; onSsid: (v: string) => void }): JSX.Element {
  const { t } = useTranslation();
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [noAnswer, setNoAnswer] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState(false);
  const scan = async () => {
    const api = window.electronAPI as unknown as { instrumentDisplayScanWifi?: (target: { port: string }) => Promise<WifiNetwork[] | null> };
    if (!api.instrumentDisplayScanWifi) { setNets([]); return; }
    setScanning(true);
    const found = await api.instrumentDisplayScanWifi({ port }).catch(() => null);
    setScanning(false);
    setNoAnswer(found === null);
    setNets(found ?? []);
  };
  useEffect(() => { void scan(); }, [port]);
  const bars = (rssi: number) => (rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : 1);
  const listed = nets?.some((n) => n.ssid === ssid) ?? false;
  const showManual = manual || (nets !== null && nets.length === 0) || (!!ssid && nets !== null && !listed);
  return (
    <div className="col-span-2 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <select value={showManual ? OTHER : ssid} disabled={scanning}
          onChange={(e) => { if (e.target.value === OTHER) { setManual(true); } else { setManual(false); onSsid(e.target.value); } }}
          className="flex-1 rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content">
          {!ssid && !showManual && <option value="">{t('displays:inputs.net.pick', 'Choose a network')}</option>}
          {(nets ?? []).map((n) => (
            <option key={n.ssid} value={n.ssid}>{`${n.ssid}  ${'\u25AE'.repeat(bars(n.rssi))}${n.secured ? '' : '  ' + t('displays:inputs.net.open', 'open')}`}</option>
          ))}
          <option value={OTHER}>{t('displays:inputs.net.other', 'Other network...')}</option>
        </select>
        <button type="button" onClick={() => void scan()} disabled={scanning} aria-label={t('displays:inputs.net.rescan', 'Scan again')} data-tip={t('displays:inputs.net.rescan', 'Scan again')}
          className="rounded-lg border border-subtle p-1.5 text-content-secondary hover:text-content hover:bg-surface-raised disabled:opacity-50">
          {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </button>
      </div>
      {scanning && <p className="text-[11px] text-content-tertiary">{t('displays:inputs.net.scanning', 'The board is looking for networks...')}</p>}
      {!scanning && noAnswer && <p className="text-[11px] text-amber-600 dark:text-amber-400">{t('displays:inputs.net.noAnswer', 'The board did not answer the scan. Rescan, or type the name.')}</p>}
      {!scanning && !noAnswer && nets !== null && nets.length === 0 && <p className="text-[11px] text-content-tertiary">{t('displays:inputs.net.none', 'The board found no networks. Type the name instead.')}</p>}
      {showManual && (
        <input value={ssid} onChange={(e) => onSsid(e.target.value)} placeholder={t('displays:inputs.net.ssid')}
          className="rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content" />
      )}
    </div>
  );
}
