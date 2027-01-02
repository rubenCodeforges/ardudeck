import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkClientStatus, LinkStation } from '../../../shared/ipc-channels';
import { useConnectionStore } from '../../stores/connection-store';
import { splitCode } from '../../utils/pair-code';

const JOIN_FAILURES = new Set(['denied', 'timeout', 'noAnswer']);
const WAITING_STATES = new Set(['requesting', 'pending', 'connecting']);

export function NearbyStations(): JSX.Element | null {
  const { t } = useTranslation();
  const connect = useConnectionStore((s) => s.connect);
  const [stations, setStations] = useState<LinkStation[]>([]);
  const [client, setClient] = useState<LinkClientStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void window.electronAPI?.linkNearbyWatch?.().then((list) => {
      if (mounted) setStations(list);
    }).catch(() => {});
    void window.electronAPI?.linkClientStatus?.().then((s) => {
      if (mounted) setClient(s);
    }).catch(() => {});
    const offStations = window.electronAPI?.onLinkNearbyChanged?.((list) => {
      if (mounted) setStations(list);
    });
    const offClient = window.electronAPI?.onLinkClientChanged?.((s) => {
      if (mounted) setClient(s);
    });
    return () => {
      mounted = false;
      offStations?.();
      offClient?.();
      void window.electronAPI?.linkNearbyUnwatch?.();
    };
  }, []);

  if (stations.length === 0) return null;

  const join = async (st: LinkStation) => {
    setError(null);
    const target = { host: st.host, port: st.port, name: st.name };
    const res = await window.electronAPI.linkJoin(target);
    if (!res.ok) {
      if (res.reason !== 'cancelled') setError(t(`connection:nearby.fail.${JOIN_FAILURES.has(res.reason) ? res.reason : 'other'}`, { name: st.name }));
      return;
    }
    const ok = await connect({
      type: 'udp',
      udpMode: 'client',
      udpRemoteHost: st.host,
      udpRemotePort: st.port,
      linkStation: target,
      protocol: 'mavlink',
    });
    if (!ok) {
      setError(t('connection:nearby.fail.noVehicle', { name: st.name }));
      void window.electronAPI.linkJoinCancel();
    }
  };

  const busyWith = client && WAITING_STATES.has(client.state) ? client.station : null;

  return (
    <div className="rounded-xl border border-subtle p-3 space-y-2">
      <div className="flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
        <span className="text-xs font-semibold text-content">{t('connection:nearby.title')}</span>
      </div>
      <div className="space-y-1.5">
        {stations.map((st) => {
          const waiting = busyWith?.host === st.host && busyWith.port === st.port;
          return (
            <div key={st.id} className="space-y-2 rounded-lg bg-surface px-2.5 py-2 border border-subtle">
              <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-content truncate">{st.name}</div>
                {waiting ? (
                  <div className="text-[11px] text-amber-500 truncate">
                    {client?.state === 'connecting' ? t('connection:nearby.connecting') : client?.code && !client.confirmed ? t('connection:nearby.checkCode') : t('connection:nearby.waiting')}
                  </div>
                ) : (
                  <div className="text-[11px] text-content-tertiary truncate">
                    {st.vehicle
                      ? t('connection:nearby.vehicle', { sysid: st.vehicle.sysid, type: st.vehicle.type || st.vehicle.autopilot })
                      : t('connection:nearby.noVehicle')}
                    {' · '}{st.host}
                  </div>
                )}
              </div>
              {waiting ? (
                <div className="flex items-center gap-2 shrink-0">
                  <span className="w-3.5 h-3.5 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
                  <button
                    type="button"
                    onClick={() => void window.electronAPI.linkJoinCancel()}
                    className="px-2 py-1 rounded text-[11px] border border-subtle text-content-secondary hover:text-content"
                  >
                    {t('common:cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busyWith !== null}
                  onClick={() => void join(st)}
                  className="shrink-0 px-3 py-1 rounded text-xs font-medium bg-blue-600/80 hover:bg-blue-500/80 text-white disabled:opacity-50"
                >
                  {t('connection:nearby.join')}
                </button>
              )}
              </div>
              {waiting && client?.code && (
                <div className="space-y-2 border-t border-subtle pt-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-content-secondary">{t('connection:nearby.compareCode')}</span>
                    <span className="font-mono text-base font-semibold tracking-widest text-content">{splitCode(client.code)}</span>
                  </div>
                  {!client.confirmed && (
                    <button
                      type="button"
                      onClick={() => void window.electronAPI.linkJoinConfirm(client.code!)}
                      className="w-full px-3 py-1.5 rounded text-xs font-medium bg-blue-600/80 hover:bg-blue-500/80 text-white"
                    >
                      {t('connection:nearby.codeMatches')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-content-tertiary">{t('connection:nearby.hint')}</p>
      {error && <p className="text-[11px] text-red-500">{error}</p>}
    </div>
  );
}
