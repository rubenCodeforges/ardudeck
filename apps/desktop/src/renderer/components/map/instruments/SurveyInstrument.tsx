import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { GAUGE_COLORS } from './RoundGauge';
import { InstrumentStrip } from './InstrumentStrip';
import { useSurveyProgressEntries } from '../../survey/use-survey-progress';
import { summarizeCells } from '../../survey/survey-progress';
import { useCameraFeedbackStore, type CameraPhotoKind } from '../../../stores/camera-feedback-store';
import { useSettingsStore } from '../../../stores/settings-store';
import { formatDistanceFromMeters } from '../../../../shared/user-units.js';

type Kind = CameraPhotoKind | 'missed';

const KIND_ORDER: Kind[] = ['confirmed', 'triggered', 'bad', 'missed'];
const KIND_DOT: Record<Kind, { fill: string; border?: string }> = {
  confirmed: { fill: '#22c55e' },
  triggered: { fill: '#f59e0b' },
  bad: { fill: '#ef4444' },
  missed: { fill: 'transparent', border: '2px dashed #f87171' },
};

function etaText(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  return `${Math.round(seconds / 60)} min`;
}

/** The full card: every survey group, the photo counts and the warning spelled out. */
export function SurveyDetailedInstrument(): JSX.Element {
  const { t } = useTranslation();
  const entries = useSurveyProgressEntries();
  const photos = useCameraFeedbackStore((s) => s.photos);
  const missed = useCameraFeedbackStore((s) => s.missed);
  const pending = useCameraFeedbackStore((s) => s.pendingMissed);
  const stopped = useCameraFeedbackStore((s) => s.stopped);
  const hidden = useCameraFeedbackStore((s) => s.hidden);
  const toggleKind = useCameraFeedbackStore((s) => s.toggleKind);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { confirmed: 0, triggered: 0, bad: 0, missed: missed.length + pending.length };
    for (const p of photos) c[p.kind]++;
    return c;
  }, [photos, missed, pending]);
  const anyPhotos = KIND_ORDER.some((k) => counts[k] > 0);

  return (
    <InstrumentStrip label={t('map:instrument.survey')} tall>
      <div className="flex flex-col gap-1.5 text-[11px] leading-tight" style={{ color: GAUGE_COLORS.text }}>
        {entries.length === 0 && !anyPhotos && (
          <span style={{ color: GAUGE_COLORS.tickMinor }}>{t('map:instrument.surveyIdle')}</span>
        )}

        {entries.map((e) => {
          const pct = Math.round(e.progress.completedFraction * 100);
          const cells = summarizeCells(e.cellStates);
          return (
            <div key={e.groupId} className="flex flex-col gap-1" data-tip={t('map:instrument.surveyRemaining', { distance: formatDistanceFromMeters(e.progress.remainingMeters, distanceUnit) })}>
              <div className="flex items-center gap-1.5 min-w-0">
                <span aria-hidden="true" className="w-2 h-2 rounded-full shrink-0" style={{ background: e.color }} />
                <span className="truncate font-sans">{e.name}</span>
                <span className="ml-auto whitespace-nowrap tabular-nums" style={{ color: GAUGE_COLORS.textDim }}>
                  {pct}%
                  {cells ? ` · ${t('map:instrument.surveyCell', { n: cells.activeNumber, total: cells.total })}` : ''}
                  {e.progress.finished
                    ? ` · ${t('map:instrument.surveyDone')}`
                    : e.progress.etaSeconds !== null ? ` · ${etaText(e.progress.etaSeconds)}` : ''}
                </span>
              </div>
              <div className="h-[3px] rounded-full overflow-hidden" style={{ background: GAUGE_COLORS.bezel }}>
                <div className="h-full transition-[width] duration-500" style={{ width: `${pct}%`, background: GAUGE_COLORS.green }} />
              </div>
            </div>
          );
        })}

        {anyPhotos && (
          <div className="flex items-center gap-0.5 -mx-1 flex-wrap">
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="mx-1 shrink-0" style={{ color: GAUGE_COLORS.textDim }}>
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
            </svg>
            {KIND_ORDER.filter((k) => counts[k] > 0).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => toggleKind(k)}
                aria-pressed={!hidden[k]}
                data-tip={`${counts[k]} ${t(`panels:cameraFeedback.kind_${k}`)}: ${t(`panels:cameraFeedback.tip_${k}`)}`}
                className={`flex items-center gap-1 h-6 px-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 ${hidden[k] ? 'opacity-40 line-through' : ''}`}
              >
                <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full box-border" style={{ background: KIND_DOT[k].fill, border: KIND_DOT[k].border ?? 'none' }} />
                <span className="font-semibold tabular-nums">{counts[k]}</span>
                <span className="sr-only">{t(`panels:cameraFeedback.kind_${k}`)}</span>
              </button>
            ))}
          </div>
        )}

        {stopped && (
          <div role="status" className="flex flex-col gap-0.5 rounded px-1.5 py-1 font-sans" style={{ background: 'rgba(239,68,68,.14)', color: GAUGE_COLORS.red }}>
            <span className="font-semibold">{stopped.wp !== null ? t('panels:cameraFeedback.stopped', { wp: stopped.wp }) : t('panels:cameraFeedback.stoppedNoWp')}</span>
            <span style={{ color: GAUGE_COLORS.text }}>
              {t('panels:cameraFeedback.stoppedDetail', {
                distance: formatDistanceFromMeters(stopped.distanceM, distanceUnit),
                spacing: formatDistanceFromMeters(stopped.spacingM, distanceUnit),
                count: stopped.missed,
              })}
            </span>
          </div>
        )}
      </div>
    </InstrumentStrip>
  );
}

