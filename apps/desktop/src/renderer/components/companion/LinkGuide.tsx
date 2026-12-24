import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, Copy, ExternalLink, Loader2, Wifi } from 'lucide-react';
import { useConnectionStore } from '../../stores/connection-store';
import { BoardArt, ScreenArt } from '../instrument-displays/BoardArt';
import { LAYOUTS } from '../instrument-displays/board-layouts';
import { SetupSteps } from '../instrument-displays/FlashParts';
import { BoardGrid } from './BoardGrid';
import { FcPortSelect, FcPortStep, useFcPort, type FcPortState } from './FcPortCard';
import { ScreenPicture } from './ScreenPicture';
import { WiringPicture } from './WiringPicture';
import type { CompanionTemplate } from './companion-templates';
import { boardFor, usePickedBoards } from './esp32-boards';
import { TCP_PORT, TEMPLATE_LINKS, UDP_PORT, connectOptions, type TemplateLink } from './template-links';
import { useBridgePins } from './use-bridge-pins';
import { useBridgeScreen, useWiredScreen } from './use-bridge-screen';
import { SCREEN_COLOR, WIRE_COLOR, pinKey, placeScreen, placeWires, type ScreenPins, type Signal } from './wiring';

/** What the board reported after a flash; it wins over the project's defaults. */
export interface BoardInfo { ssid?: string; pass?: string; apIp?: string; tx?: number; rx?: number; baud?: number }

export type GuideStepId = 'wiring' | 'port' | 'connect';

export interface Guide {
  template: CompanionTemplate; link: TemplateLink; steps: GuideStepId[];
  way: 'uart' | 'usb'; setWay: (w: 'uart' | 'usb') => void;
  /** An ESP32 board the user picked, else a computer with a 40-pin header. */
  esp32: boolean; chip: string; boardId: string; boardName: string; setChip: (c: string) => void;
  fc: FcPortState;
}

/** A template's choices, shared by its wiring, port and connect steps. */
export function useGuide(template: CompanionTemplate, chosenChip?: string): Guide | null {
  const link = TEMPLATE_LINKS[template.id];
  const picked = usePickedBoards((s) => s.picked);
  const [way, setWay] = useState<'uart' | 'usb'>(link?.ways[0] ?? 'uart');
  const [ownChip, setChip] = useState(template.boardVariants[0]!);
  const fc = useFcPort();
  if (!link) return null;
  const esp32 = template.flashMethod === 'serial';
  const chip = chosenChip ?? ownChip;
  const board = boardFor(chip, picked);
  const params = link.to === 'fc' && way === 'uart' && link.ways.includes('uart');
  return {
    template, link, way, setWay, esp32, chip, setChip, fc,
    boardId: esp32 ? board.id : template.board === 'jetson' ? 'jetson' : 'pi',
    boardName: esp32 ? board.name : template.board === 'jetson' ? 'Jetson' : 'Raspberry Pi', // i18n-exempt: brand
    steps: ['wiring', ...(params ? ['port' as const] : []), 'connect'],
  };
}

function Pick<T extends string>({ label, items, value, onPick }: { label: string; items: { id: T; label: string }[]; value: T; onPick: (v: T) => void }): JSX.Element | null {
  if (items.length < 2) return null;
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md border border-subtle bg-surface-input p-0.5 text-[11px]">
      {items.map((i) => <button key={i.id} type="button" role="radio" aria-checked={i.id === value} onClick={() => onPick(i.id)} className={`whitespace-nowrap rounded px-2 py-0.5 ${i.id === value ? 'bg-surface-raised text-content' : 'text-content-secondary hover:text-content'}`}>{i.label}</button>)}
    </div>
  );
}

/** A wire's colour, where it leaves and where it goes, like the display wizard's pin list. */
function WireRow({ color, from, to, small }: { color: string; from: string; to: string; small?: string }): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
      <span className="w-16 shrink-0 font-semibold text-content">{from}</span>
      <span className="text-content-tertiary">&gt;</span>
      <span className="text-content">{to}</span>
      {small && <span className="text-[10px] text-content-tertiary">{small}</span>}
    </div>
  );
}

