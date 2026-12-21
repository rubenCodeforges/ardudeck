import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkClientStatus } from '../../../shared/ipc-channels';
import { useConnectionStore } from '../../stores/connection-store';

const ENDED_NOTICE_MS = 8000;

export function LinkFollowerBadge(): JSX.Element | null {
  const { t } = useTranslation();
  const disconnect = useConnectionStore((s) => s.disconnect);
  const [status, setStatus] = useState<LinkClientStatus | null>(null);
  const [endedBy, setEndedBy] = useState<{ name: string; kicked: boolean } | null>(null);

  useEffect(() => {
    let mounted = true;
    void window.electronAPI?.linkClientStatus?.().then((s) => {
      if (mounted) setStatus(s);
    }).catch(() => {});
    let lastState: string | null = null;
    const off = window.electronAPI?.onLinkClientChanged?.((s) => {
      if (!mounted) return;
      if ((s.state === 'kicked' || s.state === 'ended') && lastState !== s.state) {
        setEndedBy({ name: s.station?.name ?? '', kicked: s.state === 'kicked' });
        void disconnect();
      }
      lastState = s.state;
      setStatus(s);
    });
    return () => {
      mounted = false;
      off?.();
    };
  }, [disconnect]);

  useEffect(() => {
    if (!endedBy) return;
    const timer = setTimeout(() => setEndedBy(null), ENDED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [endedBy]);

  if (endedBy) {
    return (
      <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border border-amber-500/60 text-xs text-amber-500">
        {endedBy.kicked ? t('connection:nearby.kicked', { name: endedBy.name }) : t('connection:nearby.ended', { name: endedBy.name })}
      </span>
    );
  }

  if (status?.state !== 'connected' || !status.station) return null;
  const readOnly = status.mode !== 'rw';
  return (
    <span
      title={readOnly ? t('connection:nearby.readOnlyHint') : t('connection:nearby.commandsHint')}
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border text-xs ${readOnly ? 'border-subtle text-content-secondary' : 'border-amber-500/60 text-amber-500'}`}
    >
      <span className="w-2 h-2 rounded-full bg-emerald-400" />
      {t('connection:nearby.following', { name: status.station.name })}
      <span className="font-semibold">{readOnly ? t('map:phonePair.modeReadOnly') : t('map:phonePair.modeCommands')}</span>
    </span>
  );
}
