import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, X } from 'lucide-react';
import type { FlashProgress } from '../../../shared/firmware-types';
import type { DisplayConfig } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useUsbBoards } from '../../stores/usb-board-store';
import { leaveCockpit } from '../companion/plugged-boards';
import { useNavigationStore } from '../../stores/navigation-store';
import { CAN_COLORS, DISPLAY_BOARDS, boardFits, chipId, defaultConfig, findBoard, type DisplayBoard } from './catalog';
import { DOOM_ON_BOARD_KEY, displayLinkReady, ensureForward, firmwarePath, hello, sendConfig, syncUsbFeed, watchWifi } from './display-api';
import { leaveUnlessFlashing, whileFlashing } from '../../stores/flash-guard-store';
import { CaseRow } from './CaseRow';
import { useCockpitStore } from '../../stores/cockpit-store';
import { CockpitSetupDialog } from '../cockpit/CockpitSetupDialog';
import { ScreenWiring } from '../cockpit/ScreenWiring';
import { PagedDetail } from '../cockpit/PagedDetail';
import { COCKPIT_BOARDS, PRESETS, extraPins, faceThatFits, type Cockpit, type PanelScreen } from '../cockpit/cockpit-model';
import { MODULES, chipLabel as screenChip } from '../cockpit/display-modules';
import { ESP32_BOARDS, usePickedBoards } from '../companion/esp32-boards';
import { FlashBar, FlashLog, FlashStages, SetupSteps } from './FlashParts';
import { AlertsEditor, InputsEditor, PagesEditor } from './editors';
import { BoardArt, ScreenArt, type ScreenShape } from './BoardArt';
import { BLK_COLOR, BoardPinout, SCREEN_NAMES, printedName } from './BoardPinout';

type Step = 'board' | 'screen' | 'flash' | 'inputs' | 'instruments' | 'alerts';
const STEPS_NEW: Step[] = ['board', 'screen', 'flash', 'inputs', 'instruments', 'alerts'];
const STEPS_OFFLINE: Step[] = ['board', 'screen', 'inputs', 'instruments', 'alerts'];
/** Every screen but the round one runs the cockpit firmware, which has its own flashing steps. */
const STEPS_OTHER: Step[] = ['board', 'screen', 'inputs', 'instruments', 'flash'];
const STEPS_FLASH_AS: Step[] = ['board', 'screen', 'flash', 'inputs'];

/** Every screen the Cockpit page offers, so both pages say the same. The gauge firmware drives the round one only. */
const SCREENS: { id: string; shape: ScreenShape; inch?: string; driver: string; res: string; state: 'ready' | 'cockpit' | 'coming' }[] = [
  ...MODULES.map((m) => ({ id: m.id, shape: (m.round ? 'round' : m.px.w === m.px.h ? 'square' : 'wide') as ScreenShape, inch: m.inch, driver: screenChip(m), res: `${m.px.w} × ${m.px.h}`, state: m.round ? 'ready' as const : 'cockpit' as const })),
  { id: 'cyd', shape: 'cyd', driver: 'ILI9341', res: '240 × 320', state: 'coming' },
];
const ROUND = MODULES.find((m) => m.round)!;
const freshScreen = (id: string): PanelScreen => ({ type: id, face: faceThatFits('fighter', { type: id }) });
const SOURCES: Cockpit['source'][] = ['fc', 'bridge', 'usb', 'wifi'];
const cockpitBoard = (id: string | undefined) => COCKPIT_BOARDS.find((b) => !!id && b.boards.includes(id));
/** The plugged-in chip when it is not the planned board's, so the pins differ. */
function otherBoard(planned: string | undefined, plugged: string | undefined): string | null {
  const want = cockpitBoard(planned)?.chip; const have = chipLabel(chipId(plugged));
  return want && have && want !== have ? have : null;
}
type FlashStage = 'detect' | 'erase' | 'write' | 'verify' | 'colour';
const FLASH_STAGES: FlashStage[] = ['detect', 'erase', 'write', 'verify', 'colour'];

/** esp32s3 shows as ESP32-S3. */
function chipLabel(chip: string | undefined): string | undefined {
  return chip?.toUpperCase().replace(/^ESP32(?=[A-Z])/, 'ESP32-');
}


