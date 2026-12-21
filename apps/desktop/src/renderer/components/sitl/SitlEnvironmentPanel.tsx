/**
 * SITL Environment Simulation Panel
 *
 * Wind (speed, direction, turbulence) and battery, applied live to whatever
 * physics the running SITL uses:
 * - ArduPilot's built-in physics reads the SIM_WIND_* / SIM_BATT_VOLTAGE parameters.
 * - ArduDeck's engine ignores those (SITL runs -M JSON), so the same values go
 *   over the engine's control socket; battery charge is engine-only.
 * - Another external simulator owns its own environment: the panel says so and
 *   shows no controls that would do nothing.
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { useSimParam } from '../../hooks/useSimParam';
import { useSimStateStore } from '../../stores/sim-state-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useParameterStore } from '../../stores/parameter-store';
import { offerTourOnAppear } from '../../stores/tours-store';
import { useSettingsStore } from '../../stores/settings-store';
import { ui } from '../ui/ui-hooks';

type Physics = { kind: 'builtin' } | { kind: 'engine'; wsPort: number } | { kind: 'external'; host: string };

/** What the running SITL takes its physics from; built-in when ArduDeck did not start it. */
function usePhysics(): Physics {
  const [physics, setPhysics] = useState<Physics>({ kind: 'builtin' });
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const st = await window.electronAPI.ardupilotSitlGetStatus();
        if (cancelled) return;
        const next: Physics = st.isRunning && typeof st.simStateWsPort === 'number'
          ? { kind: 'engine', wsPort: st.simStateWsPort }
          : st.isRunning && st.externalPhysics
            ? { kind: 'external', host: st.externalPhysics.host }
            : { kind: 'builtin' };
        setPhysics((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      } catch {
        /* retried on the next poll */
      }
    };
    void poll();
    const timer = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);
  return physics;
}

/** Engine battery controls: not SITL parameters, so held here across remounts. 0 = follow the model. */
const useEngineBattery = create<{ voltage: number; chargePct: number; set: (p: Partial<{ voltage: number; chargePct: number }>) => void }>((set) => ({
  voltage: 0,
  chargePct: 100,
  set: (p) => set(p),
}));

/** ArduPilot's SIM_WIND_DIR is where the wind comes FROM; the engine wants the NED velocity it blows WITH. */
function windNed(speed: number, fromDeg: number): [number, number, number] {
  const rad = (fromDeg * Math.PI) / 180;
  return [-speed * Math.cos(rad), -speed * Math.sin(rad), 0];
}

