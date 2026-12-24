import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Boards people use per chip, the most common first. Ids are those of board-layouts and BoardArt. */
// i18n-exempt: product names
export const ESP32_BOARDS: { id: string; chip: string; name: string }[] = [
  { id: 'devkit30', chip: 'ESP32', name: 'DevKit V1, 30 pins' },
  { id: 'devkitc38', chip: 'ESP32', name: 'DevKitC, 38 pins' },
  { id: 'nodemcu32s', chip: 'ESP32', name: 'NodeMCU-32S' },
  { id: 'd1mini32', chip: 'ESP32', name: 'D1 mini ESP32' },
  { id: 's3-devkitc1', chip: 'ESP32-S3', name: 'ESP32-S3 DevKitC-1' },
  { id: 'xiao-s3', chip: 'ESP32-S3', name: 'XIAO ESP32-S3' },
  { id: 'c3-supermini', chip: 'ESP32-C3', name: 'ESP32-C3 SuperMini' },
  { id: 's2-mini', chip: 'ESP32-S2', name: 'ESP32-S2 Mini' },
  { id: 'c6-devkit', chip: 'ESP32-C6', name: 'ESP32-C6 DevKitC-1' },
];

interface PickedBoards { picked: Record<string, string>; /** By MAC, for owners of several boards with one chip. */ own: Record<string, string>; pick: (id: string, mac?: string) => void }
/** The board the user owns, per chip. */
export const usePickedBoards = create<PickedBoards>()(persist((set) => ({
  picked: {}, own: {},
  pick: (id, mac) => set((s) => { const b = ESP32_BOARDS.find((x) => x.id === id); return b ? { picked: { ...s.picked, [b.chip]: id }, own: mac ? { ...s.own, [mac.toLowerCase()]: id } : s.own } : s; }),
}), { name: 'ardudeck-esp32-boards' }));

export function boardFor(chip: string, picked: Record<string, string>): { id: string; chip: string; name: string } {
  const fits = ESP32_BOARDS.filter((b) => b.chip === chip);
  return fits.find((b) => b.id === picked[chip]) ?? fits[0] ?? ESP32_BOARDS[0]!;
}