function SideArt({ guide, caption, icon }: { guide: Guide; caption: string; icon?: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="flex h-[180px] w-[180px] flex-col items-center justify-center gap-4 rounded-2xl border border-subtle bg-surface">
        <BoardArt id={guide.boardId} scale={guide.esp32 ? 2.4 : 1.7} />
        {icon}
      </div>
      <div className="max-w-full break-words text-sm font-semibold text-content">{caption}</div>
    </div>
  );
}

const BEC_PINS = { '5v': '2', gnd: '6' };

/** Closed until asked for, so the flight controller wiring stays the one thing to do. */
/** The screen is off until its wires are there: the pins may carry something else. */
function ScreenSwitch({ host, network }: { host: string; network?: string }): JSX.Element {
  const { t } = useTranslation(); const state = useBridgeScreen(host);
  if (state === 'off' || state === 'failed') return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => { useWiredScreen.setState({ host: null }); setTimeout(() => useWiredScreen.setState({ host }), 0); }} className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500">{t('companion:wire.screen.turnOn')}</button>
      <span role={state === 'failed' ? 'alert' : undefined} className={`text-xs ${state === 'failed' ? 'text-amber-600 dark:text-amber-400' : 'text-content-tertiary'}`}>{t(state === 'failed' ? 'companion:wire.screen.failed' : 'companion:wire.screen.restarts')}</span>
    </div>
  );
  return <p role="status" className={`flex items-center gap-2 text-xs ${state === 'done' ? 'text-green-600 dark:text-green-500' : 'text-content-secondary'}`}>{state === 'done' ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}{t(`companion:wire.screen.${state}`, { network })}</p>;
}

