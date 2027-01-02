import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, X } from 'lucide-react';
import type { CockpitHello } from '../../../shared/cockpit-types';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useUsbBoards } from '../../stores/usb-board-store';
import { variantForChip } from '../companion/template-flash';
import { leaveUnlessFlashing, whileFlashing } from '../../stores/flash-guard-store';
import { Esp32PortPicker } from '../companion/Esp32PortPicker';
import { BoardGrid } from '../companion/BoardGrid';
import { FcPortSelect, FcPortStep, useFcPort } from '../companion/FcPortCard';
import { WiringPicture } from '../companion/WiringPicture';
import { ESP32_BOARDS, usePickedBoards } from '../companion/esp32-boards';
import { useEsp32Board } from '../companion/use-esp32-board';
import { useTemplateFlash } from '../companion/use-template-flash';
import { BoardArt } from '../instrument-displays/BoardArt';
import { LAYOUTS } from '../instrument-displays/board-layouts';
import { FlashBar, FlashLog, FlashStages, SetupSteps } from '../instrument-displays/FlashParts';
import { ensureForward } from '../instrument-displays/display-api';
import { SimTest } from './SimTest';
import { testedSource, useSimTest } from './sim-test';
import { askCockpit, cockpitReady, feedCockpit, pairCockpit, restartCockpit, sendCockpit } from './cockpit-api';
import { COCKPIT_BOARDS, COCKPIT_CHIPS, boardConfig, outputsOf, sharesWithoutCs, type Cockpit, type CockpitBoard, type PictureFix } from './cockpit-model';
import { useBoardModel } from './board-model';
import { WiringDrawing } from './WiringDrawing';
import { PictureFixes } from './PictureFixes';

const STAGES = ['download', 'erase', 'write', 'verify', 'info'] as const;
const LAST = 3;
/** A board restarts after a change to its screens. */
const RESTART_MS = 3000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const boardName = (id: string) => ESP32_BOARDS.find((b) => b.id === id)?.name ?? id;

/** One display from the display setup: the earlier steps are done there, so this one flashes as soon as the board is ready. */
export interface SingleDisplay { chip?: string; mac?: string; boardId: string; steps: string[]; onBack: () => void }

