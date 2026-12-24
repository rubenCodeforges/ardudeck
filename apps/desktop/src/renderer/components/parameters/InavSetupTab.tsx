// iNav first setup: what a freshly flashed board needs before it can fly, all by setting name.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InavReadProblem } from './InavReadProblem';
import { FEATURES, useInavDraft } from './useInavDraft';

const FEATURE_VBAT = 1 << 1;
const FEATURE_CURRENT_METER = 1 << 11;
const FEATURE_PWM_OUTPUT_ENABLE = 1 << 28;

/** `scale` turns the board's unit into the one shown. */
const ALIGNMENT = [
  { name: 'align_board_roll', key: 'roll', scale: 10 },
  { name: 'align_board_pitch', key: 'pitch', scale: 10 },
  { name: 'align_board_yaw', key: 'yaw', scale: 10 },
] as const;

const BATTERY = [
  { name: 'bat_cells', key: 'cells', scale: 1 },
  { name: 'vbat_scale', key: 'voltageScale', scale: 1 },
  { name: 'current_meter_scale', key: 'currentScale', scale: 1 },
  { name: 'current_meter_offset', key: 'currentOffset', scale: 1 },
  { name: 'vbat_min_cell_voltage', key: 'cellMin', scale: 100 },
  { name: 'vbat_warning_cell_voltage', key: 'cellWarning', scale: 100 },
  { name: 'vbat_max_cell_voltage', key: 'cellMax', scale: 100 },
  { name: 'battery_capacity', key: 'capacity', scale: 1 },
  { name: 'battery_capacity_warning', key: 'capacityWarning', scale: 1 },
  { name: 'battery_capacity_critical', key: 'capacityCritical', scale: 1 },
] as const;

const NUMBERS = [...ALIGNMENT, ...BATTERY, { name: 'motor_pwm_rate', key: 'pwmRate', scale: 1 }] as const;
const PROTOCOL = 'motor_pwm_protocol';
const NAMES = [...NUMBERS.map((f) => f.name), PROTOCOL];
const SCALE: Record<string, number> = Object.fromEntries(NUMBERS.map((f) => [f.name, f.scale]));

const card = 'rounded-xl border border-subtle bg-surface p-4 space-y-3';
const input = 'w-full rounded-lg border border-subtle bg-surface-input px-2 py-1.5 text-sm text-content';
const button = 'rounded-lg border border-subtle bg-surface-raised px-3 py-1.5 text-xs font-medium text-content disabled:opacity-50';

export function InavSetupTab() {
  const { t } = useTranslation();
  const { board, draft, change, problem, retry } = useInavDraft({
    id: 'inav-setup',
    label: t('parameters:mspConfigView.tabs.setup'),
    names: NAMES,
    scale: SCALE,
    features: true,
  });
  const [motors, setMotors] = useState(0);
  const [propsOff, setPropsOff] = useState(false);
  const [pulse, setPulse] = useState(1100);
  const [refusal, setRefusal] = useState<string | null>(null);

  // A window reloaded onto an older app has no motor test behind it
  const outdated = !window.electronAPI.mspMotorTest || !window.electronAPI.onMspMotorTestUnsafe;

  const spin = async (motor: number) => {
    const result = await window.electronAPI.mspMotorTest?.(motor, pulse);
    setRefusal(result === 'ok' ? null : result);
  };

  useEffect(() => {
    void window.electronAPI.mspGetMotorMixer().then((mixer) => setMotors((mixer ?? []).filter((m) => m.throttle > 0).length));
    // Leaving the screen stops whatever is turning
    return () => void window.electronAPI.mspMotorTest?.(null, 1000);
  }, []);

  if (!board || problem) return <InavReadProblem problem={problem} onRetry={() => void retry()} />;

  const features = Number(draft[FEATURES]);

  const field = (name: string, key: string) => draft[name] !== undefined && (
    <label key={name} className="block text-xs text-content-secondary">
      {t(`parameters:inavSetup.field.${key}`)}
      <input type="number" step="any" className={input} value={draft[name]} onChange={(e) => change(name, e.target.value)} />
    </label>
  );

  const toggle = (bit: number, key: string) => (
    <label className="flex items-center gap-2 text-sm text-content">
      <input type="checkbox" checked={(features & bit) !== 0} onChange={() => change(FEATURES, String((features ^ bit) >>> 0))} />
      {t(`parameters:inavSetup.field.${key}`)}
    </label>
  );

  const outputsOn = (Number(board.values[FEATURES]) & FEATURE_PWM_OUTPUT_ENABLE) !== 0;

  return (
    <div className="space-y-4">
      <div className={card}>
        <h3 className="text-sm font-semibold text-content">{t('parameters:inavSetup.alignmentTitle')}</h3>
        <div className="grid grid-cols-3 gap-3">{ALIGNMENT.map((f) => field(f.name, f.key))}</div>
      </div>

      <div className={card}>
        <h3 className="text-sm font-semibold text-content">{t('parameters:inavSetup.outputsTitle')}</h3>
        {toggle(FEATURE_PWM_OUTPUT_ENABLE, 'outputsEnabled')}
        <div className="grid grid-cols-2 gap-3">
          {draft[PROTOCOL] !== undefined && (
            <label className="block text-xs text-content-secondary">
              {t('parameters:inavSetup.field.escProtocol')}
              <select className={input} value={draft[PROTOCOL]} onChange={(e) => change(PROTOCOL, e.target.value)}>
                {(board.settings[PROTOCOL]?.table ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          )}
          {field('motor_pwm_rate', 'pwmRate')}
        </div>
      </div>

      <div className={card}>
        <h3 className="text-sm font-semibold text-content">{t('parameters:inavSetup.batteryTitle')}</h3>
        {toggle(FEATURE_VBAT, 'voltageMonitor')}
        {toggle(FEATURE_CURRENT_METER, 'currentMonitor')}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{BATTERY.map((f) => field(f.name, f.key))}</div>
      </div>

      {motors > 0 && (
        <div className={card}>
          <h3 className="text-sm font-semibold text-content">{t('parameters:inavSetup.motorTitle')}</h3>
          <p className="text-xs text-red-400">{t('parameters:inavSetup.motorWarning')}</p>
          {refusal && <p className="text-xs text-amber-400">{t(`parameters:inavSetup.refused.${refusal}`)}</p>}
          {outdated && <p className="text-xs text-amber-400">{t('parameters:inavSetup.restartNeeded')}</p>}
          {!outputsOn && <p className="text-xs text-content-secondary">{t('parameters:inavSetup.outputsOff')}</p>}
          <label className="flex items-center gap-2 text-sm text-content">
            <input type="checkbox" checked={propsOff} onChange={(e) => {
              setPropsOff(e.target.checked);
              if (!e.target.checked) void window.electronAPI.mspMotorTest?.(null, 1000);
            }} />
            {t('parameters:inavSetup.propsOff')}
          </label>
          <label className="block text-xs text-content-secondary">
            {t('parameters:inavSetup.testThrottle', { percent: (pulse - 1000) / 10 })}
            <input type="range" min={1050} max={1300} step={10} value={pulse} onChange={(e) => setPulse(Number(e.target.value))} className="w-full" />
          </label>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: Math.min(motors, 8) }, (_, i) => (
              <button key={i} className={button} disabled={!propsOff || !outputsOn || outdated} onClick={() => void spin(i)}>
                {t('parameters:inavSetup.motor', { number: i + 1 })}
              </button>
            ))}
            <button className={button} onClick={() => void window.electronAPI.mspMotorTest?.(null, 1000)}>{t('parameters:inavSetup.stopAll')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
