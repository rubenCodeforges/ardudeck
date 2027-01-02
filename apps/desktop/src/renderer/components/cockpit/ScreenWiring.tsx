import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUsbBoards } from '../../stores/usb-board-store';
import { ESP32_BOARDS, usePickedBoards } from '../companion/esp32-boards';
import { COCKPIT_BOARDS, outputsOf, sharesWithoutCs, extraPins, hasExtra, type Cockpit, type ExtraId } from './cockpit-model';
import { moduleOf } from './display-modules';
import { Chips, Heading } from './parts';
import { WiringDrawing } from './WiringDrawing';

const BOARDS = COCKPIT_BOARDS.flatMap((b) => b.boards);

/** The wires for these screens, before any board is plugged in. */
export function ScreenWiring({ kit, value, onBoard, only, onExtras }: { kit: Cockpit; /** The board, when the caller keeps it. */ value?: string; onBoard?: (id: string) => void; /** The chip that is plugged in. */ only?: string; /** Lets the user pick what gets more wires. */ onExtras?: (extras: ExtraId[]) => void }): JSX.Element {
  const { t } = useTranslation();
  const picked = usePickedBoards((s) => s.picked);
  const plugged = useUsbBoards((s) => s.boards.find((b) => b.chip && COCKPIT_BOARDS.some((c) => c.chip === b.chip))?.chip);
  const [mine, setMine] = useState<string | null>(null); const own = value ?? mine; const setOwn = onBoard ?? setMine; const fits = BOARDS.filter((id) => !only || COCKPIT_BOARDS.some((b) => b.chip === only && b.boards.includes(id)));
  const chip = COCKPIT_BOARDS.find((b) => b.chip === plugged) ?? COCKPIT_BOARDS.find((b) => picked[b.chip] && b.boards.includes(picked[b.chip]!)) ?? COCKPIT_BOARDS[0]!;
  const remembered = picked[chip.chip];
  const boardId = own ?? (remembered && chip.boards.includes(remembered) ? remembered : chip.boards[0]!);
  const board = COCKPIT_BOARDS.find((b) => b.boards.includes(boardId))!;
  const tooMany = outputsOf(kit) > board.outputs;
  const noCs = sharesWithoutCs(kit, !board.pins.hud.own);
  const resistive = kit.screens[0] && moduleOf(kit.screens[0].type).resistive; const { on } = extraPins(kit, board);
  const names: Record<ExtraId, string> = { touch: t('displays:extra.touch', 'Touch') };
  const extras = (['touch'] as const).filter((id) => hasExtra(kit, id)).map((id) => ({ id, full: extraPins(kit, board, [...on.filter((x) => x !== id), id]).full.includes(id) }));
  const why = (id: ExtraId) => { const fit = COCKPIT_BOARDS.filter((b) => outputsOf(kit) <= b.outputs && !extraPins(kit, b, [...on, id]).full.length).map((b) => b.chip); return t('displays:extra.full', 'No pins left on the {{chip}} for: {{name}}.', { chip: board.chip, name: names[id] }) + (fit.length ? ` ${t('displays:extra.fits', 'It fits on: {{chips}}.', { chips: fit.join(', ') })}` : ''); };
  return (
    <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Heading>{t('housings:wiring.title')}</Heading>
        <Chips label={t('housings:wiring.board')} value={boardId} onPick={setOwn} items={fits.map((id) => ({ id, label: ESP32_BOARDS.find((b) => b.id === id)?.name ?? id }))} />
      </div>
      {onExtras && !tooMany && !noCs && (extras.length > 0 || resistive) && (
        <div className="space-y-1.5">
          {extras.length > 0 && <div className="flex flex-wrap items-center gap-4">
            {extras.map(({ id, full }) => <label key={id} className={`flex items-center gap-2 text-sm ${full ? 'text-content-tertiary' : 'cursor-pointer text-content'}`}><input type="checkbox" checked={on.includes(id)} disabled={full} onChange={(e) => onExtras([...(kit.extras ?? []).filter((x) => x !== id), ...(e.target.checked ? [id] : [])])} className="h-4 w-4 accent-blue-600" />{names[id]}</label>)}
          </div>}
          {extras.map(({ id, full }) => full && <p key={id} role="status" className="text-xs text-amber-600 dark:text-amber-400">{why(id)}</p>)}
          {resistive && <p className="text-xs text-content-secondary">{t('displays:extra.resistive', 'The firmware cannot read this display\'s touch sensor yet.')}</p>}
        </div>
      )}
      {tooMany ? <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{t('companion:cockpit.setup.tooMany', { chip: board.chip })}</p>
        : noCs ? <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{t('companion:cockpit.displays.noCsShared')}</p>
          : <WiringDrawing kit={kit} board={board} boardId={boardId} />}
    </section>
  );
}
