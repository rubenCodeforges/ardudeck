import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import { FLASH_QUIET_MS, leaveUnlessFlashing, useFlashGuard } from '../../stores/flash-guard-store';

/** Warns instead of leaving the page, a dialog or the window while a board is being flashed. */
export function FlashGuard(): JSX.Element | null {
  const { t } = useTranslation();
  const running = useFlashGuard((s) => s.running > 0);
  const held = useFlashGuard((s) => s.held !== null);
  const lastSign = useFlashGuard((s) => s.lastSign);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    const offProgress = window.electronAPI.onFlashProgress(() => useFlashGuard.getState().sign());
    const offClose = window.electronAPI.onFlashCloseHeld?.(() => leaveUnlessFlashing(() => void window.electronAPI.quitDuringFlash()));
    // Reloading the window would drop the flash screen. Closing it is held back by the main process.
    const onUnload = (e: BeforeUnloadEvent) => {
      if (useFlashGuard.getState().running === 0) return;
      e.preventDefault();
      leaveUnlessFlashing(() => window.location.reload());
    };
    window.addEventListener('beforeunload', onUnload);
    return () => { offProgress(); offClose?.(); window.removeEventListener('beforeunload', onUnload); };
  }, [running]);

  useEffect(() => {
    if (!held) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [held]);

  if (!held) return null;
  const { stay, leaveAnyway } = useFlashGuard.getState();
  const quiet = now - lastSign > FLASH_QUIET_MS;
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="flash-guard-title" className="fixed inset-0 z-[6000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="mx-4 w-full max-w-[420px] rounded-2xl border border-subtle bg-surface-solid p-6 shadow-2xl">
        <div className="flex items-start gap-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500"><Zap className="h-5 w-5" /></div>
          <div>
            <h2 id="flash-guard-title" className="text-sm font-semibold text-content">{t('common:flashGuard.title')}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-content-secondary">{t('common:flashGuard.text')}</p>
            {quiet && <p className="mt-2 text-xs leading-relaxed text-amber-600 dark:text-amber-400">{t('common:flashGuard.quiet')}</p>}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          {quiet && <button type="button" onClick={leaveAnyway} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-red-500 hover:bg-surface-raised">{t('common:flashGuard.leave')}</button>}
          <button type="button" autoFocus onClick={stay} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500">{t('common:flashGuard.stay')}</button>
        </div>
      </div>
    </div>
  );
}
