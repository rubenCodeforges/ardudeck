import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import type { PhonePairRequest, PhonePairStatus } from '../../../shared/ipc-channels';
import { Toggle } from '../mavlink-config/quick-setup-ui';
import { splitCode } from '../../utils/pair-code';
import { ForwardSection } from './ForwardSection';

const QR_PX = 168;

function pairUrl(status: PhonePairStatus, address: string): string {
  const params = new URLSearchParams({ host: address, port: String(status.port), v: '2', s: status.token, name: status.hostname });
  return `ardudeck://relay?${params.toString()}`;
}

function PhoneIcon({ className }: { className: string }): JSX.Element {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" strokeLinecap="round" />
    </svg>
  );
}

export function LinkPopover({ status, onStatus, embedded = false }: { status: PhonePairStatus | null; onStatus: (s: PhonePairStatus) => void; embedded?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  const running = status?.running ?? false;
  const addresses = status?.addresses ?? [];
  const chosen = running ? (address && addresses.includes(address) ? address : addresses[0] ?? null) : null;
  const url = useMemo(() => (running && status && chosen ? pairUrl(status, chosen) : null), [running, status?.token, status?.port, status?.hostname, chosen]);

  useEffect(() => {
    if (!url) {
      setQr(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(url, { margin: 1, width: QR_PX, errorCorrectionLevel: 'M' })
      .then((data) => { if (!cancelled) setQr(data); })
      .catch(() => { if (!cancelled) setQr(null); });
    return () => { cancelled = true; };
  }, [url]);

  const run = async (action: () => Promise<PhonePairStatus>) => {
    setBusy(true);
    try {
      onStatus(await action());
    } catch {
      // The next status push shows the real state.
    } finally {
      setBusy(false);
    }
  };

  const devices = status?.devices ?? [];
  const pending = status?.pending ?? [];
  const allowCommands = status?.allowCommands ?? false;

  return (
    <div className={`bg-surface-solid border border-subtle rounded-lg overflow-hidden ${embedded ? 'w-full max-w-sm' : 'w-80 shadow-xl'}`}>
      <div className="flex items-center gap-3 px-3 py-2.5 border-b border-subtle">
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${running ? 'bg-emerald-500/15 text-emerald-500' : 'bg-surface-raised text-content-tertiary'}`}>
          <PhoneIcon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-content">{t('map:phonePair.popoverTitle')}</div>
          <div className="text-[11px] text-content-tertiary truncate">
            {running ? t('map:phonePair.sharingAs', { name: status?.hostname ?? '' }) : t('map:phonePair.off')}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={running}
          aria-label={running ? t('map:phonePair.stop') : t('map:phonePair.start')}
          disabled={busy}
          onClick={() => void run(running ? window.electronAPI.phonePairStop : window.electronAPI.phonePairStart)}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60 ${running ? 'bg-emerald-500' : 'border border-subtle bg-surface-inset'}`}
        >
          <span className={`absolute top-0.5 h-4 w-4 rounded-full border border-strong bg-white shadow-sm transition-all ${running ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
      </div>

      {!running ? (
        <p className="px-3 py-3 text-[11px] leading-relaxed text-content-secondary">{t('map:phonePair.offHint')}</p>
      ) : (
        <div className="p-3 space-y-3">
          {pending.length > 0 && (
            <div className="space-y-1.5">
              {pending.map((r) => (
                <JoinRequestRow key={`${r.host}:${r.port}`} request={r} onDone={onStatus} />
              ))}
            </div>
          )}

          {status?.outdatedHost && (
            <p className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-content ring-1 ring-amber-500/50">
              {t('map:phonePair.outdated', { host: status.outdatedHost })}
            </p>
          )}

          <div className="flex flex-col items-center gap-2 rounded-lg bg-surface-raised/60 py-3">
            <div className="rounded-md bg-white p-1.5" style={{ width: QR_PX + 12, height: QR_PX + 12 }}>
              {qr && <img src={qr} width={QR_PX} height={QR_PX} alt={t('map:remoteDeck.qrAlt')} />}
            </div>
            <div className="text-[11px] text-content-secondary">{t('map:phonePair.scanHintShort')}</div>
            <div className="px-3 text-center text-[11px] text-content-tertiary">{t('map:phonePair.appVersionHint')}</div>
            {addresses.length > 1 ? (
              <select
                value={chosen ?? ''}
                onChange={(e) => setAddress(e.target.value)}
                className="bg-surface-input border border-subtle rounded px-2 py-0.5 text-[11px] font-mono text-content"
              >
                {addresses.map((a) => <option key={a} value={a}>{a}:{status?.port}</option>)}
              </select>
            ) : !chosen ? (
              <span className="text-[11px] text-amber-500">{t('map:remoteDeck.noNetwork')}</span>
            ) : null}
          </div>

          <div className="flex items-start gap-2 px-1 text-[11px] text-content-secondary">
            <svg className="w-4 h-4 shrink-0 text-content-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
              <rect x="3" y="4" width="18" height="12" rx="1.5" />
              <path d="M8 20h8M12 16v4" strokeLinecap="round" />
            </svg>
            <span>{t('map:phonePair.computerHint', { name: status?.hostname ?? '' })}</span>
          </div>

          <div className={`rounded-lg px-2.5 py-2 -mx-0.5 transition-colors ${allowCommands ? 'bg-amber-500/15 ring-1 ring-amber-500/70' : ''}`}>
            <Toggle
              warn
              on={allowCommands}
              onChange={(on) => void run(() => window.electronAPI.phonePairSetCommands(on))}
              label={t('map:phonePair.allowCommands')}
              hint={allowCommands ? t('map:phonePair.commandsShortOn') : t('map:phonePair.commandsShortOff')}
            />
          </div>

          <div className="space-y-1 pt-2 border-t border-subtle">
            {devices.length === 0 ? (
              <div className="text-[11px] text-content-tertiary">{t('map:remoteDeck.noDevicesYet')}</div>
            ) : (
              devices.map((d) => (
                <div key={`${d.host}:${d.port}`} className="flex items-center gap-2 text-xs">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-medium text-content truncate">{d.name ?? t('map:phonePair.unnamed')}</span>
                  <span className="text-[11px] text-content-tertiary truncate">{d.host}</span>
                  {allowCommands && (
                    <span className="px-1.5 py-px rounded bg-amber-500/15 text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">{t('map:phonePair.modeCommands')}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => void run(() => window.electronAPI.phonePairKick(d.host, d.port))}
                    data-tip={t('map:remoteDeck.disconnectDevice')}
                    aria-label={t('map:remoteDeck.disconnectDevice')}
                    className="ml-auto shrink-0 p-1 rounded text-content-tertiary hover:text-red-400 hover:bg-red-500/10 transition-colors"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </div>
              ))
            )}
          </div>

          <p className="text-[10px] text-content-tertiary text-center">{t('map:phonePair.sameNetworkShort')}</p>
        </div>
      )}

      <ForwardSection />
    </div>
  );
}

export function JoinRequestRow({ request, onDone }: { request: PhonePairRequest; onDone?: (s: PhonePairStatus) => void }): JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const act = async (allow: boolean) => {
    setBusy(true);
    try {
      const next = allow
        ? await window.electronAPI.phonePairApprove(request.host, request.port, request.code)
        : await window.electronAPI.phonePairDeny(request.host, request.port);
      onDone?.(next);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg bg-amber-500/10 px-2.5 py-2 ring-1 ring-amber-500/50 text-xs">
      <div className="min-w-0">
        <div className="font-medium text-content truncate">{request.name}</div>
        <div className="text-[11px] text-content-tertiary truncate">{t('map:phonePair.requestDetail', { host: request.host })}</div>
      </div>
      <div className="font-mono text-xl font-semibold tracking-widest text-content">{splitCode(request.code)}</div>
      <p className="text-[11px] text-content-secondary">{t('map:phonePair.compareCode')}</p>
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(false)}
          className="px-2 py-1 rounded text-[11px] border border-subtle text-content-secondary hover:text-content"
        >
          {t('map:phonePair.deny')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(true)}
          className="px-2 py-1 rounded text-[11px] bg-blue-600/80 hover:bg-blue-500/80 text-white"
        >
          {t('map:phonePair.allow')}
        </button>
      </div>
    </div>
  );
}