function ScreenCard({ guide, pins, taken, info }: { guide: Guide; pins: ScreenPins; taken?: string; info?: BoardInfo }): JSX.Element {
  const host = info?.apIp ?? guide.link.host;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const layout = LAYOUTS[guide.boardId]!;
  const placed = placeScreen(layout, pins, taken);
  return (
    <div className="rounded-xl border border-subtle bg-surface">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left">
        <ScreenArt shape="round" size={32} />
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-content">{t('companion:wire.screen.title')}</span><span className="block text-xs text-content-secondary">{t('companion:wire.screen.what')}</span></span>
        <ChevronRight className={`h-4 w-4 shrink-0 text-content-tertiary transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-subtle p-4">
          <ScreenPicture label={t('companion:wire.screen.title')} title={'1.28"'} board={{ name: guide.boardName, layout }} pins={pins} taken={taken} />
          <p className="text-[11px] text-content-tertiary">{t(layout.noteKey)} {t(placed.turned ? 'companion:wire.usbLeft' : 'displays:pinout.view')}</p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-xs">
            {placed.wires.map((w) => <WireRow key={w.name} color={SCREEN_COLOR[w.name]} from={w.name} to={w.spot.pin.silk} small={w.spot.pin.note ?? (w.spot.pin.gpio !== undefined ? `GPIO ${w.spot.pin.gpio}` : undefined)} />)}
          </div>
          <p className="text-xs text-content-secondary">{t('companion:wire.screen.power')}{placed.sharedGnd && <> {t('companion:wire.screen.sharedGnd')}</>}</p>
          {host && <ScreenSwitch host={host} network={info?.ssid ?? guide.link.wifi?.ssid} />}
        </div>
      )}
    </div>
  );
}

function WiringStep({ guide, info, pickBoard }: { guide: Guide; info?: BoardInfo; pickBoard: boolean }): JSX.Element {
  const { t } = useTranslation();
  const { link, way, fc, template } = guide;
  const toFc = link.to === 'fc';
  const layout = LAYOUTS[guide.boardId]!;
  const pins = link.pins?.[guide.chip] ?? link.pins?.['*'] ?? { tx: 14, rx: 15 };
  // DroneBridge reports both pins as 0 until they are chosen.
  const read = info?.tx !== undefined && info.rx !== undefined && info.tx !== info.rx ? { tx: info.tx, rx: info.rx } : null;
  const gpio = read ?? pins;
  const signals: Signal[] = ['tx', 'rx', 'gnd', ...(link.power === 'port' ? ['5v' as const] : [])];
  const supply = link.power === 'bec' ? { name: 'BEC 5 V, 3 A', pins: BEC_PINS } : undefined; // i18n-exempt: part name
  const named: Partial<Record<Signal, string>> | undefined = guide.esp32 ? undefined : { gnd: supply ? '14' : '6' };
  const port = fc.port;
  const source = toFc
    ? { title: fc.boardName ?? t('companion:link.fc'), port: port.print && port.print !== port.label ? port.label : port.print ?? port.label, tx: port.tx, rx: port.rx, socket: port.socket }
    : { title: t('companion:link.gnss'), tx: 'TX', rx: 'RX', socket: false };
  const { at, turned, layout: placedLayout } = placeWires(layout, gpio, named);
  const pinWord = t('companion:wire.pin');
  const target = (s: Signal) => {
    const spot = at[s === 'tx' ? 'rx' : s === 'rx' ? 'tx' : s];
    const own = s === 'tx' ? gpio.rx : s === 'rx' ? gpio.tx : null;
    if (!spot) return { to: own === null ? s.toUpperCase() : `GPIO ${own}` };
    return { to: guide.esp32 ? spot.pin.silk : `${pinWord} ${spot.pin.silk}`, small: spot.pin.note ?? (spot.pin.gpio !== undefined ? `GPIO ${spot.pin.gpio}` : guide.esp32 ? undefined : spot.pin.power) };
  };
  const from: Record<Signal, string> = { tx: source.tx, rx: source.rx, gnd: 'GND', '5v': '5V' };
  return (
    <div className="space-y-4">
      {pickBoard && guide.esp32 && <BoardGrid small chips={template.boardVariants} value={guide.boardId} onPick={(id, chip) => { usePickedBoards.getState().pick(id); guide.setChip(chip); }} />}
      <div className="space-y-4 rounded-xl border border-subtle bg-surface p-4">
        {(link.ways.length > 1 || (toFc && way === 'uart')) && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Pick label={t('companion:link.way')} items={link.ways.map((w) => ({ id: w, label: w === 'usb' ? 'USB' : 'UART' }))} value={way} onPick={guide.setWay} />
            {toFc && way === 'uart' && <FcPortSelect fc={fc} />}
          </div>
        )}
        <WiringPicture label={t(toFc ? 'companion:link.wireFc' : 'companion:link.wireGnss')} source={source} board={{ name: guide.boardName, layout, header: !guide.esp32 }} way={way} gpio={gpio} pins={named} signals={signals} supply={supply} pinWord={pinWord} />
        <p className="text-[11px] text-content-tertiary">
          {way === 'uart' && <>{t(layout.noteKey)} {guide.esp32 && t(turned ? 'companion:wire.usbLeft' : 'displays:pinout.view')} </>}
          {way === 'uart' && toFc && t(port.print === null ? 'companion:wire.unknownPort' : port.socket ? 'companion:wire.socket' : 'companion:wire.pads', { port: port.label })}
          {way === 'usb' && supply && t(layout.noteKey)}
        </p>
        <div className="space-y-3 text-xs">
          <div>
            <div className="mb-1.5 text-sm font-semibold text-content">{t(toFc ? 'companion:link.wireFc' : 'companion:link.wireGnss')}</div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono">
              {way === 'usb' ? <WireRow color={WIRE_COLOR.usb} from="USB" to="USB" /> : signals.map((s) => <WireRow key={s} color={WIRE_COLOR[s]} from={from[s]} {...target(s)} />)}
              {supply && <><WireRow color={WIRE_COLOR['5v']} from="BEC 5V" to={`${pinWord} ${BEC_PINS['5v']}`} small="5V" /><WireRow color={WIRE_COLOR.gnd} from="BEC GND" to={`${pinWord} ${BEC_PINS.gnd}`} small="GND" /></>}
            </div>
            {(way === 'uart' || toFc) && <p className="mt-1.5 text-content-tertiary">{t(way === 'uart' ? 'companion:link.crossed' : 'companion:link.usbReady')}</p>}
          </div>
          {guide.esp32 && <p className="text-content-tertiary">{t('companion:wire.otherBoard', { chip: guide.chip, tx: gpio.tx, rx: gpio.rx })}</p>}
          {link.power === 'port' && toFc && <p className="text-content-secondary">{t('companion:wire.weakPower')}</p>}
          {!toFc && way === 'uart' && <p className="text-content-secondary">{t('companion:link.gnssBaud', { baud: link.baud })}</p>}
          {((way === 'uart' && link.pinsToSet && !read) || link.power === 'own') && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-600 dark:text-amber-400">{link.power === 'own' ? t('companion:link.ownSupply') : link.autoPins ? t('companion:wire.pins.later') : t('companion:link.setPins', { tx: gpio.tx, rx: gpio.rx })}</div>
          )}
        </div>
      </div>
      {link.screen?.[guide.chip]
        ? <ScreenCard guide={guide} pins={link.screen[guide.chip]!} info={info} taken={way === 'uart' && at.gnd ? pinKey(placedLayout, at.gnd, turned) : undefined} />
        : <p className="text-xs text-content-tertiary">{t('companion:wire.screen.none')}</p>}
    </div>
  );
}

function CopyText({ value }: { value: string }): JSX.Element {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" aria-label={t('companion:link.copy')} onClick={() => { void navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="shrink-0 rounded p-1 text-content-tertiary hover:text-content">
      {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

function ReachStep({ guide, info }: { guide: Guide; info?: BoardInfo }): JSX.Element {
  const { t } = useTranslation();
  const { link } = guide;
  const isConnected = useConnectionStore((s) => s.connectionState.isConnected);
  const isConnecting = useConnectionStore((s) => s.isConnecting);
  const error = useConnectionStore((s) => s.error);
  const [typed, setTyped] = useState('');
  const [tried, setTried] = useState<'udp' | 'tcp' | null>(null);
  const host = info?.apIp ?? link.host ?? typed.trim();
  const wanted = link.autoPins ? link.pins?.[guide.chip] : undefined;
  const pins = useBridgePins(wanted && link.baud ? { host, chip: guide.chip, ...wanted, baud: link.baud } : null);
  const wiredScreen = useWiredScreen((s) => !!s.host && s.host === host) && !!link.screen;
  const page = link.page && info?.apIp ? `http://${info.apIp}` : link.page;
  const rows: { label: string; value: string; plain?: boolean }[] = [];
  if (link.wifi) rows.push({ label: t('companion:link.network'), value: info?.ssid ?? link.wifi.ssid });
  if (link.wifi) rows.push(link.wifi.passKey ? { label: t('companion:link.password'), value: t(`companion:link.pass.${link.wifi.passKey}`), plain: true } : { label: t('companion:link.password'), value: info?.pass ?? link.wifi.pass ?? '' });
  if (link.login) rows.push({ label: t('companion:link.login'), value: link.login });
  if (link.video) rows.push({ label: t('companion:link.video'), value: link.video });

  const go = async (kind: 'udp' | 'tcp') => {
    setTried(kind);
    const store = useConnectionStore.getState();
    if (store.connectionState.isConnected) await store.disconnect();
    await useConnectionStore.getState().connect(connectOptions(kind, link, host));
  };
  const kinds = ([link.udp && 'udp', link.tcp && 'tcp'] as const).filter((k): k is 'udp' | 'tcp' => !!k);

  return (
    <div className="grid grid-cols-[1fr_220px] gap-6">
    <div className="space-y-4 rounded-xl border border-subtle bg-surface p-4">
      <dl className="space-y-2.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2 text-xs">
            <dt className="w-24 shrink-0 font-semibold text-content">{r.label}</dt>
            <dd className={`min-w-0 flex-1 break-words text-content-secondary ${r.plain ? '' : 'select-all font-mono'}`}>{r.value}</dd>
            {!r.plain && <CopyText value={r.value} />}
          </div>
        ))}
        {page && <div className="flex items-center gap-2 text-xs"><dt className="w-24 shrink-0 font-semibold text-content">{t('companion:link.page')}</dt><dd className="min-w-0 flex-1"><button type="button" onClick={() => window.open(page, '_blank')} className="inline-flex items-center gap-1 font-mono text-blue-500 hover:underline">{page}<ExternalLink className="h-3 w-3" /></button></dd></div>}
      </dl>
      {wanted && pins.state !== 'off' && (pins.state === 'failed'
        ? <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-600 dark:text-amber-400">{t('companion:link.setPins', wanted)}</div>
        : <p role="status" className={`flex items-center gap-2 text-xs ${pins.state === 'done' ? 'text-green-600 dark:text-green-500' : 'text-content-secondary'}`}>{pins.state === 'done' ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}{t(`companion:wire.pins.${pins.state}`, pins.state === 'done' ? { tx: pins.tx, rx: pins.rx } : wanted)}</p>)}
      {wiredScreen && <ScreenSwitch host={host} network={info?.ssid ?? link.wifi?.ssid} />}
      {link.note && <p className="text-xs text-content-secondary">{t(`companion:link.note.${link.note}`)}</p>}
      {link.command && <div className="flex items-start gap-1 rounded-lg bg-surface-input px-3 py-2 font-mono text-[11px] text-content"><span className="min-w-0 flex-1 select-all break-words">{link.command}</span><CopyText value={link.command} /></div>}
      {kinds.length > 0 && (
        <div className="space-y-2">
          {link.tcp && !link.host && !info?.apIp && <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t('companion:link.address')} placeholder={t('companion:link.address')} className="w-full rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 font-mono text-xs text-content" />}
          <div className="flex gap-2">
            {kinds.map((k, i) => (
              <button key={k} type="button" disabled={isConnecting || pins.state === 'setting' || (!host && !(k === 'udp' && link.udp === 'listen'))} onClick={() => void go(k)}
                className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium disabled:opacity-40 ${i === 0 ? 'bg-blue-600 text-white hover:bg-blue-500' : 'border border-subtle text-content hover:bg-surface-raised'}`}>
                {isConnecting && tried === k && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{t('companion:link.connect', { kind: k.toUpperCase(), port: k === 'udp' ? UDP_PORT : TCP_PORT })}
              </button>
            ))}
          </div>
          {tried && !isConnecting && (isConnected
            ? <p role="status" className="flex items-center gap-1.5 text-[11px] text-green-600 dark:text-green-500"><Check className="h-3.5 w-3.5" />{t('companion:link.connected')}</p>
            : error && <p role="alert" className="text-[11px] text-red-500">{t(link.wifi ? 'companion:link.failedWifi' : 'companion:link.failed')}</p>)}
        </div>
      )}
    </div>
      <SideArt guide={guide} caption={link.wifi ? (info?.ssid ?? link.wifi.ssid) : guide.boardName} icon={link.wifi ? <Wifi className="h-5 w-5 text-blue-500" /> : undefined} />
    </div>
  );
}

/** One step's content, for a dialog that has its own header and buttons. */
export function GuideStep({ guide, step, info, pickBoard = false }: { guide: Guide; step: GuideStepId; info?: BoardInfo; pickBoard?: boolean }): JSX.Element {
  const { t } = useTranslation();
  if (step === 'wiring') return <WiringStep guide={guide} info={info} pickBoard={pickBoard} />;
  if (step === 'connect') return <ReachStep guide={guide} info={info} />;
  return <FcPortStep fc={guide.fc} baud={guide.link.baud === null ? null : info?.baud ?? guide.link.baud} reason={t('companion:link.port.reason', { name: t(guide.template.nameKey) })} />;
}

/** The setup steps on a template's page, in the same frame as the setup dialogs. */
export function LinkGuide({ template }: { template: CompanionTemplate }): JSX.Element | null {
  const { t } = useTranslation();
  const guide = useGuide(template);
  const [step, setStep] = useState<GuideStepId>('wiring');
  if (!guide) return null;
  const index = Math.max(0, guide.steps.indexOf(step));
  const next = guide.steps[index + 1];
  return (
    <section data-guide className="overflow-hidden rounded-2xl border border-subtle bg-surface-solid">
      <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
        <h4 className="min-w-0 flex-1 truncate text-sm font-semibold text-content">{t('companion:wire.title')}</h4>
        <SetupSteps labels={guide.steps.map((s) => t(`companion:wire.step.${s}`))} index={index} />
      </div>
      <div className="px-6 py-5"><GuideStep guide={guide} step={guide.steps[index]!} pickBoard /></div>
      {(index > 0 || next) && (
        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-3">
          {index > 0 && <button type="button" onClick={() => setStep(guide.steps[index - 1]!)} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('common:back')}</button>}
          {next && <button type="button" onClick={() => setStep(next)} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500">{t(`companion:wire.next.${next}`)}</button>}
        </div>
      )}
    </section>
  );
}
