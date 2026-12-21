import { create } from 'zustand';

// Window n of an instrument is `${baseId}${n}`: the old fixed Vision windows used the same ids.
// Apart from the instruments store so the registry can read it without an import cycle.
const STORAGE_KEY = 'ardudeck.instrument.instances';

function load(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function save(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // storage blocked: the windows live for this session only
  }
}

interface InstancesState {
  ids: string[];
  adopt: (ids: string[]) => void;
  drop: (id: string) => void;
}

export const useInstrumentInstancesStore = create<InstancesState>((set, get) => ({
  ids: load(),
  adopt: (ids) => {
    const cur = get().ids;
    const fresh = ids.filter((id) => !cur.includes(id));
    if (fresh.length === 0) return;
    const next = [...cur, ...fresh];
    save(next);
    set({ ids: next });
  },
  drop: (id) => {
    const next = get().ids.filter((i) => i !== id);
    if (next.length === get().ids.length) return;
    save(next);
    set({ ids: next });
  },
}));

export function instanceId(baseId: string, n: number): string {
  return n <= 1 ? baseId : `${baseId}${n}`;
}

/** Where window `id` of `baseId` keeps its own list; the first window keeps the original key. */
export function instanceStorageKey(key: string, baseId: string, id: string): string {
  return id === baseId ? key : `${key}.${id}`;
}

/** The first window plus every extra window of `baseId` already made, for stores that load per window. */
export function knownInstanceIds(baseId: string): string[] {
  return [baseId, ...useInstrumentInstancesStore.getState().ids.filter((id) => id !== baseId && id.startsWith(baseId) && /^\d+$/.test(id.slice(baseId.length)))];
}
