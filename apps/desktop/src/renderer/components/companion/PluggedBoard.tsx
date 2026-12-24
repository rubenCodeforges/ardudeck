import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, RotateCw, Usb, Zap } from 'lucide-react';
import { useFlashGuard } from '../../stores/flash-guard-store';
import { useUsbBoards, type UsbBoard } from '../../stores/usb-board-store';
import { portsReady } from '../cockpit/cockpit-api';
import { COCKPIT_BOARDS } from '../cockpit/cockpit-model';
import { useBoardModel } from '../cockpit/board-model';
import { BoardArt } from '../instrument-displays/BoardArt';
import { LiveSketch } from '../instrument-displays/LiveOnBoard';
import { ESP32_BOARDS, usePickedBoards } from './esp32-boards';
import { checkAgain } from './plugged-boards';
import { variantForChip } from './template-flash';

const boardName = (id: string) => ESP32_BOARDS.find((b) => b.id === id)?.name;

/** Title and width of a page that sets up an ESP32. */
export function BoardPage({ title, lead, children }: { title: string; lead: string; children: ReactNode }): JSX.Element {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-content">{title}</h2>
        <p className="mt-1 text-sm text-content-secondary">{lead}</p>
      </div>
      {children}
    </div>
  );
}

/** In the place of the board while none is plugged in. */
export function NoBoard({ flashed, children }: { /** A board got the firmware before, so nothing has to be explained. */ flashed: boolean; children?: ReactNode }): JSX.Element {
  const { t } = useTranslation();
  return (
    <section className="flex items-center gap-5 rounded-2xl border border-dashed border-subtle bg-surface px-4 py-3">
      {flashed ? <Usb className="mx-2 h-6 w-6 shrink-0 text-content-tertiary" /> : <LiveSketch />}
      <div className="min-w-0 flex-1 text-sm"><b className="block font-semibold text-content">{t('companion:cockpit.board.plug')}</b><span className="text-content-secondary">{t(flashed ? 'companion:cockpit.board.plugAgain' : 'companion:cockpit.board.plugFirst')}</span></div>
      {children}
    </section>
  );
}

/** Still finding out what runs on it. */
export const isReading = (usb: UsbBoard, held: boolean): boolean => portsReady() && (usb.state === 'reading' || (usb.state === 'new' && !held));

