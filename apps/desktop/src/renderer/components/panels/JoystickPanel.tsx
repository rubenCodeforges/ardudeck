/**
 * Flying with a gamepad or a USB handset.
 *
 * The transport underneath is the same one the SITL stand-in uses (pseudo-tx →
 * RC_CHANNELS_OVERRIDE, unmapped channels left at 65535 so aux functions and
 * FLTMODE_CH are never hijacked, with a watchdog in main that releases the
 * override if frames stop). What this screen adds is the part that makes it
 * usable in a real cockpit: bind a control by moving it, see every channel
 * live, and take or release the sticks in one obvious place with the
 * preconditions checked first.
 */

import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { AlertTriangle, Hand, RotateCcw } from 'lucide-react';
import { useInputWatch, usePseudoTxStore, rcFunctionsFromParams } from '../../stores/pseudo-tx-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { SAFE_AT_OPTIONS, type ChannelVerdict, type SafeAt } from '../../utils/joystick-safety';
import { controlName } from '../../input/control-names';
import { drawingOf, standardLayout } from '../../input/controller-config';
import { useVehicleClass } from '../../hooks/useVehicleClass';
import { useHandoverCheck } from '../../hooks/useHandoverCheck';
import type { ChannelSource } from '../../utils/pseudo-tx';
import { VirtualSticks } from './VirtualSticks';
import { InputStatusCard } from '../input/take-control';
import { GliderBalloonControls } from '../sitl/GliderBalloonControls';

const ROLE_KEYS = { roll: 'common:roll', pitch: 'common:pitch', throttle: 'common:throttle', yaw: 'common:yaw' } as const;

/** The stick a channel carries on this vehicle (RCMAP), or null for an aux channel. */
function roleKey(index: number, rover: boolean): string | null {
  const fns = rcFunctionsFromParams();
  const role = (Object.keys(ROLE_KEYS) as (keyof typeof ROLE_KEYS)[]).find((r) => fns[r] === index + 1);
  return role ? (rover && role === 'roll' ? 'input:fn.steer' : ROLE_KEYS[role]) : null;
}

/** Bar position (0-100) of a PWM value. */
const barPct = (pwm: number) => Math.max(0, Math.min(100, ((pwm - 1000) / 1000) * 100));

function sourceLabel(src: ChannelSource, t: TFunction): string {
  switch (src.kind) {
    case 'none': return t('panels:joystickPanel.notAssigned');
    case 'axis': return t('panels:joystickPanel.axisN', { n: src.index });
    case 'button': return t('panels:joystickPanel.buttonN', { n: src.index });
    case 'button3': return t('panels:joystickPanel.buttonPair', { low: src.low, high: src.high });
  }
}

