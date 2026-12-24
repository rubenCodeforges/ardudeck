import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Box } from 'lucide-react';
import type { HousingCatalog } from '../../../shared/instrument-display-types';
import { HousingDialog, bestOptions, useHousingFor, type HousingFor } from '../housings/HousingDialog';
import { useHousingPicture } from '../housings/housing-picture';
import { picturesFor } from '../housings/housing-model';
import { housingCatalog } from './display-api';

/** The printed housing for what is set up on this page, with its picture; it opens right here. */
export function CaseRow({ what, browse = true }: { what: HousingFor; /** Off inside another dialog. */ browse?: boolean }): JSX.Element | null {
  const { t } = useTranslation(); const mine = useHousingFor(what);
  const [catalog, setCatalog] = useState<HousingCatalog | null>(null); const [open, setOpen] = useState(false);
  useEffect(() => { void housingCatalog().then(setCatalog); }, []);
  const item = useMemo(() => (catalog ? bestOptions(catalog, mine, what.kind)[0] : undefined), [catalog, mine, what.kind]);
  const pictures = useMemo(() => (item ? picturesFor(item, mine) : []), [item, mine]);
  const { frame, picture } = useHousingPicture(item, pictures);
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-subtle bg-surface px-4 py-3">
      <div ref={frame} className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-raised">{picture ? <img src={picture} alt="" className="h-full w-full object-cover object-[50%_33%]" /> : <Box className="h-5 w-5 text-content-tertiary" />}</div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-content">{t(`housings:row.${what.kind === 'cockpit' ? 'cockpitTitle' : 'title'}`)}</div>
        <div className="text-[11px] text-content-secondary">{t(`housings:row.${what.kind === 'cockpit' ? 'cockpitText' : 'text'}`)}</div>
      </div>
      <button type="button" disabled={!item} onClick={() => setOpen(true)} className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline disabled:opacity-40 dark:text-blue-400">
        {t('housings:row.open')}
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
      {open && catalog && <HousingDialog what={what} catalog={catalog} browse={browse} onClose={() => setOpen(false)} />}
    </div>
  );
}
