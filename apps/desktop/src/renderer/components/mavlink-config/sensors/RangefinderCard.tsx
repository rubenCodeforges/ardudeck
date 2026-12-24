/**
 * The rangefinders fitted to the vehicle: what each one reads now, and its
 * settings. Edits are staged and reach the vehicle through Write to Flash.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronDown, Plus, Radar, RotateCw, Trash2 } from 'lucide-react';
import { ORIENTATION_DOWN, type DistanceSensorData } from '../../../../shared/telemetry-types';
import { aboveGround, useLandedSensorHeight } from '../../../hooks/useRangefinderHeight';
import { useFlightStack } from '../../../hooks/useFlightStack';
import { useConnectionStore } from '../../../stores/connection-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { SENSOR_STALE_MS } from '../../map/proximity-sectors';
import { HardwareSetupWizard } from '../hardware-setup/HardwareSetupWizard';
import { SmallButton, useParam } from '../quick-setup-ui';
import { RangefinderPosition } from './RangefinderPosition';
import { fieldKey, positionParams, px4RangefinderParams, rangefinderPorts, readRangefinders, type FittedRangefinder, type LandedParam } from './rangefinders';

const K = 'mavlink-config:rangefinderCard';
const PX4_POSITION = 'EKF2_RNG_POS_';
const FIELD = 'w-full px-3 py-2 bg-surface-raised border rounded-lg text-sm text-content focus:outline-none focus:border-blue-500';

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The last reading from each direction, or null once it has gone quiet. */
function useReading(): (orientation: number | null) => DistanceSensorData | null {
  const down = useTelemetryStore((s) => s.rangefinder);
  const others = useTelemetryStore((s) => s.proximity);
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const now = useNow();
  return (orientation) => {
    if (!connected || orientation === null) return null;
    const r = orientation === ORIENTATION_DOWN ? down : others[orientation];
    return r && now - r.receivedAt < SENSOR_STALE_MS ? r : null;
  };
}

function useFitted() {
  const parameters = useParameterStore((s) => s.parameters);
  return useMemo(() => {
    const get = (n: string) => parameters.get(n);
    return { sensors: readRangefinders(parameters.keys(), get), ports: rangefinderPorts(get) };
  }, [parameters]);
}

/** Height above ground when the landed height is known, with what the sensor itself measures next to it. */
function Reading({ reading, landedM = 0 }: { reading: DistanceSensorData | null; landedM?: number }) {
  const { t } = useTranslation();
  const height = reading && landedM > 0 ? aboveGround(reading, landedM) : null;
  const beyond = reading !== null && reading.max > 0 && reading.distance >= reading.max - 0.01;
  const close = reading !== null && reading.distance <= reading.min + 0.01;
  const fill = reading && reading.max > 0 ? Math.min(100, Math.max(0, (reading.distance / reading.max) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline gap-2">
        <span className={`text-2xl font-mono tabular-nums ${reading ? 'text-content' : 'text-content-tertiary'}`}>
          {reading ? `${(height ?? reading).distance.toFixed(2)} m` : '--'}
        </span>
        {height && reading && <span className="text-xs text-content-secondary">{t(`${K}.aboveGround`, { m: reading.distance.toFixed(2) })}</span>}
        <span className={`text-xs ${beyond || close ? 'text-amber-600 dark:text-amber-400' : 'text-content-secondary'}`}>
          {!reading ? t(`${K}.noReading`) : beyond ? t(`${K}.beyond`) : close ? t(`${K}.tooClose`) : t(`${K}.range`, { min: reading.min, max: reading.max })}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-inset overflow-hidden">
        <div className={`h-full rounded-full ${beyond || close ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${fill}%` }} />
      </div>
    </div>
  );
}

function NumberField({ name, value, onCommit }: { name: string; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (text.trim() === '' || !Number.isFinite(v)) setText(String(value));
    else if (v !== value) onCommit(v);
  };
  return (
    <input
      id={name}
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      className={FIELD}
    />
  );
}

/** Directions a rangefinder can face (MAV_SENSOR_ORIENTATION), most used first. */
const DIRECTIONS = [25, 0, 4, 6, 2, 24, 7, 1, 5, 3];
/** Settings we explain in our own words; anything else uses the firmware's description. */
const EXPLAINED = new Set(['TYPE', 'ORIENT', 'MIN', 'MAX', 'ADDR', 'PIN', 'STOP_PIN', 'SCALING', 'OFFSET', 'FUNCTION', 'RMETRIC', 'PWRRNG', 'RECV_ID', 'SNR_MIN']);
const UNITS: Record<string, string> = { MIN: 'm', MAX: 'm', PWRRNG: 'm' };