function ChannelRow({ index, verdict }: { index: number; verdict?: ChannelVerdict }): JSX.Element {
  const { t } = useTranslation();
  const drive = usePseudoTxStore((s) => s.drives[index] ?? null);
  const safeAt = usePseudoTxStore((s) => s.settings.safeAt[String(index)]);
  const sent = usePseudoTxStore((s) => s.channels[index]);
  const usingVirtual = usePseudoTxStore((s) => s.virtualAxes !== null);
  const partName = usePseudoTxStore((s) => {
    const d = s.drives[index];
    const profile = d && s.settings.controllers[d.device];
    return profile ? drawingOf(profile).parts.find((p) => p.id === d.parts[0])?.name : undefined;
  });
  const learning = usePseudoTxStore((s) => s.learning);
  const startLearn = usePseudoTxStore((s) => s.startLearn);
  const cancelLearn = usePseudoTxStore((s) => s.cancelLearn);
  const { reverseChannel, clearChannel, setSafeAt } = usePseudoTxStore.getState();

  const source: ChannelSource = drive?.source ?? { kind: 'none' };
  const assigned = usingVirtual || drive !== null;
  // A radio's unidentified switches pass straight through, so there is nothing of ours to change.
  const editable = drive !== null && drive.parts.length > 0;
  const pwm = assigned ? (sent ?? null) : null;
  const teaching = learning === index;
  const control = partName ? controlName(partName, t) : sourceLabel(source, t);
  // 1000-2000 over the bar's width; an unassigned channel shows no fill at all
  // rather than a neutral-looking centre it is not actually holding.
  const fill = pwm === null ? 0 : barPct(pwm);
  const label = roleKey(index, useVehicleClass() === 'rover');
  const tone = !verdict || pwm === null ? 'bg-blue-500/60' : verdict.ok ? 'bg-emerald-500/60' : 'bg-amber-500/70';
  // the safe zone on the bar: a band for "near", the end stop region for one-sided targets
  const zone = verdict
    ? verdict.target.mode === 'near'
      ? { left: barPct(verdict.target.pwm - verdict.target.tolerance), right: barPct(verdict.target.pwm + verdict.target.tolerance) }
      : verdict.target.mode === 'atMost'
        ? { left: 0, right: barPct(verdict.target.pwm) }
        : { left: barPct(verdict.target.pwm), right: 100 }
    : null;

  return (
    <div className="flex items-center gap-2 py-1">
      <div className="w-16 shrink-0 text-[11px] text-content-secondary">
        {label ? t(label) : t('panels:joystickPanel.channelN', { n: index + 1 })}
        {label && <span className="ml-1 text-content-tertiary">{index + 1}</span>}
      </div>
      <div className="relative h-4 flex-1 rounded bg-surface-raised overflow-hidden">
        {zone && (
          <div
            className="absolute inset-y-0 border-x border-emerald-400/60 bg-emerald-400/10"
            style={{ left: `${zone.left}%`, width: `${Math.max(1, zone.right - zone.left)}%` }}
            data-tip={t('panels:joystickPanel.safeZoneTip')}
          />
        )}
        <div
          className={`absolute inset-y-0 left-0 ${assigned ? tone : 'bg-transparent'}`}
          style={{ width: `${fill}%` }}
        />
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/20" />
        <div className="absolute inset-0 flex items-center justify-center text-[10px] tabular-nums text-content">
          {pwm === null ? sourceLabel(source, t) : pwm}
        </div>
      </div>
      <button
        onClick={() => (teaching ? cancelLearn() : startLearn(index))}
        disabled={usingVirtual}
        className={`w-24 shrink-0 truncate rounded px-2 py-1 text-[11px] transition-colors disabled:opacity-40 ${
          teaching ? 'bg-amber-500/20 text-amber-300' : 'bg-surface-raised text-content-secondary hover:text-content'
        }`}
      >
        {usingVirtual ? t('panels:joystickPanel.onScreen') : teaching ? t('panels:joystickPanel.moveIt') : assigned ? control : t('panels:joystickPanel.assign')}
      </button>
      <button
        onClick={() => reverseChannel(index)}
        disabled={!editable}
        data-tip={t('panels:joystickPanel.reverseTip')}
        className={`w-8 shrink-0 rounded px-1 py-1 text-[11px] disabled:opacity-30 ${
          drive?.reverse ? 'bg-blue-500/20 text-blue-300' : 'bg-surface-raised text-content-secondary'
        }`}
      >
        ⇄
      </button>
      <select
        value={safeAt ?? 'auto'}
        onChange={(e) => setSafeAt(index, e.target.value as SafeAt)}
        data-tip={t('panels:joystickPanel.safeAtTip')}
        className="w-20 shrink-0 rounded bg-surface-raised px-1 py-1 text-[11px] text-content-secondary"
      >
        {SAFE_AT_OPTIONS.map((o) => <option key={o} value={o}>{t(`panels:joystickPanel.safeAt.${o}`)}</option>)}
      </select>
      <button
        onClick={() => clearChannel(index)}
        disabled={!editable}
        data-tip={t('panels:joystickPanel.clearTip')}
        className="w-8 shrink-0 rounded px-1 py-1 text-[11px] text-content-tertiary hover:text-content disabled:opacity-30"
      >
        ✕
      </button>
    </div>
  );
}

