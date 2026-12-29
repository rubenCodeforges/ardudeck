import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Loader2, Network, Plus, RotateCcw, RotateCw, Trash2, X } from 'lucide-react';
import { useParameterStore } from '../../stores/parameter-store';
import { useFleetVehicles, type FleetVehicle } from '../../hooks/useFleet';
import { useVehicleColor } from '../../stores/vehicle-appearance-store';
import { formatParamValue } from '../../../shared/parameter-types';
import { mavTypeToVehicleType, validateParameterValue, REBOOT_REQUIRED_OVERRIDES, type ParameterMetadataStore } from '../../../shared/parameter-metadata';
import type { FleetParamReadResult, FleetParamValue, FleetParamWriteResult } from '../../../shared/fleet-param-types';
import { isCalibrationParam } from '../../../shared/calibration-params';
import { ui } from '../ui/ui-hooks';

interface Row {
  id: string;
  text: string;
}

type CellKind = 'loading' | 'unreachable' | 'missing' | 'invalid' | 'same' | 'change';

interface CellEval {
  kind: CellKind;
  current?: number;
  next?: number;
  type?: number;
  armed: boolean;
  outOfRange: boolean;
  bigChange: boolean;
  reboot: boolean;
}

const cellKey = (vehicleKey: string, paramId: string) => `${vehicleKey}|${paramId}`;
/** Calibration and ids belong to one vehicle: on the others they are written only when ticked by hand. */
const belongsToOne = (paramId: string): boolean => isCalibrationParam(paramId) || paramId === 'MAV_SYSID' || paramId === 'SYSID_THISMAV' || paramId === 'MAV_SYS_ID';
const PARAM_ID_RE = /^[A-Z0-9_]{1,16}$/;

function VehicleDot({ v }: { v: FleetVehicle }) {
  const color = useVehicleColor(v.key, v.sysid);
  return <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />;
}

