import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Send } from 'lucide-react';
import type { CockpitScreenConfig } from '../../../shared/cockpit-types';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useFlashGuard } from '../../stores/flash-guard-store';
import { useUsbBoards } from '../../stores/usb-board-store';
import { variantForChip } from '../companion/template-flash';
import { useBoardWatch } from '../companion/plugged-boards';
import { BoardButton, BoardLink, BoardStatus, NoBoard, PluggedBoard, isReading } from '../companion/PluggedBoard';
import { ensureForward } from '../instrument-displays/display-api';
import { LiveBadge } from '../instrument-displays/LiveOnBoard';
import { useLivePush } from '../instrument-displays/live-push';
import { adoptCockpit, cockpitReady, portsReady, sendCockpit } from './cockpit-api';
import { COCKPIT_CHIPS, boardConfig, sameWiring, sharesWithoutCs, type Cockpit } from './cockpit-model';
import { MODULES } from './display-modules';
import { useBoardData, useVehicleHere, type BoardData } from './board-data';
import { isDial } from './dials';
import { useScreenLabel } from './parts';
import { startSimTest, testedSource, useSimTest } from './sim-test';

export const COCKPIT_PUSH = 'cockpit';
/** Long enough to finish a drag or a few clicks. */
const PUSH_MS = 1200;
type Config = ReturnType<typeof boardConfig>;
export function parseSent(sent: string): Config | null { try { return JSON.parse(sent) as Config; } catch { return null; } }
/** What the firmware has to report: 2 for divided screens and a bridge on board, 3 for very small areas and instruments, 5 for the RC gauge and for any version of a page at any size, 6 for the dials of the instrument displays. */
export const boardTooOld = (config: Config, areas = 0): boolean => { const all = config.screens.flatMap((s) => s.areas ?? []); const tiny = all.some((a) => (a.zoom ?? 100) < 50 || Math.min(a.w, a.h, a.clip?.w ?? a.w, a.clip?.h ?? a.h) < 40); const latest = config.screens.some((s) => s.layout === 'gauge-rc') || all.some((a) => a.layout === 'gauge-rc' || a.form || (a.layout.startsWith('arc-') && (a.zoom || a.clip)) || (a.zoom ?? 100) < 20); const dials = [...config.screens, ...all].some((s) => isDial(s.layout)); return areas < (config.touch ? 7 : dials ? 6 : latest ? 5 : tiny ? 3 : all.length || config.bridge ? 2 : 0); };

/** Keeps the plugged-in board on the cockpit of this page. Other displays than it is wired for wait for a click. */
function useBoardSync(kit: Cockpit, paused: boolean): { state: 'same' | 'sending' | 'changed' | 'failed' | 'old'; send: () => void; bad: boolean } {
  const { t } = useTranslation(); const board = useCockpitStore((s) => s.board); const sent = useCockpitStore((s) => s.sent);
  const [busy, setBusy] = useState(false); const [failed, setFailed] = useState('');
  const config = boardConfig(kit, t(`companion:cockpit.preset.${kit.cabin}.name`), board?.chip); const now = JSON.stringify(config); const same = now === sent; const was = parseSent(sent);
  const bad = sharesWithoutCs(kit); const port = board?.port; const old = !!port && boardTooOld(config, board?.areas); const auto = !!port && !same && !bad && !old && !paused && portsReady() && !!was && sameWiring(was, config) && !busy && failed !== now;
  const send = async () => {
    if (!port) return; setBusy(true); const { ok } = await sendCockpit(port, config);
    if (ok) { setFailed(''); useCockpitStore.getState().setSent(now); useLivePush.getState().note(COCKPIT_PUSH); } else setFailed(now);
    setBusy(false);
  };
  const latest = useRef(send); latest.current = send;
  useEffect(() => { if (!auto) return; const id = setTimeout(() => { if (!useFlashGuard.getState().running) void latest.current(); }, PUSH_MS); return () => clearTimeout(id); }, [auto, now]);
  return { state: old ? 'old' : same ? 'same' : failed === now ? 'failed' : auto || busy ? 'sending' : 'changed', send: () => void send(), bad };
}

