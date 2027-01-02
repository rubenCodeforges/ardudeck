import { create } from 'zustand';
import type { CockpitLink } from '../../shared/cockpit-types';

/** The cockpit an `ardudeck://cockpit` link asked for; `n` tells two links for the same one apart. */
export const useCockpitLinkStore = create<{
  link: (CockpitLink & { n: number }) | null;
  open: (link: CockpitLink) => void;
  clear: () => void;
}>((set) => ({
  link: null,
  open: (link) => set((s) => ({ link: { ...link, n: (s.link?.n ?? 0) + 1 } })),
  clear: () => set({ link: null }),
}));
