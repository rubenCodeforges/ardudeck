import { useTranslation } from 'react-i18next';
import { Loader2, Plane, Square } from 'lucide-react';
import { TRAINER_LINK_ENABLED } from '../../../shared/trainer-types';
import { useTrainerLinkStore } from '../../stores/trainer-link-store';
import { ui } from '../ui/ui-hooks';
import { TrainerLinkHelp } from './TrainerLinkHelp';

const DOT = {
  waiting: 'bg-amber-400',
  starting: 'bg-amber-400',
  flying: 'bg-emerald-400',
  paused: 'bg-blue-400',
  lost: 'bg-red-400',
} as const;

/** Flies ArduDeck's ArduPilot SITL in the browser Trainer, and shows how that flight is doing. */
export function TrainerLinkAction({ onPicture = false }: { onPicture?: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  const { phase, link, busy, error, fly, stop } = useTrainerLinkStore();
  if (!TRAINER_LINK_ENABLED) return null;

  // On the picture the text sits on a dark scrim in both themes.
  const main = onPicture ? { color: '#fff' } : undefined;
  const soft = onPicture ? { color: '#a9b6c2' } : undefined;

  if (phase !== 'off') {
    return (
      <>
        <div className={`mt-3 flex items-center gap-3 rounded-lg border px-3 py-2.5 ${onPicture ? 'border-white/20 bg-black/40' : 'border-subtle bg-surface-raised'}`}>
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[phase]}`} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-content" style={main}>{t(`trainer:link.${phase}`)}</p>
            <p className="text-xs text-content-secondary" style={soft}>{t(`trainer:link.${phase}Hint`)}</p>
          </div>
          <button
            onClick={() => void stop()}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${onPicture ? 'border-white/25 hover:bg-white/10' : 'border-subtle text-content hover:border-red-500/50'}`}
            style={main}
          >
            <Square className="h-3.5 w-3.5" />
            {t('trainer:link.stop')}
          </button>
        </div>
        <TrainerLinkHelp link={link} onPicture={onPicture} />
      </>
    );
  }

  return (
    <div className="mt-3">
      <button
        {...ui('button', { variant: 'secondary' })}
        onClick={() => void fly()}
        disabled={busy !== null}
        data-tip={t('trainer:link.flyTip')}
        className={
          onPicture
            ? 'inline-flex items-center gap-2.5 rounded-lg border border-white/30 bg-black/30 px-6 py-3 text-base font-semibold transition-colors hover:bg-white/10 disabled:opacity-60'
            : 'flex w-full items-center justify-center gap-2 rounded-lg border border-teal-500/30 bg-teal-500/10 py-2 text-sm font-medium text-teal-300 transition-colors hover:bg-teal-500/20 disabled:opacity-50'
        }
        style={main}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plane className="h-4 w-4" />}
        {t(busy ? `trainer:link.${busy}` : 'trainer:link.fly')}
      </button>
      {error && <p className="mt-2 text-sm" style={{ color: onPicture ? '#fca5a5' : undefined }}><span className={onPicture ? '' : 'text-red-400'}>{error}</span></p>}
    </div>
  );
}