function PinRow({ color, pin, gpio }: { color: string; pin: string; gpio: string }): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
      <span className="w-24 shrink-0 font-semibold text-content">{pin}</span>
      <span className="text-content-secondary">{gpio}</span>
    </div>
  );
}

function Wiring({ board }: { board: DisplayBoard }): JSX.Element {
  const { t } = useTranslation();
  if (!board.wiring) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-subtle bg-surface p-4 text-sm text-content-secondary">
        <Check className="h-4 w-4 text-green-500" />
        {t('displays:screen.nothingToWire', { board: board.name })}
      </div>
    );
  }
  const can = [{ key: 'tx', pin: 'CAN TX', gpio: board.can.tx, to: 'TXD' }, { key: 'rx', pin: 'CAN RX', gpio: board.can.rx, to: 'RXD' }] as const;
  return (
    <div className="space-y-4 rounded-xl border border-subtle bg-surface p-4">
      <BoardPinout board={board} />
      <div className="space-y-3 text-xs">
        <div>
          <div className="mb-1.5 text-sm font-semibold text-content">{t('displays:screen.wireLike', { driver: board.driver })}</div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono">
            {board.wiring.map((w) => <PinRow key={w.pin} color={w.color} pin={SCREEN_NAMES[w.pin] ?? w.pin} gpio={printedName(board, w.gpio)} />)}
            <PinRow color={BLK_COLOR} pin={SCREEN_NAMES.BLK!} gpio={printedName(board, board.wiring.find((w) => w.pin === 'VCC')?.gpio ?? '3V3')} />
          </div>
          <p className="mt-1.5 text-content-tertiary">{t('displays:screen.blk')}</p>
        </div>
        <div className="font-mono text-content-secondary">
          {board.button ? t('displays:screen.button', { pin: printedName(board, board.button) }) : t('displays:screen.buttonBuiltIn')}
        </div>
        <div>
          <div className="mb-1.5 text-sm font-semibold text-content">{t('displays:screen.canTitle')}</div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono">
            {can.map((c) => <PinRow key={c.key} color={CAN_COLORS[c.key]} pin={c.pin} gpio={`${printedName(board, c.gpio)} > ${c.to}`} />)}
          </div>
          <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-600 dark:text-amber-400">{t('displays:screen.canWarn')}</div>
        </div>
        <p className="text-content-tertiary">{t('displays:screen.pinsFixed')}</p>
      </div>
    </div>
  );
}

