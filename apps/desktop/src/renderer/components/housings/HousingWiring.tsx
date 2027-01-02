import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HousingItem } from '../../../shared/instrument-display-types';
import { WiringDrawing } from '../cockpit/WiringDrawing';
import { Chips } from '../cockpit/parts';
import { boardName, boardsOf, cockpitBoardFor, kitsFor, type Shown } from './housing-model';

const COMPACT_NOTES = ['noHeaders', 'wire', 'flat', 'kapton', 'usb'] as const;
const NORMAL_NOTES = ['dupont', 'bay', 'usb'] as const;

/** Every wire from the board to each screen, per board, with the build notes for this housing. */
export function HousingWiring({ item, pictures, mine, board: picked }: { item: HousingItem; pictures: Shown[]; mine: Set<string>; /** Set when the page already lets the user pick the board. */ board?: string }): JSX.Element {
  const { t } = useTranslation();
  const [own, setBoardId] = useState(item.boards.find((b) => mine.has(b)) ?? item.boards[0]!);
  const boardId = picked && item.boards.includes(picked) ? picked : own;
  const kits = kitsFor(item, pictures); const used = boardsOf(item, pictures);
  const board = cockpitBoardFor(boardId);
  const notes = item.build === 'compact' ? COMPACT_NOTES : NORMAL_NOTES;
  const letter = (i: number) => String.fromCharCode(65 + i);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="text-sm font-semibold text-content">{t('housings:wiring.title')}</h4>
        {!picked && item.boards.length > 1 && <div className="w-80"><Chips label={t('housings:wiring.board')} value={boardId} onPick={setBoardId} items={item.boards.map((id) => ({ id, label: boardName(id) }))} /></div>}
        {kits.length > 1 && <span className="text-xs text-content-secondary">{t('housings:wiring.boards', { count: kits.length, per: Math.max(...kits.map((k) => k.screens.length)) })}</span>}
      </div>
      <div className={`grid gap-3 ${kits.length > 1 ? 'xl:grid-cols-2' : ''}`}>
        {kits.map((kit, i) => (
          <div key={i} className="space-y-1.5">
            {kits.length > 1 && <div className="text-xs font-semibold text-content">{t('housings:wiring.boardN', { letter: letter(used[i]!), count: kit.screens.length })}</div>}
            <WiringDrawing kit={kit} board={board} boardId={boardId} />
          </div>
        ))}
      </div>
      {item.kind === 'cockpit' && (
        <div className="rounded-xl border border-subtle bg-surface p-3 text-xs text-content-secondary">
          <div className="mb-1 font-semibold text-content">{t('housings:wiring.fcTitle')}</div>
          <p>{t(kits.length > 1 ? 'housings:wiring.fcTwo' : 'housings:wiring.fcOne', { rx: board.pins.rx, tx: board.pins.tx })}</p>
        </div>
      )}
      <div className="rounded-xl border border-subtle bg-surface p-3">
        <div className="mb-1.5 text-xs font-semibold text-content">{t(item.build === 'compact' ? 'housings:wiring.compactTitle' : 'housings:wiring.normalTitle')}</div>
        <ol className="list-decimal space-y-1 pl-4 text-xs text-content-secondary">
          {notes.map((n) => <li key={n}>{t(`housings:wiring.note.${n}`)}</li>)}
        </ol>
      </div>
    </div>
  );
}
