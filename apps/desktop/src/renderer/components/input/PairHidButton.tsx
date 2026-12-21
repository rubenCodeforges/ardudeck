import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hidOptedIn, pairHidDevice } from '../../input/hid-source';

/** For sticks, throttles and pedals the system does not report as gamepads. macOS asks for permission once, so it is explained first. */
export function PairHidButton(): JSX.Element {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" onClick={() => (hidOptedIn() ? void pairHidDevice().catch(() => {}) : setAsking(true))} className="cu-btn sm">
        {t('input:devices.pair')}
      </button>
    );
  }
  return (
    <div className="flex max-w-xl flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-content">
      <span>{t('input:devices.pairExplain')}</span>
      <div className="flex gap-2">
        <button type="button" onClick={() => { setAsking(false); void pairHidDevice().catch(() => {}); }} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500">{t('input:devices.pairContinue')}</button>
        <button type="button" onClick={() => setAsking(false)} className="rounded-lg border border-default px-3 py-1.5 text-xs text-content hover:bg-surface-raised">{t('common:cancel')}</button>
      </div>
    </div>
  );
}
