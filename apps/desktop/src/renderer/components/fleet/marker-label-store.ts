import { create } from 'zustand';

/** Where the focused vehicle's readout box sits, so fleet markers next to it are not covered. */
export interface ActiveLabelSpot { x: number; top: number; west: boolean }

export const useActiveLabelStore = create<{ spot: ActiveLabelSpot | null; setSpot: (s: ActiveLabelSpot | null) => void }>((set) => ({
  spot: null,
  setSpot: (spot) => set((s) => (s.spot?.x === spot?.x && s.spot?.top === spot?.top && s.spot?.west === spot?.west ? s : { spot })),
}));
