import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Cable, Circle, Cpu, Hourglass, Loader2, Plus, Settings2, Trash2, Usb, Wifi, Zap } from 'lucide-react';
import type { DisplayAlertId, DisplayConfig } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore, type InstrumentDisplay } from '../../stores/instrument-display-store';
import { DISPLAY_ALERTS, DISPLAY_BOARDS, boardFits, chipId, findBoard, firmwareDraws } from './catalog';
import { dropForward, ensureForward, hello, identify, pushLater, trySendConfig, testAlert, linkOf, refreshDisplay, showPageOnBoard } from './display-api';
import { AlertsEditor, InputsEditor, PagesEditor, usePageCycle } from './editors';
import { RoundPreview } from './RoundPreview';
import { useCockpitStore } from '../../stores/cockpit-store';
import { PlannedScreen } from './PlannedScreen';
import { CaseRow } from './CaseRow';
import { useNavigationStore } from '../../stores/navigation-store';
import { LiveBadge, LiveToast } from './LiveOnBoard';
import { DoomCard } from './doom/DoomCard';
import { useFlashGuard } from '../../stores/flash-guard-store';
import { useUsbBoards, type UsbBoard } from '../../stores/usb-board-store';
import { BoardButton, BoardLink, BoardPage, BoardStatus, NoBoard, PluggedBoard } from '../companion/PluggedBoard';
import { variantForChip } from '../companion/template-flash';
import { adoptAsDisplay, checkAgain, displayOfBoard, setUpAsDisplay, useBoardWatch } from '../companion/plugged-boards';

type Section = 'instruments' | 'inputs' | 'alerts';

