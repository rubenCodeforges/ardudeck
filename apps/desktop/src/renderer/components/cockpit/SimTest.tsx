import { useTranslation } from 'react-i18next';
import { Check, Gamepad2, Loader2 } from 'lucide-react';
import { useConnectionStore } from '../../stores/connection-store';
import { startSimTest, stopSimTest, useSimTest } from './sim-test';

/** Tries the cockpit without a flight controller on the board. */
export function SimTest({ ask = false, board }: { /** Says who this is for. */ ask?: boolean; /** A board is plugged in. */ board: boolean }): JSX.Element {
  const { t } = useTranslation(); const { state, error, own, bridge } = useSimTest(); const connected = useConnectionStore((s) => s.connectionState.isConnected); const busy = state === 'starting' || state === 'connecting';
  const says = state === 'on' ? t(!board ? 'companion:cockpit.sim.noBoard' : own.link ? 'companion:cockpit.sim.on' : 'companion:cockpit.sim.onVehicle') : state === 'failed' ? error || t('companion:cockpit.sim.failed') : busy ? t(`companion:cockpit.sim.${state}`) : t(connected ? 'companion:cockpit.sim.useVehicle' : 'companion:cockpit.sim.about');
  return (
    <div className="space-y-2">
      {ask && <div className="text-sm font-semibold text-content">{t('companion:cockpit.sim.ask')}</div>}
      <button type="button" aria-pressed={state === 'on'} onClick={() => void (busy || state === 'on' ? stopSimTest() : startSimTest())} className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium text-content hover:bg-surface-raised ${state === 'on' ? 'border-green-500/50 bg-green-500/10' : 'border-subtle'}`}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : state === 'on' ? <Check className="h-4 w-4 text-green-500" /> : <Gamepad2 className="h-4 w-4" />}{t(busy ? 'common:cancel' : state === 'on' ? 'companion:cockpit.sim.stop' : connected ? 'companion:cockpit.sim.startVehicle' : 'companion:cockpit.sim.start')}
      </button>
      <p role="status" className={`text-xs ${state === 'failed' ? 'text-red-500' : 'text-content-secondary'}`}>{says}</p>
      {state === 'on' && bridge !== undefined && <p role="status" className={`text-xs ${bridge ? 'text-content-secondary' : 'text-amber-600 dark:text-amber-400'}`}>{bridge ? t('companion:cockpit.sim.bridge', { ip: bridge }) : t('companion:cockpit.sim.noBridge')}</p>}
    </div>
  );
}
