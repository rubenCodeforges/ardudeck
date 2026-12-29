import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Gamepad2, ShieldAlert, X } from 'lucide-react';
import './controller.css';
import { needsTeaching, useInputWatch, usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { countWord } from '../../input/function-names';
import { questionsFor } from '../../input/controller-config';
import { useHandoverCheck } from '../../hooks/useHandoverCheck';
import { useConnectionStore } from '../../stores/connection-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { isSimVehicle } from '../../lib/sim-vehicles';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useNavigationStore } from '../../stores/navigation-store';

/** The one way to take the sticks, so every screen runs the same handover check. */
export function useTakeControl(): { take: () => boolean; release: () => void; problems: string[] | null; clear: () => void; inControl: boolean } {
  const check = useHandoverCheck();
  const inControl = usePseudoTxStore((s) => s.vehicleControl);
  const [problems, setProblems] = useState<string[] | null>(null);
  const take = () => {
    const s = usePseudoTxStore.getState();
    const wasOn = s.enabled;
    const refuse = (why: string[]): boolean => {
      // Nothing was taken, so the controller stops feeding the RC screens again.
      if (!wasOn) s.disable();
      setProblems(why);
      return false;
    };
    if (!check.ok) return refuse(check.problems);
    // A simulator keeps its simulated radio going, so it never runs out of sticks.
    usePseudoTxStore.setState({ ownRadio: check.basis === 'radio' || useConnectionStore.getState().connectionState.isSitl === true || isSimVehicle(useActiveVehicleStore.getState().activeVehicleKey) });
    if (!wasOn) s.enable();
    const r = s.enableVehicleControl();
    if (!r.ok) return refuse([r.reason ?? '']);
    setProblems(null);
    return true;
  };
  return { take, release: () => usePseudoTxStore.getState().disableVehicleControl(), problems, clear: () => setProblems(null), inControl };
}

/** What the controller in charge is up to, for every place that shows it. */
export function useControllerState(): { key: string | null; name: string; state: 'none' | 'asleep' | 'unknown' | 'ready' | 'flying'; questions: number } {
  const key = usePseudoTxStore((s) => s.activeKey);
  const name = usePseudoTxStore((s) => s.deviceName);
  const virtual = usePseudoTxStore((s) => s.virtualAxes !== null);
  const inControl = usePseudoTxStore((s) => s.vehicleControl);
  const awake = usePseudoTxStore((s) => s.devices.some((d) => d.key === s.activeKey && d.awake));
  const profile = usePseudoTxStore((s) => (s.activeKey ? s.settings.controllers[s.activeKey] : undefined));
  const state = inControl ? 'flying' : virtual ? 'ready' : !key || !profile ? 'none' : needsTeaching(profile) ? 'unknown' : awake ? 'ready' : 'asleep';
  return { key, name, state, questions: profile ? questionsFor(profile).length : 0 };
}

export function TakeControlButton(): JSX.Element {
  const { t } = useTranslation();
  useInputWatch();
  const { take, release, problems, clear, inControl } = useTakeControl();
  const { state } = useControllerState();
  const ownRadio = usePseudoTxStore((s) => s.ownRadio);
  const armed = useTelemetryStore((s) => s.flight.armed);
  const [asking, setAsking] = useState(false);
  useEffect(() => { if (!inControl) setAsking(false); }, [inControl]);
  return (
    <div className="relative">
      {inControl
        ? <button type="button" onClick={() => (ownRadio || !armed ? release() : setAsking(true))} className="cu-btn sm amb">{t('input:control.release')}</button>
        : <button type="button" onClick={take} disabled={state !== 'ready'} className="cu-btn sm pri">{t('input:control.take')}</button>}
      {asking && (
        <div role="alert" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-red-500/40 bg-surface-solid p-3 text-left shadow-xl">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-400"><ShieldAlert className="h-4 w-4 shrink-0" />{t('input:control.noRadioTitle')}</div>
          <p className="text-xs text-content-secondary">{t('input:control.noRadio')}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setAsking(false)} className="cu-btn sm">{t('input:control.keep')}</button>
            <button type="button" onClick={release} className="cu-btn sm amb">{t('input:control.release')}</button>
          </div>
        </div>
      )}
      {problems && (
        <div role="alert" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-red-500/40 bg-surface-solid p-3 text-left shadow-xl">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-400">
            <ShieldAlert className="h-4 w-4" />{t('input:control.notYet')}
            <button type="button" onClick={clear} aria-label={t('common:close')} className="ml-auto text-content-tertiary hover:text-content"><X className="h-4 w-4" /></button>
          </div>
          <ul className="space-y-1 text-xs text-content-secondary">
            {problems.map((p) => <li key={p} className="flex gap-2"><span className="text-red-400">•</span>{p}</li>)}
          </ul>
          <button type="button" onClick={() => { if (take()) clear(); }} className="mt-3 w-full rounded-lg bg-surface-raised px-3 py-1.5 text-xs font-medium text-content hover:bg-surface-inset">
            {t('input:control.checkAgain')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Says why ArduDeck let go of the vehicle on its own; floats, so nothing underneath resizes. */
export function ControlBanner(): JSX.Element | null {
  const { t } = useTranslation();
  const inControl = usePseudoTxStore((s) => s.vehicleControl);
  const reason = usePseudoTxStore((s) => s.vehicleSendError);
  const ownRadio = usePseudoTxStore((s) => s.ownRadio);
  const [released, setReleased] = useState<string | null>(null);
  const was = useRef(inControl);

  useEffect(() => {
    if (was.current && !inControl && reason) setReleased(reason);
    if (inControl) setReleased(null);
    was.current = inControl;
  }, [inControl, reason]);

  if (!released) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center">
      <div role="alert" className="pointer-events-auto flex max-w-[calc(100%-40px)] items-center gap-3 rounded-xl bg-red-600 px-4 py-2 text-sm text-white shadow-xl">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span className="shrink-0 font-semibold">{t('input:banner.released')}</span>
        <span className="opacity-90">{released}{!ownRadio && ` ${t('input:control.noRadio')}`}</span>
        <button type="button" onClick={() => setReleased(null)} aria-label={t('common:close')} className="ml-2 rounded p-0.5 hover:bg-white/15"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/** Take control, or the questions first when ArduDeck does not know the sticks yet. */
export function ControllerAction({ onOpen }: { onOpen: () => void }): JSX.Element {
  const { t } = useTranslation();
  const { state } = useControllerState();
  return state === 'unknown'
    ? <button type="button" onClick={onOpen} className="cu-btn sm pri">{t('common:start')}</button>
    : <TakeControlButton />;
}

export function useOpenInput(): () => void {
  const setView = useNavigationStore((s) => s.setView);
  return () => {
    const { activeKey, pickController } = usePseudoTxStore.getState();
    if (activeKey) pickController(activeKey);
    setView('settings', 'input');
  };
}

export function ControllerStateLine({ children }: { children?: ReactNode }): JSX.Element {
  const { t } = useTranslation();
  const { name, state, questions } = useControllerState();
  return (
    <div className={`cu-state ${state === 'flying' ? 'fly' : state === 'none' ? '' : 'ready'}`}>
      <Gamepad2 className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
      <div>
        <b>{state === 'none' ? t('input:status.noController') : name}</b>
        <small>{state === 'none' ? t('input:status.waiting') : t(`input:status.${state}`, { count: questions, num: countWord(questions, t) })}</small>
      </div>
      {children}
    </div>
  );
}

/** What other screens show instead of their own input editor. */
export function InputStatusCard(): JSX.Element {
  const { t } = useTranslation();
  const open = useOpenInput();
  const { state } = useControllerState();
  return (
    <div className="cu cu-card p-[13px]">
      <ControllerStateLine>{state !== 'none' && <ControllerAction onOpen={open} />}</ControllerStateLine>
      <button type="button" onClick={open} className="pt-2 text-[13px] text-blue-600 hover:underline dark:text-blue-300">{t('input:status.open')}</button>
    </div>
  );
}
