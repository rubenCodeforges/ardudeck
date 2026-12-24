import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Radio, X } from 'lucide-react';
import { useLivePush } from './live-push';

const TOAST_MS = 9000;

/** An edit on the computer, the same picture on the board behind the panel, and the FPV camera looking at it. */
export function LiveSketch(): JSX.Element {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
  const dial = (x: number, y: number, r: number) => <g><circle cx={x} cy={y} r={r} fill="#0b0b0a" /><path d={`M${x - r * 0.94} ${y + r * 0.34}A${r} ${r} 0 0 1 ${x + r * 0.94} ${y - r * 0.34}Z`} fill="#3f7fa3" /><path d={`M${x - r * 0.94} ${y + r * 0.34}A${r} ${r} 0 0 0 ${x + r * 0.94} ${y - r * 0.34}Z`} fill="#6b4423" /><path d={`M${x - r * 0.5} ${y}h${r}`} stroke="#ff9b2f" strokeWidth="1.8" /></g>;
  return (
    <svg width="212" height="64" viewBox="0 0 212 64" aria-hidden className="shrink-0 text-content-tertiary">
      <rect x="3" y="8" width="60" height="40" rx="4" {...line} /><path d="M1 54h64" {...line} />{dial(24, 28, 12)}<path d="M43 22h14M43 34h14" {...line} /><circle cx="52" cy="22" r="2.6" fill="#3b82f6" /><circle cx="47" cy="34" r="2.6" fill="#3b82f6" />
      <path d="M71 30h20m-5-4 5 4-5 4" {...line} stroke="#22c55e" />
      <path d="M99 56V20q0-12 12-12h30q12 0 12 12v36Z" {...line} />{dial(126, 32, 14)}
      <path d="M176 22 159 14v36l17-8" fill="#3b82f6" opacity=".16" /><rect x="176" y="20" width="8" height="24" rx="2" {...line} /><rect x="184" y="16" width="22" height="32" rx="4" {...line} />
    </svg>
  );
}
/** This screen follows the editor right now. */
export function LiveBadge({ board }: { board: string }): JSX.Element {
  const { t } = useTranslation(); const pushes = useLivePush((s) => s.pushes[board] ?? 0);
  useEffect(() => { useLivePush.getState().tell(); }, []);
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-green-500/15 px-2 py-0.5 text-[11px] font-medium text-green-700 dark:text-green-400"><span className="relative flex h-1.5 w-1.5">{pushes > 0 && <span key={pushes} className="absolute inset-0 rounded-full bg-green-500 [animation:ping_900ms_ease-out_2_forwards]" />}<span className="relative h-1.5 w-1.5 rounded-full bg-green-500" /></span>{t('companion:cockpit.live.badge')}</span>;
}

export function LiveToast(): JSX.Element | null {
  const { t } = useTranslation(); const open = useLivePush((s) => s.toast); const close = useLivePush((s) => s.closeToast);
  useEffect(() => { if (!open) return; const id = setTimeout(close, TOAST_MS); return () => clearTimeout(id); }, [open, close]);
  if (!open) return null;
  return createPortal(
    <div role="status" className="fixed bottom-14 right-6 z-[2500] flex w-[340px] items-start gap-3 rounded-xl border border-subtle bg-surface-solid p-3.5 shadow-2xl">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-500/15 text-green-500"><Radio className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1"><b className="block text-sm text-content">{t('companion:cockpit.live.toastTitle')}</b><p className="mt-0.5 text-xs text-content-secondary">{t('companion:cockpit.live.toastText')}</p></div>
      <button type="button" onClick={close} aria-label={t('common:close')} className="text-content-tertiary hover:text-content"><X className="h-4 w-4" /></button>
    </div>, document.body);
}
