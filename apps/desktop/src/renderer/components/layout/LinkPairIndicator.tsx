import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PhonePairStatus, RemoteDeckStatus } from '../../../shared/ipc-channels';
import { ui } from '../ui/ui-hooks';
import { LinkPopover } from './LinkPopover';
import { startLinkGuidesSync } from '../../stores/link-guides-sync';
import { WebDeckPane } from '../map/instruments/RemoteDeckPane';

type LinkTab = 'app' | 'web';

export function LinkPairIndicator(): JSX.Element {
  const { t } = useTranslation();
  const [status, setStatus] = useState<PhonePairStatus | null>(null);
  const [deck, setDeck] = useState<RemoteDeckStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<LinkTab>('app');
  const ref = useRef<HTMLDivElement>(null);
  const pendingCount = status?.pending.length ?? 0;
  const lastPending = useRef(0);

  useEffect(() => {
    let mounted = true;
    void window.electronAPI?.phonePairStatus?.().then((s) => {
      if (mounted) setStatus(s);
    }).catch(() => {});
    const off = window.electronAPI?.onPhonePairStatusChanged?.((s) => {
      if (mounted) setStatus(s);
    });
    void window.electronAPI?.remoteDeckStatus?.().then((s) => {
      if (mounted) setDeck(s);
    }).catch(() => {});
    const offDeck = window.electronAPI?.onRemoteDeckStatusChanged?.((s) => {
      if (mounted) setDeck(s);
    });
    return () => {
      mounted = false;
      off?.();
      offDeck?.();
    };
  }, []);

  useEffect(() => startLinkGuidesSync(), []);

  // A device asking to join opens the popover on its own, so the pilot never misses it.
  useEffect(() => {
    if (pendingCount > lastPending.current) {
      setTab('app');
      setOpen(true);
    }
    lastPending.current = pendingCount;
  }, [pendingCount]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const running = (status?.running ?? false) || (deck?.running ?? false);
  const deviceCount = (status?.devices.length ?? 0) + (deck?.devices.length ?? 0);
  const hasDevices = deviceCount > 0;
  const attention = pendingCount > 0;
  const border = attention ? 'border-amber-500/70' : hasDevices ? 'border-emerald-500/40 hover:border-emerald-400/70' : 'border-subtle hover:border-content-tertiary';
  const dot = attention ? 'bg-amber-400 animate-pulse' : hasDevices ? 'bg-emerald-400 animate-pulse' : running ? 'border border-content-tertiary' : 'bg-content-tertiary';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={running ? t('map:phonePair.topBarTitleAll', { count: deviceCount }) : t('map:phonePair.topBarIdleTitle')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border text-xs text-content-secondary hover:text-content transition-colors cursor-pointer ${border}`}
      >
        <span className={`w-2 h-2 rounded-full ${dot}`} />
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <rect x="7" y="2" width="10" height="20" rx="2" />
          <path d="M11 18h2" strokeLinecap="round" />
        </svg>
        <span className="font-medium">{t('map:phonePair.topBarLabel')}</span>
        {(running || attention) && (
          <span className={`px-1.5 rounded-full font-semibold text-[10px] ${attention ? 'bg-amber-500/20 text-amber-400' : hasDevices ? 'bg-emerald-500/20 text-emerald-400' : 'bg-surface-raised text-content-tertiary'}`}>
            {attention ? `+${pendingCount}` : deviceCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-[2500] w-80 rounded-lg bg-surface-solid border border-subtle shadow-xl p-2 space-y-2">
          <div {...ui('segmented')} className="flex rounded-md border border-subtle bg-surface p-0.5">
            {(['app', 'web'] as const).map((id) => {
              const live = ((id === 'app' ? status?.devices.length : deck?.devices.length) ?? 0) > 0;
              return (
                <button
                  key={id}
                  {...ui('segment', { active: tab === id })}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs font-medium transition-colors ${tab === id ? 'bg-blue-600/80 text-white' : 'text-content-secondary hover:text-content'}`}
                >
                  {live && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                  {t(id === 'app' ? 'map:phonePair.targetApp' : 'map:phonePair.targetWeb')}
                </button>
              );
            })}
          </div>
          {tab === 'app' ? <LinkPopover status={status} onStatus={setStatus} embedded /> : <WebDeckPane compact />}
        </div>
      )}
    </div>
  );
}
