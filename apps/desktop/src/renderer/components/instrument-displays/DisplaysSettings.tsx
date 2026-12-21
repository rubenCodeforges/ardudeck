import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Cable, Circle, Cpu, Hourglass, Loader2, Plus, Settings2, Trash2, Usb, Wifi } from 'lucide-react';
import type { DisplayAlertId, DisplayConfig } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore, type InstrumentDisplay } from '../../stores/instrument-display-store';
import { DISPLAY_ALERTS, findBoard, firmwareDraws, looksLikeEsp32Port } from './catalog';
import { dropForward, ensureForward, hello, identify, pushLater, sendConfig, testAlert, linkOf, refreshDisplay } from './display-api';
import { AlertsEditor, InputsEditor, PagesEditor, usePageCycle } from './editors';
import { RoundPreview } from './RoundPreview';
import { CASE_URL, CaseRow } from './CaseRow';
import { HousingCards } from './HousingCards';
import { DoomCard } from './doom/DoomCard';

type Section = 'instruments' | 'inputs' | 'alerts';

/** A waiting display handed to a board that is already on Wi-Fi with the ArduDeck firmware. */
function WifiClaim({ display }: { display: InstrumentDisplay }): JSX.Element {
  const { t } = useTranslation();
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async () => {
    const ip = address.trim();
    if (!ip) return;
    setBusy(true);
    setFailed(false);
    const reply = await hello({ ip });
    if (!reply || !(await sendConfig({ ip }, display.config))) {
      setBusy(false);
      setFailed(true);
      return;
    }
    useInstrumentDisplayStore.getState().claimDisplay(display.id, { id: reply.mac, chip: reply.chip, ip: reply.ip ?? ip, fw: reply.ver, live: reply.live, wifi: reply.wifi, fwPages: reply.pages, fwPageModes: reply.pageModes });
    if (!display.config.off.includes('net')) await ensureForward(reply.ip ?? ip);
    setBusy(false);
  };
  return (
    <div className="space-y-1">
      <div className="flex gap-1.5">
        <input value={address} onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
          placeholder={t('displays:settings.wifiAddress')}
          className="min-w-0 flex-1 rounded-md border border-subtle bg-surface-input px-2 py-0.5 text-[11px] text-content" />
        <button type="button" disabled={busy || !address.trim()} onClick={() => void send()}
          className="flex items-center gap-1 rounded-md border border-subtle px-2 py-0.5 text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised disabled:opacity-40">
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wifi className="h-3 w-3" />}
          {t('displays:settings.wifiSend')}
        </button>
      </div>
      {failed && <div className="text-[10px] text-red-500">{t('displays:settings.wifiFailed', { address: address.trim() })}</div>}
    </div>
  );
}
const REFRESH_MS = 4000;
const LIVE_ICON = { can: Cable, usb: Usb, net: Wifi } as const;

function DisplayCard({ display, selected, onSelect, onSection }: { display: InstrumentDisplay; selected: boolean; onSelect: () => void; onSection: (s: Section) => void }): JSX.Element {
  const { t } = useTranslation();
  const page = usePageCycle(display.config.pages, 4000);
  const live = linkOf(display);
  const silent = live !== 'none' && !!display.silent;
  const Icon = live !== 'none' ? LIVE_ICON[live] : null;
  const board = findBoard(display.config.screen.board);
  const wifiSsid = useInstrumentDisplayStore((s) => s.wifiSsid);
  return (
    <div onClick={onSelect} className={`flex cursor-pointer gap-4 rounded-xl border p-4 transition-colors ${selected ? 'border-blue-500 bg-blue-600/5' : 'border-subtle bg-surface hover:bg-surface-raised'}`}>
      <RoundPreview page={page} size={104} input={display.pending ? undefined : live} board={!display.pending && live !== 'none'} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="text-sm font-semibold text-content truncate">{display.config.name}</div>
        <div className="mt-0.5 text-[11px] text-content-tertiary truncate">{board?.name || display.chip.toUpperCase()}{display.fw ? `  ·  ${display.fw}` : ''}</div>
        {display.pending ? (
          <>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-500">
              <Hourglass className="h-3 w-3" />
              <span className="font-medium">{t('displays:settings.waiting')}</span>
            </div>
            <div className="mt-1 text-[11px] text-content-tertiary">{t('displays:settings.waitingHint')}</div>
            <div className="mt-auto pt-2" onClick={(e) => e.stopPropagation()}><WifiClaim display={display} /></div>
          </>
        ) : (
        <>
        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <span className={`h-1.5 w-1.5 rounded-full ${silent ? 'bg-amber-500' : live !== 'none' ? 'bg-green-500' : 'bg-content-tertiary'}`} />
          {Icon && <Icon className="h-3 w-3 text-content-secondary" />}
          <span className="text-content-secondary">{silent ? t('displays:settings.noAnswer', { link: t(`displays:inputs.${live}.name`), defaultValue: '{{link}}, not answering' }) : live !== 'none' ? t(`displays:inputs.${live}.name`) : t('displays:settings.notSeen')}</span>
        </div>
        {display.wifi && display.wifi !== 'off' && display.wifi !== 'connected' && (
          <div className={`mt-1 text-[11px] ${display.wifi === 'joining' ? 'text-content-tertiary' : 'text-red-500'}`}>
            {t(`displays:wifi.${display.wifi}`, { ssid: wifiSsid })}
          </div>
        )}
        <div className="mt-auto flex flex-wrap gap-1.5 pt-3" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => void identify(display)} className="rounded-md border border-subtle px-2 py-0.5 text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised">{t('displays:settings.identify')}</button>
          <button type="button" onClick={() => { onSelect(); onSection('instruments'); }} className="rounded-md border border-subtle px-2 py-0.5 text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised">{t('displays:settings.instruments')}</button>
          <button type="button" onClick={() => { onSelect(); onSection('inputs'); }} className="rounded-md border border-subtle px-2 py-0.5 text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised">{t('displays:settings.inputs')}</button>
        </div>
        </>
        )}
      </div>
    </div>
  );
}

