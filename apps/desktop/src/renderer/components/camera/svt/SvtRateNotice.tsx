import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnectionStore } from '../../../stores/connection-store';
import { useSettingsStore } from '../../../stores/settings-store';
import { useParameterStore } from '../../../stores/parameter-store';
import type { RateMeter } from './svt-motion';

/** Below these the view has to guess for too long between samples to be flown by. */
const MIN_ATTITUDE_HZ = 8;
const MIN_POSITION_HZ = 3;
/**
 * A swap, not an extra: on a full 1.9 kB/s link the bulky streams at 1 Hz free 320 bytes a second,
 * and these rates take 240 of them. Commands and parameters keep the room they had.
 */
const WANTED_ATTITUDE_HZ = 8;
const WANTED_POSITION_HZ = 4;
/** Streams that ride along at the attitude rate and take the room it needs. */
const BULKY_MESSAGES = [178, 11030, 11031, 11032]; // AHRS2, ESC_TELEMETRY
const SETTLE_MS = 10_000;
/** Slow for this long before anything is asked, so a short dropout changes nothing. */
const SLOW_FOR_MS = 4_000;
/** Popping the view out or switching tabs mounts it again at once: no putting back in between. */
const PUT_BACK_AFTER_MS = 3_000;
const BETTER_BY = 1.25;
/** Set once the pilot pressed the button with "FC-controlled" rates: that is a yes for the next flights. */
const REMEMBER_KEY = 'ardudeck.svt.fasterData';

const ATTITUDE = 30;
const GLOBAL_POSITION_INT = 33;

const TOUCHED = [...BULKY_MESSAGES, ATTITUDE, GLOBAL_POSITION_INT];
let openViews = 0;
let askedNow = false;
let putBackTimer: ReturnType<typeof setTimeout> | null = null;

/** Back to the rates from before. Nothing is sent without an earlier request. */
function putBack(): void {
  if (!askedNow) return;
  askedNow = false;
  if (!useConnectionStore.getState().connectionState.isConnected) return;
  void window.electronAPI.telemetrySetMessageRates(TOUCHED.map((msgId) => ({ msgId, hz: -1 }))).catch(() => undefined);
}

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
  const slowSince = useRef(0);
  const telemetrySpeed = useSettingsStore((s) => s.telemetrySpeed);
  const loadingParams = useParameterStore((s) => s.isLoading);
  const hzRef = useRef(hz);
  hzRef.current = hz;

  useEffect(() => {
    const id = setInterval(() => {
      const now = performance.now();
      setHz({ att: attRate.current.hz(now), pos: posRate.current.hz(now) });
    }, 1000);
    return () => clearInterval(id);
  }, [attRate, posRate]);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);
  useEffect(() => {
    if (!connected) { setAsked('no'); setHidden(false); askedNow = false; }
  }, [connected]);
  useEffect(() => {
    if (!canRequest) return;
    openViews++;
    if (putBackTimer) clearTimeout(putBackTimer);
    putBackTimer = null;
    return () => {
      openViews--;
      if (openViews === 0) putBackTimer = setTimeout(() => { putBackTimer = null; if (openViews === 0) putBack(); }, PUT_BACK_AFTER_MS);
    };
  }, [canRequest]);

  // Unchanged samples are not counted, so a parked vehicle reads as slow: only judge one that is armed.
  const slow = hz.att < MIN_ATTITUDE_HZ || hz.pos < MIN_POSITION_HZ;

  const ask = async (): Promise<void> => {
    setAsked('waiting');
    const before = hzRef.current;
    askedNow = true;
    const res = await window.electronAPI.telemetrySetMessageRates([
      ...BULKY_MESSAGES.map((msgId) => ({ msgId, hz: 1 })),
      { msgId: ATTITUDE, hz: Math.max(WANTED_ATTITUDE_HZ, Math.round(hz.att) || 0) },
      { msgId: GLOBAL_POSITION_INT, hz: Math.max(WANTED_POSITION_HZ, Math.round(hz.pos) || 0) },
    ]).catch(() => ({ success: false, sent: 0 }));
    if (!res.success) { askedNow = false; setAsked('failed'); return; }
    settle.current = setTimeout(() => {
      const after = hzRef.current;
      // No gain means the link has no room: give back at once what was asked.
      if (!(after.att > before.att * BETTER_BY) && !(after.pos > before.pos * BETTER_BY)) putBack();
      setAsked('done');
    }, SETTLE_MS);
  };

  // "FC-controlled" is the pilot's word that nothing is requested, so there it takes one press of the button.
  const mayAsk = canRequest && armed && connected && protocol === 'mavlink' && !loadingParams && asked === 'no' && !askedNow
    && (telemetrySpeed !== 'fc' || localStorage.getItem(REMEMBER_KEY) === '1');
  useEffect(() => {
    const measured = Number.isFinite(hz.att) && Number.isFinite(hz.pos);
    if (!mayAsk || !measured || !slow) { slowSince.current = 0; return; }
    const now = performance.now();
    if (slowSince.current === 0) slowSince.current = now;
    else if (now - slowSince.current > SLOW_FOR_MS) { slowSince.current = 0; void ask(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hz, mayAsk, slow]);

  if (!armed || protocol !== 'mavlink' || hidden || !slow) return null;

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
          onClick={() => { localStorage.setItem(REMEMBER_KEY, '1'); void ask(); }}
          data-tip={t('camera:svt.slowAskTip')}
          className="mt-1.5 rounded bg-white/15 px-2 py-1 font-medium text-white hover:bg-white/25 disabled:opacity-60"
        >
          {asked === 'waiting' ? t('camera:svt.slowAsking') : t('camera:svt.slowAsk')}
        </button>
      )}
    </div>
  );
}