/** The ESP32 plugged into this computer, the same on every page: which board, what runs on it and what to do with it. It is there in every state, so a plugged-in board is never missing. */
export function PluggedBoard({ usb, boards, onChoose, chips, own, note, children, actions, footer }: {
  usb: UsbBoard; boards: UsbBoard[]; onChoose: (port: string) => void;
  /** Chips the firmware of this page runs on. */ chips: string[];
  /** It runs the firmware of this page. */ own: boolean;
  note?: string | null; children?: ReactNode; actions?: ReactNode; footer?: ReactNode;
}): JSX.Element {
  const { t } = useTranslation(); const held = useUsbBoards((s) => s.held);
  const chip = usb.chip ? variantForChip(chips, usb.chip) : null; const unfit = !!usb.chip && !chip;
  const model = usb.chip ? COCKPIT_BOARDS.find((b) => b.chip === variantForChip(COCKPIT_BOARDS.map((x) => x.chip), usb.chip!)) : undefined;
  const mac = usb.mac ?? usb.hello?.mac; const id = useBoardModel(model, mac);
  const reading = isReading(usb, held); const firmware = usb.fw ? [t(`companion:cockpit.board.fw.${usb.fw}`), usb.ver].filter(Boolean).join(' ') : '';
  const says = !portsReady() ? t('companion:cockpit.board.restartApp') : reading ? t('companion:cockpit.board.reading') : held ? t('companion:plugged.held')
    : !usb.fw ? t('companion:plugged.runsOther') : own ? firmware : t('companion:plugged.runs', { firmware });
  const warning = unfit ? t('companion:flashSetup.unsupported', { chip: usb.chip, boards: chips.join(', ') }) : note;
  return (
    <section aria-label={t('companion:plugged.title')} className="rounded-2xl border border-subtle bg-surface px-4 py-3">
      <div className="flex items-center gap-5">
        <div className="flex h-12 w-[92px] shrink-0 items-center justify-center">{id ? <BoardArt id={id} scale={1.45} /> : <Usb className="h-6 w-6 text-content-tertiary" />}</div>
        <div className="w-[216px] shrink-0">
          <div className="truncate text-sm font-semibold text-content">{chip ?? usb.chip ?? 'ESP32'}{id && <span className="ml-1.5 font-normal text-content-secondary">{boardName(id)}</span>}</div>{/* i18n-exempt: chip name */}
          {model && !id && <select aria-label={t('companion:wire.whichBoard')} value="" onChange={(e) => usePickedBoards.getState().pick(e.target.value, mac)} className="my-0.5 w-full rounded border border-amber-500/60 bg-surface-input px-1 py-0.5 text-xs text-content"><option value="" disabled>{t('companion:wire.whichBoard')}</option>{model.boards.map((b) => <option key={b} value={b}>{boardName(b)}</option>)}</select>}
          {boards.length > 1 ? <select aria-label={t('companion:store.serialPort')} value={usb.port} onChange={(e) => onChoose(e.target.value)} className="mt-0.5 w-full rounded border border-subtle bg-surface-input px-1 py-0.5 font-mono text-[11px] text-content-secondary">{boards.map((b) => <option key={b.port}>{b.port}</option>)}</select> : <div className="truncate font-mono text-[11px] text-content-secondary" title={usb.port}>{usb.port}</div>}
        </div>
        <div className="min-w-0 flex-1 border-l border-subtle pl-5">
          <div role="status" className="flex items-center gap-2 text-sm font-semibold text-content">{reading && <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />}{says}</div>
          {!reading && children}
          {warning && <div role="alert" className="text-xs text-amber-600 dark:text-amber-400">{warning}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {usb.state === 'read' && !usb.fw && !held && <BoardLink onClick={() => checkAgain(usb.port)}>{t('companion:plugged.again')}</BoardLink>}
          {actions}
        </div>
      </div>
      {!reading && footer && <div className="mt-3 flex min-h-[28px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-subtle pt-2.5 text-xs">{footer}</div>}
    </section>
  );
}

/** The one next thing to do with the board. */
export function BoardButton({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; /** Spins until it is through. */ onClick: () => unknown }): JSX.Element {
  const [busy, setBusy] = useState(false); const flashing = useFlashGuard((s) => s.running > 0);
  const run = async () => { setBusy(true); try { await onClick(); } finally { setBusy(false); } };
  return <button type="button" disabled={disabled || busy || flashing} onClick={() => void run()} className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}{children}</button>;
}
export function BoardLink({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }): JSX.Element {
  return <button type="button" disabled={disabled} onClick={onClick} className="text-xs text-content-secondary underline decoration-dotted underline-offset-4 hover:text-content disabled:opacity-40">{children}</button>;
}

/** Where the board's numbers come from right now. */
export function BoardStatus({ good, text, retry, retryLabel }: { good: boolean; text: string; retry?: () => void; retryLabel?: string }): JSX.Element {
  return (
    <>
      <span role="status" className={`flex items-center gap-2 ${good ? 'text-content' : 'text-amber-600 dark:text-amber-400'}`}><span className={`h-2 w-2 rounded-full ${good ? 'bg-green-500' : 'bg-amber-500'}`} />{text}</span>
      {retry && <button type="button" onClick={retry} className="flex items-center gap-1.5 rounded-md border border-subtle px-2.5 py-1 font-medium text-content hover:bg-surface-raised"><RotateCw className="h-3 w-3" />{retryLabel}</button>}
    </>
  );
}