/** One setting: a plain name, what it is for, and its control. */
function ParamField({ name }: { name: string }) {
  const { t } = useTranslation();
  const p = useParam();
  const info = useParameterStore((s) => s.metadata?.[name]);
  const meta = p.meta(name);
  const value = p.get(name);
  const key = fieldKey(name);
  const explained = key !== null && EXPLAINED.has(key);
  const values: Array<[number, string]> | null = key === 'ORIENT'
    ? DIRECTIONS.map((d) => [d, t(`${K}.direction.${d}`)])
    : meta?.values && Object.keys(meta.values).length > 0
      ? Object.entries(meta.values).map(([v, label]): [number, string] => [Number(v), label]).sort((a, b) => a[0] - b[0])
      : null;
  const unit = name.endsWith('_CM') ? 'cm' : (key && UNITS[key]) || meta?.units;
  const help = explained ? t(`${K}.field.${key}.help`) : info?.description;
  return (
    <div className="min-w-0">
      <label htmlFor={name} className="mb-1.5 block text-xs font-medium text-content" data-tip={name}>
        {explained ? t(`${K}.field.${key}.label`) : info?.humanName || name}{unit ? ` (${unit})` : ''}
      </label>
      {values ? (
        <select id={name} value={value} onChange={(e) => void p.set(name, Number(e.target.value))} className={FIELD}>
          {!values.some(([v]) => v === value) && <option value={value}>{value}</option>}
          {values.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      ) : (
        <NumberField name={name} value={value} onCommit={(v) => void p.set(name, v)} />
      )}
      {help && <p className="mt-1 text-[11px] leading-snug text-content-tertiary">{help}</p>}
    </div>
  );
}

/** What the sensor should read with the vehicle landed; one press takes it from the live reading. */
function LandedHeight({ param, reading }: { param: LandedParam; reading: DistanceSensorData | null }) {
  const { t } = useTranslation();
  const p = useParam();
  const armed = useTelemetryStore((s) => s.flight?.armed ?? false);
  const metres = p.get(param.name) / param.perMetre;
  const save = (m: number) => {
    const capped = param.maxM !== null ? Math.min(param.maxM, m) : m;
    void p.set(param.name, param.perMetre === 100 ? Math.round(capped * 100) : Math.round(capped * 100) / 100);
  };
  return (
    <div className="space-y-1.5">
      <label htmlFor={param.name} className="block text-xs font-medium text-content" data-tip={param.name}>{t(`${K}.landed.label`)} (m)</label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-28"><NumberField name={param.name} value={Math.round(metres * 100) / 100} onCommit={save} /></div>
        <SmallButton primary disabled={!reading || armed} onClick={() => { if (reading) save(reading.distance); }}>
          {reading ? t(`${K}.landed.use`, { m: reading.distance.toFixed(2) }) : t(`${K}.landed.useNone`)}
        </SmallButton>
      </div>
      <p className="text-[11px] leading-snug text-content-tertiary">{t(`${K}.landed.help`)}</p>
      {param.maxM !== null && reading && reading.distance > param.maxM && <Note warn>{t(`${K}.landed.max`, { max: param.maxM })}</Note>}
    </div>
  );
}

function Fields({ names }: { names: string[] }) {
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
      {names.map((n) => <ParamField key={n} name={n} />)}
    </div>
  );
}

