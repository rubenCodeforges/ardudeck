import { useTranslation } from 'react-i18next';
import { Download, Smartphone } from 'lucide-react';
import { ui } from '../ui/ui-hooks';

const APK_DOWNLOAD_URL = 'https://ardudeck.com/download#android-card';

/** Android radios and handhelds run ArduDeck Mobile instead of the EdgeTX widget. */
export function AndroidRadioPanel() {
  const { t } = useTranslation();
  const steps = ['step1', 'step2', 'step3'] as const;

  return (
    <div className="mx-auto max-w-[720px] p-6">
      <section className="space-y-5 rounded-xl border border-subtle bg-surface-input p-6">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10">
            <Smartphone className="h-5 w-5 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-content">{t('radio-hud:android.title')}</h2>
            <p className="text-sm text-content-secondary">{t('radio-hud:android.subtitle')}</p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-content-secondary">{t('radio-hud:android.intro')}</p>

        <ol className="space-y-2.5">
          {steps.map((step, i) => (
            <li key={step} className="flex gap-3 rounded-lg border border-subtle bg-surface-raised px-3.5 py-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-semibold text-emerald-400">
                {i + 1}
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-medium text-content">{t(`radio-hud:android.${step}Title`)}</div>
                <div className="text-xs leading-relaxed text-content-secondary">{t(`radio-hud:android.${step}Body`)}</div>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
          <button
            {...ui('button', { variant: 'primary' })}
            type="button"
            onClick={() => { void window.electronAPI?.openExternal?.(APK_DOWNLOAD_URL); }}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
          >
            <Download className="h-4 w-4" />
            {t('radio-hud:android.download')}
          </button>
          <span className="min-w-0 flex-1 text-xs text-content-tertiary">{t('radio-hud:android.abiHint')}</span>
        </div>
      </section>
    </div>
  );
}