export function CockpitSetupDialog({ kit, at, from, single, onClose }: { single?: SingleDisplay; kit: Cockpit; /** Port of the board it was opened for. */ from?: string; /** Only the last step, for a board that has the cockpit already. */ at: 'start' | 'data'; onClose: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [step, setStep] = useState(at === 'data' ? LAST : single ? 1 : 0);
  const [wiring, setWiring] = useState(false); const [touch, setTouch] = useState<CockpitHello['touch']>(); const [fixing, setFixing] = useState<'' | 'busy' | 'failed'>('');
  const linked = useCockpitStore((s) => s.board); const usb = useUsbBoards((s) => s.boards);
  const [seen] = useState(() => { const b = usb.find((x) => x.port === from) ?? usb.find((x) => x.port === linked?.port) ?? usb.find((x) => x.fw === 'cockpit') ?? (single ? undefined : usb[0]); if (single && from) return { port: from, chip: single.chip ?? b?.chip, mac: single.mac ?? b?.mac }; return b && { port: b.port, chip: b.chip, mac: b.mac ?? b.hello?.mac }; });
  const board = useEsp32Board(COCKPIT_CHIPS, step <= 1, seen);
  const { detect } = board; const port = board.port || (at === 'data' ? seen?.port ?? '' : ''); const variant = board.port || !seen?.chip ? board.variant : variantForChip(COCKPIT_CHIPS, seen.chip) ?? board.variant;
  const { flash, progress, log, error, run } = useTemplateFlash();
  const chip = COCKPIT_BOARDS.find((b) => b.chip === variant) ?? COCKPIT_BOARDS[0]!;
  const found = detect.state === 'found' ? detect.variant : null; const mac = (detect.state === 'found' ? detect.mac : undefined) ?? (port === seen?.port ? seen?.mac : undefined); const model = useBoardModel(chip, mac); const boardId = single && chip.boards.includes(single.boardId) ? single.boardId : model;
  const tooMany = outputsOf(kit) > chip.outputs;
  const noCs = sharesWithoutCs(kit, !chip.pins.hud.own);
  const grid = <BoardGrid small chips={found ? [found] : at === 'data' ? [variant] : COCKPIT_CHIPS} only={COCKPIT_BOARDS.flatMap((b) => b.boards)} value={boardId ?? ''} detected={found} onPick={(id, c) => { usePickedBoards.getState().pick(id, mac); board.setVariant(c); }} />;
  const title = t(single ? 'displays:setup.title' : 'companion:cockpit.setup.title');
  const labels = [t('companion:flashSetup.step.board'), t('companion:cockpit.setup.wiring'), t('companion:flashSetup.step.flash'), t(`companion:cockpit.source.${kit.source}`)];

  const start = () => {
    setStep(2);
    const config = boardConfig(kit, t(`companion:cockpit.preset.${kit.cabin}.name`), variant);
    return run({ templateId: 'esp32-cockpit', port, detectedChip: variant }, async () => {
      let hello: CockpitHello | null = null;
      // Over one port that stays open: opening it for every question would restart the board.
      await feedCockpit(port, true);
      for (let i = 0; i < 4 && !hello; i++) { hello = await askCockpit(port); if (!hello && i === 1) await restartCockpit(port); }
      if (!hello) throw new Error(t('companion:cockpit.setup.noAnswer'));
      const set = await sendCockpit(port, config);
      if (!set.ok) throw new Error(t('companion:cockpit.setup.refused', { error: set.error ?? '' }));
      const store = useCockpitStore.getState();
      store.setBoard({ mac: hello.mac.toLowerCase(), chip: variant, ver: hello.ver, areas: hello.areas, usbSerial: board.ports.find((p) => p.path === port)?.serial, port });
      store.setSent(JSON.stringify(config));
      useUsbBoards.getState().put(port, { state: 'read', fw: 'cockpit', ver: hello.ver, chip: variant, mac: hello.mac.toLowerCase(), hello: { ...hello, cfg: config } });
      await wait(RESTART_MS);
      const after = await askCockpit(port);
      if (config.touch) setTouch(after?.touch ?? { state: 'searching' });
      if (after?.error) throw new Error(t('companion:cockpit.setup.screenError', { error: after.error }));
      await window.electronAPI.cockpitIdentify(port).catch(() => null);
    });
  };
  /** Changes the picture on the board that was just flashed; it is kept only when the board took it. */
  const fix = async (p: PictureFix) => {
    setFixing('busy');
    const right = (k: Cockpit): Cockpit => ({ ...k, screens: k.screens.map((s, i) => (i ? s : { ...s, ...p })) });
    const config = boardConfig(right(kit), t(`companion:cockpit.preset.${kit.cabin}.name`), variant);
    const { ok } = await sendCockpit(port, { screens: config.screens });
    if (ok) {
      const store = useCockpitStore.getState(); const plan = store.single;
      if (plan) store.setSingle({ ...plan, screens: plan.screens.map((s, i) => (i ? s : { ...s, ...p })) });
      if (store.kit.screens.length === 1 && store.kit.screens[0]?.type === kit.screens[0]?.type) store.setKit(right);
      store.setSent(JSON.stringify(config));
    }
    setFixing(ok ? '' : 'failed');
  };
  const next = () => {
    if (step === 1) void whileFlashing(start);
    else if (step < LAST) setStep(step + 1);
    else onClose();
  };
  const blocked = step === 0 ? !boardId || tooMany || noCs : step === 1 ? !board.ready || tooMany || noCs || !cockpitReady() : step === 2 && flash !== 'done';
  const otherChip = !!single && !chip.boards.includes(single.boardId);
  const starts = !!single && step === 1 && !blocked && port === from && !otherChip && (!single.chip || variant === single.chip); const auto = useRef(false);
  useEffect(() => { if (starts && !auto.current) { auto.current = true; void whileFlashing(start); } }, [starts]);
  const back = single && step === 1 ? single.onBack : step === 0 ? onClose : step === 2 ? (flash === 'error' ? () => setStep(1) : null) : step === LAST && flash !== 'done' ? null : () => setStep(step - 1);

  return createPortal(
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label={title} className="mx-4 flex max-h-[92vh] w-full max-w-[1060px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl">
        <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
          <h2 className="flex-1 text-sm font-semibold text-content">{title}</h2>
          {at === 'data' ? <span className="text-xs font-semibold text-content">{labels[LAST]}</span> : single ? <SetupSteps labels={[...single.steps, labels[LAST]!]} index={single.steps.length - (step === LAST ? 0 : 1)} /> : <SetupSteps labels={labels} index={step} />}
          <button type="button" onClick={() => leaveUnlessFlashing(onClose)} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-[400px] flex-1 overflow-y-auto px-6 py-4">
          {step === 0 && (
            <div className="space-y-4">
              <Esp32PortPicker board={board} variants={COCKPIT_CHIPS} unpicked={!boardId} />
              {!boardId && <p className="text-sm font-medium text-content">{t('companion:wire.whichBoard')}</p>}
              {grid}
              <p className="text-xs text-content-secondary">{chip.chip}: {t(chip.outputs === 4 ? 'companion:cockpit.setup.fourOutputs' : 'companion:cockpit.setup.threeOutputs')}</p>
              {tooMany && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{t('companion:cockpit.setup.tooMany', { chip: chip.chip })}</p>}
              {noCs && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{t('companion:cockpit.displays.noCsShared')}</p>}
            </div>
          )}
          {step === 1 && (
            <div className="space-y-3">
              {otherChip && boardId && board.port && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">{t('displays:screen.otherBoard', 'You planned this display for the {{planned}}, but an {{plugged}} is plugged in. Its pins are different: wire it as shown here.', { planned: boardName(single.boardId), plugged: chip.chip })}</p>}
              {boardId ? <WiringDrawing kit={kit} board={chip} boardId={boardId} /> : single && grid}
            </div>
          )}
          {step === 2 && (
            <div className="grid grid-cols-[1fr_260px] gap-8">
              <div className="space-y-3">
                <FlashStages labels={STAGES.map((s) => t(s === 'info' ? 'companion:cockpit.setup.testPicture' : `companion:flashSetup.stage.${s}`))} active={flash === 'done' ? STAGES.length : flash === 'error' ? -1 : STAGES.indexOf(progress.stage)} percent={progress.percent} writeIndex={2} />
                <FlashBar percent={flash === 'done' ? 100 : progress.percent} />
                <FlashLog lines={log} open={flash === 'error'} />
                {flash === 'done' && touch && <p role="status" className={`pt-2 text-sm ${touch.state === 'ok' ? 'text-content' : 'text-amber-600 dark:text-amber-400'}`}>{touch.state === 'ok' ? t('displays:touch.ok', 'Touch found: {{chip}}', { chip: touch.chip ?? '' }) : touch.state === 'unknown' ? t('displays:touch.unknown', 'Touch chip not recognised: {{chip}}', { chip: touch.chip ?? '' }) : t('displays:touch.none', 'No touch sensor found. Check its SDA and SCL wires.')}</p>}
                {flash === 'done' && single && kit.screens[0] && (
                  <div className="space-y-2 pt-3">
                    <p className="text-sm font-medium text-content">{t('displays:fix.title', 'Picture mirrored or colours wrong?')}</p>
                    <PictureFixes value={kit.screens[0]} disabled={fixing === 'busy'} onChange={(p) => void fix(p)} />
                    {fixing === 'failed' && <p role="alert" className="text-xs text-red-500">{t('companion:cockpit.board.data.silent')}</p>}
                  </div>
                )}
                {flash === 'error' && (
                  <div role="alert" className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                    <span className="flex-1 whitespace-pre-line">{error}</span>
                    <button type="button" onClick={() => void whileFlashing(start)} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('companion:flashSetup.retry')}</button>
                  </div>
                )}
              </div>
              <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-subtle bg-surface p-5">
                {boardId && <BoardArt id={boardId} scale={2.2} />}
                {flash === 'running' ? <Loader2 className="h-5 w-5 animate-spin text-blue-500" /> : flash === 'done' ? <Check className="h-5 w-5 text-green-500" /> : <X className="h-5 w-5 text-red-500" />}
                <p className="text-center text-xs text-content-secondary">{flash === 'done' ? t('companion:cockpit.setup.flashed') : t(`companion:flashSetup.${flash === 'running' ? 'keepOpen' : 'failedHint'}`)}</p>
                {flash === 'done' && <p className="text-center text-xs text-content-secondary">{t('displays:flash.black', 'Screen stays black? Check VCC, LED and the wires.')} <button type="button" aria-expanded={wiring} onClick={() => setWiring((v) => !v)} className="font-medium text-blue-600 hover:underline dark:text-blue-400">{t('housings:wiring.title')}</button></p>}
              </div>
            </div>
          )}
          {step === 2 && wiring && boardId && <div className="mt-4"><WiringDrawing kit={kit} board={chip} boardId={boardId} /></div>}
          {step === LAST && (boardId ? <Data kit={kit} board={chip} boardId={boardId} port={port} /> : <div className="space-y-4"><p className="text-sm font-medium text-content">{t('companion:wire.whichBoard')}</p>{grid}</div>)}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-3">
          {step === 1 && (!cockpitReady() || !board.ready) && <p role="status" className="mr-auto text-xs text-amber-600 dark:text-amber-400">{t(!cockpitReady() ? 'companion:cockpit.setup.restart' : board.busy ? 'companion:flashSetup.reading' : 'companion:cockpit.setup.plugToFlash')}</p>}
          {back && <button type="button" onClick={back} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{step ? t('common:back') : t('common:cancel')}</button>}
          <button type="button" disabled={blocked} onClick={next} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">{step === 1 ? t(single ? 'displays:setup.step.flash' : 'companion:cockpit.board.flash') : step < LAST ? t('companion:cockpit.setup.next', { step: labels[step + 1] }) : t('companion:flashSetup.finish')}</button>
        </div>
      </div>
    </div>, document.body);
}

function Data({ kit, board, boardId, port }: { kit: Cockpit; board: CockpitBoard; boardId: string; port: string }): JSX.Element {
  const { t } = useTranslation();
  const fc = useFcPort();
  const ssid = useCockpitStore((s) => s.wifiSsid);
  const [hello, setHello] = useState<CockpitHello | null>(null); const testing = useSimTest((s) => s.state === 'on'); const wired = kit.source === 'fc' && !testing;

  // The port stays open meanwhile: opening it for every question would restart the board.
  useEffect(() => {
    let alive = true;
    void (async () => {
      await feedCockpit(port, true);
      // The flight controller comes first on the board, so a test has to take its place.
      if (testing && kit.source === 'fc') await sendCockpit(port, { order: boardConfig(testedSource(kit, true), '').order });
      while (alive) {
        const reply = await askCockpit(port, 'open');
        if (!alive) return;
        setHello(reply);
        if (kit.source === 'wifi' && reply?.ip) void ensureForward(reply.ip);
        await wait(1500);
      }
    })();
    return () => { alive = false; if (testing && kit.source === 'fc') void sendCockpit(port, { order: boardConfig(kit, '').order }); };
  }, [port, kit.source, testing]);

  const live = !!hello?.live && hello.live !== 'none';
  const rows: [boolean, string][] = [
    [!!hello, t(hello ? 'companion:cockpit.setup.boardOk' : 'companion:cockpit.setup.boardWait')],
    ...(wired ? [[!!hello?.fcBaud, hello?.fcBaud ? t('companion:cockpit.setup.fcOk', { baud: hello.fcBaud }) : t('companion:cockpit.setup.fcWait')] as [boolean, string]] : []),
    ...(kit.source === 'wifi' ? [[!!hello?.ip, hello?.ip ? t('companion:cockpit.setup.wifiOk', { ip: hello.ip }) : hello?.wifi === 'no_network' || hello?.wifi === 'wrong_password' ? t(`displays:wifi.${hello.wifi}`, { ssid }) : t('companion:cockpit.setup.wifiWait')] as [boolean, string]] : []),
    ...(kit.source === 'bridge' ? [[hello?.bridge?.state === 'connected', t(`companion:cockpit.bridge.${hello?.bridge?.state ?? 'off'}`, { name: hello?.bridge?.name || t('companion:cockpit.source.bridge') })] as [boolean, string]] : []),
    [live && !!hello?.attitudeHz, live && hello?.attitudeHz ? t('companion:cockpit.setup.dataOk', { hz: Math.round(hello.attitudeHz) }) : t('companion:cockpit.setup.dataWait')],
  ];
  const wireTitle = t('companion:cockpit.setup.wireFc');
  return (
    <div className={`grid items-start gap-5 ${kit.source === 'fc' ? 'grid-cols-[minmax(0,1fr)_340px]' : 'grid-cols-2'}`}>
      {kit.source === 'fc' && (
        <div className="rounded-xl border border-subtle bg-surface p-4 [&_svg]:max-h-[52vh]">
          <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2"><FcPortSelect fc={fc} /></div>
          <WiringPicture label={wireTitle} source={{ title: fc.boardName ?? t('companion:link.fc'), port: fc.port.label, tx: fc.port.tx, rx: fc.port.rx, socket: fc.port.socket }} board={{ name: boardName(boardId), layout: LAYOUTS[boardId]!, header: false }} way="uart" gpio={{ tx: board.pins.tx, rx: board.pins.rx }} signals={['tx', 'rx', 'gnd', '5v']} pinWord={t('companion:wire.pin')} />
          <p className="mt-3 text-xs text-content-secondary">{t('companion:link.crossed')}</p>
        </div>
      )}
      {kit.source === 'usb' && <div className="rounded-xl border border-subtle bg-surface p-4"><div className="text-sm font-semibold text-content">{t('companion:cockpit.setup.usbTitle')}</div><p className="mt-2 text-xs text-content-secondary">{t('companion:cockpit.setup.usbText')}</p></div>}
      {kit.source === 'wifi' && <WifiCard port={port} />}
      {kit.source === 'bridge' && <BridgeCard kit={kit} port={port} hello={hello} />}
      <div className="space-y-4">
        {kit.source === 'fc' && <FcPortStep fc={fc} select={false} baud={null} reason={t('companion:link.port.reason', { name: t('companion:cockpit.title') })} />}
        <div className="rounded-xl border border-subtle bg-surface p-4"><SimTest ask={kit.source === 'fc'} board /></div>
        <div role="status" className="space-y-2 rounded-xl border border-subtle bg-surface p-4">
          {rows.map(([ok, text], i) => <div key={i} className={`flex items-center gap-2 text-xs ${ok ? 'text-content' : 'text-content-secondary'}`}>{ok ? <Check className="h-3.5 w-3.5 shrink-0 text-green-500" /> : <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}{text}</div>)}
        </div>
      </div>
    </div>
  );
}

const WAYS = ['espnow', 'wifi'] as const;
/** The bridge in the aircraft: ArduDeck's own finds the board by itself, any other is joined like a network. */
function BridgeCard({ kit, port, hello }: { kit: Cockpit; port: string; hello: CockpitHello | null }): JSX.Element {
  const { t } = useTranslation(); const via = kit.via ?? 'espnow'; const pair = pairCockpit(); const [again, setAgain] = useState(false);
  const pick = (next: typeof WAYS[number]) => { useCockpitStore.getState().setKit((k) => ({ ...k, via: next })); void sendCockpit(port, { bridge: { via: next } }); };
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label={t('companion:cockpit.source.bridge')} className="space-y-2">
        {WAYS.map((id) => <button key={id} type="button" role="radio" aria-checked={id === via} onClick={() => pick(id)} className={`w-full rounded-xl border p-3 text-left ${id === via ? 'border-blue-500 bg-blue-600/10' : 'border-subtle bg-surface hover:bg-surface-raised'}`}><span className="block text-sm font-semibold text-content">{t(`companion:cockpit.bridge.${id}.name`)}</span><span className="mt-0.5 block text-xs text-content-secondary">{t(`companion:cockpit.bridge.${id}.text`)}</span></button>)}
      </div>
      {via === 'wifi' ? <WifiCard port={port} bridge /> : (
        <div className="flex items-center gap-3">
          <button type="button" disabled={!pair || again} onClick={() => { if (!pair) return; setAgain(true); void pair(port).then(() => setAgain(false)); }} className="shrink-0 rounded-lg border border-subtle px-3 py-1.5 text-sm text-content hover:bg-surface-raised disabled:opacity-40">{t('companion:cockpit.bridge.pair')}</button>
          <p className="text-xs text-content-secondary">{t(pair ? hello?.bridge?.state === 'connected' ? 'companion:cockpit.bridge.remembered' : 'companion:cockpit.bridge.how' : 'companion:cockpit.bridge.restart')}</p>
        </div>
      )}
    </div>
  );
}

