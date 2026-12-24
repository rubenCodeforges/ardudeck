import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play } from 'lucide-react';
import film from '../../assets/trainer/web-trainer.mp4';
import { useTrainerLinkStore } from '../../stores/trainer-link-store';

const CALM = '(prefers-reduced-motion: reduce)';

/**
 * A flight through the city behind the Trainer's title. It fades in over the still picture, and
 * rests while the window is hidden or a flight in the browser needs the graphics chip.
 */
export function HeroFilm(): JSX.Element {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [stopped, setStopped] = useState(() => window.matchMedia(CALM).matches);
  const [shown, setShown] = useState(false);
  const flying = useTrainerLinkStore((s) => s.phase !== 'off');

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const sync = (): void => {
      if (stopped || flying || document.hidden) el.pause();
      else void el.play().catch(() => {});
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [stopped, flying]);

  return (
    <>
      <video
        ref={video}
        src={film}
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
        tabIndex={-1}
        onPlaying={() => setShown(true)}
        className={`absolute inset-0 h-full w-full object-cover object-[92%_60%] transition-opacity duration-700 ${shown ? 'opacity-100' : 'opacity-0'}`}
      />
      <button
        onClick={() => setStopped((v) => !v)}
        data-tip={t(stopped ? 'trainer:trainerPage.filmPlay' : 'trainer:trainerPage.filmPause')}
        aria-label={t(stopped ? 'trainer:trainerPage.filmPlay' : 'trainer:trainerPage.filmPause')}
        className="absolute bottom-4 right-4 z-10 grid h-9 w-9 place-items-center rounded-full border border-white/25 bg-black/50 transition-colors hover:bg-black/75"
        style={{ color: '#fff' }}
      >
        {stopped ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
      </button>
    </>
  );
}
