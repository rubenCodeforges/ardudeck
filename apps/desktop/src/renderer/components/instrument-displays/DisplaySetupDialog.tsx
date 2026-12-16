import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, Loader2, X } from 'lucide-react';
import type { FlashProgress } from '../../../shared/firmware-types';
import type { DisplayConfig } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { CAN_COLORS, DISPLAY_BOARDS, boardFits, chipId, defaultConfig, findBoard, type DisplayBoard } from './catalog';
import { displayLinkReady, ensureForward, firmwarePath, hello, sendConfig, syncUsbFeed, watchWifi } from './display-api';
import { CaseRow } from './CaseRow';
import { AlertsEditor, InputsEditor, PagesEditor } from './editors';
import { BoardArt, ScreenArt, type ScreenShape } from './BoardArt';
import { BLK_COLOR, BoardPinout, SCREEN_NAMES, printedName } from './BoardPinout';

type Step = 'board' | 'screen' | 'flash' | 'inputs' | 'instruments' | 'alerts';
const STEPS_NEW: Step[] = ['board', 'screen', 'flash', 'inputs', 'instruments', 'alerts'];
const STEPS_OFFLINE: Step[] = ['board', 'screen', 'inputs', 'instruments', 'alerts'];
const STEPS_FLASH_AS: Step[] = ['board', 'screen', 'flash', 'inputs'];