function Note({ children, warn = false }: { children: string; warn?: boolean }) {
  const Icon = warn ? AlertTriangle : RotateCw;
  return (
    <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${warn ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400' : 'bg-sky-500/10 text-sky-700 dark:text-sky-300'}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {children}
    </div>
  );
}

function SensorBlock({ sensor, reading, shared, ports }: { sensor: FittedRangefinder; reading: DistanceSensorData | null; shared: boolean; ports: number[] }) {
  const { t } = useTranslation();
  const p = useParam();
  const [open, setOpen] = useState(false);
  const typeLabel = p.meta(sensor.typeParam)?.values?.[sensor.type];
  const landedHeight = useLandedSensorHeight();
  const landedM = sensor.orientation === ORIENTATION_DOWN ? landedHeight : 0;
  const needsPort = /serial|nmea/i.test(typeLabel ?? '') && ports.length === 0;
  return (
    <div className="rounded-xl border border-subtle p-4 space-y-4">
      <div className="flex items-center gap-3">
        <h4 className="min-w-0 flex-1 truncate text-sm font-medium text-content">
          {t(`${K}.sensorN`, { n: sensor.id })}{sensor.type !== 0 && typeLabel ? ` · ${typeLabel}` : ''}
        </h4>
        {sensor.type !== 0 && (
          <button
            type="button"
            onClick={() => void p.set(sensor.typeParam, 0)}
            className="flex items-center gap-1.5 text-xs text-content-secondary hover:text-red-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('common:remove')}
          </button>
        )}
      </div>
      {sensor.type === 0 ? (
        <Note>{t(`${K}.removed`)}</Note>
      ) : (
        <>
          <Reading reading={reading} landedM={shared ? 0 : landedM} />
          {shared && <Note warn>{t(`${K}.sameDirection`)}</Note>}
          {needsPort && <Note warn>{t(`${K}.noPort`)}</Note>}
          {sensor.typeChanged && <Note>{t(`${K}.typeChanged`)}</Note>}
        </>
      )}
      <Fields names={sensor.main} />
      {sensor.type !== 0 && sensor.landed && sensor.orientation === ORIENTATION_DOWN && <LandedHeight param={sensor.landed} reading={shared ? null : reading} />}
      {sensor.type !== 0 && sensor.position && (
        <RangefinderPosition
          ids={sensor.position}
          down={sensor.orientation === ORIENTATION_DOWN}
          landedM={sensor.landed ? p.get(sensor.landed.name) / sensor.landed.perMetre : null}
        />
      )}
      {sensor.more.length > 0 && (
        <div className="space-y-3">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 text-xs text-content-secondary hover:text-content">
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
            {t(`${K}.more`, { count: sensor.more.length })}
          </button>
          {open && <Fields names={sensor.more} />}
        </div>
      )}
    </div>
  );
}

function sharesDirection(sensor: FittedRangefinder, all: FittedRangefinder[]): boolean {
  return all.some((o) => o.id !== sensor.id && o.type !== 0 && o.orientation === sensor.orientation);
}

function Header({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 shrink-0 rounded-lg bg-orange-500/15 flex items-center justify-center">
        <Radar className="w-5 h-5 text-orange-500 dark:text-orange-400" />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-medium text-content">{t('mavlink-config:hardwareSetup.category.rangefinder')}</h3>
        <p className="text-xs text-content-secondary">{t('mavlink-config:quickSetup.rangefinder.hint')}</p>
      </div>
      {children}
    </div>
  );
}

export function RangefinderCard(): JSX.Element | null {
  const { t } = useTranslation();
  const stack = useFlightStack();
  const parameters = useParameterStore((s) => s.parameters);
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const { sensors, ports } = useFitted();
  const readingOf = useReading();
  const [adding, setAdding] = useState(false);
  const px4Params = useMemo(() => (stack === 'px4' ? px4RangefinderParams(parameters.keys()) : []), [stack, parameters]);

  if (stack === 'px4') {
    if (px4Params.length === 0) return null;
    const px4Position = positionParams(PX4_POSITION, (n) => parameters.get(n));
    return (
      <div className="bg-surface rounded-xl border border-subtle p-5 space-y-4">
        <Header />
        <Reading reading={readingOf(ORIENTATION_DOWN)} />
        {px4Position && <RangefinderPosition ids={px4Position} down landedM={null} />}
        <Fields names={px4Params.filter((n) => !n.startsWith(PX4_POSITION))} />
      </div>
    );
  }
  if (stack === 'inav' || parameters.size === 0) return null;

  const supported = parameters.has('RNGFND1_TYPE');
  return (
    <div className="bg-surface rounded-xl border border-subtle p-5 space-y-4">
      {adding && (
        <HardwareSetupWizard initialQuery={t('mavlink-config:hardwareSetup.category.rangefinder')} onClose={() => setAdding(false)} />
      )}
      <Header>
        {supported && (
          <SmallButton onClick={() => setAdding(true)} disabled={!connected}>
            <span className="flex items-center gap-1.5"><Plus className="h-3.5 w-3.5" />{t(`${K}.add`)}</span>
          </SmallButton>
        )}
      </Header>
      {!supported ? (
        <p className="text-sm text-content-secondary">{t('mavlink-config:hardwareSetup.notOnFirmware')}</p>
      ) : sensors.length === 0 ? (
        <p className="text-sm text-content-secondary">{t(`${K}.empty`)}</p>
      ) : (
        sensors.map((s) => (
          <SensorBlock key={s.id} sensor={s} reading={readingOf(s.orientation)} shared={sharesDirection(s, sensors)} ports={ports} />
        ))
      )}
    </div>
  );
}

/** Live distances only, for the Health page; nothing when no rangefinder is fitted. */
export function RangefinderLiveCard(): JSX.Element | null {
  const { t } = useTranslation();
  const { sensors } = useFitted();
  const readingOf = useReading();
  const stack = useFlightStack();
  const fitted = sensors.filter((s) => s.type !== 0);
  const landedM = useLandedSensorHeight();
  const px4Reading = stack === 'px4' ? readingOf(ORIENTATION_DOWN) : null;
  if (fitted.length === 0 && !px4Reading) return null;
  return (
    <div className="bg-surface rounded-xl border border-subtle p-4 space-y-4">
      <Header />
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
        {px4Reading && <Reading reading={px4Reading} />}
        {fitted.map((s) => (
          <div key={s.id} className="space-y-1">
            <div className="text-xs text-content-secondary">{t(`${K}.sensorN`, { n: s.id })}</div>
            <Reading reading={readingOf(s.orientation)} landedM={s.orientation === ORIENTATION_DOWN && !sharesDirection(s, fitted) ? landedM : 0} />
          </div>
        ))}
      </div>
    </div>
  );
}
