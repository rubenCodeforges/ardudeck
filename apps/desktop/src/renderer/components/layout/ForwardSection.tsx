import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface MavlinkForwardStatus {
  running: boolean;
  listenPort: number | null;
  endpoints: { host: string; port: number }[];
  learned: { host: string; port: number }[];
  lastError: string | null;
}

/** Raw UDP forward for other ground software (QGC, Mission Planner, loggers). No pairing, so it lives behind "Advanced". */
export function ForwardSection(): JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<MavlinkForwardStatus | null>(null);
  const [endpoint, setEndpoint] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = (): void => {
      window.electronAPI.mavlinkForwardStatus()
        .then((s) => { if (alive) setStatus(s as MavlinkForwardStatus); })
        .catch(() => { /* main not ready */ });
    };
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const toggle = async (): Promise<void> => {
    setBusy(true);
    try {
      if (status?.running) {
        await window.electronAPI.mavlinkForwardStop();
      } else {
        const trimmed = endpoint.trim();
        let endpoints: { host: string; port: number }[] = [];
        if (trimmed) {
          const [host, portStr] = trimmed.split(':');
          const port = Number(portStr ?? '14550');
          if (host && Number.isFinite(port) && port > 0) endpoints = [{ host, port }];
        }
        await window.electronAPI.mavlinkForwardStart({ endpoints });
      }
    } catch {
      // Port in use is the realistic failure; the status refresh shows lastError.
    } finally {
      setStatus(await window.electronAPI.mavlinkForwardStatus().catch(() => null) as MavlinkForwardStatus | null);
      setBusy(false);
    }
  };

  const running = status?.running ?? false;
  const peers = running ? [...(status?.endpoints ?? []), ...(status?.learned ?? [])] : [];

  return (
    <div className="border-t border-subtle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-surface-raised/60 transition-colors"
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${running ? 'bg-amber-400' : 'bg-content-tertiary/60'}`} />
        <span className="flex-1 text-[11px] font-medium text-content-secondary">{t('connection:connectionPanel.forwardAdvTitle')}</span>
        {running && (
          <span className="text-[10px] font-medium px-1.5 py-px rounded text-amber-600 dark:text-amber-400 bg-amber-500/10">
            {t('connection:connectionPanel.forwardClients', { count: peers.length })}
          </span>
        )}
        <svg className={`w-3 h-3 text-content-tertiary transition-transform ${open ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <p className="text-[11px] leading-snug text-content-tertiary">{t('connection:connectionPanel.forwardAdvHint')}</p>
          {running ? (
            <div className="text-[11px] text-content-secondary space-y-0.5 tabular-nums">
              <div>{t('connection:connectionPanel.forwardListeningOn', { port: status?.listenPort })}</div>
              {peers.map((ep) => <div key={`${ep.host}:${ep.port}`}>→ {ep.host}:{ep.port}</div>)}
            </div>
          ) : (
            <input
              type="text"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={t('connection:connectionPanel.forwardAdvPlaceholder')}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-input border border-subtle text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500/50"
            />
          )}
          {status?.lastError && <p className="text-[11px] text-red-400">{status.lastError}</p>}
          <button
            type="button"
            onClick={() => void toggle()}
            disabled={busy}
            className={`btn w-full text-xs ${running ? 'btn-secondary' : 'btn-primary'}`}
          >
            {running ? t('connection:connectionPanel.stopForwarding') : t('connection:connectionPanel.startForwarding')}
          </button>
        </div>
      )}
    </div>
  );
}