/** A waiting display handed to a board that is already on Wi-Fi with the ArduDeck firmware. */
function WifiClaim({ display }: { display: InstrumentDisplay }): JSX.Element {
  const { t } = useTranslation();
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<'wifiFailed' | 'needsUsb' | null>(null);
  const send = async () => {
    const ip = address.trim();
    if (!ip) return;
    setBusy(true);
    setFailed(null);
    const reply = await hello({ ip });
    const sent = reply ? await trySendConfig({ ip }, display.config) : 'failed';
    if (!reply || sent !== 'ok') {
      setBusy(false);
      setFailed(sent === 'usb' ? 'needsUsb' : 'wifiFailed');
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
      {failed && <div className="text-[10px] text-red-500">{t(`displays:settings.${failed}`, { address: address.trim() })}</div>}
    </div>
  );
}
const REFRESH_MS = 4000;
const DISPLAY_CHIPS = ['ESP32', 'ESP32-C3', 'ESP32-S3'].filter((c) => DISPLAY_BOARDS.some((b) => boardFits(b, chipId(c))));
const LIVE_ICON = { can: Cable, usb: Usb, net: Wifi } as const;

/** The plugged-in board on this page and what can be done with it. */
function useDisplayBoard(paused: boolean) {
  const { t } = useTranslation();
  const boards = useUsbBoards((s) => s.boards); const held = useUsbBoards((s) => s.held); const displays = useInstrumentDisplayStore((s) => s.displays);
  const [chosen, setChosen] = useState(''); const [failed, setFailed] = useState(''); const [joining, setJoining] = useState(''); const tried = useRef('');
  const mineOf = (b: UsbBoard) => (b.fw === 'display' ? displayOfBoard(displays, b.mac) : undefined);
  // With several plugged in, one that still needs something done comes first.
  const usb = boards.find((b) => b.port === chosen) ?? boards.find((b) => b.state === 'read' && !mineOf(b)) ?? boards[0];
  const mine = usb && mineOf(usb);
  const free = !!usb && !mine && !held && usb.state === 'read' && (!usb.chip || !!variantForChip(DISPLAY_CHIPS, usb.chip));
  const has = usb?.fw === 'display';
  const target = usb && (displayOfBoard(displays, usb.mac) ?? displays.find((d) => d.pending));
  const use = async (as?: InstrumentDisplay) => {
    if (!usb) return;
    setFailed('');
    if (has && as) setJoining(as.id);
    const ok = has ? await adoptAsDisplay(usb, t('displays:defaultName', { n: displays.length + 1 }), as?.id) : await setUpAsDisplay(usb, as?.id ?? 'new');
    setJoining('');
    if (!ok) setFailed(usb.port);
  };
  // One display waits and one board with its firmware is there: nothing to choose, so they find each other.
  const pending = displays.filter((d) => d.pending); const only = pending.length === 1 && boards.length === 1 ? pending[0] : undefined;
  const joins = !!usb && free && has && !paused && !!only && (!usb.chip || boardFits(findBoard(only.config.screen.board) ?? DISPLAY_BOARDS[0]!, chipId(usb.chip)));
  const pair = joins ? `${only!.id} ${usb!.port} ${usb!.at}` : '';
  useEffect(() => {
    if (!pair || tried.current === pair) return;
    tried.current = pair;
    void use(only);
  }, [pair]);
  const flash = async () => {
    if (!usb) return;
    setFailed('');
    if (!(await setUpAsDisplay(usb, target?.id))) setFailed(usb.port);
  };
  const label = (as?: InstrumentDisplay) => (as ? t(has ? 'displays:settings.useAs' : 'displays:notice.flashAs', { name: as.config.name }) : t(has ? 'displays:settings.addBoard' : 'companion:plugged.flashDisplay'));
  const note = usb && failed === usb.port ? t(has ? 'companion:cockpit.board.data.silent' : 'companion:plugged.noAnswer') : null;
  return { usb, boards, choose: setChosen, mine, free: free && !joining, has, target, joining, use, flash, label, note };
}

function DisplayBoard({ at }: { at: ReturnType<typeof useDisplayBoard> }): JSX.Element {
  const { t } = useTranslation(); const { usb, mine, free, has, target } = at;
  const flashed = useInstrumentDisplayStore((s) => s.displays.some((d) => !d.pending)); const flashing = useFlashGuard((s) => s.running > 0);
  if (!usb) return <NoBoard flashed={flashed} />;
  const live = mine ? linkOf(mine) : 'none'; const good = !!mine && !mine.silent && live !== 'none';
  const text = mine?.silent ? t('companion:cockpit.board.data.silent') : live === 'can' ? t('displays:inputs.can.name') : t(`companion:cockpit.board.data.${live}`);
  return (
    <PluggedBoard usb={usb} boards={at.boards} onChoose={at.choose} chips={DISPLAY_CHIPS} own={has} note={at.note}
      actions={mine ? <><BoardLink disabled={flashing || usb.state !== 'read'} onClick={() => void at.flash()}>{t('companion:plugged.flashDisplay')}</BoardLink>{good && <LiveBadge board={mine.id} />}</> : <>
        {has && <BoardLink disabled={!free || flashing} onClick={() => void at.flash()}>{t('companion:plugged.flashDisplay')}</BoardLink>}
        {target && <BoardLink disabled={!free || flashing} onClick={() => void at.use()}>{t('displays:notice.newDisplay')}</BoardLink>}
        <BoardButton disabled={!free} onClick={() => at.use(target)}>{at.label(target)}</BoardButton>
      </>}
      footer={mine && <BoardStatus good={good} text={text} retry={mine.silent ? () => checkAgain(usb.port) : undefined} retryLabel={t('companion:plugged.again')} />}>
      {has && <div className="truncate text-xs text-content-secondary">{mine ? mine.config.name : t('displays:settings.notAdded')}</div>}
    </PluggedBoard>
  );
}

function DisplayCard({ display, selected, board: at, onSelect, onSection }: { display: InstrumentDisplay; board: ReturnType<typeof useDisplayBoard>; selected: boolean; onSelect: () => void; onSection: (s: Section) => void }): JSX.Element {
  const { t } = useTranslation();
  const cycling = usePageCycle(display.config.pages, 4000);
  const live = linkOf(display);
  const silent = live !== 'none' && !!display.silent;
  const page = (!silent && display.config.pages.find((p) => p === display.page)) || cycling;
  const Icon = live !== 'none' ? LIVE_ICON[live] : null;
  const board = findBoard(display.config.screen.board);
  const wifiSsid = useInstrumentDisplayStore((s) => s.wifiSsid);
  return (
    <div onClick={onSelect} className={`flex cursor-pointer gap-4 rounded-2xl border p-4 transition-colors ${selected ? 'border-blue-500 bg-blue-600/5' : 'border-subtle bg-surface hover:bg-surface-raised'}`}>
      <RoundPreview page={page} size={104} input={display.pending ? undefined : live} board={!display.pending && live !== 'none'} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-content">{display.config.name}</span>{!display.pending && live !== 'none' && !silent && <LiveBadge board={display.id} />}</div>
        <div className="mt-0.5 text-[11px] text-content-tertiary truncate">{board?.name || display.chip.toUpperCase()}{display.fw ? `  ·  ${display.fw}` : ''}</div>
        {display.pending ? (
          <>
            {at.joining === display.id ? (
              <div role="status" className="mt-2 flex items-center gap-1.5 text-[11px] text-content-secondary"><Loader2 className="h-3 w-3 animate-spin text-blue-500" />{t('companion:cockpit.send.sending')}</div>
            ) : !at.free && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-500">
                <Hourglass className="h-3 w-3" />
                <span className="font-medium">{t('displays:settings.waiting')}</span>
              </div>
            )}
            {at.free ? (
              <button type="button" onClick={(e) => { e.stopPropagation(); void at.use(display); }} className="mt-2 flex items-center gap-1.5 self-start rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"><Zap className="h-3.5 w-3.5" />{at.label(display)}</button>
            ) : !at.joining && <div className="mt-1 text-[11px] text-content-tertiary">{t('displays:settings.waitingHint')}</div>}
            <div className="mt-auto pt-2" onClick={(e) => e.stopPropagation()}><WifiClaim display={display} /></div>
          </>
        ) : (
        <>
        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <span className={`h-1.5 w-1.5 rounded-full ${silent ? 'bg-amber-500' : live !== 'none' ? 'bg-green-500' : 'bg-content-tertiary'}`} />
          {Icon && <Icon className="h-3 w-3 text-content-secondary" />}
          <span className="text-content-secondary">{silent ? t('displays:settings.noAnswer', { link: t(`displays:inputs.${live}.name`), defaultValue: '{{link}}, not answering' }) : live !== 'none' ? t(`displays:inputs.${live}.name`) : t('displays:settings.notSeen')}</span>
        </div>
        {display.needsUsb && live !== 'usb' && <div role="status" className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">{t('displays:settings.needsUsb')}</div>}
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
  const planned = useCockpitStore((s) => !!s.single);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('instruments');
  const selected = displays.find((d) => d.id === selectedId) ?? displays[0] ?? null;
  const settingUp = useInstrumentDisplayStore((s) => !!s.setup);
  useBoardWatch(settingUp);
  const at = useDisplayBoard(settingUp);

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
    <BoardPage title={t('displays:settings.title')} lead={t('displays:settings.subtitle')}>
      <DisplayBoard at={at} />
      <LiveToast />

      <PlannedScreen usb={at.free ? at.usb : undefined} />
      {displays.length === 0 ? !planned && <EmptyDisplays /> : (
      <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {displays.map((d) => (
          <DisplayCard key={d.id} display={d} board={at} selected={selected?.id === d.id} onSelect={() => setSelectedId(d.id)} onSection={setSection} />
        ))}
        <button type="button" onClick={() => useInstrumentDisplayStore.getState().openSetup({})}
          className="flex min-h-[136px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-subtle p-4 text-center transition-colors hover:border-blue-500/60 hover:bg-surface-raised">
          <Plus className="h-5 w-5 text-content-tertiary" />
          <div className="text-sm font-medium text-content">{t('displays:settings.addTitle')}</div>
          <div className="text-[11px] text-content-tertiary">{t('displays:settings.addText')}</div>
        </button>
      </div>
      <p className="-mt-3 text-xs text-content-tertiary">{t('displays:settings.howTo')}</p>
      </>
      )}

      {selected && (
        <div className="rounded-2xl border border-subtle bg-surface p-5">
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
          {section === 'instruments' && <PagesEditor config={selected.config} onChange={change} previewSize={170} input={selected.pending ? undefined : linkOf(selected)} draws={(id) => firmwareDraws(selected.fwPages, id, !!selected.fw)} canRc={!selected.fw || !!selected.fwPageModes?.includes('rc')}
            shown={selected.silent ? undefined : selected.page} onShow={!selected.pending && linkOf(selected) !== 'none' ? (id) => showPageOnBoard(selected, id) : undefined} />}
          {section === 'inputs' && <InputsEditor config={selected.config} onChange={change} live={selected.pending ? undefined : linkOf(selected)} />}
          {section === 'alerts' && <AlertsEditor config={selected.config} onChange={change} onTest={onTest} />}
        </div>
      )}

      <CaseRow what={{ kind: 'housing', board: findBoard(selected?.config.screen.board)?.id, page: selected?.config.pages[0] }} />

      {/* The installer has no Doom firmware yet */}
      {import.meta.env.DEV && <DoomCard />}
    </BoardPage>
  );
}

function EmptyDisplays(): JSX.Element {
  const { t } = useTranslation();
  const needs = [
    { icon: Cpu, title: t('displays:empty.board', 'ESP32 board'), text: t('displays:empty.boardText', 'DevKitC, C3 SuperMini or XIAO S3') },
    { icon: Circle, title: t('displays:empty.screen', 'Screen'), text: t('displays:empty.screenText', '1.28 in now, more sizes coming') },
    { icon: Box, title: t('displays:case.title', '3D printed case'), text: t('displays:empty.housingText', 'STL files to print') },
  ];

  return (
    <div className="flex flex-col items-center rounded-2xl border border-subtle bg-surface px-8 py-10 text-center">
      <RoundPreview page="attitude" size={168} />
      <h3 className="mt-6 text-xl font-semibold text-content">{t('displays:empty.title', 'Flight instruments on their own display')}</h3>
      <p className="mt-2 max-w-md text-sm text-content-secondary">{t('displays:empty.text', 'An ESP32 with a small screen shows attitude, speed, altitude and alerts from the vehicle, next to your radio.')}</p>
      <div className="mt-6 flex items-center gap-2">
        <button type="button" onClick={() => useInstrumentDisplayStore.getState().openSetup({})}
          className="rounded-lg border border-subtle px-4 py-2 text-sm text-content hover:bg-surface-raised">
          {t('displays:empty.plan', 'Plan without a board')}
        </button>
      </div>
      <div className="mt-8 grid w-full max-w-xl grid-cols-3 gap-3 border-t border-subtle pt-6">
        {needs.map(({ icon: Icon, title, text }, i) => {
          const link = i === 2;
          return (
            <button key={title} type="button" disabled={!link}
              onClick={() => useNavigationStore.getState().setView('companion', 'housings')}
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
