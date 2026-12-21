import { useTranslation } from 'react-i18next';
import { useParamLinkStore } from '../../stores/param-link-store';
import { useConnectionStore } from '../../stores/connection-store';

/** A parameter link arrived with no vehicle connected: it waits here until one is, or until dismissed. */
export function ParamLinkNotice(): JSX.Element | null {
  const { t } = useTranslation();
  const pending = useParamLinkStore((s) => s.pending);
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  if (!pending || connected) return null;
  const count = pending.changes.length;
  return (
    <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-lg border border-subtle bg-surface-solid shadow-xl px-4 py-2.5 max-w-[560px]">
      <div className="min-w-0 text-xs text-content">
        {pending.source
          ? t('parameters:paramLink.waitingFrom', { count, source: pending.source })
          : t('parameters:paramLink.waiting', { count })}
      </div>
      <button
        type="button"
        onClick={() => useParamLinkStore.getState().setPending(null)}
        className="shrink-0 rounded px-2 py-1 text-[11px] text-content-secondary hover:bg-surface-raised hover:text-content transition-colors"
      >
        {t('parameters:paramLink.dismiss')}
      </button>
    </div>
  );
}
