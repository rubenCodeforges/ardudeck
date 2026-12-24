import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, ExternalLink, Gamepad2, Monitor, Route } from 'lucide-react';
import { TRAINER_BRAND, WEB_TRAINER_URL } from '../../../shared/trainer-types';
import { t as i18nT } from '../../../shared/i18n/index.js';
import cityImage from '../../assets/trainer/web-trainer.webp';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { useTrainerAvailable, useTrainerStore } from '../../stores/trainer-store';
import { ui } from '../ui/ui-hooks';
import { HeroFilm } from './HeroFilm';
import { TrainerLinkAction } from './TrainerLinkAction';
import { TrainerView } from './TrainerView';

const CARDS = [
  { id: 'radio', icon: Gamepad2, tint: 'bg-emerald-500/15 text-emerald-400' },
  { id: 'fly', icon: Route, tint: 'bg-blue-500/15 text-blue-400' },
  { id: 'need', icon: Monitor, tint: 'bg-violet-500/15 text-violet-400' },
] as const;

function openWebTrainer(): void {
  // The same radio is about to fly the Trainer, so it must stop flying the vehicle first.
  const tx = usePseudoTxStore.getState();
  if (tx.vehicleControl) tx.disableVehicleControl(i18nT('input:release.trainer'));
  void window.electronAPI.openExternal(WEB_TRAINER_URL);
}

/** The Trainer runs in the browser. The installed one stays reachable from here until it is removed. */
export function TrainerPage(): JSX.Element {
  const { t } = useTranslation();
  const oldInstalled = useTrainerAvailable();
  const refresh = useTrainerStore((s) => s.refresh);
  const showOld = useTrainerStore((s) => s.showOld);
  const setShowOld = useTrainerStore((s) => s.setShowOld);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (showOld && oldInstalled) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5">
          <button
            onClick={() => setShowOld(false)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-content-secondary transition-colors hover:bg-surface-raised hover:text-content"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('trainer:trainerPage.back')}
          </button>
          <p className="min-w-0 flex-1 text-sm text-content">{t('trainer:trainerPage.oldNotice')}</p>
          <button
            onClick={openWebTrainer}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-subtle bg-surface-raised px-3 py-1.5 text-sm font-medium text-content transition-colors hover:border-blue-500/50"
          >
            {t('trainer:trainerPage.open')}
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <TrainerView />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-4">
      {/* Always dark: the text sits on the picture, so it does not follow the theme. */}
      <section className="relative flex min-h-[22rem] flex-1 items-end overflow-hidden rounded-xl bg-[#0a0f14]">
        <img src={cityImage} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <HeroFilm />
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(90deg, rgba(8,12,17,.92) 0%, rgba(8,12,17,.72) 34%, rgba(8,12,17,0) 68%)' }}
        />
        <div className="relative max-w-xl p-8 lg:p-10">
          <h1 className="text-4xl font-bold tracking-tight" style={{ color: '#fff' }}>
            {TRAINER_BRAND[0]} <span style={{ color: '#2dd4bf' }}>{TRAINER_BRAND[1]}</span>
          </h1>
          <p className="mt-3 text-lg leading-relaxed" style={{ color: '#dbe4ec' }}>
            {t('trainer:trainerPage.tagline')}
          </p>
          <button
            {...ui('button', { variant: 'primary' })}
            onClick={openWebTrainer}
            className="mt-6 inline-flex items-center gap-2.5 rounded-lg px-6 py-3 text-base font-semibold transition-[filter] hover:brightness-110"
            style={{ background: '#2dd4bf', color: '#06231f' }}
          >
            {t('trainer:trainerPage.open')}
            <ExternalLink className="h-4 w-4" />
          </button>
          <p className="mt-3 text-sm" style={{ color: '#a9b6c2' }}>
            {t('trainer:trainerPage.opensInBrowser')}
          </p>
          <TrainerLinkAction onPicture />
        </div>
      </section>

      <div className="grid shrink-0 gap-4 md:grid-cols-3">
        {CARDS.map(({ id, icon: Icon, tint }) => (
          <div key={id} className="card">
            <div className="flex items-start gap-3 p-4">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tint}`}>
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-content">{t(`trainer:trainerPage.${id}Title`)}</h2>
                <p className="mt-1 text-sm leading-relaxed text-content-secondary">{t(`trainer:trainerPage.${id}Text`)}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {oldInstalled && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-content">{t('trainer:trainerPage.oldTitle')}</p>
            <p className="mt-0.5 text-sm text-content-secondary">{t('trainer:trainerPage.oldText')}</p>
          </div>
          <button
            onClick={() => setShowOld(true)}
            className="shrink-0 rounded-lg border border-subtle bg-surface-raised px-3 py-1.5 text-sm font-medium text-content transition-colors hover:border-amber-500/50"
          >
            {t('trainer:trainerPage.oldOpen')}
          </button>
        </div>
      )}
    </div>
  );
}