/** One strip like Mission, so it docks beside it at full size: progress, ETA, photo counts; the label turns red when photos stop. */
export function SurveyInstrument(): JSX.Element {
  const { t } = useTranslation();
  const entries = useSurveyProgressEntries();
  const photos = useCameraFeedbackStore((s) => s.photos);
  const missed = useCameraFeedbackStore((s) => s.missed);
  const pending = useCameraFeedbackStore((s) => s.pendingMissed);
  const stopped = useCameraFeedbackStore((s) => s.stopped);
  const hidden = useCameraFeedbackStore((s) => s.hidden);
  const toggleKind = useCameraFeedbackStore((s) => s.toggleKind);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { confirmed: 0, triggered: 0, bad: 0, missed: missed.length + pending.length };
    for (const p of photos) c[p.kind]++;
    return c;
  }, [photos, missed, pending]);
  const active = entries.find((e) => !e.progress.finished) ?? entries[entries.length - 1];
  const pct = active ? Math.round(active.progress.completedFraction * 100) : null;

  const label = stopped ? (
    <span style={{ color: GAUGE_COLORS.red }}>
      {stopped.wp !== null ? t('map:instrument.surveyStoppedAt', { wp: stopped.wp }) : t('map:instrument.surveyStopped')}
    </span>
  ) : (
    t('map:instrument.survey')
  );
  const stoppedTip = stopped
    ? t('panels:cameraFeedback.stoppedDetail', {
      distance: formatDistanceFromMeters(stopped.distanceM, distanceUnit),
      spacing: formatDistanceFromMeters(stopped.spacingM, distanceUnit),
      count: stopped.missed,
    })
    : undefined;

  return (
    <InstrumentStrip
      label={label}
      bar={
        pct !== null ? (
          <div className="h-[3px]" style={{ background: GAUGE_COLORS.bezel }}>
            <div className="h-full" style={{ width: `${pct}%`, background: GAUGE_COLORS.green }} />
          </div>
        ) : undefined
      }
    >
      <div className="flex items-center gap-1.5 w-full min-w-0 text-[11px] leading-none" style={{ color: GAUGE_COLORS.text }} data-tip={stoppedTip}>
        {active ? (
          <span className="whitespace-nowrap tabular-nums">
            <span className="text-[15px] font-semibold">{pct}%</span>
            <span style={{ color: GAUGE_COLORS.textDim }}>
              {active.progress.finished
                ? ` ${t('map:instrument.surveyDone')}`
                : active.progress.etaSeconds !== null ? ` ${etaText(active.progress.etaSeconds)}` : ''}
            </span>
          </span>
        ) : (
          KIND_ORDER.every((k) => counts[k] === 0) && <span style={{ color: GAUGE_COLORS.tickMinor }}>{t('map:instrument.surveyIdle')}</span>
        )}
        <span className="ml-auto flex items-center gap-0.5">
          {KIND_ORDER.filter((k) => counts[k] > 0).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => toggleKind(k)}
              aria-pressed={!hidden[k]}
              data-tip={`${counts[k]} ${t(`panels:cameraFeedback.kind_${k}`)}: ${t(`panels:cameraFeedback.tip_${k}`)}`}
              className={`flex items-center gap-1 h-5 px-1 rounded hover:bg-black/10 dark:hover:bg-white/10 ${hidden[k] ? 'opacity-40 line-through' : ''}`}
            >
              <span aria-hidden="true" className="w-2 h-2 rounded-full box-border" style={{ background: KIND_DOT[k].fill, border: KIND_DOT[k].border ?? 'none' }} />
              <span className="font-semibold tabular-nums">{counts[k]}</span>
              <span className="sr-only">{t(`panels:cameraFeedback.kind_${k}`)}</span>
            </button>
          ))}
        </span>
      </div>
    </InstrumentStrip>
  );
}
