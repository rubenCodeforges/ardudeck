import { useTranslation } from 'react-i18next';
import { BoardArt } from '../instrument-displays/BoardArt';
import { ESP32_BOARDS } from './esp32-boards';

/** The display wizard's board cards, smaller on a template's page. `detected` is the chip read over USB; boards with another one are dimmed. */
export function BoardGrid({ chips, only, value, onPick, detected, small = false }: { chips: string[]; /** Board ids the firmware has pins for, when not every board of a chip will do. */ only?: string[]; value: string; onPick: (id: string, chip: string) => void; detected?: string | null; small?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const boards = ESP32_BOARDS.filter((b) => chips.includes(b.chip) && (!only || only.includes(b.id))).sort((a, b) => Number(b.chip === detected) - Number(a.chip === detected));
  return (
    <div role="radiogroup" aria-label={t('companion:wire.whichBoard')} className={`grid gap-3 ${!small ? 'grid-cols-3' : boards.length > 4 ? 'grid-cols-5' : 'grid-cols-4'}`}>
      {boards.map((b) => {
        const fits = !detected || detected === b.chip;
        const active = b.id === value;
        return (
          <button key={b.id} type="button" role="radio" aria-checked={active} onClick={() => onPick(b.id, b.chip)}
            className={`flex flex-col rounded-xl border p-3 text-left transition-colors ${active ? 'border-blue-500 bg-blue-600/10' : 'border-subtle bg-surface hover:bg-surface-raised'} ${fits ? '' : 'opacity-50'}`}>
            <div className="flex justify-end text-[9px] font-semibold uppercase tracking-wider"><span className={detected && fits ? 'text-green-500' : 'text-content-tertiary'}>{b.chip}</span></div>
            <div className={`flex items-center justify-center ${small ? 'my-2 h-[44px]' : 'my-3 h-[64px]'}`}><BoardArt id={b.id} scale={small ? 1.45 : 2} /></div>
            <div className={`font-semibold text-content ${small ? 'text-xs' : 'text-sm'}`}>{b.name}</div>
          </button>
        );
      })}
    </div>
  );
}