/** Slim slider with its label and value on one line. */
function Control({ label, value, display, min, max, step, onChange, tone, tip, adornment }: {
  label: string; value: number; display: string; min: number; max: number; step: number;
  onChange: (v: number) => void; tone: 'wind' | 'battery'; tip?: string; adornment?: React.ReactNode;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const color = tone === 'wind' ? '#06b6d4' : '#f59e0b';
  return (
    <label className="block" data-tip={tip}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="truncate text-[11px] text-content-secondary">{label}</span>
        {adornment && <span className="ml-auto self-center">{adornment}</span>}
        <span className="shrink-0 font-mono text-xs tabular-nums text-content">{display}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="env-range h-1.5 w-full cursor-pointer appearance-none rounded-full"
        style={{ background: `linear-gradient(to right, ${color} ${pct}%, var(--color-surface-raised, rgba(127,127,127,0.25)) ${pct}%)`, accentColor: color }}
      />
    </label>
  );
}

const CARDINALS = ['N', 'E', 'S', 'W'] as const; // i18n-exempt: compass points

/** Beaufort number for a wind speed in m/s (upper bounds of forces 0..11). */
function beaufort(ms: number): number {
  const limits = [0.5, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
  const i = limits.findIndex((l) => ms < l);
  return i === -1 ? 12 : i;
}

const PRESETS = [
  { id: 'calm', speed: 0, turb: 0 },
  { id: 'breeze', speed: 5, turb: 0.5 },
  { id: 'gusty', speed: 9, turb: 3 },
  { id: 'storm', speed: 20, turb: 6 },
] as const;

/** Turbulence drawn as a wave: amplitude and choppiness follow the intensity. */
function TurbulenceWave({ intensity }: { intensity: number }) {
  // Floor the amplitude so light turbulence still reads as a ripple, not a flat line.
  const amp = intensity > 0 ? (0.3 + 0.7 * Math.min(1, intensity / 6)) * 6 : 0;
  const freq = 2 + Math.min(1, intensity / 10) * 5;
  const pts = Array.from({ length: 49 }, (_, i) => {
    const x = (i / 48) * 60;
    const y = 8 - amp * Math.sin((i / 48) * Math.PI * 2 * freq) * (0.6 + 0.4 * Math.sin(i * 1.7));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg width={60} height={16} viewBox="0 0 60 16" className="shrink-0">
      <polyline points={pts} fill="none" stroke="#06b6d4" strokeWidth={1.4} strokeLinecap="round" opacity={intensity > 0 ? 1 : 0.35} />
    </svg>
  );
}

/** Wind dial: drag around the ring to set where the wind comes from; speed in the middle. */
function WindDial({ speed, fromDeg, headingDeg, onFrom, fromLabel }: { speed: number; fromDeg: number; headingDeg: number; onFrom: (deg: number) => void; fromLabel: string }) {
  const size = 148;
  const c = size / 2;
  const r = c - 10;
  const setFromPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (box.left + box.width / 2);
    const dy = e.clientY - (box.top + box.height / 2);
    const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    onFrom(Math.round(((deg + 360) % 360) / 5) * 5 % 360);
  };
  const calm = speed < 0.05;
  const rad = (fromDeg * Math.PI) / 180;
  const pt = (rr: number, d = rad) => [c + rr * Math.sin(d), c - rr * Math.cos(d)] as const;
  const [fx, fy] = pt(r);
  const [tx, ty] = pt(r - 20, rad + Math.PI);
  return (
    <svg
      width={size} height={size} viewBox={`0 0 ${size} ${size}`}
      className="mx-auto block cursor-grab touch-none select-none active:cursor-grabbing"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFromPointer(e); }}
      onPointerMove={(e) => { if (e.buttons & 1) setFromPointer(e); }}
    >
      <circle cx={c} cy={c} r={r} className="fill-surface-raised stroke-subtle" strokeWidth={1} />
      {Array.from({ length: 36 }, (_, i) => {
        const d = (i * 10 * Math.PI) / 180;
        const major = i % 9 === 0;
        const [x1, y1] = pt(r - (major ? 9 : 5), d);
        const [x2, y2] = pt(r - 1, d);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" className="text-content-tertiary" strokeWidth={major ? 1.6 : 1} />;
      })}
      {CARDINALS.map((n, i) => {
        const [x, y] = pt(r - 25, (i * Math.PI) / 2);
        return <text key={n} x={x} y={y + 3.5} textAnchor="middle" className="fill-content-tertiary" fontSize={9} fontWeight={600}>{n}</text>;
      })}
      {!calm && (() => {
        // Downwind: a bold chevron just inside the ring, opposite the source dot. Centre stays clear for the readout.
        const to = rad + Math.PI;
        const tip = pt(r - 12, to);
        const l = pt(r - 26, to - 0.2);
        const rr = pt(r - 26, to + 0.2);
        const tail = pt(r - 14, rad);
        return (
          <>
            <path d={`M ${tip[0]} ${tip[1]} L ${l[0]} ${l[1]} L ${rr[0]} ${rr[1]} Z`} fill="#06b6d4" />
            <line x1={fx} y1={fy} x2={tail[0]} y2={tail[1]} stroke="#06b6d4" strokeWidth={2.5} strokeLinecap="round" />
          </>
        );
      })()}
      {(() => {
        // Vehicle heading: a small aircraft chevron on the ring, so crosswind reads at a glance.
        const h = (headingDeg * Math.PI) / 180;
        const nose = pt(r - 2, h);
        const tail = pt(r - 2, h + Math.PI);
        const tip = pt(r + 4, h);
        const l = pt(r - 12, h - 0.13);
        const rr = pt(r - 12, h + 0.13);
        const back = pt(r - 7, h);
        return (
          <g className="text-content" pointerEvents="none">
            <line x1={tail[0]} y1={tail[1]} x2={nose[0]} y2={nose[1]} stroke="currentColor" strokeWidth={1} strokeDasharray="3 3" opacity={0.45} />
            <path d={`M ${tip[0]} ${tip[1]} L ${l[0]} ${l[1]} L ${back[0]} ${back[1]} L ${rr[0]} ${rr[1]} Z`} fill="currentColor" />
          </g>
        );
      })()}
      <circle cx={fx} cy={fy} r={6.5} fill="#06b6d4" stroke="white" strokeWidth={2} />
      <text x={c} y={c + 2} textAnchor="middle" className="fill-content" fontSize={22} fontWeight={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
        {speed.toFixed(1)}
      </text>
      <text x={c} y={c + 16} textAnchor="middle" className="fill-content-secondary" fontSize={10}>m/s</text>
      <text x={c} y={c + 29} textAnchor="middle" className="fill-content-tertiary" fontSize={9}>{fromLabel}</text>
    </svg>
  );
}

/** Battery glyph: fill follows charge, the label shows a pinned voltage or that the model drives it. */
function BatteryGlyph({ chargePct, label, pinned }: { chargePct: number | null; label: string; pinned: boolean }) {
  const fill = chargePct === null ? 100 : Math.max(0, Math.min(100, chargePct));
  const color = pinned ? '#f59e0b' : fill > 30 ? '#10b981' : fill > 15 ? '#f59e0b' : '#ef4444';
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-7 w-14 shrink-0 rounded-md border-2 border-content-tertiary p-0.5">
        <div className="h-full rounded-sm transition-[width]" style={{ width: `${fill}%`, background: color }} />
        <div className="absolute -right-1.5 top-1/2 h-3 w-1 -translate-y-1/2 rounded-r bg-content-tertiary" />
      </div>
      <span className="text-sm font-semibold tabular-nums text-content">{label}</span>
    </div>
  );
}

