import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnectionStore } from '../../../stores/connection-store';
import type { RateMeter } from './svt-motion';

/** Below these the view has to guess for too long between samples to be flown by. */
const MIN_ATTITUDE_HZ = 8;
const MIN_POSITION_HZ = 3;
/** Rates asked for. Modest on purpose: a full radio link delivers less, not more, when asked for a lot. */
const WANTED_ATTITUDE_HZ = 10;
const WANTED_POSITION_HZ = 5;
/** Streams that ride along at the attitude rate and take the room it needs. */
const BULKY_MESSAGES = [178, 11030, 11031, 11032]; // AHRS2, ESC_TELEMETRY
const SETTLE_MS = 10_000;

const ATTITUDE = 30;
const GLOBAL_POSITION_INT = 33;

interface Props {
  attRate: MutableRefObject<RateMeter>;
  posRate: MutableRefObject<RateMeter>;
  /** Only the primary link takes rate requests. */
  canRequest: boolean;
  armed: boolean;
}

/** Tells the pilot when the telemetry is too slow for this view, and offers faster data for this session. */
export function SvtRateNotice({ attRate, posRate, canRequest, armed }: Props): JSX.Element | null {
  const { t } = useTranslation();
  const protocol = useConnectionStore((s) => s.connectionState.protocol);
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const [hz, setHz] = useState({ att: NaN, pos: NaN });
  const [hidden, setHidden] = useState(false);
  const [asked, setAsked] = useState<'no' | 'waiting' | 'done' | 'failed'>('no');
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      const now = performance.now();
      setHz({ att: attRate.current.hz(now), pos: posRate.current.hz(now) });
    }, 1000);
    return () => clearInterval(id);
  }, [attRate, posRate]);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);
  useEffect(() => {
    if (!connected) { setAsked('no'); setHidden(false); }
  }, [connected]);

  // Unchanged samples are not counted, so a parked vehicle reads as slow: only judge one that is armed.
  const slow = hz.att < MIN_ATTITUDE_HZ || hz.pos < MIN_POSITION_HZ;
  if (!armed || protocol !== 'mavlink' || hidden || !slow) return null;

  const ask = async (): Promise<void> => {
    setAsked('waiting');
    const res = await window.electronAPI.telemetrySetMessageRates([
      ...BULKY_MESSAGES.map((msgId) => ({ msgId, hz: 1 })),
      { msgId: ATTITUDE, hz: Math.max(WANTED_ATTITUDE_HZ, Math.round(hz.att) || 0) },
      { msgId: GLOBAL_POSITION_INT, hz: Math.max(WANTED_POSITION_HZ, Math.round(hz.pos) || 0) },
    ]).catch(() => ({ success: false, sent: 0 }));
    if (!res.success) { setAsked('failed'); return; }
    settle.current = setTimeout(() => setAsked('done'), SETTLE_MS);
  };

  const rate = (v: number): string => (Number.isFinite(v) ? (v < 10 ? v.toFixed(1) : v.toFixed(0)) : '--');
  return (
    <div className="absolute bottom-8 left-2 z-20 max-w-[320px] rounded-md bg-black/75 px-2.5 py-2 text-[11px] leading-snug text-white/90 shadow-lg" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="on-dark font-semibold text-amber-300">{t('camera:svt.slowTitle')}</div>
          <div>{t('camera:svt.slowRates', { attitude: rate(hz.att), position: rate(hz.pos) })}</div>
          {asked === 'done' && <div className="mt-1 text-white/70">{t('camera:svt.slowLinkFull')}</div>}
          {asked === 'failed' && <div className="mt-1 text-white/70">{t('camera:svt.slowFailed')}</div>}
        </div>
        <button type="button" className="-mr-1 px-1 text-white/60 hover:text-white" aria-label={t('camera:svt.slowHide')} onClick={() => setHidden(true)}>×</button>
      </div>
      {canRequest && asked !== 'done' && (
        <button
          type="button"
          disabled={asked === 'waiting'}
          onClick={() => void ask()}
          data-tip={t('camera:svt.slowAskTip')}
          className="mt-1.5 rounded bg-white/15 px-2 py-1 font-medium text-white hover:bg-white/25 disabled:opacity-60"
        >
          {asked === 'waiting' ? t('camera:svt.slowAsking') : t('camera:svt.slowAsk')}
        </button>
      )}
    </div>
  );
}
