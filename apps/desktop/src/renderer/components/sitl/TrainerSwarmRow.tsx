import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plane, Square } from 'lucide-react';
import { useSwarmSitlStore } from '../../stores/swarm-sitl-store';
import { useTrainerSwarmStore } from '../../stores/trainer-swarm-store';
import { TrainerLinkHelp } from '../trainer/TrainerLinkHelp';
import { ui } from '../ui/ui-hooks';

const DOT = {
  off: 'bg-purple-400',
  waiting: 'bg-amber-400',
  shown: 'bg-emerald-400',
  lost: 'bg-red-400',
} as const;

/** Opens the running swarm in the browser Trainer, where the pilot flies among its drones. */
export function TrainerSwarmRow(): JSX.Element | null {
  const { t } = useTranslation();
  const { phase, link, error, opening, open, close, watch } = useTrainerSwarmStore();
  const running = useSwarmSitlStore((s) => s.isRunning);
  const ready = useSwarmSitlStore((s) => s.instances.some((i) => i.state === 'ready'));
  useEffect(() => watch(), [watch]);
  if (!running && phase === 'off' && !error) return null;

  return (
    <div className="rounded-lg border border-subtle bg-surface px-3 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[phase]}`} />
        <div className="min-w-[12rem] flex-1">
          <p className="text-sm text-content">{t(`trainer:swarm.${phase}`)}</p>
          <p className="text-xs text-content-secondary">{t(phase === 'shown' && !running ? 'trainer:swarm.shownEmptyHint' : `trainer:swarm.${phase}Hint`)}</p>
        </div>
        {phase === 'off' ? (
          <button
            {...ui('button', { variant: 'secondary' })}
            onClick={() => void open()}
            disabled={opening || !ready}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-purple-500/40 bg-purple-500/10 px-4 py-2 text-sm font-medium text-purple-600 dark:text-purple-300 transition-colors hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plane className="h-4 w-4" />}
            {t(opening ? 'trainer:link.open' : 'trainer:swarm.open')}
          </button>
        ) : (
          <button
            {...ui('button', { variant: 'secondary' })}
            onClick={() => void close()}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-subtle px-4 py-2 text-sm font-medium text-content transition-colors hover:border-red-500/50"
          >
            <Square className="h-3.5 w-3.5" />
            {t('trainer:swarm.close')}
          </button>
        )}
      </div>
      <TrainerLinkHelp link={link} />
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
    </div>
  );
}