export function JoystickPanel(): JSX.Element {
  const { t } = useTranslation();
  useInputWatch();
  const connected = usePseudoTxStore((s) => s.connected);
  const setVirtualAxes = usePseudoTxStore((s) => s.setVirtualAxes);
  const usingVirtual = usePseudoTxStore((s) => s.virtualAxes !== null);
  const activeKey = usePseudoTxStore((s) => s.activeKey);
  const vehicleControl = usePseudoTxStore((s) => s.vehicleControl);
  const vehicleSendError = usePseudoTxStore((s) => s.vehicleSendError);

  const armed = useTelemetryStore((s) => s.flight.armed);
  const [showAll, setShowAll] = useState(false);

  const check = useHandoverCheck();
  // On-screen sticks feed the simulator as soon as they are shown, so the output goes on and off with them.
  const toggleVirtual = () => {
    const s = usePseudoTxStore.getState();
    if (usingVirtual) {
      setVirtualAxes(null);
      s.disable();
    } else {
      s.enable();
      setVirtualAxes([0, 1, 0, 0]);
    }
  };
  const verdictFor = (i: number) => check.channels.find((c) => c.target.channel === i + 1);

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3">
      <GliderBalloonControls variant="panel" />
      <InputStatusCard />
      {/* Sticks */}
      {connected && (
        <div className="rounded-xl border border-subtle bg-surface p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-content">{t('panels:joystickPanel.channels')}</span>
            {!usingVirtual && activeKey && (
              <button
                onClick={() => usePseudoTxStore.getState().editController(activeKey, standardLayout)}
                className="flex items-center gap-1 text-[11px] text-content-tertiary hover:text-content"
              >
                <RotateCcw className="w-3 h-3" /> {t('common:reset')}
              </button>
            )}
          </div>
          {usingVirtual && (
            <div className="mb-2 rounded-md bg-surface-raised px-2 py-1.5 text-[11px] text-content-tertiary">
              {t('panels:joystickPanel.virtualMappingNote')}
            </div>
          )}
          {[0, 1, 2, 3].map((i) => <ChannelRow key={i} index={i} verdict={verdictFor(i)} />)}
          {showAll && Array.from({ length: 12 }, (_, k) => k + 4).map((i) => <ChannelRow key={i} index={i} verdict={verdictFor(i)} />)}
          <button
            onClick={() => setShowAll((v) => !v)}
            className="mt-1 text-[11px] text-content-tertiary hover:text-content"
          >
            {showAll ? t('panels:joystickPanel.hideChannels') : t('panels:joystickPanel.showChannels')}
          </button>
        </div>
      )}

      {/* On-screen sticks: the fallback when there is no pad in the bag. */}
      <div className="rounded-xl border border-subtle bg-surface p-3">
        <div className="mb-2 flex items-center gap-2">
          <Hand className={`h-4 w-4 ${usingVirtual ? 'text-cyan-400' : 'text-content-tertiary'}`} />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-content">{t('panels:joystickPanel.onScreenSticks')}</div>
            <div className="text-[11px] text-content-tertiary">
              {t('panels:joystickPanel.virtualHint')}
            </div>
          </div>
          <button
            onClick={() => toggleVirtual()}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
              usingVirtual
                ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300'
                : 'bg-surface-raised text-content-secondary hover:text-content'
            }`}
          >
            {usingVirtual ? t('panels:joystickPanel.usingSticks') : t('panels:joystickPanel.useSticks')}
          </button>
        </div>
        {usingVirtual && <VirtualSticks onAxes={setVirtualAxes} disabled={false} />}
      </div>

      <div className="space-y-1">
        {!vehicleControl && connected && (
          <div className="mt-2 text-[11px] text-content-tertiary">{t(`panels:joystickPanel.basis.${check.basis}`)}</div>
        )}
        {!vehicleControl && connected && !check.ok && (
          <div className="mt-2 space-y-1">
            {check.problems.map((p) => (
              <div key={p} className="text-[11px] text-amber-300">{p}</div>
            ))}
          </div>
        )}
        {vehicleSendError && <div className="mt-2 text-[11px] text-red-300">{vehicleSendError}</div>}
        {vehicleControl && armed && (
          <div className="mt-2 flex items-start gap-2 rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-300">
            <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0" />
            <span>
              {t('panels:joystickPanel.armedWarning')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
