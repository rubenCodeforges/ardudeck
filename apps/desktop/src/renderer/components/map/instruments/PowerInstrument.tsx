/**
 * Power: live current and power, with used capacity, voltage under load, peak, average and
 * time left around them. A monitor without a current sensor says so; 0.0 A is a reading.
 * The dial keeps the scale the pilot chose. Amber and red come only from a limit the pilot or
 * the vehicle set, never from an invented maximum.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RoundGauge, GAUGE_COLORS, gaugeArcPath, gaugePoint, valueToAngle, type GaugeScale } from './RoundGauge';
import { NumericReadout } from './NumericReadout';
import { FillBehind, gaugeTint } from './ReadoutPrimitives';
import { ReadoutView, type ReadoutTreatment } from './CompactReadout';
import { Card, mono } from './SensorInstruments';
import { BatteryMonitorBadge, useSeveralBatteries, type MapInstrumentDef, type MapInstrumentVariant } from './registry';
import { AMBER_SHARE, POWER_SCALES_A, fmtAmps, fmtDuration, usePower, usePowerPrefsKey, usePowerPrefsStore, useVehicleLimitA, type Power } from './usePower';

function dialScale(p: Power): GaugeScale {
  const max = p.scaleA;
  const zones = [
    { from: p.limitA * AMBER_SHARE, to: Math.min(max, p.limitA), color: GAUGE_COLORS.amber },
    { from: p.limitA, to: max, color: GAUGE_COLORS.red },
  ];
  return {
    min: 0,
    max,
    startAngle: -135,
    endAngle: 135,
    zones: p.limitA > 0 ? zones.filter((z) => z.from < z.to) : undefined,
    majorTicks: [0, max / 2, max],
    minorTicks: [max / 4, (max * 3) / 4],
  };
}

function usePowerLabel(fixedMonitor: number | null): string {
  const { t } = useTranslation();
  return fixedMonitor === null ? t('map:power.dialTag') : t('map:power.dialTagN', { n: fixedMonitor + 1 });
}

const LEVEL_COLOR = { ok: null, near: GAUGE_COLORS.amber, over: GAUGE_COLORS.red } as const;
const valueColor = (p: Power): string => (p.known ? LEVEL_COLOR[p.level] ?? GAUGE_COLORS.text : GAUGE_COLORS.textDim);
const barColor = (p: Power): string => LEVEL_COLOR[p.level] ?? GAUGE_COLORS.teal;

function PowerDial({ monitorId }: { monitorId: number | null }): JSX.Element {
  const { t } = useTranslation();
  const p = usePower(monitorId);
  const label = usePowerLabel(monitorId);
  const scale = dialScale(p);
  const used = usedText(p);
  const packs = useSeveralBatteries() && monitorId === null;
  const peakAngle = p.peakA !== null && p.peakA > 0 ? valueToAngle(p.peakA, scale) : null;
  const [px1, py1] = gaugePoint(45, peakAngle ?? 0);
  const [px2, py2] = gaugePoint(36, peakAngle ?? 0);
  return (
    <RoundGauge
      label={label}
      scale={p.sensed ? scale : undefined}
      svgContent={p.sensed && (
        <>
          <path d={gaugeArcPath(36.5, scale.startAngle, scale.endAngle)} fill="none" stroke={GAUGE_COLORS.textDim} strokeWidth="4" opacity="0.18" />
          {p.known && p.amps > 0 && (
            <path d={gaugeArcPath(36.5, scale.startAngle, valueToAngle(p.amps, scale))} fill="none" stroke={barColor(p)} strokeWidth="4" />
          )}
          {peakAngle !== null && <line x1={px1} y1={py1} x2={px2} y2={py2} stroke={GAUGE_COLORS.text} strokeWidth="2" />}
          <text x={52} y={26} textAnchor="middle" fontSize="7.5" fontWeight={p.limitA > 0 ? 700 : 400} fill={p.limitA > 0 ? GAUGE_COLORS.red : GAUGE_COLORS.textDim}>
            {p.limitA > 0 ? t('map:power.limitShort', { a: trimAmps(p.limitA) }) : trimAmps(scale.max / 2)}
          </text>
        </>
      )}
    >
      {p.sensed ? (
        <>
          <span className="mt-1.5 text-[19px] font-semibold leading-none" style={{ color: valueColor(p) }}>
            {p.known ? fmtAmps(p.amps) : '--'}
            <span className="ml-0.5 text-[9px] font-normal" style={{ color: GAUGE_COLORS.textDim }}>A</span>
          </span>
          <span className="mt-1 text-[12px] font-semibold leading-none" style={{ color: valueColor(p) }}>
            {p.known ? Math.round(p.watts) : '--'}
            <span className="ml-0.5 text-[8px] font-normal" style={{ color: GAUGE_COLORS.textDim }}>W</span>
          </span>
          {!packs && <span className="mt-1 text-[9px] leading-none whitespace-nowrap" style={{ color: GAUGE_COLORS.textDim }}>
            {used || (p.fresh ? `${p.volts.toFixed(1)}V` : '--')}
          </span>}
        </>
      ) : (
        <span className="max-w-[64px] text-center font-sans text-[10px] font-medium leading-tight" style={{ color: GAUGE_COLORS.textDim }}>{t('map:power.noSensor')}</span>
      )}
      {monitorId === null && <BatteryMonitorBadge className="mt-1" />}
    </RoundGauge>
  );
}

function PowerNumeric({ monitorId }: { monitorId: number | null }): JSX.Element {
  const { t } = useTranslation();
  const p = usePower(monitorId);
  const label = usePowerLabel(monitorId);
  return (
    <NumericReadout
      label={label}
      value={p.known ? fmtAmps(p.amps) : '--'}
      valueCh={4}
      unit="A"
      second={p.known ? { value: String(Math.round(p.watts)), unit: 'W', ch: 4 } : undefined}
      sub={p.sensed ? [p.fresh ? `${p.volts.toFixed(1)}V` : '', usedText(p), p.limitA > 0 ? t('map:power.limitShort', { a: trimAmps(p.limitA) }) : ''].filter(Boolean).join('  ') : t('map:power.noSensor')}
      valueClassName={p.level === 'over' ? 'text-[var(--gauge-red)]' : p.level === 'near' ? 'text-[var(--gauge-amber)]' : undefined}
      footer={monitorId === null ? <BatteryMonitorBadge className="mt-1" /> : undefined}
    />
  );
}

function Stat({ label, value, unit }: { label: string; value: string | null; unit?: string }): JSX.Element {
  return (
    <div>
      <div className="text-[8.5px] leading-none" style={{ color: GAUGE_COLORS.textDim }}>{label}</div>
      <div className={`${mono} mt-[3px] text-[12px] font-semibold`} style={{ color: value === null ? GAUGE_COLORS.textDim : GAUGE_COLORS.text }}>
        {value ?? '--'}
        {value !== null && unit && <span className="ml-0.5 text-[8.5px] font-normal" style={{ color: GAUGE_COLORS.textDim }}>{unit}</span>}
      </div>
    </div>
  );
}

function PowerCard({ monitorId }: { monitorId: number | null }): JSX.Element {
  const { t } = useTranslation();
  const p = usePower(monitorId);
  const label = usePowerLabel(monitorId);
  const amps = (a: number | null): string | null => (a === null ? null : fmtAmps(a));
  return (
    <Card label={label} width={204} right={monitorId === null ? <BatteryMonitorBadge /> : undefined}>
      <div className="flex items-baseline gap-1">
        <span className={`${mono} text-[26px] font-bold`} style={{ color: valueColor(p) }}>{p.known ? fmtAmps(p.amps) : '--'}</span>
        <span className="text-[11px]" style={{ color: GAUGE_COLORS.textDim }}>A</span>
        <span className={`${mono} ml-auto text-[20px] font-bold`} style={{ color: valueColor(p) }}>{p.known ? Math.round(p.watts) : '--'}</span>
        <span className="text-[11px]" style={{ color: GAUGE_COLORS.textDim }}>W</span>
      </div>
      {!p.sensed && <div className="mt-1.5 text-[10px] leading-snug" style={{ color: GAUGE_COLORS.textDim }}>{t('map:power.noSensorHint')}</div>}
      {p.sensed && p.limitA > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <FillBehind
            fraction={p.known ? p.amps / p.limitA : 0}
            fill={barColor(p)}
            trough={gaugeTint(GAUGE_COLORS.bezelEdge, 50)}
            edge="transparent"
            style={{ height: 5, flex: 1 }}
          />
          <span className={`${mono} text-[8.5px]`} style={{ color: GAUGE_COLORS.textDim }}>{t('map:power.limit', { a: trimAmps(p.limitA) })}</span>
        </div>
      )}
      <div className="mt-2.5 grid grid-cols-3 gap-x-3 gap-y-2">
        <Stat label={t('map:power.used')} value={p.usedMah === null ? null : String(Math.round(p.usedMah))} unit="mAh" />
        <Stat label={t('map:power.voltage')} value={p.fresh ? p.volts.toFixed(1) : null} unit="V" />
        <Stat label={t(p.reserveMah > 0 ? 'map:power.left' : 'map:power.leftToEmpty')} value={p.timeLeftS === null ? null : `~${fmtDuration(p.timeLeftS)}`} />
        <Stat label={t('map:power.peak')} value={p.sensed ? amps(p.peakA) : null} unit="A" />
        <Stat label={t('map:power.average')} value={p.sensed ? amps(p.avgA) : null} unit="A" />
        <Stat label={t('map:power.charge')} value={p.remainingPct === null ? null : String(Math.round(p.remainingPct))} unit="%" />
      </div>
    </Card>
  );
}

function usedText(p: Power): string {
  return p.usedMah === null ? '' : `${Math.round(p.usedMah)}mAh`;
}

function trimAmps(a: number): string {
  return String(Number(a.toFixed(1)));
}

function PowerCompact({ monitorId, treatment }: { monitorId: number | null; treatment: ReadoutTreatment }): JSX.Element {
  const { t } = useTranslation();
  const p = usePower(monitorId);
  const tag = monitorId === null ? t('map:power.tag') : t('map:power.tagN', { n: monitorId + 1 });
  const volts = p.fresh ? `${p.volts.toFixed(1)}V` : '';
  // The tile and the narrow column have no room for both.
  const detail = treatment === 'cell' ? usedText(p) || volts : [volts, usedText(p)].filter(Boolean).join('  ');
  return (
    <ReadoutView
      treatment={treatment}
      r={{
        tag,
        value: p.known ? `${fmtAmps(p.amps)}A` : '--',
        valueCh: 5,
        second: p.known ? `${Math.round(p.watts)}W` : undefined,
        secondCh: 5,
        detail: p.sensed ? detail : t('map:power.noSensorShort'),
        fraction: p.sensed && p.limitA > 0 ? p.amps / p.limitA : null,
        limit: p.sensed && p.limitA > 0 ? t('map:power.limitShort', { a: trimAmps(p.limitA) }) : undefined,
        known: p.known,
        color: p.known ? barColor(p) : GAUGE_COLORS.textDim,
      }}
    />
  );
}

const inputClass = 'h-8 w-24 rounded-md border border-subtle bg-surface-input px-2 text-sm text-content tabular-nums';

function PowerSettings({ monitorId }: { monitorId: number | null }): JSX.Element {
  const { t } = useTranslation();
  const p = usePower(monitorId);
  const key = usePowerPrefsKey(p.monitorId);
  const prefs = usePowerPrefsStore((s) => s.prefs[key]);
  const patch = usePowerPrefsStore((s) => s.patch);
  const vehicle = useVehicleLimitA(p.monitorId);
  // What is being typed: 105 passes through 10, which is one of the buttons.
  const [draft, setDraft] = useState<string | null>(null);
  const chosen = prefs?.scaleA;
  const custom = chosen !== undefined && !POWER_SCALES_A.includes(chosen);
  const amps = (raw: string): number | undefined => (Number(raw) > 0 ? Number(raw) : undefined);
  const chip = (on: boolean): string => `h-8 px-3 rounded-md text-sm border tabular-nums ${on ? 'border-blue-500 bg-blue-500/15 text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`;
  const label = 'block text-[11px] font-medium text-content-secondary mb-1.5';
  return (
    <div className="space-y-4 p-1">
      <div>
        <span className={label}>{t('map:power.scale')}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={chip(chosen === undefined)} aria-pressed={chosen === undefined} onClick={() => patch(key, { scaleA: undefined })}>{t('map:power.autoScale')}</button>
          {POWER_SCALES_A.map((a) => (
            <button key={a} type="button" className={chip(chosen === a)} aria-pressed={chosen === a} onClick={() => patch(key, { scaleA: a })}>{a} A</button>
          ))}
          <input
            type="number"
            min={1}
            value={draft ?? (custom ? chosen : '')}
            placeholder={t('map:power.custom')}
            aria-label={t('map:power.custom')}
            onChange={(e) => { setDraft(e.target.value); patch(key, { scaleA: amps(e.target.value) }); }}
            onBlur={() => setDraft(null)}
            className={inputClass}
          />
        </div>
      </div>
      <div>
        <label className={label} htmlFor={`power-limit-${key}`}>{t('map:power.limitLabel')}</label>
        <div className="flex items-center gap-2">
          <input
            id={`power-limit-${key}`}
            type="number"
            min={0}
            value={prefs?.limitA ?? ''}
            placeholder={vehicle > 0 ? trimAmps(vehicle) : ''}
            onChange={(e) => patch(key, { limitA: amps(e.target.value) })}
            className={inputClass}
          />
          <span className="text-sm text-content-secondary">A</span>
        </div>
        <p className="mt-2 text-xs text-content-secondary">
          {vehicle > 0 ? t('map:power.vehicleLimit', { a: trimAmps(vehicle) }) : t('map:power.noVehicleLimit')}
        </p>
      </div>
    </div>
  );
}

/** The faces of one power instrument: a fixed monitor, or null for the primary battery. */
export function powerParts(monitorId: number | null): Pick<MapInstrumentDef, 'round' | 'Component' | 'NumericComponent' | 'variants' | 'Settings' | 'settingsWidth'> {
  const compact = (treatment: ReadoutTreatment): MapInstrumentVariant => ({
    id: treatment,
    labelKey: `map:instrumentDisplay.${treatment}`,
    Component: () => <PowerCompact monitorId={monitorId} treatment={treatment} />,
  });
  return {
    round: true,
    Component: () => <PowerDial monitorId={monitorId} />,
    NumericComponent: () => <PowerNumeric monitorId={monitorId} />,
    variants: [
      { id: 'card', labelKey: 'map:instrumentDisplay.card', Component: () => <PowerCard monitorId={monitorId} /> },
      compact('strip'), compact('vstrip'), compact('cell'), compact('inline'),
    ],
    Settings: () => <PowerSettings monitorId={monitorId} />,
    settingsWidth: 340,
  };
}
