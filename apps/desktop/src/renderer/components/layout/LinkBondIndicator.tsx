import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLinkBondStore } from '../../stores/link-bond-store';
import { VehicleLinksPanel } from '../connection/VehicleLinksPanel';

/** Header chip while the vehicle is reached over more than one link: which one flies and whether any dropped. */
export function LinkBondIndicator(): JSX.Element | null {
  const { t } = useTranslation();
  const status = useLinkBondStore((s) => s.status);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  if (!status || status.single) return null;
  const active = status.members.find((m) => m.active);
  const alive = status.members.filter((m) => m.alive).length;
  const allLost = alive === 0;
  const degraded = !allLost && alive < status.members.length;
  const tone = allLost ? 'border-red-500/60 text-red-500' : degraded ? 'border-amber-500/60 text-amber-500' : 'border-subtle text-content-secondary';
  const dot = allLost ? 'bg-red-500' : degraded ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border text-xs transition-colors hover:bg-surface-raised ${tone}`}
        data-tip={t('connection:vehicleLinks.chipTip')}
      >
        <span className={`w-2 h-2 rounded-full ${dot}`} />
        {t('connection:vehicleLinks.chip', { alive, count: status.members.length })}
        {active && <span className="font-mono max-w-[140px] truncate text-content">{active.label}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 rounded-xl border border-subtle bg-surface-solid shadow-2xl p-3 z-[60]">
          <VehicleLinksPanel />
        </div>
      )}
    </div>
  );
}
