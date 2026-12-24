import { create } from 'zustand';
import type { TrainerStatus } from '../../shared/trainer-types';

/**
 * Whether the INSTALLED Trainer is on this machine, and what it would say if asked to fly. The
 * browser Trainer needs none of this and is always offered.
 *
 * The answer cannot come from `capabilities.ts` alone. That map is synchronous and knows only
 * about installed cargo, and the Trainer is also reachable through a local path override, which
 * only the main process can see.
 */
interface TrainerStore {
  status: TrainerStatus | null;
  refresh: () => Promise<void>;
  /** The Trainer page shows the installed Trainer instead of the browser one. */
  showOld: boolean;
  setShowOld: (on: boolean) => void;
}

export const useTrainerStore = create<TrainerStore>((set) => ({
  status: null,
  showOld: false,
  setShowOld: (showOld) => set({ showOld }),
  refresh: async () => {
    try {
      set({ status: await window.electronAPI.trainerStatus() });
    } catch {
      // An older main process has no handler. Absent means the surfaces stay hidden, which is
      // the same thing a missing cargo means, so there is nothing to report.
      set({ status: null });
    }
  },
}));

/** True when the installed Trainer is on this machine. */
export function useTrainerAvailable(): boolean {
  return useTrainerStore((s) => s.status?.available === true);
}