function WifiCard({ port, bridge = false }: { port: string; /** The network is the one of a bridge in the aircraft. */ bridge?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const ssid = useCockpitStore((s) => (bridge ? s.bridgeSsid : s.wifiSsid));
  const setSsid = useCockpitStore((s) => (bridge ? s.setBridgeSsid : s.setWifiSsid));
  const [pass, setPass] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  const field = 'w-full rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content';
  const send = async () => {
    setState('busy');
    setState((await sendCockpit(port, bridge ? { bridge: { via: 'wifi', ssid: ssid.trim(), ...(pass ? { pass } : {}) } } : { wifi: { ssid: ssid.trim(), ...(pass ? { pass } : {}) } })).ok ? 'sent' : 'failed');
  };
  return (
    <div className="space-y-3 rounded-xl border border-subtle bg-surface p-4">
      <div className="text-sm font-semibold text-content">{t(bridge ? 'companion:cockpit.bridge.joinTitle' : 'companion:cockpit.setup.wifiTitle')}</div>
      <p className="text-xs text-content-secondary">{t(bridge ? 'companion:cockpit.bridge.joinText' : 'companion:cockpit.setup.wifiText')}</p>
      <input value={ssid} onChange={(e) => setSsid(e.target.value)} aria-label={t('companion:link.network')} placeholder={t('companion:link.network')} className={field} />
      <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} aria-label={t('companion:link.password')} placeholder={t('companion:link.password')} className={field} />
      <button type="button" disabled={!ssid.trim() || state === 'busy'} onClick={() => void send()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">{state === 'busy' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{t('companion:cockpit.setup.wifiSend')}</button>
      {state === 'failed' && <p role="alert" className="text-[11px] text-red-500">{t('companion:cockpit.send.failed')}</p>}
    </div>
  );
}
