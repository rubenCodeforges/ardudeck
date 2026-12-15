import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { ControllersPage } from './ControllersPage';
import { TouchPanel } from './TouchPanel';
import { TakeControlButton } from './take-control';
import './controller.css';

const TABS = ['controllers', 'touch'] as const;

export function InputView({ embedded = false }: { embedded?: boolean } = {}): JSX.Element {
  const { t } = useTranslation();
  const inControl = usePseudoTxStore((s) => s.vehicleControl);
  const [tab, setTab] = useState<(typeof TABS)[number]>('controllers');

  return (
    <div className={`cu ${embedded ? '' : 'h-full overflow-y-auto p-6'}`}>
      <header className="cu-head">
        <div>
          <h2 className="flex items-center gap-2">
            {t('input:title')}
            <span data-tip={t('input:experimentalTip')}
              className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
              {t('input:experimental')}
            </span>
          </h2>
          <p className="cu-note">{t('input:subtitle')}</p>
        </div>
        <div className={`cu-own ${inControl ? 'fly' : ''}`}>
          <span className={`cu-dot ${inControl ? 'fly' : ''}`} />
          {inControl ? t('input:status.flying') : t('input:vehicleOwnRadio')}
          <TakeControlButton />
        </div>
      </header>
      <div className="cu-tabs" role="tablist" aria-label={t('input:title')}>
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="cu-btn sm">{t(`input:tabs.${k}`)}</button>
        ))}
      </div>
      {tab === 'controllers' ? <ControllersPage /> : <TouchPanel />}
    </div>
  );
}
