// iNav filters and fixed-wing autotune, edited by setting name. A setting the board does not have is not shown.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InavReadProblem } from './InavReadProblem';
import { useInavDraft } from './useInavDraft';

const SETTINGS = {
  filters: [
    'gyro_main_lpf_hz', 'gyro_filter_mode', 'dterm_lpf_hz', 'dterm_lpf_type',
    'dynamic_gyro_notch_enabled', 'dynamic_gyro_notch_mode', 'dynamic_gyro_notch_q', 'dynamic_gyro_notch_min_hz',
    'setpoint_kalman_enabled', 'setpoint_kalman_q',
    'rpm_gyro_filter_enabled', 'rpm_gyro_harmonics', 'rpm_gyro_min_hz', 'rpm_gyro_q',
  ],
  autotune: ['fw_autotune_min_stick', 'fw_autotune_rate_adjustment', 'fw_autotune_max_rate_deflection'],
} as const;

/** Permanent box id of AUTO TUNE. */
const AUTO_TUNE_BOX = 21;

export function InavSettingsTab({ kind }: { kind: keyof typeof SETTINGS }) {
  const { t } = useTranslation();
  const { board, draft, change, problem, retry } = useInavDraft({
    id: `inav-${kind}`,
    label: t(`parameters:mspConfigView.tabs.${kind}`),
    names: SETTINGS[kind],
  });
  const [hasSwitch, setHasSwitch] = useState<boolean | null>(null);

  useEffect(() => {
    if (kind !== 'autotune') return;
    void (window.electronAPI.mspGetModeRanges() as Promise<Array<{ boxId: number; rangeStart: number; rangeEnd: number }> | null>)
      .then((ranges) => setHasSwitch(ranges ? ranges.some((r) => r.boxId === AUTO_TUNE_BOX && r.rangeEnd > r.rangeStart) : null));
  }, [kind]);

  if (!board || problem) return <InavReadProblem problem={problem} onRetry={() => void retry()} />;

  return (
    <div className="space-y-4">
      {kind === 'autotune' && (
        <div className="rounded-xl border border-subtle bg-surface p-4 space-y-2 text-sm text-content-secondary">
          <p>{t('parameters:inavTuning.autotuneHow')}</p>
          {hasSwitch !== null && (
            <p className={hasSwitch ? 'text-green-400' : 'text-amber-400'}>
              {t(hasSwitch ? 'parameters:inavTuning.autotuneAssigned' : 'parameters:inavTuning.autotuneUnassigned')}
            </p>
          )}
        </div>
      )}

      <div className="rounded-xl border border-subtle bg-surface p-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Object.entries(board.settings).map(([name, setting]) => (
          <label key={name} className="block text-xs text-content-secondary">
            {t(`parameters:inavTuning.setting.${name}`)}
            {setting.table ? (
              <select
                className="w-full rounded-lg border border-subtle bg-surface-input px-2 py-1.5 text-sm text-content"
                value={draft[name]}
                onChange={(e) => change(name, e.target.value)}
              >
                {setting.table.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : (
              <input
                type="number"
                min={setting.min}
                max={setting.max}
                className="w-full rounded-lg border border-subtle bg-surface-input px-2 py-1.5 text-sm text-content"
                value={draft[name]}
                onChange={(e) => change(name, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>

    </div>
  );
}
