import { useTranslation } from 'react-i18next';
import { AlertTriangle, Box, ExternalLink } from 'lucide-react';
import type { HousingHardware } from '../../../shared/instrument-display-types';
import { hardwareText } from './HousingPrint';
import type { Step } from './mount-steps';

const FORUM_URL = 'https://forum.ardudeck.com';

/** The fit guide beside the model; the chosen step is the one the model shows. */
export function MountGuide({ steps, hardware, picked, onPick }: { steps: Step[]; hardware: HousingHardware[]; picked: string | null; onPick: (id: string | null) => void }): JSX.Element {
  const { t } = useTranslation();
  const row = (on: boolean) => `w-full rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${on ? 'border-orange-500/50 bg-orange-500/10' : 'border-subtle bg-surface hover:bg-surface-raised'}`;
  return (
    <div className="space-y-1.5 p-3">
      <h4 className="pb-1 text-sm font-semibold text-content">{t('housings:mount.guide.title')}</h4>
      <button type="button" aria-pressed={picked === null} onClick={() => onPick(null)} className={`${row(picked === null)} flex items-center gap-2 font-medium text-content`}>
        <Box className="h-3.5 w-3.5 shrink-0" />{t('housings:mount.guide.whole')}
      </button>
      <ol className="space-y-1.5">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button type="button" aria-pressed={picked === s.id} onClick={() => onPick(s.id)} className={row(picked === s.id)}>
              <span className="block font-semibold text-content">{i + 1}. {t(`housings:mount.step.${s.id}.title`)}</span>
              {picked === s.id && <span className="mt-1 block text-content-secondary">{t(`housings:mount.step.${s.id}.text`)}</span>}
              {i === 0 && (
                <span className="mt-1.5 block text-[11px] text-content-secondary">
                  <span className="block font-medium text-content">{t('housings:mount.guide.need')}</span>
                  {hardware.map((h, n) => <span key={n} className="block py-px pl-3 -indent-3">• {h.qty}× {hardwareText(t, h)}</span>)}
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>
      {picked !== null && <p className="text-[11px] text-content-tertiary">{t('housings:mount.guide.colours')}</p>}
      <div className="rounded-lg border border-subtle bg-surface p-2.5">
        <div className="mb-1.5 text-xs font-semibold text-content">{t('housings:mount.noFit.title')}</div>
        <dl className="space-y-1.5 text-[11px]">
          {(['tight', 'loose', 'holes', 'way', 'still'] as const).map((k) => (
            <div key={k}>
              <dt className="font-medium text-content">{t(`housings:mount.noFit.${k}.when`)}</dt>
              <dd className="text-content-secondary">{t(`housings:mount.noFit.${k}.do`)}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={() => { void window.electronAPI?.openExternal?.(FORUM_URL); }} className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400">
          <ExternalLink className="h-3 w-3" />{t('housings:mount.noFit.forum')}
        </button>
      </div>
      <div className="rounded-lg border border-subtle bg-surface p-2.5">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-content"><AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />{t('housings:mount.check.title')}</div>
        <ul className="list-disc space-y-1 pl-4 text-[11px] text-content-secondary">
          {(['range', 'carry', 'rotate'] as const).map((k) => <li key={k}>{t(`housings:mount.check.${k}`)}</li>)}
        </ul>
      </div>
    </div>
  );
}
