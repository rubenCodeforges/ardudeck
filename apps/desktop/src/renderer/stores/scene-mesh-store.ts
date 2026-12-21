import { create } from 'zustand';
import type { SceneName } from '@ardudeck/module-sdk';
import type { SceneMeshEntry } from '../../shared/tile-source-types';

const HIDDEN_STORAGE_KEY = 'ardudeck:hidden-scene-meshes';

function readHiddenKeys(): Record<string, true> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(HIDDEN_STORAGE_KEY) : null;
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, true> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) out[k] = true;
    }
    return out;
  } catch {
    return {};
  }
}

function writeHiddenKeys(hidden: Record<string, true>): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(hidden));
    }
  } catch {
    // ignore storage quota errors
  }
}

interface SceneMeshStore {
  entries: SceneMeshEntry[];
  /** Mesh keys manually hidden by the pilot in the 3D Models dialog (e.g. Locus / Cargo meshes). */
  hiddenKeys: Record<string, true>;
  version: number;
  refresh(): Promise<void>;
  start(): () => void;
  setHidden(key: string, hidden: boolean): void;
  toggleHidden(key: string): void;
}

export const useSceneMeshStore = create<SceneMeshStore>((set, get) => ({
  entries: [],
  hiddenKeys: readHiddenKeys(),
  version: 0,
  refresh: async () => {
    try {
      set({ entries: await window.electronAPI.sceneMeshesList(), version: get().version + 1 });
    } catch {
      // older main process: no meshes
    }
  },
  start: () => {
    void get().refresh();
    return window.electronAPI.onSceneMeshesChanged((entries) => set({ entries, version: get().version + 1 }));
  },
  setHidden: (key, hidden) => {
    const prev = get().hiddenKeys ?? {};
    const wasHidden = Boolean(prev[key]);
    if (wasHidden === hidden) return;
    const next = { ...prev };
    if (hidden) next[key] = true;
    else delete next[key];
    writeHiddenKeys(next);
    set({ hiddenKeys: next, version: get().version + 1 });
  },
  toggleHidden: (key) => {
    const hidden = Boolean(get().hiddenKeys?.[key]);
    get().setHidden(key, !hidden);
  },
}));

/** Entries shown in a scene; an entry without a scene list is in all of them. */
export function meshesFor(scene: SceneName): SceneMeshEntry[] {
  const { entries, hiddenKeys } = useSceneMeshStore.getState();
  return entries.filter((e) => !hiddenKeys?.[e.key] && (!e.scenes || e.scenes.includes(scene)));
}
