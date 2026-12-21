import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

/** Vehicle lines on the telemetry map. In Smart mode gpsTrack is drawn as the motion predictor. */
export type MapLineId = 'heading' | 'gpsTrack' | 'targetBearing' | 'navBearing' | 'trail' | 'homeLine';
export type MapLinesMode = 'smart' | 'classic';
export type MapLineLength = 'short' | 'speed' | 'edge';

export const MAP_LINE_IDS: readonly MapLineId[] = ['gpsTrack', 'heading', 'targetBearing', 'navBearing', 'trail', 'homeLine'];
export const VECTOR_LINE_IDS: readonly MapLineId[] = ['heading', 'gpsTrack', 'targetBearing', 'navBearing'];

/** Length choices per line; lines not listed have a fixed length. */
export const LINE_LENGTH_OPTIONS: Partial<Record<MapLineId, readonly MapLineLength[]>> = {
  gpsTrack: ['short', 'speed', 'edge'],
  heading: ['short', 'edge'],
};

/** Mission Planner colours, used by Classic mode and the swatches. */
export const MAP_LINE_COLORS: Record<MapLineId, string> = {
  heading: '#ef4444',
  gpsTrack: '#111111',
  targetBearing: '#f97316',
  navBearing: '#22c55e',
  trail: '#a855f7',
  homeLine: '#10b981',
};

export const SMART_LINE_COLORS: Record<MapLineId, string> = {
  heading: '#fb7185',
  gpsTrack: '#e0f2fe',
  targetBearing: '#fb923c',
  navBearing: '#4ade80',
  trail: '#a855f7',
  homeLine: '#10b981',
};

export const DASHED_LINES: Record<MapLinesMode, readonly MapLineId[]> = {
  smart: ['targetBearing', 'navBearing', 'homeLine'],
  classic: ['homeLine'],
};

/** Lines added after a user saved their choice count as on. */
export function isLineOn(visible: Partial<Record<MapLineId, boolean>>, id: MapLineId): boolean {
  return visible[id] !== false;
}

export function lineLength(lengths: Partial<Record<MapLineId, MapLineLength>>, id: MapLineId): MapLineLength {
  return lengths[id] ?? 'short';
}

interface MapLinesStore {
  visible: Partial<Record<MapLineId, boolean>>;
  mode: MapLinesMode;
  lengths: Partial<Record<MapLineId, MapLineLength>>;
  /** Screen position of the vehicle right-click menu, null when closed. */
  menuAt: { x: number; y: number } | null;
  toggle: (id: MapLineId) => void;
  setMode: (mode: MapLinesMode) => void;
  setLength: (id: MapLineId, length: MapLineLength) => void;
  openMenu: (x: number, y: number) => void;
  closeMenu: () => void;
}

export const useMapLinesStore = create<MapLinesStore>()(persist((set) => ({
  visible: { heading: true, gpsTrack: true, targetBearing: true, navBearing: false, trail: true, homeLine: true },
  mode: 'smart',
  lengths: {},
  menuAt: null,
  toggle: (id) => set((s) => ({ visible: { ...s.visible, [id]: !isLineOn(s.visible, id) } })),
  setMode: (mode) => set({ mode }),
  setLength: (id, length) => set((s) => ({ lengths: { ...s.lengths, [id]: length } })),
  openMenu: (x, y) => set({ menuAt: { x, y } }),
  closeMenu: () => set({ menuAt: null }),
}), {
  name: 'ardudeck-map-lines',
  storage: createJSONStorage(() => localStorage),
  partialize: (s) => ({ visible: s.visible, mode: s.mode, lengths: s.lengths }),
}));
