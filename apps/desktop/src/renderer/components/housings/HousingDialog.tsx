import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, X } from 'lucide-react';
import type { HousingCatalog, HousingItem } from '../../../shared/instrument-display-types';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { Detail, useItemTitle } from './HousingsTab';
import { ranked, type Mine } from './housing-model';

/** What the page the user is on is about: one round display on this board showing this page, or the cockpit. */
export type HousingFor = { kind: 'housing'; board?: string; page?: string | null } | { kind: 'cockpit' };

export function useHousingFor(what: HousingFor): Mine {
  const kit = useCockpitStore((s) => s.kit); const first = useInstrumentDisplayStore((s) => s.displays[0]?.config.pages[0] ?? null);
  const board = what.kind === 'housing' ? what.board : undefined; const page = what.kind === 'housing' ? what.page ?? first : null;
  return useMemo(() => what.kind === 'cockpit'
    ? { modules: new Set(kit.screens.map((s) => s.type)), boards: new Set<string>(), cockpit: kit, displayPage: null }
    : { modules: new Set(['gc9a01-128']), boards: new Set(board ? [board] : []), cockpit: null, displayPage: page }, [what.kind, kit, board, page]);
}

/** The options that fit best, the best one first. */
export function bestOptions(catalog: HousingCatalog, mine: Mine, kind: HousingItem['kind']): HousingItem[] {
  const list = ranked(catalog.items.filter((i) => i.kind === kind), mine);
  return list.filter((i) => i.family === list[0]?.family);
}

/** The housing for what the user is setting up, opened over that page. */
export function HousingDialog({ what, catalog, browse, onClose }: { what: HousingFor; catalog: HousingCatalog; /** The page with all of them can be opened from here. */ browse: boolean; onClose: () => void }): JSX.Element | null {
  const { t } = useTranslation(); const title = useItemTitle(); const mine = useHousingFor(what);
  const options = useMemo(() => bestOptions(catalog, mine, what.kind), [catalog]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  if (!options[0]) return null;
  const name = title(options[0]);
  return createPortal(
    <div className="fixed inset-0 z-[3200] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('housings:row.open')} className="mx-4 flex max-h-[92vh] w-full max-w-[1120px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl">
        <div className="flex items-center gap-5 border-b border-subtle px-6 py-4">
          <h2 className="flex-1 text-sm font-semibold text-content">{t('housings:row.open')}</h2>
          {browse && <button type="button" onClick={() => { onClose(); useNavigationStore.getState().setView('companion', 'housings'); }} className="flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">{t('housings:row.all')}<ArrowRight className="h-3.5 w-3.5" /></button>}
          <button type="button" onClick={onClose} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5"><Detail options={options} first={options[0]} catalog={catalog} mine={mine} title={name} onDone={onClose} /></div>
      </div>
    </div>, document.body);
}