export function DisplaysSettings(): JSX.Element {
  const { t } = useTranslation();
  const displays = useInstrumentDisplayStore((s) => s.displays);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('instruments');
  const selected = displays.find((d) => d.id === selectedId) ?? displays[0] ?? null;

  useEffect(() => {
    if (!selectedId && displays[0]) setSelectedId(displays[0].id);
  }, [displays.length]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await Promise.all(useInstrumentDisplayStore.getState().displays.map(refreshDisplay));
      if (alive) timer = setTimeout(() => void loop(), REFRESH_MS);
    };
    void loop();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, []);

  const change = (patch: Partial<DisplayConfig>) => {
    if (!selected) return;
    useInstrumentDisplayStore.getState().patchConfig(selected.id, patch);
    if (patch.off && selected.ip) {
      if (patch.off.includes('net')) void dropForward(selected.ip);
      else void ensureForward(selected.ip);
    }
    pushLater(selected.id);
  };
  const onTest = (id: DisplayAlertId) => {
    const a = DISPLAY_ALERTS.find((x) => x.id === id);
    if (selected && a) void testAlert(selected, a.word, a.detail);
  };
  const remove = () => {
    if (!selected) return;
    if (selected.ip) void dropForward(selected.ip);
    useInstrumentDisplayStore.getState().removeDisplay(selected.id);
    setSelectedId(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-content">{t('displays:settings.title')}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t('displays:settings.subtitle')}</p>
      </div>

      {displays.length === 0 ? <EmptyDisplays /> : (
      <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {displays.map((d) => (
          <DisplayCard key={d.id} display={d} selected={selected?.id === d.id} onSelect={() => setSelectedId(d.id)} onSection={setSection} />
        ))}
        <button type="button" onClick={() => useInstrumentDisplayStore.getState().openSetup({})}
          className="flex min-h-[136px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-subtle p-4 text-center transition-colors hover:border-blue-500/60 hover:bg-surface-raised">
          <Plus className="h-5 w-5 text-content-tertiary" />
          <div className="text-sm font-medium text-content">{t('displays:settings.addTitle')}</div>
          <div className="text-[11px] text-content-tertiary">{t('displays:settings.addText')}</div>
        </button>
      </div>
      <p className="-mt-3 text-xs text-content-tertiary">{t('displays:settings.howTo')}</p>
      </>
      )}

      {selected && (
        <div className="rounded-xl border border-subtle bg-surface p-5">
          <div className="mb-4 flex items-center gap-3">
            <Settings2 className="h-4 w-4 text-content-secondary" />
            <input value={selected.config.name} onChange={(e) => change({ name: e.target.value })}
              className="w-56 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-semibold text-content hover:border-subtle focus:border-subtle" />
            <div className="ml-4 flex rounded-lg border border-subtle p-0.5">
              {(['instruments', 'inputs', 'alerts'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setSection(s)}
                  className={`rounded-md px-3 py-1 text-xs ${section === s ? 'bg-surface-raised font-medium text-content' : 'text-content-secondary hover:text-content'}`}>
                  {t(`displays:settings.${s}`)}
                </button>
              ))}
            </div>
            <span className="ml-auto text-[11px] text-content-tertiary">{t(selected.pending ? 'displays:settings.savedHint' : 'displays:settings.liveHint')}</span>
            <button type="button" onClick={remove} aria-label={t('displays:remove')} data-tip={t('displays:settings.forget')} className="rounded-md p-1.5 text-content-tertiary hover:text-red-500 hover:bg-surface-raised"><Trash2 className="h-4 w-4" /></button>
          </div>
          {section === 'instruments' && <PagesEditor config={selected.config} onChange={change} previewSize={170} input={selected.pending ? undefined : linkOf(selected)} draws={(id) => firmwareDraws(selected.fwPages, id, !!selected.fw)} canRc={!selected.fw || !!selected.fwPageModes?.includes('rc')} />}
          {section === 'inputs' && <InputsEditor config={selected.config} onChange={change} live={selected.pending ? undefined : linkOf(selected)} />}
          {section === 'alerts' && <AlertsEditor config={selected.config} onChange={change} onTest={onTest} />}
        </div>
      )}

      <div id="display-housings"><HousingCards /></div>

      {displays.length > 0 && <CaseRow />}

      <DoomCard />

    </div>
  );
}

