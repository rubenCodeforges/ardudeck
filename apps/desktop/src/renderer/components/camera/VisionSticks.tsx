import { useEffect } from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { Gamepad2 } from 'lucide-react';
import { ui } from '../ui/ui-hooks';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { SticksInstrument } from '../map/instruments/SticksInstrument';

interface VisionSticksState {
  shown: boolean;
  toggle: () => void;
}

/** Not persisted: the on-screen sticks start hidden every session. */
export const useVisionSticksStore = create<VisionSticksState>((set) => ({
  shown: false,
  toggle: () => set((s) => ({ shown: !s.shown })),
}));

export function VisionSticksToggle({ className }: { className: string }) {
  const { t } = useTranslation();
  const shown = useVisionSticksStore((s) => s.shown);
  const toggle = useVisionSticksStore((s) => s.toggle);
  const inControl = usePseudoTxStore((s) => s.vehicleControl && s.virtualAxes !== null);
  return (
    <button
      {...ui('icon-button', { active: shown })}
      onClick={toggle}
      className={`${className} ${inControl ? 'text-emerald-400' : shown ? 'text-content' : ''}`}
      data-tip={t('camera:panel.sticksTip')}
      aria-pressed={shown}
      data-tour="vision-sticks"
    >
      <Gamepad2 className="h-3.5 w-3.5" />
    </button>
  );
}

/** The map's on-screen sticks, over the Vision view. Hiding them hands the vehicle back to its own radio. */
export function VisionSticksOverlay() {
  const shown = useVisionSticksStore((s) => s.shown);

  useEffect(() => {
    if (!shown) return;
    const wasEnabled = usePseudoTxStore.getState().enabled;
    return () => {
      const s = usePseudoTxStore.getState();
      if (s.virtualAxes === null) return;
      s.disableVehicleControl();
      s.setVirtualAxes(null);
      if (!wasEnabled && s.enabled) s.disable();
    };
  }, [shown]);

  if (!shown) return null;
  return (
    <div className="pointer-events-auto absolute bottom-10 right-3 z-20">
      <SticksInstrument variant="compact" />
    </div>
  );
}
