import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Generous for a LAN ESP32 serving a small page; beyond it the page never arrives. */
const LOAD_TIMEOUT_MS = 10_000;

/**
 * The bridge's own web interface, embedded through Electron's <webview>.
 * It always matches the firmware and carries its latest features, unlike the
 * native panels. The guest page runs without Node access.
 */
export function DroneBridgeWebView({ ip }: { ip: string }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setStatus('loading');
    // Neither event arriving means the page never loads; surface that instead of spinning forever.
    const timeout = setTimeout(() => setStatus('failed'), LOAD_TIMEOUT_MS);
    const onLoaded = () => { clearTimeout(timeout); setStatus('ready'); };
    const onFailed = (event: Event) => {
      // A broken subresource does not mean the page is unreachable.
      if ((event as CustomEvent<{ isMainFrame?: boolean }>).detail?.isMainFrame !== false) {
        clearTimeout(timeout);
        setStatus('failed');
      }
    };
    el.addEventListener('did-finish-load', onLoaded);
    el.addEventListener('did-fail-load', onFailed);
    return () => {
      clearTimeout(timeout);
      el.removeEventListener('did-finish-load', onLoaded);
      el.removeEventListener('did-fail-load', onFailed);
    };
  }, [ip, attempt]);

  if (status === 'failed') {
    return (
      <div data-testid="bridge-web-failed" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-sm text-content-secondary">{t('companion:dashboard.webViewFailed')}</p>
        <button
          type="button"
          onClick={() => { setStatus('loading'); setAttempt((n) => n + 1); }}
          className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
        >
          {t('companion:dashboard.webViewRetry')}
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full">
      <webview
        key={attempt}
        ref={ref}
        src={`http://${ip}/`}
        className="h-full w-full border-0"
        style={{ backgroundColor: '#fff' }}
      />
      {status === 'loading' && (
        <div data-testid="bridge-web-loading" className="absolute inset-0 flex items-center justify-center bg-surface">
          <svg className="h-6 w-6 animate-spin text-content-tertiary" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        </div>
      )}
    </div>
  );
}