function EmptyDisplays(): JSX.Element {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<'idle' | 'tool' | 'looking'>('idle');
  const [problem, setProblem] = useState<'noBoard' | 'noTool' | null>(null);
  const busy = phase !== 'idle';
  const [hasHousings, setHasHousings] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setHasHousings(!!document.getElementById('display-housings')?.firstElementChild), 800);
    return () => clearTimeout(id);
  }, []);

  const setUp = async () => {
    setProblem(null);
    try {
      if (!(await window.electronAPI.esp32CheckEsptool().catch(() => false))) {
        setPhase('tool');
        const got = await window.electronAPI.esp32DownloadEsptool().then(() => true, () => false);
        if (!got) { setProblem('noTool'); return; }
      }
      setPhase('looking');
      const ports = (await window.electronAPI.listPorts().catch(() => null)) ?? [];
      for (const p of ports.filter((x) => looksLikeEsp32Port(x.vendorId, x.productId))) {
        const chip = (await window.electronAPI.esp32Detect(p.path).catch(() => null)) ?? (await window.electronAPI.esp32Detect(p.path).catch(() => null));
        if (chip) {
          useInstrumentDisplayStore.getState().openSetup({ port: p.path, chip: chip.chip, mac: chip.mac, usbSerial: p.serialNumber });
          return;
        }
      }
      setProblem('noBoard');
    } finally {
      setPhase('idle');
    }
  };

  const needs = [
    { icon: Cpu, title: t('displays:empty.board', 'ESP32 board'), text: t('displays:empty.boardText', 'DevKitC, C3 SuperMini or XIAO S3') },
    { icon: Circle, title: t('displays:empty.screen', 'Screen'), text: t('displays:empty.screenText', '1.28 in now, more sizes coming') },
    { icon: Box, title: t('displays:case.title', '3D printed case'), text: CASE_URL || hasHousings ? t('displays:empty.housingText', 'STL files to print') : t('displays:case.soon', 'STL files coming soon') },
  ];

  return (
    <div className="flex flex-col items-center rounded-xl border border-subtle bg-surface px-8 py-10 text-center">
      <RoundPreview page="attitude" size={168} />
      <h3 className="mt-6 text-xl font-semibold text-content">{t('displays:empty.title', 'Flight instruments on their own display')}</h3>
      <p className="mt-2 max-w-md text-sm text-content-secondary">{t('displays:empty.text', 'An ESP32 with a small screen shows attitude, speed, altitude and alerts from the vehicle, next to your radio.')}</p>
      <div className="mt-6 flex items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void setUp()}
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {phase === 'tool' ? t('displays:empty.gettingTool', 'Getting the ESP32 tool...')
            : phase === 'looking' ? t('displays:empty.looking', 'Looking for the board...')
            : t('displays:empty.setUp', 'Set up a display')}
        </button>
        <button type="button" onClick={() => useInstrumentDisplayStore.getState().openSetup({})}
          className="rounded-lg border border-subtle px-4 py-2 text-sm text-content hover:bg-surface-raised">
          {t('displays:empty.plan', 'Plan without a board')}
        </button>
      </div>
      {problem && (
        <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
          {problem === 'noTool' ? t('displays:empty.noTool', 'Could not download the ESP32 tool. Check the internet connection and try again.')
            : t('displays:empty.noBoard', 'No ESP32 found. Plug the board into USB and try again.')}
        </p>
      )}
      <div className="mt-8 grid w-full max-w-xl grid-cols-3 gap-3 border-t border-subtle pt-6">
        {needs.map(({ icon: Icon, title, text }, i) => {
          const link = i === 2 && hasHousings;
          return (
            <button key={title} type="button" disabled={!link}
              onClick={() => document.getElementById('display-housings')?.scrollIntoView({ behavior: 'smooth' })}
              className={`flex flex-col items-center gap-1 rounded-lg px-2 py-2 ${link ? 'hover:bg-surface-raised' : 'cursor-default'}`}>
              <Icon className="h-4 w-4 text-content-secondary" />
              <span className={`text-xs font-medium ${link ? 'text-blue-500' : 'text-content'}`}>{title}</span>
              <span className="text-[11px] text-content-tertiary">{text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
