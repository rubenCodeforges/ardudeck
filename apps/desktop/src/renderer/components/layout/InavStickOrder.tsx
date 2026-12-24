import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { INAV_AETR, INAV_TAER, type InavStickCheck } from '../../../shared/inav-stick-order';
import type { StickChannelMap } from '../../../shared/rc-map';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { useConnectionStore } from '../../stores/connection-store';

type Choice = 'aetr' | 'taer' | 'other';
const AXES = ['roll', 'pitch', 'throttle', 'yaw'] as const;

/** Stick order check for iNav over MAVLink, plus the failsafe note while its sticks are live. */
export function InavStickOrder(): JSX.Element | null {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [custom, setCustom] = useState<StickChannelMap>(INAV_AETR);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InavStickCheck | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const inav = useConnectionStore((s) => s.connectionState.isConnected && s.connectionState.paramsUnsupported === true);
  const flying = usePseudoTxStore((s) => s.vehicleControl);

  useEffect(() => window.electronAPI?.onInavStickEvent?.((event) => {
    if (event.kind === 'mismatch') { setMismatch(true); return; }
    usePseudoTxStore.getState().disableVehicleControl(t('input:inavSticks.offTitle'));
    setResult(null);
    setOpen(true);
  }), [t]);

  // Another board may be plugged in next, so nothing is carried over
  useEffect(() => {
    if (!inav) { setOpen(false); setChoice(null); setResult(null); setMismatch(false); }
  }, [inav]);

  const axisName = (axis: (typeof AXES)[number]) => t(`input:inavSticks.${axis}`);
  const orderText = (map: StickChannelMap) => [...AXES].sort((a, b) => map[a] - map[b]).map(axisName).join(', ');

  const run = async (map: StickChannelMap) => {
    setBusy(true);
    setResult(null);
    try {
      const answer = await window.electronAPI?.inavStickCheck?.(map);
      setResult(answer ?? { ok: false, reason: 'silent' });
      if (answer?.ok) setMismatch(false);
    } finally {
      setBusy(false);
    }
  };

  const chosen = choice === 'aetr' ? INAV_AETR : choice === 'taer' ? INAV_TAER : choice === 'other' ? custom : null;
  const distinct = !!chosen && new Set(AXES.map((a) => chosen[a])).size === 4;

  if (!inav) return null;

  return createPortal(
    <>
      {(flying || mismatch) && !open && (
        <div className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3 py-2 rounded-lg border bg-surface-solid shadow-lg text-xs ${mismatch ? 'border-red-500 text-red-400' : 'border-amber-500/60 text-content'}`}>
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {mismatch ? t('input:inavSticks.armedMismatch') : t('input:inavSticks.releaseWarning')}
        </div>
      )}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="bg-surface-solid border border-subtle rounded-xl shadow-2xl w-full max-w-md mx-4 p-4 space-y-3">
            <h3 className="font-semibold text-content">{t('input:inavSticks.title')}</h3>
            <p className="text-sm text-content-secondary">{t('input:inavSticks.intro')}</p>
            <p className="flex items-start gap-2 text-sm text-amber-500"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />{t('input:inavSticks.propsOff')}</p>
            <div>
              <div className="text-xs text-content-secondary mb-1">{t('input:inavSticks.choose')}</div>
              <div className="flex gap-2">
                {(['aetr', 'taer', 'other'] as const).map((id) => (
                  <button key={id} onClick={() => { setChoice(id); setResult(null); }} disabled={busy}
                    className={`flex-1 px-3 py-2 rounded-lg border text-sm ${choice === id ? 'border-blue-500 bg-blue-500/15 text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`}>
                    {id === 'other' ? t('input:inavSticks.other') : id.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            {choice === 'other' && (
              <div className="grid grid-cols-2 gap-2">
                {AXES.map((axis) => (
                  <label key={axis} className="flex items-center justify-between gap-2 text-sm text-content">
                    {axisName(axis)}
                    <select value={custom[axis]} onChange={(e) => { setCustom({ ...custom, [axis]: Number(e.target.value) }); setResult(null); }}
                      className="px-2 py-1 bg-surface-raised border border-subtle rounded text-sm">
                      {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{t('input:inavSticks.channel', { n })}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            {result?.ok && (
              <div className="space-y-1">
                <p className="flex items-center gap-2 text-sm text-green-500"><CheckCircle2 className="w-4 h-4 shrink-0" />{t('input:inavSticks.verified')}</p>
                <p className="text-sm text-amber-500">{t('input:inavSticks.releaseWarning')}</p>
              </div>
            )}
            {result && !result.ok && (
              <div className="space-y-2 text-sm text-red-400">
                <p>{result.reason === 'mismatch' && result.reported
                  ? t('input:inavSticks.mismatch', { order: orderText(result.reported) })
                  : t(`input:inavSticks.${result.reason === 'armed' ? 'armed' : 'silent'}`)}</p>
                {result.reported && (
                  <button onClick={() => { const map = result.reported!; setChoice('other'); setCustom(map); void run(map); }}
                    className="px-3 py-1.5 rounded-lg border border-subtle text-content hover:bg-surface-raised">
                    {t('input:inavSticks.useReported')}
                  </button>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setOpen(false)} disabled={busy} className="px-3 py-1.5 text-sm text-content-secondary hover:text-content rounded-lg">
                {result?.ok ? t('input:inavSticks.done') : t('input:inavSticks.cancel')}
              </button>
              {!result?.ok && (
                <button onClick={() => chosen && void run(chosen)} disabled={busy || !distinct}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-sm rounded-lg flex items-center gap-2">
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {busy ? t('input:inavSticks.checking') : t('input:inavSticks.check')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
