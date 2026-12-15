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
          <h2>{t('input:title')}</h2>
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