export default function SitlEnvironmentPanel({ bare = false }: { bare?: boolean }) {
  const { t } = useTranslation();
  const physics = usePhysics();
  const engine = physics.kind === 'engine';
  const engineWsPort = engine ? physics.wsPort : null;
  const engineStatus = useSimStateStore((s) => s.status);
  const engineBattery = useEngineBattery();

  const tourPromptsOn = useSettingsStore((st) => st.tourPromptsEnabled);
  useEffect(() => {
    const timer = setTimeout(() => offerTourOnAppear('sitl-environment-v013', tourPromptsOn), 1200);
    return () => clearTimeout(timer);
  }, [tourPromptsOn]);
  const heading = useTelemetryStore((st) => st.vfrHud.heading);
  const seenWind = useTelemetryStore((st) => st.wind);
  const liveBatt = useTelemetryStore((st) => st.battery);
  const capacityMah = useParameterStore((st) => st.parameters.get('BATT_CAPACITY')?.value ?? 0);
  const cells = liveBatt.voltage > 1 ? Math.max(1, Math.round(liveBatt.voltage / 3.85)) : 0;
  const minutesLeft = liveBatt.current > 0.5 && capacityMah > 0 && liveBatt.remaining >= 0
    ? Math.round(((liveBatt.remaining / 100) * (capacityMah / 1000) / liveBatt.current) * 60)
    : null;
  const wind = {
    speed: useSimParam('SIM_WIND_SPD', 0),
    direction: useSimParam('SIM_WIND_DIR', 180),
    turbulence: useSimParam('SIM_WIND_TURB', 0),
  };

  const battery = {
    voltage: useSimParam('SIM_BATT_VOLTAGE', 0),
  };

  const anyAvailable = engine || wind.speed.available || wind.direction.available || battery.voltage.available;

  // The engine's control socket is the same one the 3D world uses; open it while this panel is up.
  useEffect(() => {
    if (engineWsPort !== null) useSimStateStore.getState().connect(engineWsPort);
  }, [engineWsPort, engineStatus]);

  // Push to the engine on every change and again whenever its socket (re)opens.
  const speed = wind.speed.value;
  const dir = wind.direction.value;
  const turb = wind.turbulence.value;
  useEffect(() => {
    if (!engine || engineStatus !== 'connected') return;
    const timer = setTimeout(() => {
      useSimStateStore.getState().setWind({ steady: windNed(speed, dir), intensity: turb });
    }, 150);
    return () => clearTimeout(timer);
  }, [engine, engineStatus, speed, dir, turb]);
  useEffect(() => {
    if (!engine || engineStatus !== 'connected') return;
    const timer = setTimeout(() => {
      useSimStateStore.getState().sendControl({ type: 'set_battery', voltage: engineBattery.voltage, soc: engineBattery.chargePct / 100 });
    }, 150);
    return () => clearTimeout(timer);
  }, [engine, engineStatus, engineBattery.voltage, engineBattery.chargePct]);

  const handleReset = useCallback(() => {
    wind.speed.setValue(0);
    wind.direction.setValue(180);
    wind.turbulence.setValue(0);
    if (engine) engineBattery.set({ voltage: 0, chargePct: 100 });
    else battery.voltage.setValue(0);
  }, [wind.speed, wind.direction, wind.turbulence, battery.voltage, engine, engineBattery]);

  if (physics.kind === 'external') {
    const note = (
      <div className="flex h-full items-center justify-center p-4 text-center text-xs text-content-secondary">
        {t('sitl:environmentPanel.externalPhysics', { host: physics.host })}
      </div>
    );
    return bare ? note : <div className="bg-surface-input border border-subtle rounded-lg">{note}</div>;
  }

  if (!anyAvailable) {
    return bare ? (
      <div className="flex items-center justify-center h-full text-xs text-content-tertiary">
        {t('sitl:environmentPanel.connectToControl')}
      </div>
    ) : null;
  }

  const pinnedV = engine ? engineBattery.voltage : battery.voltage.value;
  const content = (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <svg className="h-4 w-4 shrink-0 text-cyan-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2 15c2-1 4 1 6 0s4-3 6-2 4 2 6 1M2 19c2-1 4 1 6 0s4-3 6-2 4 2 6 1M2 11c2-1 4 1 6 0s4-3 6-2 4 2 6 1" />
        </svg>
        <h3 className="min-w-0 flex-1 truncate whitespace-nowrap text-sm font-semibold text-content">{t('sitl:environmentPanel.title')}</h3>
        <button {...ui('button', { variant: 'ghost' })}
          onClick={handleReset}
          className="shrink-0 rounded px-2 py-1 text-[11px] text-content-secondary hover:bg-surface-raised hover:text-content"
        >
          {t('common:reset')}
        </button>
      </div>
      <div data-tour="env-physics" className="flex items-center gap-1.5 text-[11px] text-content-secondary" data-tip={engine && engineStatus !== 'connected' ? t('sitl:environmentPanel.engineConnecting') : undefined}>
        <span className={`h-1.5 w-1.5 rounded-full ${engine && engineStatus !== 'connected' ? 'bg-amber-500' : 'bg-emerald-500'}`} />
        {engine ? t('sitl:environmentPanel.physicsEngine') : t('sitl:environmentPanel.physicsBuiltin')}
      </div>

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(210px,1fr))]">
        <section className={`rounded-xl border border-subtle bg-surface p-3 ${!(engine || wind.speed.available) ? 'pointer-events-none opacity-40' : ''}`}>
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-content-secondary">{t('common:wind')}</div>
          <div data-tour="env-presets" className="mb-2 flex gap-0.5 rounded-lg bg-surface-raised p-0.5">
            {PRESETS.map((p) => {
              const active = Math.abs(wind.speed.value - p.speed) < 0.01 && Math.abs(wind.turbulence.value - p.turb) < 0.01;
              return (
                <button {...ui('chip', { active })}
                  key={p.id}
                  onClick={() => { wind.speed.setValue(p.speed); wind.turbulence.setValue(p.turb); }}
                  className={`min-w-0 flex-1 whitespace-nowrap rounded-md py-1 text-center text-[10px] font-medium transition-colors ${active ? 'bg-cyan-500 text-white' : 'text-content-secondary hover:text-content'}`}
                >
                  {t(`sitl:environmentPanel.preset.${p.id}`)}
                </button>
              );
            })}
            <span className={`min-w-0 flex-1 whitespace-nowrap rounded-md py-1 text-center text-[10px] font-medium ${PRESETS.some((p) => Math.abs(wind.speed.value - p.speed) < 0.01 && Math.abs(wind.turbulence.value - p.turb) < 0.01) ? 'text-content-tertiary' : 'bg-cyan-500 text-white'}`}>
              {t('sitl:environmentPanel.preset.custom')}
            </span>
          </div>
          <div data-tour="env-wind-dial">
          <WindDial
            speed={wind.speed.value}
            fromDeg={wind.direction.value}
            headingDeg={heading}
            onFrom={wind.direction.setValue}
            fromLabel={t('sitl:environmentPanel.fromDeg', { deg: Math.round(wind.direction.value) })}
          />
          </div>
          <div className="flex justify-center gap-3 text-[10px] text-content-tertiary">
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-cyan-500" />{t('sitl:environmentPanel.legendWind')}</span>
            <span className="inline-flex items-center gap-1">
              <svg width="9" height="9" viewBox="0 0 10 10" className="text-content"><path d="M5 0 L9 9 L5 7 L1 9 Z" fill="currentColor" /></svg>
              {t('sitl:environmentPanel.legendHeading')}
            </span>
          </div>
          <div className="mt-1 flex justify-center gap-3 text-[11px] text-content-secondary">
            <span>{t('sitl:environmentPanel.beaufort', { n: beaufort(wind.speed.value) })}</span>
            <span>{t('sitl:environmentPanel.crosswind', { v: Math.abs(wind.speed.value * Math.sin(((wind.direction.value - heading) * Math.PI) / 180)).toFixed(1) })}</span>
          </div>
          <div className="mt-2 space-y-2.5">
            <Control label={t('common:speed')} value={wind.speed.value} display={`${wind.speed.value.toFixed(1)} m/s`} min={0} max={30} step={0.5} onChange={wind.speed.setValue} tone="wind" />
            <Control label={t('sitl:environmentPanel.turbulence')} value={wind.turbulence.value} display={wind.turbulence.value.toFixed(1)} min={0} max={10} step={0.1} onChange={wind.turbulence.setValue} tone="wind" adornment={<TurbulenceWave intensity={wind.turbulence.value} />} />
          </div>
          {seenWind && (
            <div data-tour="env-readback" className="mt-2.5 rounded-lg bg-surface-raised px-2 py-1.5 text-[11px] text-content-secondary" data-tip={t('sitl:environmentPanel.readbackHint')}>
              {t('sitl:environmentPanel.readback', { speed: seenWind.speed.toFixed(1), dir: Math.round(((seenWind.direction % 360) + 360) % 360) })}
            </div>
          )}
        </section>

        <section data-tour="env-battery" className={`rounded-xl border border-subtle bg-surface p-3 ${!(engine || battery.voltage.available) ? 'pointer-events-none opacity-40' : ''}`}>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-content-secondary">{t('common:battery')}</div>
          <BatteryGlyph
            chargePct={liveBatt.remaining >= 0 ? liveBatt.remaining : engine ? engineBattery.chargePct : null}
            pinned={pinnedV > 0}
            label={liveBatt.voltage > 0.5
              ? (!engine && pinnedV > 0 && pinnedV - liveBatt.voltage >= 0.05
                ? t('sitl:environmentPanel.liveWithSag', { v: liveBatt.voltage.toFixed(1), sag: (pinnedV - liveBatt.voltage).toFixed(1) })
                : `${liveBatt.voltage.toFixed(1)} V`)
              : pinnedV > 0 ? `${pinnedV.toFixed(1)} V` : t('sitl:environmentPanel.simulated')}
          />
          <div className="mt-2 grid grid-cols-3 gap-1 text-center">
            {[
              [t('sitl:environmentPanel.perCell', { n: cells || '-' }), cells ? `${(liveBatt.voltage / cells).toFixed(2)} V` : '--'],
              [t('sitl:environmentPanel.draw'), `${liveBatt.current.toFixed(1)} A`],
              [t('sitl:environmentPanel.timeLeft'), minutesLeft !== null ? t('sitl:environmentPanel.minutes', { n: minutesLeft }) : '--'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-surface-raised px-1 py-1">
                <div className="truncate text-[9px] uppercase tracking-wide text-content-tertiary">{k}</div>
                <div className="font-mono text-[11px] tabular-nums text-content">{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-2.5">
            {engine && (
              <Control label={t('sitl:environmentPanel.charge')} value={engineBattery.chargePct} display={`${engineBattery.chargePct.toFixed(0)} %`} min={0} max={100} step={1} onChange={(v) => engineBattery.set({ chargePct: v })} tone="battery" />
            )}
            <Control
              label={engine ? t('sitl:environmentPanel.voltageOverride') : t('sitl:environmentPanel.packVoltage')}
              value={pinnedV}
              display={pinnedV > 0 ? `${pinnedV.toFixed(1)} V` : t('sitl:environmentPanel.off')}
              min={0} max={50.4} step={0.1}
              onChange={engine ? (v) => engineBattery.set({ voltage: v }) : battery.voltage.setValue}
              tone="battery"
              tip={engine ? t('sitl:environmentPanel.voltageHint') : t('sitl:environmentPanel.packVoltageHint')}
            />
          </div>
        </section>
      </div>
    </div>
  );

  if (bare) return content;

  return (
    <div className="bg-surface-input border border-subtle rounded-lg p-3">
      {content}
    </div>
  );
}
