import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { BOARD_TYPE_IDS } from '../../../shared/board-ids';
import { useConnectionStore } from '../../stores/connection-store';
import { useParameterStore } from '../../stores/parameter-store';
import { proposeParameterChanges } from '../../lib/param-proposal';
import { defaultPort, fcPorts, portWrites, type FcFirmware, type FcPort } from './fc-port';

type Result = { tone: 'ok' | 'warn'; text: string } | null;

export interface FcPortState {
  live: boolean; firmware: FcFirmware; setFirmware: (f: FcFirmware) => void;
  options: FcPort[]; port: FcPort; setPort: (id: string) => void; boardName?: string;
}

/** Which port of the flight controller the board is wired to, and what its board prints there. */
export function useFcPort(): FcPortState {
  const connection = useConnectionStore((s) => s.connectionState);
  const parameters = useParameterStore((s) => s.parameters);
  const [picked, setFirmware] = useState<FcFirmware>('ardupilot');
  const [ports, setPorts] = useState<Partial<Record<FcFirmware, string>>>({});
  const live = connection.isConnected && connection.protocol !== 'msp';
  const firmware: FcFirmware = live ? (connection.firmware === 'px4' ? 'px4' : 'ardupilot') : picked;
  const boardId = live ? connection.boardId : undefined;
  const options = fcPorts(firmware, live && parameters.size > 0 ? (n) => parameters.has(n) : null, boardId);
  const wanted = ports[firmware] ?? defaultPort(firmware);
  const port = options.find((o) => o.id === wanted) ?? options[0] ?? fcPorts(firmware, null)[1]!;
  const boardName = boardId ? Object.values(BOARD_TYPE_IDS).find((b) => b.name === boardId)?.displayName ?? boardId : undefined;
  return { live, firmware, setFirmware, options, port, boardName, setPort: (id) => setPorts((p) => ({ ...p, [firmware]: id })) };
}

/** Firmware (while no vehicle says it) and port. */
export function FcPortSelect({ fc }: { fc: FcPortState }): JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      {!fc.live && (
        <div role="radiogroup" aria-label={t('companion:link.port.firmware')} className="flex rounded-md border border-subtle bg-surface-input p-0.5 text-[11px]">
          {(['ardupilot', 'px4'] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={f === fc.firmware} onClick={() => fc.setFirmware(f)} className={`rounded px-2 py-0.5 ${f === fc.firmware ? 'bg-surface-raised text-content' : 'text-content-secondary hover:text-content'}`}>{f === 'px4' ? 'PX4' : 'ArduPilot'}</button>
          ))}
        </div>
      )}
      <label className="flex items-center gap-3 text-xs text-content-secondary">
        {t('companion:wire.fcPort')}
        <select value={fc.port.id} onChange={(e) => fc.setPort(e.target.value)} className="rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-xs text-content">
          {fc.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
    </>
  );
}

/** The port's MAVLink parameters, written through the usual parameter review. */
export function FcPortStep({ fc, baud, reason, select = true }: { fc: FcPortState; baud: number | null; reason: string; /** False where the port is chosen beside this card. */ select?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const { live } = fc;
  const parameters = useParameterStore((s) => s.parameters);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  useEffect(() => setResult(null), [fc.port.id, fc.firmware]);
  const writes = portWrites(fc.firmware, fc.port.id, baud, (n) => (live ? parameters.get(n)?.value : undefined));

  const apply = async () => {
    setBusy(true);
    setResult(null);
    try {
      const out = await proposeParameterChanges(writes.map((w) => ({ ...w, reason })));
      // PX4 shows a port's baud parameter only after the restart that gives the port to MAVLink.
      const later = out.rejected.filter((r) => /^SER_/.test(r.name));
      if (!out.ok) setResult(out.applied || out.failed ? { tone: 'warn', text: t('companion:link.port.failed', { names: (out.failedParams ?? []).join(', ') }) } : null);
      else if (later.length) setResult({ tone: 'warn', text: t('companion:link.port.again', { name: later[0]!.name }) });
      else setResult({ tone: 'ok', text: t('companion:link.port.done') });
    } catch {
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-subtle bg-surface p-4">
      {select && <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><FcPortSelect fc={fc} /></div>}
      <div className="space-y-3 text-xs">
        <div>
          <div className="mb-1.5 text-sm font-semibold text-content">{t('companion:wire.setPort', { port: fc.port.print ?? fc.port.label })}</div>
          <div className="space-y-1 font-mono">
            {writes.map((w) => {
              const now = live ? parameters.get(w.name)?.value : undefined;
              return (
                <div key={w.name} className="flex items-center gap-2">
                  {now === w.value ? <Check className="h-3 w-3 shrink-0 text-green-500" /> : <span className="mx-0.5 h-2 w-2 shrink-0 rounded-sm bg-blue-500" />}
                  <span className="w-44 shrink-0 font-semibold text-content">{w.name}</span>
                  <span className="text-content-secondary">{now !== undefined && now !== w.value ? `${now} > ` : ''}{/^SERIAL\d_BAUD$/.test(w.name) && baud ? t('companion:wire.baud', { value: w.value, baud }) : w.value}</span>
                </div>
              );
            })}
          </div>
          {baud === null && <p className="mt-1.5 text-content-tertiary">{t('companion:link.port.autoBaud')}</p>}
        </div>
        {!live && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-600 dark:text-amber-400">{t('companion:link.port.noVehicle')}</div>}
        <div className="flex items-center gap-3">
          <button type="button" disabled={!live || busy} onClick={() => void apply()} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">{t('companion:link.port.set')}</button>
          {result && <p role="status" className={result.tone === 'ok' ? 'text-green-600 dark:text-green-500' : 'text-amber-600 dark:text-amber-400'}>{result.text}</p>}
        </div>
      </div>
    </div>
  );
}
