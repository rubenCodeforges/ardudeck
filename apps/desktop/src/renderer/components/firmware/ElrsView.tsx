import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, ArrowRight, Cable, Check, CircuitBoard, Cpu, Download, Gamepad2, Globe, HardDrive, KeyRound, Laptop, Link, Lock, Pencil, Plug, Power,
  RadioReceiver, RadioTower, RefreshCw, Save, ShieldCheck, SlidersHorizontal, Timer, Usb, Wifi, Zap, type LucideIcon,
} from 'lucide-react';
import type { ElrsRxAsTx } from '../../../shared/elrs-types';
import { DEFAULTS, listenToElrs, missing, newer, targetOf, useElrsUpdate, WAYS, type ElrsFailure, type ElrsGroup, type ElrsWayOrFile } from '../../stores/elrs-update-store';
import { ui } from '../ui/ui-hooks';
import { BigButton, CardHead, Fact, Field, FIELD, IconTile, LinkPicture, Stages, StatusPill, Steps, TONES, type Tone } from './elrs-parts';

const WIFI_LOOK_MS = 3000;
const GROUPS: Record<ElrsGroup, { icon: LucideIcon; tone: Tone }> = {
  rx: { icon: RadioReceiver, tone: 'teal' },
  module: { icon: RadioTower, tone: 'amber' },
  radio: { icon: Gamepad2, tone: 'violet' },
};
const WAY_ICONS: Record<ElrsWayOrFile, LucideIcon> = { wifi: Wifi, usb: Cable, etx: Usb, fc: CircuitBoard, file: Download };
const STEP_ICONS: Record<string, LucideIcon[]> = {
  'rx.wifi': [Power, Timer, Wifi], 'rx.usb': [Cable, Plug, Cpu], 'rx.fc': [Power, Usb, CircuitBoard], 'rx.file': [Save, Timer, Wifi, Globe],
  'module.usb': [Usb, Plug], 'module.wifi': [Gamepad2, Wifi], 'module.file': [Save, Gamepad2, Wifi, Globe],
  'radio.etx': [Power, Usb, Gamepad2], 'radio.wifi': [Gamepad2, Wifi], 'radio.file': [Save, Gamepad2, Wifi, Globe],
};
/** Numbers ELRS stores for the 900 and 433 MHz bands. */
const DOMAINS = [[2, 'EU868'], [1, 'FCC915'], [0, 'AU915'], [3, 'IN866'], [4, 'AU433'], [5, 'EU433'], [6, 'US433'], [7, 'US433 Wide']] as const;
/** USB chips on modules and adapters, and the ones flight controllers and radios use. */
const ADAPTERS = ['10c4', '1a86', '0403', '303a', '067b'];
const CONTROLLERS = ['1209', '2dae', '0483', '3162', '26ac', '27ac'];

const FC_PORTS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

interface PortInfo { path: string; manufacturer?: string; vendorId?: string; friendlyName?: string }
const isRadio = (p: PortInfo) => /edgetx|opentx|radiomaster|jumper/i.test(`${p.manufacturer ?? ''} ${p.friendlyName ?? ''}`);
function rank(way: ElrsWayOrFile, p: PortInfo): number {
  const adapter = ADAPTERS.includes((p.vendorId ?? '').toLowerCase());
  if (way === 'fc') return CONTROLLERS.includes((p.vendorId ?? '').toLowerCase()) && !isRadio(p) ? 0 : adapter ? 2 : 1;
  if (way === 'etx') return isRadio(p) ? 0 : adapter ? 2 : 1;
  return adapter ? 0 : 1;
}

/** Numbers can be cleared while typing; an empty one stays as it is on the device. */
function NumberField({ label, value, min, max, onChange }: { label: string; value: number | undefined; min: number; max: number; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => { setText((old) => (value !== undefined && Number(old) !== value ? String(value) : old)); }, [value]);
  return (
    <Field label={label}>
      <input type="number" min={min} max={max} value={text} className={FIELD}
        onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); onChange(e.target.value !== '' && Number.isInteger(n) && n >= min && n <= max ? n : undefined); }} />
    </Field>
  );
}