/** The ESP32 plugged into this computer: what runs on it, its screens, where its data comes from and the one next thing to do. */
export function BoardCard({ kit: wanted, paused, onSetup }: { kit: Cockpit; paused: boolean; onSetup: (at: 'start' | 'data', port?: string) => void }): JSX.Element {
  const { t } = useTranslation(); const boards = useUsbBoards((s) => s.boards);
  const link = useCockpitStore((s) => s.board); const flashed = useCockpitStore((s) => !!s.sent); const testing = useSimTest((s) => s.state === 'on'); const kit = testedSource(wanted, testing);
  const [chosen, setChosen] = useState(''); const usb = boards.find((b) => b.port === chosen) ?? boards.find((b) => b.port === link?.port) ?? boards.find((b) => b.fw === 'cockpit') ?? boards[0];
  useBoardWatch(paused); const held = useUsbBoards((s) => s.held);
  useEffect(() => { if (usb?.fw === 'cockpit' && usb.hello && link?.port !== usb.port) adoptCockpit(usb.port, usb.serial, usb.hello); }, [usb, link?.port]);

  const cockpit = usb?.fw === 'cockpit'; const sync = useBoardSync(kit, paused || !cockpit); const { data, hello, restart } = useBoardData(cockpit ? usb.port : undefined, paused);
  useEffect(() => { if (testing && kit.source === 'wifi' && hello?.ip) void ensureForward(hello.ip); }, [testing, kit.source, hello?.ip]);
  useEffect(() => { useCockpitStore.setState({ data }); return () => useCockpitStore.setState({ data: undefined }); }, [data]);

  if (!usb) return (
    <NoBoard flashed={flashed}>
      <button type="button" onClick={() => onSetup('start')} className="shrink-0 rounded-lg border border-subtle px-4 py-2 text-sm font-medium text-content hover:bg-surface-raised">{t('companion:cockpit.board.wiring')}</button>
    </NoBoard>
  );
  const unfit = !!usb.chip && !variantForChip(COCKPIT_CHIPS, usb.chip); const screens = hello?.cfg?.screens ?? usb.hello?.cfg?.screens; const sure = cockpit && sync.state !== 'old';
  const cannotFlash = isReading(usb, held) || held || unfit || !portsReady() || !cockpitReady(); const waits = sync.state === 'changed' || sync.state === 'failed';
  return (
    <PluggedBoard usb={usb} boards={boards} onChoose={setChosen} chips={COCKPIT_CHIPS} own={cockpit}
      actions={sure ? <>
        <BoardLink disabled={cannotFlash} onClick={() => onSetup('start', usb.port)}>{t('companion:cockpit.board.flash')}</BoardLink>
        <BoardLink onClick={() => onSetup('data', usb.port)}>{t('companion:cockpit.board.dataSetup')}</BoardLink>
        {waits ? <button type="button" disabled={sync.bad} onClick={sync.send} className="flex items-center gap-2 rounded-lg border border-subtle px-4 py-2 text-sm font-medium text-content hover:bg-surface-raised disabled:opacity-40"><Send className="h-4 w-4" />{t('companion:cockpit.send.button')}</button>
          : sync.state === 'sending' ? <span role="status" className="flex items-center gap-1.5 text-xs text-content-secondary"><Loader2 className="h-3.5 w-3.5 animate-spin" />{t('companion:cockpit.send.sending')}</span> : hasData(data) && <LiveBadge board={COCKPIT_PUSH} />}
      </> : <BoardButton disabled={cannotFlash} onClick={() => onSetup('start', usb.port)}>{t('companion:cockpit.board.flash')}</BoardButton>}
      footer={cockpit && <>
        {sync.state === 'old' ? <span className="text-amber-600 dark:text-amber-400">{t('companion:cockpit.send.oldFirmware')}</span> : <DataLine data={data} testing={testing} restart={restart} />}
        {sure && waits && <span role="status" className={sync.state === 'failed' ? 'text-red-500' : 'text-content-secondary'}>{t(`companion:cockpit.send.${sync.state}`)}</span>}
      </>}>
      {cockpit && screens && <Screens list={screens} hud={!!(hello?.cfg ?? usb.hello?.cfg)?.hud} kit={wanted} />}
      {usb.fw === 'bridge' && usb.ssid && <div className="truncate text-xs text-content-secondary">{usb.ssid}</div>}
    </PluggedBoard>
  );
}

export const hasData = (data: BoardData | undefined): boolean => !!data && data !== 'none' && data !== 'silent';

/** Where the board's numbers come from right now, as the board itself says. */
function DataLine({ data, testing, restart }: { data: BoardData | undefined; testing: boolean; restart: () => void }): JSX.Element {
  const { t } = useTranslation(); const vehicle = useVehicleHere(); const starting = useSimTest((s) => s.state === 'starting' || s.state === 'connecting'); const good = hasData(data); const button = 'flex items-center gap-1.5 rounded-md border border-subtle px-2.5 py-1 font-medium text-content hover:bg-surface-raised disabled:opacity-40';
  if (!data) return <span role="status" className="flex items-center gap-2 text-content-secondary"><Loader2 className="h-3.5 w-3.5 animate-spin" />{t('companion:cockpit.board.data.asking')}</span>;
  return (
    <>
      <BoardStatus good={good} text={t(`companion:cockpit.board.data.${data === 'none' ? (vehicle ? 'noneVehicle' : 'none') : data === 'usb' && testing ? 'sim' : data}`)}
        retry={data === 'silent' || (data === 'none' && vehicle) ? restart : undefined} retryLabel={t(data === 'silent' ? 'companion:cockpit.board.restart' : 'companion:cockpit.board.feed')} />
      {data === 'none' && !vehicle && <button type="button" disabled={starting} onClick={() => void startSimTest()} className={button}>{starting && <Loader2 className="h-3 w-3 animate-spin" />}{t('companion:cockpit.sim.start')}</button>}
    </>
  );
}

/** Its screens as the board has them set up; when they are the page's, under the names of the page. */
function Screens({ list, hud, kit }: { list: CockpitScreenConfig[]; hud: boolean; kit: Cockpit }): JSX.Element {
  const inch = useScreenLabel(); const mine = sameWiring({ screens: list, hud: null }, { screens: boardConfig(kit, '').screens, hud: null });
  const names = list.map((s, i) => { const fits = MODULES.filter((m) => m.chip === s.chip && m.px.w === s.w && m.px.h === s.h && !!m.noCs === !!s.noCs); const m = mine ? MODULES.find((x) => x.id === kit.screens[i]!.type) : fits.length === 1 ? fits[0] : undefined; return m ? inch(m) : `${s.chip.toUpperCase()} ${s.w} × ${s.h}`; });
  return <div className="truncate text-xs text-content-secondary">{[...names, ...(hud ? ['HUD'] : [])].join(', ')}</div>;
}
