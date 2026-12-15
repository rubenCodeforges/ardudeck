import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, AlertTriangle } from 'lucide-react';
import { useConsoleStore } from '../../stores/console-store';
import { useMessagesStore } from '../../stores/messages-store';
import { useConnectionStore } from '../../stores/connection-store';
import { firmwareLabel } from '../../../shared/firmware-types';
import {
  PRIVACY_RULE_IDS,
  logExportFileName,
  scrubEntries,
  type LogExportEntry,
  type LogExportSource,
  type LogExportVehicle,
} from '../../../shared/log-export';
import { ui } from '../ui/ui-hooks';

function snapshotEntries(source: LogExportSource): LogExportEntry[] {
  if (source === 'app') {
    return useConsoleStore.getState().logs.map((l) => ({
      time: new Date(l.timestamp).toISOString(),
      level: l.level,
      text: l.message,
      ...(l.details ? { details: l.details } : {}),
    }));
  }
  return [...useMessagesStore.getState().messages]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((m) => ({
      time: new Date(m.timestamp).toISOString(),
      level: m.severityLabel,
      text: m.text,
      severity: m.severity,
      count: m.count,
    }));
}

function snapshotVehicle(): LogExportVehicle | null {
  const cs = useConnectionStore.getState().connectionState;
  if (!cs.isConnected) return null;
  return {
    firmware: [firmwareLabel(cs), cs.firmwareVersion ?? cs.fcVersion].filter(Boolean).join(' '),
    vehicleType: cs.vehicleType ?? null,
    systemId: cs.systemId ?? null,
  };
}

/** Saves the app log or the FC messages as an ardudeck-log JSON file, private data removed unless the user keeps it. */
export function LogExportDialog({ source, onClose }: { source: LogExportSource; onClose: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [raw] = useState(() => snapshotEntries(source));
  const scrubbed = useMemo(() => scrubEntries(raw), [raw]);
  const [removePrivate, setRemovePrivate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await window.electronAPI.exportLogJson(
        { source, vehicle: snapshotVehicle(), entries: removePrivate ? scrubbed.entries : raw },
        logExportFileName(source, new Date()),
      );
      if (res.success) setResult({ ok: true, text: t('debug:logExport.saved', { path: res.filePath ?? '' }) });
      else if (res.error) setResult({ ok: false, text: res.error });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[9999]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-surface-solid rounded-xl border border-subtle w-full max-w-md mx-4 shadow-2xl">
        <div className="px-5 pt-5 pb-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-content">
              {source === 'app' ? t('debug:logExport.titleApp') : t('debug:logExport.titleFc')}
            </h3>
            <p className="text-xs text-content-secondary mt-0.5">{t('debug:logExport.count', { count: raw.length })}</p>
          </div>

          <p className="text-xs text-content-secondary">{t('debug:logExport.intro')}</p>
          <ul className="space-y-1">
            {PRIVACY_RULE_IDS.map((id) => {
              const n = scrubbed.counts[id];
              return (
                <li key={id} className="flex items-center gap-2 text-xs">
                  <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${removePrivate ? 'text-emerald-500' : 'text-content-tertiary'}`} />
                  <span className="flex-1 text-content">{t(`debug:logExport.rules.${id}`)}</span>
                  <span className={`tabular-nums ${n > 0 ? 'text-amber-500 dark:text-amber-400' : 'text-content-tertiary'}`}>
                    {n > 0 ? t('debug:logExport.found', { count: n }) : t('debug:logExport.noneFound')}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-content-tertiary">{t('debug:logExport.kept')}</p>

          <label className="flex items-center gap-2 text-xs text-content cursor-pointer select-none">
            <input type="checkbox" checked={removePrivate} onChange={(e) => setRemovePrivate(e.target.checked)} className="accent-blue-500" />
            {t('debug:logExport.scrub')}
          </label>
          {!removePrivate && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{t('debug:logExport.keepWarning')}</span>
            </div>
          )}
          {result && (
            <p className={`text-xs break-all ${result.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>{result.text}</p>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-subtle">
          <button {...ui('button', { variant: 'ghost' })}
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs text-content-secondary hover:text-content hover:bg-surface-raised transition-colors"
          >
            {result?.ok ? t('common:close') : t('common:cancel')}
          </button>
          {!result?.ok && (
            <button {...ui('button', { variant: 'primary' })}
              onClick={() => void save()}
              disabled={busy || raw.length === 0}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 transition-colors"
            >
              {t('debug:logExport.export')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Small toolbar button that opens the export dialog. */
export function LogExportButton({ source, disabled }: { source: LogExportSource; disabled?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled}
        data-tip={t('debug:logExport.exportJsonTip')}
        className="px-2 py-0.5 text-xs text-content-secondary hover:text-content hover:bg-surface-raised rounded transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
      >
        {t('debug:logExport.exportJson')}
      </button>
      {open && <LogExportDialog source={source} onClose={() => setOpen(false)} />}
    </>
  );
}
