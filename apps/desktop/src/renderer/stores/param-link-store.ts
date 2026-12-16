import { create } from 'zustand';

/** An "Apply in ArduDeck" parameter link waiting for the Parameters view (and a vehicle) to review it. */
export interface ParamLink {
  changes: Array<{ name: string; value: number }>;
  open: string[];
  source: string;
}

export const useParamLinkStore = create<{
  pending: ParamLink | null;
  setPending: (link: ParamLink | null) => void;
}>((set) => ({
  pending: null,
  setPending: (pending) => set({ pending }),
}));
