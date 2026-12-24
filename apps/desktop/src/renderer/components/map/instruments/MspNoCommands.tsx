import { useTranslation } from 'react-i18next';
import { GAUGE_COLORS } from './RoundGauge';
import { useConnectionStore } from '../../../stores/connection-store';

export function useIsMspLink(): boolean {
  return useConnectionStore((s) => s.connectionState.isConnected && s.connectionState.protocol === 'msp');
}

/** Stands in for a command instrument on an MSP link, where its MAVLink commands cannot go. */
export function MspNoCommands({ bare }: { bare: boolean }): JSX.Element {
  const { t } = useTranslation();
  return (
    <div
      className={`select-none px-2.5 py-2 text-[11px] leading-snug ${bare ? '' : 'rounded-lg shadow-xl'}`}
      style={{ maxWidth: 220, color: GAUGE_COLORS.textDim, ...(bare ? {} : { background: GAUGE_COLORS.face, border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` }) }}
    >
      {t('map:mspCommandsUnavailable')}
    </div>
  );
}
