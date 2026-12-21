import { create } from 'zustand';
import type { WorldPath } from '../components/camera/hud3d/world-paths';

/** Paths other features lay into the HUD world overlay (Synthetic Vision and live video). */
interface WorldPathStore {
  paths: Record<string, WorldPath>;
  /** Add or replace a path by its id; null removes it. */
  setPath: (id: string, path: WorldPath | null) => void;
}

export const useWorldPathStore = create<WorldPathStore>((set) => ({
  paths: {},
  setPath: (id, path) =>
    set((s) => {
      if (!path) {
        if (!(id in s.paths)) return s;
        const { [id]: _removed, ...rest } = s.paths;
        return { paths: rest };
      }
      return { paths: { ...s.paths, [id]: { ...path, id } } };
    }),
}));
