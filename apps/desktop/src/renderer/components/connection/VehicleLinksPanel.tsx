import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SerialPortInfo } from '@ardudeck/comms';
import type { BondMemberStatus, LinkBondNotice } from '../../../shared/ipc-channels';
import { useLinkBondStore, pinBondLink } from '../../stores/link-bond-store';

const BACKUP_BAUDS = [57600, 115200, 230400, 460800, 921600];

type AddKind = 'serial' | 'udp' | 'tcp';

function healthClass(m: BondMemberStatus): string {
  if (!m.alive) return 'bg-red-500';
  if (m.loss > 0.1) return 'bg-amber-400';
  return 'bg-emerald-400';
}

function MemberRow({ m, pinned, onUse, onRemove }: { m: BondMemberStatus; pinned: boolean; onUse: () => void; onRemove: (() => void) | null }): JSX.Element {
  const { t } = useTranslation();
  const stats = [
    t('connection:vehicleLinks.rate', { n: Math.round(m.rxRate) }),
    t('connection:vehicleLinks.loss', { pct: Math.round(m.loss * 100) }),
    m.rttMs !== null ? t('connection:vehicleLinks.rtt', { ms: Math.round(m.rttMs) }) : null,
    m.rssi !== null ? t('connection:vehicleLinks.rssi', { rssi: m.rssi, rem: m.remRssi ?? '-' }) : null,
  ].filter(Boolean).join('  ·  ');
  return (
    <div className={`rounded-lg border px-3 py-2 ${m.active ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-subtle bg-surface'}`}>
      <div className="flex items-center gap-2">
        <span className={`w-2 h-2 rounded-full shrink-0 ${healthClass(m)}`} />
        <span className="font-mono text-xs text-content truncate flex-1" title={m.label}>{m.label}</span>
        {m.active && (
          <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
            {t('connection:vehicleLinks.active')}
          </span>
        )}
        {pinned && (
          <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface-raised text-content-secondary shrink-0">
            {t('connection:vehicleLinks.fixed')}
          </span>
        )}
      </div>
      <div className="mt-1 pl-4 text-[11px] text-content-tertiary font-mono tabular-nums truncate">
        {m.alive ? stats : t('connection:vehicleLinks.noData', { s: m.lastRxAgeMs !== null ? Math.round(m.lastRxAgeMs / 1000) : '-' })}
      </div>
      {(!m.active || onRemove) && (
        <div className="mt-1.5 pl-4 flex items-center gap-3">
          {!m.active && m.alive && (
            <button type="button" onClick={onUse} className="text-[11px] text-blue-500 hover:text-blue-400 transition-colors" data-tip={t('connection:vehicleLinks.useTip')}>
              {t('connection:vehicleLinks.use')}
            </button>
          )}
          {onRemove && (
            <button type="button" onClick={onRemove} className="ml-auto text-[11px] text-red-400 hover:text-red-300 transition-colors">
              {t('common:remove')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function noticeText(n: LinkBondNotice, t: (k: string, o?: Record<string, unknown>) => string): string {
  const e = n.event;
  if (e.type === 'switched') {
    const key = e.reason === 'manual' ? 'switchedManual' : e.reason === 'recovered' ? 'switchedBack' : 'switchedLost';
    return t(`connection:vehicleLinks.${key}`, { to: n.toLabel ?? '', from: n.fromLabel ?? '' });
  }
  if (e.type === 'lost') return t('connection:vehicleLinks.linkLost', { link: n.fromLabel ?? '' });
  if (e.type === 'regained') return t('connection:vehicleLinks.linkRegained', { link: n.fromLabel ?? '' });
  return t('connection:vehicleLinks.allLost');
}

function AddBackupLink({ onDone }: { onDone: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [kind, setKind] = useState<AddKind>('serial');
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [port, setPort] = useState('');
  const [baud, setBaud] = useState(57600);
  const [host, setHost] = useState('127.0.0.1');
  const [netPort, setNetPort] = useState('14551');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'serial') return;
    void window.electronAPI?.listPorts?.().then((list: SerialPortInfo[]) => {
      setPorts(list);
      setPort((p) => p || list[0]?.path || '');
    }).catch(() => {});
  }, [kind]);

  const p = Number(netPort);
  const portOk = Number.isInteger(p) && p >= 1 && p <= 65535;

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await window.electronAPI?.addTransport?.(
        kind === 'serial' ? { type: 'serial', port, baudRate: baud }
          : kind === 'tcp' ? { type: 'tcp', host, tcpPort: p }
            : { type: 'udp', udpPort: p },
      );
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('connection:linksManager.addFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-subtle bg-surface p-3 space-y-3">
      <div className="tab-group">
        {(['serial', 'udp', 'tcp'] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} className={`tab ${kind === k ? 'tab-active' : ''}`}>
            {k === 'serial' ? t('connection:vehicleLinks.kindSerial') : k.toUpperCase()}
          </button>
        ))}
      </div>
      {kind === 'serial' ? (
        <div className="space-y-2">
          <div>
            <label className="label">{t('common:port')}</label>
            <select value={port} onChange={(e) => setPort(e.target.value)} className="input">
              {ports.length === 0 && <option value="">{t('connection:vehicleLinks.noPorts')}</option>}
              {ports.map((p) => <option key={p.path} value={p.path}>{p.path}</option>)}
            </select>
          </div>
          <div>
            <label className="label">{t('connection:vehicleLinks.baud')}</label>
            <select value={baud} onChange={(e) => setBaud(Number(e.target.value))} className="input">
              {BACKUP_BAUDS.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          {kind === 'tcp' && (
            <div className="flex-1 min-w-0">
              <label className="label">{t('connection:linksManager.host')}</label>
              <input value={host} onChange={(e) => setHost(e.target.value)} className="input" />
            </div>
          )}
          <div className={kind === 'tcp' ? 'w-24' : 'flex-1'}>
            <label className="label">{t('common:port')}</label>
            <input value={netPort} onChange={(e) => setNetPort(e.target.value)} className="input" inputMode="numeric" />
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onDone} disabled={busy} className="btn btn-secondary flex-1">
          {t('common:cancel')}
        </button>
        <button type="button" onClick={add} disabled={busy || (kind === 'serial' ? !port : !portOk || (kind === 'tcp' && !host.trim()))} className="btn btn-primary flex-1">
          {busy ? t('connection:linksManager.adding') : t('connection:vehicleLinks.add')}
        </button>
      </div>
      {kind !== 'serial' && netPort !== '' && !portOk && <p className="text-[11px] text-red-400">{t('connection:vehicleLinks.badPort')}</p>}
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

/** Every link to the connected vehicle: which one flies, how each is doing, and adding a backup. */
export function VehicleLinksPanel(): JSX.Element {
  const { t } = useTranslation();
  const status = useLinkBondStore((s) => s.status);
  const notice = useLinkBondStore((s) => s.lastNotice);
  const [adding, setAdding] = useState(false);

  const active = status?.members.find((m) => m.active) ?? null;
  const allLost = !!status && status.members.every((m) => !m.alive);
  const pinned = status?.pinnedId ?? null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-[11px] uppercase tracking-wide text-content-secondary flex-1">{t('connection:vehicleLinks.title')}</span>
        {pinned && (
          <button type="button" onClick={() => pinBondLink(null)} className="text-[11px] text-blue-500 hover:text-blue-400 transition-colors" data-tip={t('connection:vehicleLinks.autoTip')}>
            {t('connection:vehicleLinks.auto')}
          </button>
        )}
      </div>

      {!status ? (
        <p className="text-xs text-content-secondary">{t('connection:vehicleLinks.single')}</p>
      ) : (
        <>
          <p className={`text-xs ${allLost ? 'text-red-500 font-medium' : 'text-content-secondary'}`}>
            {allLost
              ? t('connection:vehicleLinks.allLost')
              : pinned
                ? t('connection:vehicleLinks.stateFixed', { link: active?.label ?? '' })
                : t('connection:vehicleLinks.stateAuto', { link: active?.label ?? '' })}
          </p>
          <div className="space-y-1.5">
            {status.members.map((m) => (
              <MemberRow
                key={m.id}
                m={m}
                pinned={pinned === m.id}
                onUse={() => pinBondLink(m.id)}
                onRemove={m.isOrigin ? null : () => { void window.electronAPI?.removeTransport?.(m.id); }}
              />
            ))}
          </div>
          {notice && (
            <p className="text-[11px] text-content-tertiary">
              {noticeText(notice, t)} <span className="font-mono tabular-nums">{new Date(notice.at).toLocaleTimeString()}</span>
            </p>
          )}
        </>
      )}

      {adding ? (
        <AddBackupLink onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="btn btn-secondary w-full text-xs" data-tip={t('connection:vehicleLinks.addTip')}>
          {t('connection:vehicleLinks.addBackup')}
        </button>
      )}
    </div>
  );
}
