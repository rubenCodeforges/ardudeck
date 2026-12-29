import { create } from 'zustand';
import type { TrainerSwarmState } from '../../shared/trainer-types';
import { t } from '../../shared/i18n/index.js';

interface TrainerSwarmStore extends TrainerSwarmState {
  opening: boolean;
  open: () => Promise<void>;
  close: () => Promise<void>;
  /** Follows the link while a component shows it. */
  watch: () => () => void;
}

/** Every field by name: what is gone from the news must also go from the store. */
const shown = ({ phase, link, error, following, pilot, follow, waiting, lifting, sensors, refused }: TrainerSwarmState): TrainerSwarmState => ({ phase, link, error, following, pilot, follow, waiting, lifting, sensors, refused });

export const useTrainerSwarmStore = create<TrainerSwarmStore>((set, get) => ({
  phase: 'off',
  opening: false,

  open: async () => {
    if (get().opening) return;
    set({ opening: true, error: undefined });
    try {
      const res = await window.electronAPI.trainerSwarmOpen();
      if (!res.ok) set({ error: res.error });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : t('common:unknownError') });
    } finally {
      set({ opening: false });
    }
  },

  close: () => window.electronAPI.trainerSwarmClose(),

  watch: () => {
    void window.electronAPI.trainerSwarmGet().then((now) => set(shown(now)));
    return window.electronAPI.onTrainerSwarmState((next) => set(shown(next)));
  },
}));