export function ElrsView({ onOpenEdgeTx }: { onOpenEdgeTx: () => void }) {
  const { t, i18n } = useTranslation();
  const s = useElrsUpdate();
  const { group, way, device, catalog, busy, done, version } = s;
  const { icon: GroupIcon, tone } = GROUPS[group];
  const target = targetOf(s);
  const need = missing(s);
  const file = way === 'file';
  const serial = way === 'usb' || way === 'etx' || way === 'fc';
  const [ports, setPorts] = useState<PortInfo[]>([]);

  useEffect(() => {
    listenToElrs();
    void useElrsUpdate.getState().loadCatalog();
  }, []);

  useEffect(() => { if (way === 'fc') void useElrsUpdate.getState().checkLeftOver(); }, [way]);

  useEffect(() => {
    if (way !== 'wifi') return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      await useElrsUpdate.getState().lookOnWifi().catch(() => undefined);
      if (!stop) timer = setTimeout(() => void look(), WIFI_LOOK_MS);
    };
    void look();
    return () => { stop = true; clearTimeout(timer); };
  }, [way, group]);

  const refreshPorts = useCallback(async () => {
    const r = await window.electronAPI.listSerialPorts();
    const list = [...(r.ports ?? [])].sort((a, b) => rank(way, a) - rank(way, b));
    setPorts(list);
    const { port, busy: now, device: read } = useElrsUpdate.getState();
    if (!now && !read && (!port || !list.some((p) => p.path === port)) && list[0]) useElrsUpdate.getState().pickPort(list[0].path);
  }, [way]);
  useEffect(() => {
    if (!serial) return;
    void refreshPorts();
    const timer = setInterval(() => { if (!useElrsUpdate.getState().busy) void refreshPorts(); }, WIFI_LOOK_MS);
    return () => clearInterval(timer);
  }, [serial, refreshPorts]);

  const models = useMemo(() => {
    const list = (catalog?.targets ?? []).filter((x) => (group === 'rx' ? x.kind === 'rx' : x.kind === 'tx' && x.inRadio === (group === 'radio')) && (!version || newer(version, x.minVersion)) && (!device?.candidates?.length || device.candidates.includes(x.id)));
    const byVendor = new Map<string, typeof list>();
    for (const x of list) byVendor.set(x.vendor, [...(byVendor.get(x.vendor) ?? []), x]);
    return [...byVendor].sort(([a], [b]) => a.localeCompare(b));
  }, [catalog, group, version, device]);

  const goingBack = !!device?.version && !!version && !newer(version, device.version);
  const kindFits = !device || device.kind === (group === 'rx' ? 'rx' : 'tx');
  const canGo = !busy && !need && kindFits && !!version && (s.firmwareHere === 'ready' || way !== 'wifi');
  const changed = Object.values(s.changes).some((v) => v !== undefined && v !== '') || s.rxAsTx !== (device?.rxAsTx ?? null) || (!!device && s.region !== device.region);
  const upToDate = !!device && device.version === version && !changed;
  const sameVersion = done ? !!done.again : !!device && device.version === version;
  const checkedAt = catalog && new Date(catalog.checkedAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const settingsShown = file || s.settingsOpen;
  const major = version?.split('.')[0] ?? '';
  // A new receiver can already differ from the radio, so its owner always reads it.
  const otherMajor = group === 'rx' ? true : !file && device?.version ? device.version.split('.')[0] !== major : file;
  const deviceName = (device?.product || target?.name || '').trim();
  const shortName = target?.name.replace(/\s*(2\.4(GHz|\/900)?|900MHz)\s*(RX|TX)?$/i, '').replace(/\s*(RX|TX)$/i, '') ?? '';
  const option = <T,>(key: string, fallback: T): T => (device?.options[key] as T | undefined) ?? fallback;
  const isTx = group !== 'rx' || !!s.rxAsTx;

  const name = t(`firmware:elrsView.group.${group}.name`);
  const errorText = (f: ElrsFailure) => t(`firmware:elrsView.error.${f.code}`, { detail: f.detail ?? '', device: name });
  const fileName = `${shortName || 'ELRS'}-${version}-${target?.has24 === false ? '900' : s.region === 'FCC' ? 'ISM' : 'EU'}`.replace(/[^\w.-]+/g, '-');

  const at = (stage: string, index: number): number => {
    if (done) return 100;
    if (!busy || busy === 'read' || busy === 'putBack' || !s.progress) return 0;
    const now = ['download', 'check', 'write', 'finish'].indexOf(s.progress.stage);
    return index < now ? 100 : index === now ? Math.max(3, s.progress.percent) : 0;
  };
  const stages = [
    { icon: Download, label: t('firmware:elrsView.stage.download'), percent: at('download', 0) },
    { icon: ShieldCheck, label: t('firmware:elrsView.stage.check'), percent: at('check', 1) },
    ...(file ? [] : [{ icon: Pencil, label: t('firmware:elrsView.stage.write'), percent: at('write', 2) }]),
    { icon: file ? Save : RefreshCw, label: t(file ? 'firmware:elrsView.stage.save' : 'firmware:elrsView.stage.restart'), percent: at('finish', 3) },
  ];

  const percent = s.progress?.percent ?? 0;
  const title = busy === 'read' ? t('firmware:elrsView.state.reading', { percent })
    : busy === 'putBack' ? t('firmware:elrsView.fc.puttingBack')
    : busy === 'update' ? t('firmware:elrsView.state.updating')
    : busy === 'save' ? t('firmware:elrsView.state.saving')
    : done ? t(done.path ? 'firmware:elrsView.state.saved' : done.again ? 'firmware:elrsView.state.reinstalled' : 'firmware:elrsView.state.done')
    : deviceName || t(file ? 'firmware:elrsView.state.pickModel' : `firmware:elrsView.group.${group}.waiting`);
  const subtitle = busy === 'read' || busy === 'putBack' ? t(way === 'fc' ? 'firmware:elrsView.fc.readingSub' : 'firmware:elrsView.state.readingSub')
    : busy === 'update' ? t('firmware:elrsView.state.keepPower')
    : done?.path ? done.path
    : done ? t(`firmware:elrsView.restart.${done.restarts === 'running' ? 'running' : done.restarts === 'power' ? (group === 'radio' ? 'radio' : 'power') : 'self'}`)
    : device ? (upToDate ? t(catalog?.offline ? 'firmware:elrsView.state.sameInstalled' : version === catalog?.stable[0] ? 'firmware:elrsView.state.haveLatest' : 'firmware:elrsView.state.upToDate') : t('firmware:elrsView.state.found'))
    : file ? t('firmware:elrsView.state.settingsLeft') : t('firmware:elrsView.state.stepsLeft');

  const stepKeys = STEP_ICONS[`${group}.${way}`] ?? [];

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-5 grid gap-4 items-stretch grid-cols-1 lg:grid-cols-[minmax(0,1fr)_clamp(350px,27vw,520px)]">
        <div className="flex flex-col gap-4 min-w-0">
          <div>
            <h2 className="text-base font-semibold text-content mb-2.5">{t('firmware:elrsView.what')}</h2>
            <div role="group" aria-label={t('firmware:elrsView.what')} className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
              {(Object.keys(GROUPS) as ElrsGroup[]).map((id) => {
                const { icon: Icon, tone: c } = GROUPS[id];
                return (
                  <button key={id} type="button" onClick={() => s.pickGroup(id)} aria-pressed={id === group} disabled={!!busy}
                    className={`relative overflow-hidden text-left p-4 rounded-xl border-2 transition-colors disabled:cursor-not-allowed ${TONES[c].card} ${id === group ? TONES[c].on : ''}`}>
                    <Icon className={`absolute -right-6 -bottom-7 w-28 h-28 opacity-10 ${TONES[c].stroke}`} strokeWidth={0.8} aria-hidden />
                    <span className="relative flex items-center gap-3">
                      <IconTile icon={Icon} tone={c} size="lg" />
                      <span className="min-w-0"><strong className="block text-base font-semibold text-content leading-tight">{t(`firmware:elrsView.group.${id}.title`)}</strong><span className="text-[13px] text-content-secondary">{t(`firmware:elrsView.group.${id}.sub`)}</span></span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <section className={`bg-surface border border-subtle rounded-2xl p-5 ${settingsShown ? '' : 'flex-1'}`}>
            <CardHead icon={WAY_ICONS[way]} tone={tone} title={t(file ? 'firmware:elrsView.saveTitle' : 'firmware:elrsView.connectTitle')} sub={t(file ? 'firmware:elrsView.saveSub' : 'firmware:elrsView.connectSub')}>
              <StatusPill on={!!device && !file}>{file ? t('firmware:elrsView.noConnection') : device ? t('common:connected') : busy === 'read' ? t('common:connecting') : t('firmware:elrsView.notConnected')}</StatusPill>
            </CardHead>
            <div role="group" aria-label={t('firmware:elrsView.connectTitle')} className="flex flex-wrap gap-2 mt-4">
              {WAYS[group].map((id) => {
                const Icon = WAY_ICONS[id];
                return (
                  <button key={id} type="button" onClick={() => s.pickWay(id)} aria-pressed={id === way} disabled={!!busy} {...ui('tab', { active: id === way })}
                    className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-sm font-medium transition-colors disabled:cursor-not-allowed ${id === way ? `${TONES[tone].on} ${TONES[tone].text}` : 'border-subtle bg-surface-input text-content hover:bg-surface-raised'}`}>
                    <Icon className="w-4 h-4" aria-hidden />{t(`firmware:elrsView.way.${id === 'usb' && group === 'module' ? 'usbCable' : id === 'etx' ? 'usbCable' : id}`)}
                  </button>
                );
              })}
            </div>
            <div className="grid gap-6 items-center mt-4 xl:grid-cols-2">
              <div className="rounded-xl border border-subtle bg-surface-input/50">
                <LinkPicture tone={tone} on={!!device || file} wire={WAY_ICONS[way]} device={GroupIcon} computer={Laptop} name={shortName || t(`firmware:elrsView.group.${group}.title`)} sub={device?.version ? `ExpressLRS ${device.version}` : 'ExpressLRS'} thisComputer={t('firmware:elrsView.thisComputer')} />
              </div>
              <Steps tone={tone} steps={stepKeys.map((icon, i) => ({ icon: device || (file && done && i === 0) ? Check : icon, done: !!device || (file && !!done && i === 0), text: t(`firmware:elrsView.steps.${group}.${way}.${i + 1}`) }))} />
            </div>
            {serial && !device && (
              <div className="mt-5 pt-4 border-t border-subtle flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[220px]">
                  <Field label={t('common:port')}>
                    <select value={s.port ?? ''} onChange={(e) => s.pickPort(e.target.value)} disabled={!!busy || !ports.length} className={FIELD}>
                      {!ports.length && <option value="">{t('firmware:elrsView.noPort')}</option>}
                      {ports.map((p) => <option key={p.path} value={p.path}>{[p.friendlyName ?? p.manufacturer, p.path].filter(Boolean).join(' · ')}</option>)}
                    </select>
                  </Field>
                </div>
                {way === 'fc' && (
                  <div className="min-w-[190px]">
                    <Field label={t('firmware:elrsView.fc.receiverPort')}>
                      <select value={s.fcPort ?? ''} onChange={(e) => s.pickFcPort(Number(e.target.value) || null)} disabled={!!busy} className={FIELD}>
                        <option value="">{t('firmware:elrsView.fc.search')}</option>
                        {FC_PORTS.map((n) => <option key={n} value={n}>{`SERIAL${n}`}</option>)}
                      </select>
                    </Field>
                  </div>
                )}
                {busy === 'read'
                  ? <button type="button" onClick={() => void window.electronAPI.elrsUpdateCancel()} className="h-10 px-4 rounded-lg border border-subtle bg-surface-input text-sm font-medium text-content hover:bg-surface-raised">{t('common:cancel')}</button>
                  : <button type="button" {...ui('button', { variant: 'primary' })} onClick={() => void s.readUsb()} disabled={!s.port || !!busy} className="h-10 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:bg-surface-raised disabled:text-content-secondary">{t(`firmware:elrsView.group.${group}.read`)}</button>}
              </div>
            )}
          </section>

          {settingsShown && (
            <section className="bg-surface border border-subtle rounded-2xl p-5 flex-1">
              <CardHead icon={SlidersHorizontal} tone={tone} title={t('common:settings')} sub={t(file ? 'firmware:elrsView.settingsFile' : 'firmware:elrsView.settingsUpdate')}>
                <button type="button" onClick={s.toggleAdvanced} aria-expanded={s.advancedOpen} className="h-9 px-3 rounded-lg border border-subtle bg-surface-input text-sm font-medium text-content hover:bg-surface-raised">{t(s.advancedOpen ? 'firmware:elrsView.hideAdvanced' : 'firmware:elrsView.showAdvanced')}</button>
              </CardHead>
              <fieldset disabled={!!busy} className="mt-4 grid gap-3.5 grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))]">
                {(file || !device?.targetId) && (
                  <Field label={t('firmware:elrsView.model')}>
                    <select value={s.targetId ?? ''} onChange={(e) => s.pickTarget(e.target.value)} className={FIELD}>
                      <option value="" disabled>{t('firmware:elrsView.pickOne')}</option>
                      {models.map(([vendor, list]) => <optgroup key={vendor} label={vendor}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}
                    </select>
                  </Field>
                )}
                <Field label={t('common:version')}>
                  <select value={version ?? ''} onChange={(e) => s.pickVersion(e.target.value)} className={FIELD}>
                    {(catalog?.stable ?? []).filter((v) => !target || newer(v, target.minVersion)).map((v, i) => <option key={v} value={v}>{i === 0 ? t('firmware:elrsView.latest', { version: v }) : v}</option>)}
                    {(catalog?.test ?? []).map((v) => <option key={v} value={v}>{t('firmware:elrsView.testVersion', { version: v })}</option>)}
                  </select>
                </Field>
                {target?.has24 !== false && (
                  <Field label={t(target?.has900 ? 'firmware:elrsView.region24' : 'firmware:elrsView.region')}>
                    <select value={s.region ?? ''} onChange={(e) => s.pickRegion(e.target.value as 'LBT' | 'FCC')} className={FIELD}>
                      <option value="" disabled>{t('firmware:elrsView.pickOne')}</option>
                      <option value="LBT">{t('firmware:elrsView.regionEu')}</option>
                      <option value="FCC">{t('firmware:elrsView.regionIsm')}</option>
                    </select>
                  </Field>
                )}
                {target?.has900 && (
                  <Field label={t('firmware:elrsView.region900')}>
                    <select value={s.changes.domain ?? option<number | ''>('domain', '')} onChange={(e) => s.change({ domain: Number(e.target.value) })} className={FIELD}>
                      <option value="" disabled>{t('firmware:elrsView.pickOne')}</option>
                      {DOMAINS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                  </Field>
                )}
                <Field label={t('firmware:elrsView.phrase')}>
                  <input value={s.changes.phrase ?? ''} onChange={(e) => s.change({ phrase: e.target.value })} autoComplete="off" spellCheck={false} className={FIELD}
                    placeholder={t(device || !isTx ? 'firmware:elrsView.unchanged' : 'firmware:elrsView.required')} />
                </Field>
                <Field label={t('firmware:elrsView.ssid')}>
                  <input value={s.changes.ssid ?? option('wifi-ssid', '')} onChange={(e) => s.change({ ssid: e.target.value })} maxLength={32} autoComplete="off" spellCheck={false} className={FIELD} placeholder={t('firmware:elrsView.optional')} />
                </Field>
                <Field label={t('firmware:elrsView.wifiPassword')}>
                  <input type="password" value={s.changes.password ?? ''} onChange={(e) => s.change({ password: e.target.value })} maxLength={64} autoComplete="new-password" className={FIELD} placeholder={t(device?.options['wifi-ssid'] && s.changes.ssid === undefined ? 'firmware:elrsView.unchanged' : 'firmware:elrsView.optional')} />
                </Field>
                {s.advancedOpen && (
                  <>
                    <NumberField label={t('firmware:elrsView.wifiAfter')} min={0} max={3600} value={s.changes.wifiAfter ?? option('wifi-on-interval', device ? undefined : DEFAULTS.wifiAfter)} onChange={(wifiAfter) => s.change({ wifiAfter })} />
                    {isTx
                      ? <NumberField label={t('firmware:elrsView.telemetry')} min={50} max={10000} value={s.changes.telemetryMs ?? option('tlm-interval', DEFAULTS.telemetryMs)} onChange={(telemetryMs) => s.change({ telemetryMs })} />
                      : <NumberField label={t('firmware:elrsView.baud')} min={9600} max={5250000} value={s.changes.serialBaud ?? option('rcvr-uart-baud', DEFAULTS.serialBaud)} onChange={(serialBaud) => s.change({ serialBaud })} />}
                    {group === 'rx' && way !== 'fc' && (
                      <Field label={t('firmware:elrsView.rxAsTx')}>
                        <select value={s.rxAsTx ?? ''} onChange={(e) => s.pickRxAsTx((e.target.value || null) as ElrsRxAsTx | null)} className={FIELD}>
                          <option value="">{t('firmware:elrsView.rxAsTxOff')}</option>
                          <option value="internal">{t('firmware:elrsView.rxAsTxInternal')}</option>
                          {target?.platform !== 'esp8285' && <option value="external">{t('firmware:elrsView.rxAsTxExternal')}</option>}
                        </select>
                      </Field>
                    )}
                    {!isTx && (
                      <label className="flex items-center gap-2.5 text-sm text-content self-end min-h-10">
                        <input type="checkbox" checked={s.changes.lockOnFirst ?? option('lock-on-first-connection', DEFAULTS.lockOnFirst)} onChange={(e) => s.change({ lockOnFirst: e.target.checked })} className="w-4 h-4 rounded border bg-surface-input text-blue-500" />
                        {t('firmware:elrsView.lock')}
                      </label>
                    )}
                  </>
                )}
              </fieldset>
            </section>
          )}
        </div>

        <aside className={`bg-surface border rounded-2xl overflow-hidden flex flex-col ${TONES[tone].tile.split(' ')[1]}`}>
          <div className={`p-5 border-b border-subtle ${TONES[tone].tile.split(' ')[0]}`}>
            <div className="flex items-center gap-3">
              <IconTile icon={done ? Check : GroupIcon} tone={done ? 'ok' : tone} size="lg" />
              <div className="min-w-0" aria-live="polite"><strong className="block text-[17px] font-semibold text-content leading-tight break-words">{title}</strong><span className="text-[13px] text-content-secondary break-words">{subtitle}</span></div>
            </div>
            {!file && (
              <div className="flex items-end justify-between gap-3 mt-4 font-mono text-[26px] leading-none font-bold">
                <span><span className="block font-sans text-xs font-medium text-content-secondary mb-1.5">{t('firmware:elrsView.now')}</span><span className={device?.version === version ? 'text-emerald-400' : device ? 'text-amber-400' : 'text-content-secondary'}>{done ? done.version : device?.version ?? '?.?.?'}</span></span>
                {sameVersion ? <Check className="w-6 h-6 text-emerald-400" aria-hidden /> : <><ArrowRight className="w-6 h-6 text-content-secondary" aria-hidden />
                <span className="text-right"><span className="block font-sans text-xs font-medium text-content-secondary mb-1.5">{t('firmware:elrsView.new')}</span><span className="text-emerald-400">{version ?? '?.?.?'}</span></span></>}
              </div>
            )}
          </div>
          <div className="p-5 flex-1 flex flex-col gap-3">
            {s.catalogError && !catalog && (
              <Fact icon={AlertTriangle} tone="amber">{errorText(s.catalogError)} <button type="button" onClick={() => void s.loadCatalog(true)} className="text-blue-400 underline">{t('common:retry')}</button></Fact>
            )}
            {catalog && (
              <Fact icon={catalog.offline ? AlertTriangle : Globe} tone={catalog.offline ? 'amber' : 'ok'}>
                {t(catalog.offline ? 'firmware:elrsView.listOld' : 'firmware:elrsView.listChecked', { version: catalog.stable[0], time: checkedAt })}{' '}
                <button type="button" onClick={() => void s.loadCatalog(true)} disabled={!!busy} className="text-blue-400 underline disabled:opacity-50">{t('firmware:elrsView.checkAgain')}</button>
              </Fact>
            )}
            {s.failure && <Fact icon={AlertTriangle} tone="amber"><strong className="font-semibold">{errorText(s.failure)}</strong></Fact>}
            {!kindFits && <Fact icon={AlertTriangle} tone="amber">{t(group === 'rx' ? 'firmware:elrsView.isTransmitter' : 'firmware:elrsView.isReceiver')}</Fact>}
            {!done && file && target && <Fact icon={Download} tone="blue"><span className="font-mono text-[13px]">{fileName}.{target?.platform === 'esp8285' ? 'bin.gz' : 'bin'}</span></Fact>}
            {!done && file && <Fact icon={Lock} tone="amber">{t('firmware:elrsView.fileSecret')}</Fact>}
            {!done && !file && catalog && version && (
              <Fact icon={s.firmwareHere === 'ready' ? Check : Download} tone={s.firmwareHere === 'ready' ? 'ok' : s.firmwareHere === 'failed' ? 'amber' : 'blue'}>
                {s.firmwareHere === 'ready' ? t('firmware:elrsView.firmwareReady', { version }) : s.firmwareHere === 'failed' ? <>{t('firmware:elrsView.firmwareFailed', { version })} <button type="button" onClick={() => s.pickVersion(version)} className="text-blue-400 underline">{t('common:retry')}</button></> : t('firmware:elrsView.firmwareLoading', { version, percent: !busy && s.progress ? s.progress.percent : 0 })}
              </Fact>
            )}
            {way === 'fc' && !done && <Fact icon={AlertTriangle} tone="amber">{t('firmware:elrsView.fc.propsOff')}</Fact>}
            {way === 'fc' && s.leftOver && !busy && <Fact icon={AlertTriangle} tone="amber">{t('firmware:elrsView.fc.leftOver')} <button type="button" onClick={() => void s.putBack()} disabled={!s.port} className="text-blue-400 underline disabled:opacity-50">{t('firmware:elrsView.fc.putBack')}</button></Fact>}
            {!done && device && way === 'fc' && target && <Fact icon={KeyRound} tone={target.platform === 'esp8285' ? 'ok' : 'amber'}>{t(target.platform === 'esp8285' ? 'firmware:elrsView.fc.settingsKept' : 'firmware:elrsView.fc.settingsLost')}</Fact>}
            {!done && !file && device && way !== 'fc' && kindFits && (
              <Fact icon={KeyRound} tone={changed ? 'blue' : 'ok'}>{t(changed ? 'firmware:elrsView.settingsChanged' : 'firmware:elrsView.settingsKept')}</Fact>
            )}
            {!done && device && way === 'etx' && !busy && <Fact icon={Power} tone="amber">{t('firmware:elrsView.radioPaused')}</Fact>}
            {!done && goingBack && <Fact icon={AlertTriangle} tone="amber">{t('firmware:elrsView.goingBack')}</Fact>}
            {!done && otherMajor && version && <Fact icon={Link} tone="amber">{t(group === 'rx' ? 'firmware:elrsView.radioMajor' : 'firmware:elrsView.receiversMajor', { major })}</Fact>}
            {!done && (file || device) && need && need !== 'device' && <Fact icon={Pencil} tone="amber">{t(`firmware:elrsView.missing.${need}`)}</Fact>}
            {!file && device && kindFits && !busy && (
              <button type="button" onClick={s.toggleSettings} aria-expanded={s.settingsOpen} className="self-start text-[13px] font-semibold text-blue-400 hover:text-blue-300 py-1">{t(s.settingsOpen ? 'firmware:elrsView.hideSettings' : 'firmware:elrsView.showSettings')}</button>
            )}
            {group === 'radio' && !file && (
              <div className="flex items-center gap-3 rounded-xl border border-violet-500/30 bg-violet-500/10 p-3">
                <IconTile icon={HardDrive} tone="violet" size="sm" />
                <div className="flex-1 min-w-0"><strong className="block text-sm font-semibold text-content">EdgeTX</strong><span className="text-xs text-content-secondary">{t('firmware:elrsView.edgetxHint')}</span></div>
                <button type="button" onClick={onOpenEdgeTx} disabled={!!busy} className="h-8 px-3 rounded-lg border border-subtle bg-surface-input text-xs font-medium text-content hover:bg-surface-raised">{t('common:open')}</button>
              </div>
            )}
            <div className="mt-auto pt-3 space-y-4">
              {busy === 'read'
                ? <div className="h-2 rounded bg-surface-raised overflow-hidden"><div className="h-full bg-blue-500 transition-[width]" style={{ width: `${percent}%` }} /></div>
                : <Stages stages={stages} />}
              {done
                ? <><BigButton icon={Check} disabled done onClick={() => undefined}>{t(done.path ? 'firmware:elrsView.savedButton' : 'common:done')}</BigButton>
                    <button type="button" onClick={s.again} className="w-full text-center text-[13px] font-semibold text-blue-400 hover:text-blue-300">{t(file ? 'firmware:elrsView.anotherFile' : 'firmware:elrsView.another')}</button></>
                : file
                  ? <BigButton icon={Download} disabled={!canGo} onClick={() => void s.save(fileName)}>{t('firmware:elrsView.saveButton')}</BigButton>
                  : <BigButton icon={Zap} disabled={!canGo} onClick={() => void s.update()}>{t(upToDate ? 'firmware:elrsView.installAgain' : `firmware:elrsView.group.${group}.update`)}</BigButton>}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
