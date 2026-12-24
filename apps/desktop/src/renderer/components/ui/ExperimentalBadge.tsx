import { useTranslation } from 'react-i18next';

/** One look for everything that is new and not yet proven in the field. `tip` replaces the default hover text. */
export function ExperimentalBadge({ tip }: { tip?: string }) {
  const { t } = useTranslation();
  return (
    <span data-tip={tip ?? t('ui:experimentalBadge.tip')}
      className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
      {t('ui:experimentalBadge.label')}
    </span>
  );
}
