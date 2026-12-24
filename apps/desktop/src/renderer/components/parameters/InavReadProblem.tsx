import { useTranslation } from 'react-i18next';

export function InavReadProblem({ problem, onRetry }: { problem: 'unanswered' | 'outdated' | null; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!problem) return <p className="text-sm text-content-secondary">{t('parameters:inavSetup.reading')}</p>;
  return (
    <div className="space-y-2 text-sm text-content-secondary">
      <p>{t(problem === 'outdated' ? 'parameters:inavSetup.restartNeeded' : 'parameters:inavSetup.readFailed')}</p>
      {problem === 'unanswered' && (
        <button className="rounded-lg border border-subtle bg-surface-raised px-3 py-1.5 text-xs font-medium text-content" onClick={onRetry}>
          {t('common:tryAgain')}
        </button>
      )}
    </div>
  );
}