/** Write edited parameters to several vehicles at once, after showing each vehicle's own current value next to the new one. */
export function FleetParamsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const vehicles = useFleetVehicles();
  const sorted = useMemo(() => [...vehicles].sort((a, b) => a.sysid - b.sysid), [vehicles]);
  const focused = sorted.find((v) => v.isActive) ?? null;
  const focusedClass = focused ? mavTypeToVehicleType(focused.mavType) : null;

  const [rows, setRows] = useState<Row[]>(() =>
    useParameterStore.getState().modifiedParameters().map((p) => ({ id: p.id, text: formatParamValue(p.value) })),
  );
  const [picked, setPicked] = useState<Set<string>>(() =>
    new Set(sorted.filter((v) => !focusedClass || mavTypeToVehicleType(v.mavType) === focusedClass).map((v) => v.key)),
  );
  const [adding, setAdding] = useState('');
  const [reads, setReads] = useState<Record<string, FleetParamReadResult>>({});
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Record<string, FleetParamWriteResult>>({});
  const [before, setBefore] = useState<Record<string, FleetParamValue>>({});
  const [writing, setWriting] = useState(false);
  const [meta, setMeta] = useState<Record<number, ParameterMetadataStore | null>>({});
  const readSeq = useRef(0);
  const [needsRestart, setNeedsRestart] = useState(false);

  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  const pickedList = useMemo(() => sorted.filter((v) => picked.has(v.key)), [sorted, picked]);
  const idsKey = ids.join(',');
  const pickedKey = pickedList.map((v) => v.key).join(',');

  useEffect(() => {
    const off = window.electronAPI?.onFleetParamsProgress?.((p) => setProgress(p));
    return () => { off?.(); };
  }, []);

  useEffect(() => {
    if (ids.length === 0 || pickedList.length === 0) return;
    const seq = ++readSeq.current;
    const timer = setTimeout(async () => {
      setReading(true);
      setProgress(null);
      try {
        if (!window.electronAPI?.fleetParamsRead) {
          setNeedsRestart(true);
          return;
        }
        const res = await window.electronAPI.fleetParamsRead(pickedList.map((v) => v.key), ids);
        if (seq !== readSeq.current) return;
        setReads((prev) => {
          const next = { ...prev };
          for (const r of res) next[r.key] = r;
          return next;
        });
      } finally {
        if (seq === readSeq.current) setReading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, pickedKey]);

  useEffect(() => {
    const types = new Set<number>();
    for (const r of Object.values(reads)) if (r.ok && r.firmware === 'ardupilot' && r.mavType !== null && !(r.mavType in meta)) types.add(r.mavType);
    for (const mt of types) {
      setMeta((m) => ({ ...m, [mt]: null }));
      void window.electronAPI?.fetchParameterMetadata(mt).then((res) => {
        if (res?.success && res.metadata) setMeta((m) => ({ ...m, [mt]: res.metadata! }));
      });
    }
  }, [reads, meta]);

  const evaluate = (v: FleetVehicle, row: Row): CellEval => {
    const base = { armed: false, outOfRange: false, bigChange: false, reboot: false };
    const read = reads[v.key];
    if (!read || !(row.id in read.values) && read.ok) return { ...base, kind: 'loading' };
    if (!read.ok) return { ...base, kind: 'unreachable' };
    const cur = read.values[row.id];
    if (cur === undefined) return { ...base, kind: 'loading' };
    if (cur === null) return { ...base, kind: 'missing' };
    const next = Number(row.text.trim().replace(',', '.'));
    if (row.text.trim() === '' || !Number.isFinite(next)) return { ...base, kind: 'invalid', current: cur.value, type: cur.type };
    const md = read.mavType !== null ? meta[read.mavType]?.[row.id] : undefined;
    const reboot = md?.rebootRequired === true || REBOOT_REQUIRED_OVERRIDES.has(row.id);
    if (Math.fround(next) === Math.fround(cur.value)) return { ...base, kind: 'same', current: cur.value, next, type: cur.type, reboot };
    return {
      kind: 'change',
      current: cur.value,
      next,
      type: cur.type,
      armed: read.armed || v.armed,
      outOfRange: md ? !validateParameterValue(next, md).valid : false,
      bigChange: cur.value !== 0 && Math.abs(next - cur.value) / Math.abs(cur.value) > 1,
      reboot,
    };
  };

  const isOn = (ck: string, e: CellEval, v: FleetVehicle, paramId: string) => {
    if (e.kind !== 'change' || e.armed) return false;
    const def = !e.outOfRange && (v.isActive || !belongsToOne(paramId));
    return toggled.has(ck) ? !def : def;
  };

  const plan = useMemo(() => {
    const cells: Array<{ v: FleetVehicle; row: Row; e: CellEval; ck: string }> = [];
    for (const v of pickedList) for (const row of rows) {
      const e = evaluate(v, row);
      const ck = cellKey(v.key, row.id);
      if (isOn(ck, e, v, row.id)) cells.push({ v, row, e, ck });
    }
    return cells;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedList, rows, reads, meta, toggled]);

  const vehiclesInPlan = new Set(plan.map((c) => c.v.key)).size;
  const rebootVehicles = new Set(plan.filter((c) => c.e.reboot).map((c) => c.v.key)).size;

  const runWrites = async (writes: Array<{ key: string; paramId: string; value: number; type: number }>): Promise<FleetParamWriteResult[]> => {
    if (writes.length === 0) return [];
    setWriting(true);
    setProgress(null);
    try {
      const res = await window.electronAPI.fleetParamsWrite(writes);
      setResults((prev) => {
        const next = { ...prev };
        for (const r of res) next[cellKey(r.key, r.paramId)] = r;
        return next;
      });
      setReads((prev) => {
        const next = { ...prev };
        for (const r of res) {
          const read = next[r.key];
          if (!read || r.kept === undefined) continue;
          const old = read.values[r.paramId];
          next[r.key] = { ...read, values: { ...read.values, [r.paramId]: { value: r.kept, type: old?.type ?? 9 } } };
        }
        return next;
      });
      return res;
    } finally {
      setWriting(false);
    }
  };

  const write = () => {
    setBefore((prev) => {
      const next = { ...prev };
      for (const c of plan) if (!(c.ck in next)) next[c.ck] = { value: c.e.current!, type: c.e.type! };
      return next;
    });
    void runWrites(plan.map((c) => ({ key: c.v.key, paramId: c.row.id, value: c.e.next!, type: c.e.type! })));
  };

  const retryable = Object.values(results)
    .filter((r) => r.status !== 'written' && r.status !== 'rejected')
    .flatMap((r) => {
      const row = rows.find((x) => x.id === r.paramId);
      const v = pickedList.find((x) => x.key === r.key);
      if (!row || !v) return [];
      const e = evaluate(v, row);
      return e.kind === 'change' && !e.armed ? [{ key: r.key, paramId: r.paramId, value: e.next!, type: e.type! }] : [];
    });
  const retryFailed = () => void runWrites(retryable);

  const revertVehicle = (key: string) => {
    const writes = Object.entries(before)
      .filter(([ck]) => ck.startsWith(`${key}|`) && results[ck]?.status === 'written')
      .map(([ck, b]) => ({ key, paramId: ck.slice(key.length + 1), value: b.value, type: b.type }));
    void runWrites(writes).then((res) => {
      const reverted = new Set(res.filter((r) => r.status === 'written').map((r) => cellKey(r.key, r.paramId)));
      setBefore((prev) => Object.fromEntries(Object.entries(prev).filter(([ck]) => !reverted.has(ck))));
      setResults((prev) => Object.fromEntries(Object.entries(prev).filter(([ck]) => !reverted.has(ck))));
    });
  };

  const addRow = () => {
    const id = adding.trim().toUpperCase();
    if (!PARAM_ID_RE.test(id) || rows.some((r) => r.id === id)) return;
    const own = useParameterStore.getState().parameters.get(id);
    setRows((r) => [...r, { id, text: own ? formatParamValue(own.value) : '' }]);
    setAdding('');
  };

  const togglePicked = (key: string) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const busy = reading || writing;
  const vehicleClassName = (v: FleetVehicle) => {
    const vt = mavTypeToVehicleType(v.mavType);
    return vt ? t(`vehicle-setup:vehicle.${vt}`, { defaultValue: vt }) : t('parameters:fleetParams.otherType');
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget && !writing) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('parameters:fleetParams.title')} className="bg-surface-solid border border-subtle rounded-xl shadow-2xl w-full max-w-5xl mx-4 max-h-[85vh] flex flex-col">
        <div className="px-6 py-4 border-b border-subtle flex items-start gap-3">
          <Network className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold text-content">{t('parameters:fleetParams.title')}</h3>
            <p className="text-sm text-content-secondary mt-1">{t('parameters:fleetParams.body')}</p>
          </div>
          <button type="button" onClick={onClose} disabled={writing} className="p-1 rounded text-content-tertiary hover:text-content disabled:opacity-40" aria-label={t('common:close')}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-subtle">
          <div className="text-xs font-medium text-content-secondary mb-2">{t('parameters:fleetParams.vehicles')}</div>
          <div className="flex flex-wrap gap-1.5">
            {sorted.map((v) => {
              const on = picked.has(v.key);
              return (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => togglePicked(v.key)}
                  disabled={writing}
                  className={`h-8 px-2.5 rounded-lg border text-xs flex items-center gap-2 transition-colors ${on ? 'border-blue-500/60 bg-blue-500/10 text-content' : 'border-subtle text-content-secondary hover:text-content'}`}
                  aria-pressed={on}
                >
                  <span className={`w-3.5 h-3.5 rounded grid place-items-center border ${on ? 'bg-blue-600 border-blue-600' : 'border-subtle'}`}>{on && <Check className="w-2.5 h-2.5 text-white" />}</span>
                  <VehicleDot v={v} />
                  <span className="font-mono font-semibold">{v.label}</span>
                  <span className="text-content-tertiary">{vehicleClassName(v)}</span>
                  {v.isActive && <span className="text-[10px] text-blue-400">{t('parameters:fleetParams.inFocus')}</span>}
                  {v.armed && <span className="text-[10px] font-semibold text-red-500">{t('parameters:fleetParams.armed')}</span>}
                </button>
              );
            })}
          </div>
          {focusedClass && sorted.some((v) => mavTypeToVehicleType(v.mavType) !== focusedClass) && (
            <p className="text-[11px] text-content-tertiary mt-2">{t('parameters:fleetParams.otherTypesHint')}</p>
          )}
          {rows.some((r) => belongsToOne(r.id)) && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">{t('parameters:fleetParams.oneVehicleHint')}</p>}
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          {rows.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-content-tertiary">{t('parameters:fleetParams.noRows')}</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface-solid z-10">
                <tr className="text-content-tertiary border-b border-subtle">
                  <th className="text-left font-medium px-6 py-2 w-[220px]">{t('parameters:fleetParams.colParam')}</th>
                  {pickedList.map((v) => (
                    <th key={v.key} className="text-left font-medium px-3 py-2 min-w-[140px]">
                      <span className="flex items-center gap-1.5">
                        <VehicleDot v={v} />
                        <span className="font-mono text-content">{v.label}</span>
                        {reads[v.key] && reads[v.key]!.firmware !== 'ardupilot' && <span className="text-[10px] text-content-tertiary">{reads[v.key]!.firmware.toUpperCase()}</span>}
                      </span>
                      {Object.keys(before).some((ck) => ck.startsWith(`${v.key}|`) && results[ck]?.status === 'written') && (
                        <button type="button" onClick={() => revertVehicle(v.key)} disabled={busy} className="mt-1 inline-flex items-center gap-1 text-[10px] text-amber-500 hover:text-amber-400 disabled:opacity-40" data-tip={t('parameters:fleetParams.revertTip')}>
                          <RotateCcw className="w-3 h-3" />
                          {t('parameters:fleetParams.revert')}
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-subtle/60 align-top">
                    <td className="px-6 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-content truncate">{row.id}</span>
                        <button type="button" onClick={() => setRows((r) => r.filter((x) => x.id !== row.id))} disabled={writing} className="ml-auto p-0.5 text-content-tertiary hover:text-red-500" data-tip={t('parameters:fleetParams.removeRow')}>
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <label className="mt-1 flex items-center gap-1.5 text-[11px] text-content-tertiary">
                        {t('parameters:fleetParams.newValue')}
                        <input
                          value={row.text}
                          onChange={(e) => setRows((rs) => rs.map((x) => (x.id === row.id ? { ...x, text: e.target.value } : x)))}
                          disabled={writing}
                          className="w-24 h-6 px-1.5 rounded bg-surface-input border border-subtle font-mono text-content focus:outline-none focus:border-blue-500/60"
                        />
                      </label>
                    </td>
                    {pickedList.map((v) => {
                      const e = evaluate(v, row);
                      const ck = cellKey(v.key, row.id);
                      return <Cell key={v.key} e={e} on={isOn(ck, e, v, row.id)} result={results[ck]} beforeValue={before[ck]?.value} onToggle={() => setToggled((s) => { const n = new Set(s); if (n.has(ck)) n.delete(ck); else n.add(ck); return n; })} disabled={writing} />;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="px-6 py-3 flex items-center gap-2">
            <input
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') addRow(); }}
              placeholder={t('parameters:fleetParams.addPlaceholder')}
              spellCheck={false}
              className="w-56 h-8 px-2 rounded-md bg-surface-input border border-subtle text-xs font-mono text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500/60"
            />
            <button type="button" onClick={addRow} disabled={!PARAM_ID_RE.test(adding.trim().toUpperCase())} className="h-8 px-2.5 rounded-md text-xs text-content bg-surface-raised hover:brightness-110 disabled:opacity-40 inline-flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" />
              {t('parameters:fleetParams.add')}
            </button>
            <span className="text-[11px] text-content-tertiary">{t('parameters:fleetParams.addHint')}</span>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-subtle flex items-center gap-3">
          <div className="flex-1 min-w-0 text-xs text-content-secondary">
            {needsRestart ? (
              <span className="text-amber-500">{t('parameters:fleetParams.needsRestart')}</span>
            ) : busy ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {writing ? t('parameters:fleetParams.writing') : t('parameters:fleetParams.reading')}
                {progress && ` ${progress.done}/${progress.total}`}
              </span>
            ) : (
              <>
                {t('parameters:fleetParams.summary', { count: plan.length, vehicles: vehiclesInPlan })}
                {rebootVehicles > 0 && <span className="ml-2 text-amber-500">{t('parameters:fleetParams.rebootSummary', { count: rebootVehicles })}</span>}
              </>
            )}
          </div>
          {retryable.length > 0 && !busy && (
            <button type="button" onClick={retryFailed} className="h-9 px-3 rounded-lg text-sm text-content bg-surface-raised hover:brightness-110 inline-flex items-center gap-1.5">
              <RotateCw className="w-4 h-4" />
              {t('parameters:fleetParams.retry', { count: retryable.length })}
            </button>
          )}
          <button type="button" onClick={onClose} disabled={writing} className="h-9 px-3 rounded-lg text-sm text-content-secondary hover:text-content disabled:opacity-40">
            {t('common:close')}
          </button>
          <button
            {...ui('button', { variant: 'primary' })}
            type="button"
            onClick={write}
            disabled={busy || needsRestart || plan.length === 0}
            className="h-9 px-4 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <Network className="w-4 h-4" />
            {t('parameters:fleetParams.write', { count: plan.length, vehicles: vehiclesInPlan })}
          </button>
        </div>
      </div>
    </div>
  );
}

function Cell({ e, on, result, beforeValue, onToggle, disabled }: { e: CellEval; on: boolean; result?: FleetParamWriteResult; beforeValue?: number; onToggle: () => void; disabled: boolean }) {
  const { t } = useTranslation();
  const fmt = (n: number) => formatParamValue(n);
  if (e.kind === 'loading') return <td className="px-3 py-2 text-content-tertiary"><Loader2 className="w-3 h-3 animate-spin" /></td>;
  if (e.kind === 'unreachable') return <td className="px-3 py-2 text-red-500 text-[11px]">{t('parameters:fleetParams.unreachable')}</td>;
  if (e.kind === 'missing') return <td className="px-3 py-2 text-content-tertiary text-[11px]">{t('parameters:fleetParams.missing')}</td>;

  const resultLine = result && (
    <div className={`mt-1 text-[10px] ${result.status === 'written' ? 'text-emerald-500' : 'text-red-500'}`}>
      {result.status === 'written' && beforeValue !== undefined
        ? t('parameters:fleetParams.status.writtenFrom', { from: fmt(beforeValue) })
        : result.status === 'rejected'
          ? t('parameters:fleetParams.status.rejected', { kept: result.kept !== undefined ? fmt(result.kept) : '?' })
          : t(`parameters:fleetParams.status.${result.status}`)}
    </div>
  );

  if (e.kind === 'invalid') return <td className="px-3 py-2 font-mono text-content-secondary">{fmt(e.current!)}<div className="text-[10px] text-red-500 font-sans">{t('parameters:fleetParams.invalid')}</div></td>;
  if (e.kind === 'same') {
    return (
      <td className="px-3 py-2 font-mono text-content-secondary">
        {fmt(e.current!)} <span className="font-sans text-[10px] text-content-tertiary">{t('parameters:fleetParams.same')}</span>
        {resultLine}
      </td>
    );
  }
  const warn = e.outOfRange ? t('parameters:fleetParams.outOfRange') : e.bigChange ? t('parameters:fleetParams.bigChange') : null;
  return (
    <td className={`px-3 py-2 ${on ? '' : 'opacity-60'}`}>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input type="checkbox" checked={on} onChange={onToggle} disabled={disabled || e.armed} className="accent-blue-500" />
        <span className="font-mono text-content-secondary">{fmt(e.current!)}</span>
        <span className="text-content-tertiary">&rarr;</span>
        <span className="font-mono font-semibold text-content">{fmt(e.next!)}</span>
        {(warn || e.armed) && <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />}
      </label>
      {e.armed && <div className="mt-0.5 text-[10px] text-red-500">{t('parameters:fleetParams.armedBlocked')}</div>}
      {warn && <div className="mt-0.5 text-[10px] text-amber-500">{warn}</div>}
      {e.reboot && <div className="mt-0.5 text-[10px] text-content-tertiary">{t('parameters:fleetParams.reboot')}</div>}
      {resultLine}
    </td>
  );
}