export function DisplaySetupDialog(): JSX.Element | null {
  const { t } = useTranslation();
  const setup = useInstrumentDisplayStore((s) => s.setup);
  const savedSsid = useInstrumentDisplayStore((s) => s.wifiSsid);
  const sysid = useConnectionStore((s) => s.connectionState.systemId ?? 0);
  const chip = chipId(setup?.chip);
  const offline = !!setup && !setup.port;
  const waiting = useInstrumentDisplayStore((s) => (setup?.asId ? s.displays.find((d) => d.id === setup.asId) : undefined));
  const [screenId, setScreenId] = useState(ROUND.id);
  const [wireBoard, setWireBoard] = useState<string | null>(null);
  const [flashing, setFlashing] = useState(false);
  const other = screenId !== ROUND.id;
  const cockpit = useCockpitStore((s) => s.kit);
  const plan = useCockpitStore((s) => s.single);
  const planned = plan?.screens[0]?.type === screenId ? plan.screens[0] : freshScreen(screenId);
  const kit: Cockpit = { ...cockpit, screens: [planned], hud: null, source: plan?.source ?? cockpit.source, extras: planned === plan?.screens[0] ? plan.extras : undefined };
  const setPlan = (p: { screen?: Partial<PanelScreen>; source?: Cockpit['source']; extras?: Cockpit['extras'] }) => useCockpitStore.getState().setSingle({ screens: [{ ...planned, ...p.screen }], source: p.source ?? kit.source, extras: p.extras ?? kit.extras, board: wireBoard ?? boardId });
  const STEPS = other ? (offline ? STEPS_OTHER.slice(0, -1) : STEPS_OTHER) : offline ? STEPS_OFFLINE : setup?.asId ? STEPS_FLASH_AS : STEPS_NEW;
  const [step, setStep] = useState<Step>('screen');
  const [boardId, setBoardId] = useState<string>(DISPLAY_BOARDS[0]!.id);
  const [config, setConfig] = useState<DisplayConfig>(() => defaultConfig('', DISPLAY_BOARDS[0]!.id));
  const [ssid, setSsid] = useState(savedSsid);
  const [pass, setPass] = useState('');
  const [stage, setStage] = useState<FlashStage | 'done' | 'error'>('detect');
  const [progress, setProgress] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [colourOk, setColourOk] = useState<boolean | null>(null);
  const [test, setTest] = useState<'running' | 'ok' | 'noAck'>('running');
  const [saving, setSaving] = useState(false);
  const started = useRef(false);
  /** The board still has its own Wi-Fi password, so an empty field here must not clear it. */
  const keptSettings = useRef(false);

  useEffect(() => {
    if (!setup) return;
    started.current = false;
    keptSettings.current = false;
    const before = useCockpitStore.getState().single; const again = !setup.asId && MODULES.some((m) => m.id === before?.screens[0]?.type) ? before : null;
    const fitting = again && !otherBoard(again.board, setup.chip);
    setScreenId(again?.screens[0]?.type ?? ROUND.id);
    setWireBoard((fitting && again.board) || null);
    // Planned for another board, it opens at the wiring, which says so.
    setStep(!again || !setup.at || (setup.at === 'flash' && !again.board) ? 'board' : fitting && setup.at !== 'wiring' ? 'instruments' : 'screen');
    setFlashing(!!fitting && !!again.board && setup.at === 'flash');
    setStage('detect');
    setProgress(0);
    setLog([]);
    setError(null);
    setColourOk(null);
    const store = useInstrumentDisplayStore.getState();
    const planned = setup.asId ? store.displays.find((d) => d.id === setup.asId) : undefined;
    if (planned) {
      setBoardId(findBoard(planned.config.screen.board)?.id ?? 'custom');
      setConfig(planned.config);
      setPass(store.pendingPass[planned.id] ?? '');
      return;
    }
    const fits = DISPLAY_BOARDS.find((b) => boardFits(b, chip)) ?? DISPLAY_BOARDS[0]!;
    setBoardId(fits.id);
    setPass('');
    setConfig(defaultConfig(t('displays:defaultName', { n: store.displays.length + 1 }), fits.id));
  }, [setup]);

  const boards = useMemo(() => {
    const rank = (b: DisplayBoard) => (b.kind === 'own' ? 1 : boardFits(b, chip) ? 0 : 2);
    return [...DISPLAY_BOARDS].sort((a, b) => rank(a) - rank(b));
  }, [chip]);
  const board = findBoard(boardId) ?? DISPLAY_BOARDS[0]!;

  const close = () => useInstrumentDisplayStore.getState().closeSetup();
  const patch = (p: Partial<DisplayConfig>) => setConfig((c) => ({ ...c, ...p }));

  const runFlash = async () => {
    if (!setup?.port || started.current) return;
    const port = setup.port;
    started.current = true;
    setError(null);
    setStage('detect');
    const push = (line: string) => setLog((l) => [...l.slice(-40), line]);
    const off = window.electronAPI.onFlashProgress((p: FlashProgress) => {
      setProgress(p.progress);
      // Write percentages go to the bar, not the log.
      if (p.message && !(p.state === 'flashing' && p.progress < 100)) push(p.message);
      if (p.state === 'erasing') setStage('erase');
      else if (p.state === 'flashing') setStage(p.progress >= 100 ? 'verify' : 'write');
      else if (p.state === 'verifying') setStage('verify');
    });
    try {
      const image = await firmwarePath(board.firmware);
      if (!image) throw new Error(t('displays:flash.noImage'));
      if (!(await window.electronAPI.esp32CheckEsptool())) {
        push(t('displays:flash.gettingTool'));
        await window.electronAPI.esp32DownloadEsptool();
      }
      // A board that already runs the display firmware keeps its Wi-Fi and screen settings.
      const running = await hello({ port });
      const result = await window.electronAPI.esp32Flash({ port, chip: chip ?? 'esp32', firmwarePath: image, flashOffset: '0x0', eraseAll: !running, ...(running ? { displaySettings: 'keep' as const } : { displaySettings: 'restore' as const, mac: setup.mac || undefined }) });
      if (!result.success) throw new Error(result.error ?? t('displays:flash.failed'));
      // Whatever ran here before, the other pages let go of the board now.
      leaveCockpit(port);
      if (useUsbBoards.getState().boards.find((b) => b.port === port)?.fw === 'doom') localStorage.removeItem(DOOM_ON_BOARD_KEY);
      useUsbBoards.getState().put(port, { state: 'read', fw: 'display', ver: undefined, chip: setup.chip, mac: setup.mac, name: undefined, ssid: undefined, hello: undefined });
      // Settings saved before the board got another firmware are back on it.
      const back = running ?? (result.settingsKept ? await hello({ port }) : null);
      keptSettings.current = !!back;
      setStage('colour');
      const screen = { ...config.screen, ...back?.cfg?.screen, board: boardId };
      patch({ screen });
      const { wifi: _w, ...screenOnly } = { ...config, screen };
      await sendConfig({ port }, screenOnly);
      setStage('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStage('error');
      started.current = false;
      return;
    } finally {
      off();
    }
    void runColourTest(port);
  };

  useEffect(() => {
    if (step === 'flash' && stage === 'detect' && !started.current) void whileFlashing(runFlash);
  }, [step]);

  /** Asks the board to show red, green, blue, white and waits for its ack, so the question is only asked when the screen really showed it. */
  const runColourTest = async (port: string) => {
    setTest('running');
    setColourOk(null);
    const api = window.electronAPI as unknown as { instrumentDisplayTest?: (target: { port: string }) => Promise<{ ok: boolean }> };
    const reply = api.instrumentDisplayTest ? await api.instrumentDisplayTest({ port }).catch(() => ({ ok: false })) : { ok: false };
    setTest(reply.ok ? 'ok' : 'noAck');
  };

  const fixColour = async (p: Partial<DisplayConfig['screen']>) => {
    const screen = { ...config.screen, ...p };
    patch({ screen });
    if (setup?.port) {
      await sendConfig({ port: setup.port }, { ...config, screen });
      await runColourTest(setup.port);
    }
  };

  const finish = async () => {
    if (!setup) return;
    setSaving(true);
    const full: DisplayConfig = { ...config, screen: { ...config.screen, board: boardId }, ...(ssid && !config.off.includes('net') ? { wifi: { ssid, pass } } : {}) };
    const { wifi: _w, ...stored } = full;
    const store = useInstrumentDisplayStore.getState();
    store.setWifiSsid(ssid);
    if (!setup.port || !setup.mac) {
      const id = `offline-${crypto.randomUUID()}`;
      store.upsertDisplay({ id, chip: findBoard(boardId)?.chips[0] ?? 'esp32', lastSeen: 0, pending: true, config: stored as DisplayConfig });
      if (pass) store.setPendingPass(id, pass);
    } else {
      const { port, mac } = setup;
      const { wifi } = full;
      await sendConfig({ port }, wifi && !wifi.pass && keptSettings.current ? { ...full, wifi: { ssid: wifi.ssid } as NonNullable<DisplayConfig['wifi']> } : full);
      if (setup.asId && setup.asId !== mac) store.claimDisplay(setup.asId, { id: mac, chip: chip ?? 'esp32', port, usbSerial: setup.usbSerial });
      store.upsertDisplay({ id: mac, chip: chip ?? 'esp32', port, usbSerial: setup.usbSerial, lastSeen: Date.now(), config: stored as DisplayConfig });
      const reply = await hello({ port });
      if (reply) {
        useUsbBoards.getState().put(port, { ver: reply.ver });
        store.patchDisplay(mac, { fw: reply.ver, ip: reply.ip, live: reply.live, wifi: reply.wifi, fwPages: reply.pages, fwPageModes: reply.pageModes });
        if (reply.ip && !config.off.includes('net')) await ensureForward(reply.ip);
      }
      const saved = useInstrumentDisplayStore.getState().displays.find((d) => d.id === mac);
      if (saved) await syncUsbFeed(saved);
      // Joining takes a few seconds, so the display card shows how it went after the dialog closes.
      if (reply?.wifi === 'joining') void watchWifi({ port }, mac);
    }
    setSaving(false);
    close();
    useNavigationStore.getState().setView('companion', 'displays');
  };

  if (!setup) return null;
  const wired = wireBoard ?? boardId;
  const mismatch = planned === plan?.screens[0] ? otherBoard(plan?.board, setup.chip) : null;
  const flashOther = () => {
    usePickedBoards.getState().pick(wired, setup.mac || undefined);
    setPlan({});
    // The Cockpit page then edits this screen live, unless it holds a design of the user's own.
    const now = JSON.stringify(cockpit);
    if (PRESETS.some((p) => JSON.stringify(p.cockpit) === now)) useCockpitStore.getState().setKit(kit);
    setFlashing(true);
  };
  if (flashing) return <CockpitSetupDialog kit={kit} at="start" from={setup.port} single={{ chip: COCKPIT_BOARDS.find((b) => b.chip === chipLabel(chip))?.chip, mac: setup.mac || undefined, boardId: wired, steps: STEPS.map((s) => t(`displays:setup.step.${s}`)), onBack: () => setFlashing(false) }} onClose={() => { close(); useNavigationStore.getState().setView('companion', useCockpitStore.getState().kit.screens.every((s) => s.type === screenId) ? 'cockpit' : 'displays'); }} />;
  const index = STEPS.indexOf(step);
  const last = index === STEPS.length - 1;
  const canNext = step === 'board' ? boardFits(board, chip) : step === 'screen' ? true : step === 'flash' ? stage === 'done' && colourOk === true : other ? true : step === 'inputs' ? config.name.trim().length > 0 : step === 'instruments' ? config.pages.length > 0 : true;
  const subtitle = offline ? t('displays:setup.offlineSubtitle')
    : waiting && !other ? t('displays:setup.flashAsSubtitle', { name: waiting.config.name, chip: setup.chip, port: setup.port })
    : t('displays:setup.subtitle', { chip: setup.chip, port: setup.port });

  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className={`flex max-h-[92vh] w-full ${other ? 'max-w-[1060px]' : 'max-w-[880px]'} flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl mx-4`}>
        <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-content">{t(offline ? 'displays:setup.offlineTitle' : 'displays:setup.title')}</h2>
            <p className="mt-0.5 truncate text-[11px] text-content-secondary">{subtitle}</p>
          </div>
          <SetupSteps labels={[...STEPS.map((s) => t(`displays:setup.step.${s}`)), ...(other && !offline ? [t(`companion:cockpit.source.${kit.source}`)] : [])]} index={index} />
          <button type="button" onClick={() => leaveUnlessFlashing(close)} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {step === 'board' && (
            <div className="space-y-4">
              {offline ? (
                <div className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                  {t('displays:screen.offline')}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-3 py-2 text-xs text-green-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                  {t('displays:screen.detected', { chip: setup.chip })}
                </div>
              )}
              <div className="grid grid-cols-3 gap-3">
                {boards.map((b) => {
                  const fits = boardFits(b, chip);
                  const active = b.id === boardId;
                  return (
                    <button key={b.id} type="button" onClick={() => { setBoardId(b.id); setWireBoard(null); }}
                      className={`flex flex-col rounded-xl border p-3 text-left transition-colors ${active ? 'border-blue-500 bg-blue-600/10' : 'border-subtle bg-surface hover:bg-surface-raised'} ${fits ? '' : 'opacity-50'}`}>
                      <div className="flex justify-end text-[9px] font-semibold uppercase tracking-wider">
                        <span className={fits ? 'text-green-500' : 'text-amber-500'}>{fits ? chipLabel(b.chips[0]) : t('displays:board.needs', { chip: chipLabel(b.chips[0]) })}</span>
                      </div>
                      <div className="my-3 flex h-[64px] items-center justify-center"><BoardArt id={b.id} /></div>
                      <div className="text-sm font-semibold text-content">{b.name}</div>
                    </button>
                  );
                })}
              </div>
              <CaseRow what={{ kind: 'housing', board: boardId, page: config.pages[0] }} browse={false} />
            </div>
          )}

          {step === 'screen' && (
            <div className="space-y-4">
              <div className="grid grid-cols-5 gap-2">
                {SCREENS.map((sc) => (
                  <button key={sc.id} type="button" disabled={sc.state === 'coming'} aria-pressed={sc.id === screenId} onClick={() => setScreenId(sc.id)} className={`flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-center ${sc.id === screenId ? 'border-blue-500 bg-blue-600/10' : `border-subtle ${sc.state === 'coming' ? 'opacity-60' : 'hover:bg-surface-raised'}`}`}>
                    <span className={sc.shape === 'wide' || sc.shape === 'cyd' ? 'rotate-90' : ''}><ScreenArt shape={sc.shape} size={40} /></span>
                    <div className="text-sm font-semibold text-content">{sc.inch && sc.state !== 'ready' ? t('companion:cockpit.inch', { size: sc.inch }) : t(`displays:screen.kind.${sc.shape}`)}</div>
                    <div className="text-[11px] text-content-secondary">{t('displays:board.note.driverRes', { driver: sc.driver, res: sc.res })}</div>
                    {sc.state === 'coming' && <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[10px] font-medium text-content-secondary">{t('displays:screen.coming')}</span>}
                  </button>
                ))}
              </div>
              {other && mismatch && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">{t('displays:screen.otherBoard', 'You planned this display for the {{planned}}, but an {{plugged}} is plugged in. Its pins are different: wire it as shown here.', { planned: ESP32_BOARDS.find((b) => b.id === plan?.board)?.name ?? '', plugged: mismatch })}</p>}
              {other ? <ScreenWiring kit={kit} onExtras={(extras) => setPlan({ extras })} value={wired} onBoard={setWireBoard} only={offline ? undefined : COCKPIT_BOARDS.find((b) => b.chip === chipLabel(chip))?.chip} /> : <Wiring board={board} />}
            </div>
          )}

          {step === 'flash' && (
            <div className="grid grid-cols-[1fr_220px] gap-6">
              <div className="space-y-3">
                <FlashStages labels={FLASH_STAGES.map((s) => t(`displays:flash.stage.${s}`))} writeIndex={FLASH_STAGES.indexOf('write')} percent={progress}
                  active={stage === 'done' ? FLASH_STAGES.length : stage === 'error' ? -1 : FLASH_STAGES.indexOf(stage)} />
                <FlashBar percent={stage === 'done' ? 100 : progress} />
                <FlashLog lines={log} open={stage === 'error'} />
                {stage === 'error' && (
                  <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                    <span className="flex-1">{error}</span>
                    <button type="button" onClick={() => void whileFlashing(runFlash)} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('displays:flash.retry')}</button>
                  </div>
                )}
                {!displayLinkReady() && <p className="text-[11px] text-amber-500">{t('displays:restartNeeded')}</p>}
              </div>
              <div className="flex flex-col items-center gap-3">
                <div className="flex h-[180px] w-[180px] items-center justify-center overflow-hidden rounded-full border-4 border-[#23262e] bg-[#05060a]">
                  {stage === 'colour' || stage === 'done'
                    ? <div className="grid h-full w-full grid-cols-2"><span className="bg-red-600" /><span className="bg-green-600" /><span className="bg-blue-600" /><span className="bg-white" /></div>
                    : stage === 'error' ? null : <Loader2 className="h-6 w-6 animate-spin text-content-tertiary" />}
                </div>
                {stage === 'done' && test === 'running' && (
                  <p className="flex items-center justify-center gap-2 text-xs text-content-secondary"><Loader2 className="h-3.5 w-3.5 animate-spin" />{t('displays:flash.testing', 'Showing the colour test on the display...')}</p>
                )}
                {stage === 'done' && test === 'noAck' && (
                  <div className="w-full space-y-2 text-center">
                    <p className="text-xs text-amber-600 dark:text-amber-400">{t('displays:flash.noAck', 'The display did not confirm the colour test. Check the USB cable, then try again.')}</p>
                    <div className="flex justify-center gap-2">
                      <button type="button" onClick={() => setup?.port && void runColourTest(setup.port)} className="rounded-lg bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-500">{t('displays:flash.testAgain', 'Run the test again')}</button>
                      <button type="button" onClick={() => { setTest('ok'); setColourOk(true); }} className="rounded-lg border border-subtle px-3 py-1 text-xs text-content-secondary hover:text-content">{t('displays:flash.skipTest', 'Skip')}</button>
                    </div>
                  </div>
                )}
                {stage === 'done' && test === 'ok' && (
                  <div className="w-full space-y-2 text-center">
                    <p className="text-xs font-medium text-content">{t('displays:flash.colourQuestion')}</p>
                    <div className="flex justify-center gap-2">
                      <button type="button" onClick={() => setColourOk(true)} className={`rounded-lg px-3 py-1 text-xs ${colourOk ? 'bg-green-600 text-white' : 'bg-blue-600 text-white hover:bg-blue-500'}`}>{t('displays:flash.yes')}</button>
                      <button type="button" onClick={() => setColourOk(false)} className="rounded-lg border border-subtle px-3 py-1 text-xs text-content-secondary hover:text-content">{t('displays:flash.no')}</button>
                    </div>
                    {colourOk === false && (
                      <div className="flex flex-col gap-1 pt-1">
                        <button type="button" onClick={() => void fixColour({ spi: 27 })} className="rounded-md border border-subtle px-2 py-1 text-[11px] text-content-secondary hover:text-content">{t('displays:flash.fixSpi')}</button>
                        <button type="button" onClick={() => void fixColour({ swapRB: !config.screen.swapRB })} className="rounded-md border border-subtle px-2 py-1 text-[11px] text-content-secondary hover:text-content">{t('displays:flash.fixSwap')}</button>
                        <button type="button" onClick={() => void fixColour({ rot: ((config.screen.rot + 2) % 4) as 0 | 1 | 2 | 3 })} className="rounded-md border border-subtle px-2 py-1 text-[11px] text-content-secondary hover:text-content">{t('displays:flash.fixRotate')}</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {other && step === 'inputs' && (
            <div role="radiogroup" aria-label={t('companion:cockpit.dataFrom')} className="space-y-3">
              <div className="text-sm font-semibold text-content">{t('companion:cockpit.dataFrom')}</div>
              <div className="grid grid-cols-4 gap-2">
                {SOURCES.map((id) => <button key={id} type="button" role="radio" aria-checked={kit.source === id} onClick={() => setPlan({ source: id })} className={`rounded-xl border p-4 text-sm font-medium text-content ${kit.source === id ? 'border-blue-500 bg-blue-600/10' : 'border-subtle hover:bg-surface-raised'}`}>{t(`companion:cockpit.source.${id}`)}</button>)}
              </div>
              {kit.source === 'bridge' && <p className="text-xs text-content-secondary">{t('companion:cockpit.bridge.about')}</p>}
            </div>
          )}
          {other && step === 'instruments' && <PagedDetail key={screenId} touch={extraPins(kit, cockpitBoard(wired) ?? COCKPIT_BOARDS[0]!).on.includes('touch')} screen={planned} title="" patch={(screen) => setPlan({ screen })} />}
          {!other && step === 'inputs' && (
            <div className="space-y-4">
              <label className="flex items-center gap-3 text-xs text-content-secondary">
                {t('displays:inputs.name')}
                <input value={config.name} onChange={(e) => patch({ name: e.target.value })} className="w-64 rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-sm text-content" />
              </label>
              <InputsEditor config={{ ...config, screen: { ...config.screen, board: boardId } }} onChange={patch} wifi={{ ssid, pass, onSsid: setSsid, onPass: setPass, port: setup?.port }} />
              {sysid > 0 && config.sysid === 0 && (
                <button type="button" onClick={() => patch({ sysid })} className="text-[11px] text-blue-500 hover:underline">{t('displays:inputs.useThis', { sysid })}</button>
              )}
            </div>
          )}

          {!other && step === 'instruments' && <PagesEditor config={{ ...config, screen: { ...config.screen, board: boardId } }} onChange={patch} port={setup?.port} />}
          {step === 'alerts' && <AlertsEditor config={config} onChange={patch} />}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-3">
          {index > 0 && !(step === 'flash' && stage !== 'error' && stage !== 'done') && (
            <button type="button" onClick={() => setStep(STEPS[index - 1]!)} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('displays:back')}</button>
          )}
          {step === 'board' && (
            <button type="button" onClick={close} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('displays:cancel')}</button>
          )}
          <button type="button" disabled={!canNext || saving}
            onClick={() => (other && step === 'instruments' ? (offline ? (setPlan({}), close()) : flashOther()) : last ? void finish() : setStep(STEPS[index + 1]!))}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(last ? (offline ? 'displays:setup.save' : 'displays:setup.finish') : `displays:setup.next.${STEPS[index + 1]}`)}
          </button>
        </div>
      </div>
    </div>
  );
}
