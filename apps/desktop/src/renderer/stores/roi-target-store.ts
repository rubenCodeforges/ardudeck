import { create } from 'zustand';

/**
 * Where the camera / gimbal was last told to look (MAV_CMD_DO_SET_ROI_LOCATION),
 * from any source: the map command popup, a marker action, a cargo. Kept here so
 * every view can confirm it on the map; the flight controller does not report it back.
 */
export interface RoiTarget { lat: number; lon: number }

interface RoiTargetStore {
  target: RoiTarget | null;
  set: (target: RoiTarget | null) => void;
}

export const useRoiTargetStore = create<RoiTargetStore>((set) => ({
  target: null,
  set: (target) => set({ target }),
}));

/** Cockpit boards on USB point to it too. Also said at the start, so a reloaded window does not leave an old one there. */
const tellBoards = (target: RoiTarget | null): void => { if (typeof window !== 'undefined' && typeof window.electronAPI?.instrumentDisplayRoi === 'function') void window.electronAPI.instrumentDisplayRoi(target).catch(() => undefined); };
tellBoards(null);
useRoiTargetStore.subscribe((s, was) => { if (s.target !== was.target) tellBoards(s.target); });

/** Same point within about a metre. */
export function isRoiAt(target: RoiTarget | null, lat: number, lon: number): boolean {
  return !!target && Math.abs(target.lat - lat) < 1e-5 && Math.abs(target.lon - lon) < 1e-5;
}
