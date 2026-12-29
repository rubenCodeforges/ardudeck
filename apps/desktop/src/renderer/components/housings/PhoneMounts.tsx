import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import type { HousingCatalog, HousingItem } from '../../../shared/instrument-display-types';
import { housingCatalog } from '../instrument-displays/display-api';
import { Housing3D } from './Housing3D';
import { MountGuide } from './MountGuide';
import { MountPrint } from './MountPrint';
import { stepsOf } from './mount-steps';

const NO_PICTURES: never[] = [];

/** The printable phone mounts: radio and print files on the left, the model with its fit guide beside it. */
export function PhoneMounts(): JSX.Element {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<HousingCatalog | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { void housingCatalog().then(setCatalog); }, []);
  const mounts = catalog?.items.filter((i) => i.kind === 'mount') ?? [];
  const item: HousingItem | undefined = mounts.find((i) => i.id === open) ?? mounts[0];
  const steps = useMemo(() => (item?.fixing ? stepsOf(item.fixing) : []), [item?.fixing]);

  if (catalog === undefined) return <div className="p-6 text-xs text-content-secondary">{t('housings:view.loading')}</div>;
  if (!catalog || !item) return <div className="p-6 text-xs text-content-secondary">{t('housings:gallery.missing')}</div>;
  const warnings = [
    ...(item.fixing === 'nano' ? ['metalShoe', 'bayTaken'] : []),
    ...(item.fixing === 'jr' ? ['bayTaken', 'handleDown'] : []),
    ...(item.id === 'mounts/boxer' ? ['boxerAntenna'] : []),
  ];

  return (
    <div className="flex h-full min-h-0 bg-surface-base">
      <aside className="w-[264px] shrink-0 space-y-3 overflow-y-auto border-r border-subtle bg-surface-input p-3">
        <div>
          <h4 className="mb-1.5 text-sm font-semibold text-content">{t('housings:mount.radios')}</h4>
          <ul className="space-y-0.5">
            {mounts.map((m) => (
              <li key={m.id}>
                <button type="button" aria-pressed={m.id === item.id} onClick={() => { setOpen(m.id); setPicked(null); }}
                  className={`w-full rounded-lg border px-2.5 py-1.5 text-left text-xs ${m.id === item.id ? 'border-blue-500/40 bg-blue-600/15 font-medium text-blue-600 dark:text-blue-400' : 'border-transparent text-content-secondary hover:bg-surface-raised hover:text-content'}`}>
                  {m.radio}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-content-secondary">{t(`housings:mount.fixing.${item.fixing}`)} {t('housings:mount.fits', { limit: item.phoneLimitG })}</p>
        </div>
        <MountPrint key={item.id} item={item} catalog={catalog} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {warnings.length > 0 && (
          <ul className="shrink-0 space-y-1 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-content">
            {warnings.map((w) => <li key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />{t(`housings:mount.warning.${w}`)}</li>)}
          </ul>
        )}
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 p-3"><Housing3D item={item} pictures={NO_PICTURES} stage={steps.find((s) => s.id === picked)?.stage} /></div>
          <div className="w-[248px] shrink-0 overflow-y-auto border-l border-subtle">
            <MountGuide steps={steps} hardware={item.hardware} picked={picked} onPick={setPicked} />
          </div>
        </div>
      </div>
    </div>
  );
}