/** Screens the firmware drives; each new one needs its own build. */
const SCREENS: { id: string; shape: ScreenShape; name: string; driver: string; res: string; ready: boolean }[] = [
  { id: 'gc9a01', shape: 'round', name: '1.28 in round', driver: 'GC9A01', res: '240 × 240', ready: true },
  { id: 'st7789-13', shape: 'square', name: '1.3 in square', driver: 'ST7789', res: '240 × 240', ready: false },
  { id: 'ili9341-24', shape: 'wide', name: '2.4 in wide', driver: 'ILI9341', res: '320 × 240', ready: false },
  { id: 'cyd', shape: 'cyd', name: 'CYD 2.8 in', driver: 'ILI9341', res: '320 × 240', ready: false },
];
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
  const STEPS = offline ? STEPS_OFFLINE : setup?.asId ? STEPS_FLASH_AS : STEPS_NEW;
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

  useEffect(() => {
    if (!setup) return;
    started.current = false;
    setStep('board');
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
      const result = await window.electronAPI.esp32Flash({ port, chip: chip ?? 'esp32', firmwarePath: image, flashOffset: '0x0', eraseAll: !running, ...(running ? { displaySettings: 'keep' as const } : {}) });
      if (!result.success) throw new Error(result.error ?? t('displays:flash.failed'));
      setStage('colour');
      const screen = { ...config.screen, ...running?.cfg?.screen, board: boardId };
      patch({ screen });
      const { wifi: _w, ...screenOnly } = { ...config, screen };
      await sendConfig({ port }, screenOnly);
      setStage('done');
      await runColourTest(port);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStage('error');
      started.current = false;
    } finally {
      off();
    }
  };

  useEffect(() => {
    if (step === 'flash' && stage === 'detect' && !started.current) void runFlash();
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
      await sendConfig({ port }, full);
      if (setup.asId) store.claimDisplay(setup.asId, { id: mac, chip: chip ?? 'esp32', port, usbSerial: setup.usbSerial });
      store.upsertDisplay({ id: mac, chip: chip ?? 'esp32', port, usbSerial: setup.usbSerial, lastSeen: Date.now(), config: stored as DisplayConfig });
      const reply = await hello({ port });
      if (reply) {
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
  const index = STEPS.indexOf(step);
  const last = index === STEPS.length - 1;
  const canNext = step === 'board' ? boardFits(board, chip) : step === 'screen' ? true : step === 'flash' ? stage === 'done' && colourOk === true : step === 'inputs' ? config.name.trim().length > 0 : step === 'instruments' ? config.pages.length > 0 : true;
  const subtitle = offline ? t('displays:setup.offlineSubtitle')
    : waiting ? t('displays:setup.flashAsSubtitle', { name: waiting.config.name, chip: setup.chip, port: setup.port })
    : t('displays:setup.subtitle', { chip: setup.chip, port: setup.port });

  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl mx-4">
        <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-content">{t(offline ? 'displays:setup.offlineTitle' : 'displays:setup.title')}</h2>
            <p className="mt-0.5 truncate text-[11px] text-content-secondary">{subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            {STEPS.map((s, i) => (
              <div key={s} className="flex items-center gap-2">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${i < index ? 'bg-green-600 text-white' : i === index ? 'bg-blue-600 text-white' : 'border border-subtle text-content-tertiary'}`}>
                  {i < index ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                <span className={`text-xs ${i === index ? 'font-semibold text-content' : 'text-content-secondary'}`}>{t(`displays:setup.step.${s}`)}</span>
                {i < STEPS.length - 1 && <span className="h-px w-5 bg-[var(--border-subtle,currentColor)] opacity-30" />}
              </div>
            ))}
          </div>
          <button type="button" onClick={close} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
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
                    <button key={b.id} type="button" onClick={() => setBoardId(b.id)}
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
              <CaseRow />
            </div>
          )}

          {step === 'screen' && (
            <div className="space-y-4">
              <div className="grid grid-cols-4 gap-3">
                {SCREENS.map((sc) => (
                  <div key={sc.id} className={`flex flex-col items-center gap-2 rounded-xl border p-3 text-center ${sc.ready ? 'border-blue-500 bg-blue-600/10' : 'border-subtle opacity-60'}`}>
                    <ScreenArt shape={sc.shape} size={56} />
                    <div className="text-sm font-semibold text-content">{t(`displays:screen.kind.${sc.shape}`, sc.name)}</div>
                    <div className="text-[11px] text-content-secondary">{t('displays:board.note.driverRes', { driver: sc.driver, res: sc.res })}</div>
                    {!sc.ready && <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[10px] font-medium text-content-secondary">{t('displays:screen.coming', 'Coming')}</span>}
                  </div>
                ))}
              </div>
              <Wiring board={board} />
            </div>
          )}

          {step === 'flash' && (
            <div className="grid grid-cols-[1fr_220px] gap-6">
              <div className="space-y-3">
                {FLASH_STAGES.map((s) => {
                  const order = FLASH_STAGES.indexOf(s);
                  const now = stage === 'done' ? FLASH_STAGES.length : stage === 'error' ? -1 : FLASH_STAGES.indexOf(stage as FlashStage);
                  const done = order < now;
                  const active = order === now;
                  return (
                    <div key={s} className="flex items-center gap-3">
                      <span className={`flex h-6 w-6 items-center justify-center rounded-full ${done ? 'bg-green-600 text-white' : active ? 'bg-blue-600 text-white' : 'border border-subtle text-content-tertiary'}`}>
                        {done ? <Check className="h-3.5 w-3.5" /> : active ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span className="text-[10px]">{order + 1}</span>}
                      </span>
                      <span className={`text-sm ${active ? 'font-semibold text-content' : done ? 'text-content' : 'text-content-tertiary'}`}>{t(`displays:flash.stage.${s}`)}</span>
                      {active && s === 'write' && <span className="ml-auto font-mono text-xs text-content-secondary">{progress}%</span>}
                    </div>
                  );
                })}
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-raised">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${stage === 'done' ? 100 : progress}%` }} />
                </div>
                <FlashLog lines={log} open={stage === 'error'} />
                {stage === 'error' && (
                  <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                    <span className="flex-1">{error}</span>
                    <button type="button" onClick={() => void runFlash()} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('displays:flash.retry')}</button>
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

          {step === 'inputs' && (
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

          {step === 'instruments' && <PagesEditor config={{ ...config, screen: { ...config.screen, board: boardId } }} onChange={patch} port={setup?.port} />}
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
            onClick={() => (last ? void finish() : setStep(STEPS[index + 1]!))}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(last ? (offline ? 'displays:setup.save' : 'displays:setup.finish') : `displays:setup.next.${STEPS[index + 1]}`)}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Raw flash output behind a Details toggle; follows new lines unless the user scrolled up. */
function FlashLog({ lines, open: forceOpen }: { lines: string[]; open: boolean }): JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const shown = open || forceOpen;
  useEffect(() => {
    const el = box.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines, shown]);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-[11px] text-content-tertiary hover:text-content">
        <ChevronRight className={`h-3 w-3 transition-transform ${shown ? 'rotate-90' : ''}`} />
        {t('displays:flash.details', 'Details')}
      </button>
      {shown && (
        <pre ref={box} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12; }}
          className="mt-1.5 h-28 overflow-y-auto rounded-lg bg-surface-input p-2 font-mono text-[10px] leading-relaxed text-content-tertiary">{lines.join('\n')}</pre>
      )}
    </div>
  );
}
