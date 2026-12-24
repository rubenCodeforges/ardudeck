import { useCallback, useEffect, useState } from 'react';
import type { SettingValue } from '../../../shared/msp-setting-set-types';
import { pendingDraft, usePendingWritesStore } from '../../stores/msp-pending-writes-store';

export const FEATURES = '__features';
export type Draft = Record<string, string>;

interface Options {
  id: string;
  label: string;
  names: readonly string[];
  /** Board units per shown unit. */
  scale?: Record<string, number>;
  features?: boolean;
}

export interface Board {
  settings: Record<string, SettingValue>;
  values: Draft;
}

/** Board settings edited in a tab and written by the main Save, like every other tab's edits. */
export function useInavDraft({ id, label, names, scale, features }: Options) {
  const [board, setBoard] = useState<Board | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [problem, setProblem] = useState<'unanswered' | 'outdated' | null>(null);
  const unsaved = usePendingWritesStore((s) => id in s.pending);

  const load = useCallback(async () => {
    setProblem(null);
    if (!window.electronAPI.mspReadSettingSet) {
      setProblem('outdated');
      return;
    }
    const read = await window.electronAPI.mspReadSettingSet([...names]);
    const flags = features ? await window.electronAPI.mspGetFeatures() : 0;
    if (read.unanswered.length > 0 || flags === null) {
      setProblem('unanswered');
      return;
    }
    const values: Draft = {};
    for (const [name, setting] of Object.entries(read.found)) {
      values[name] = setting.table ? setting.value : String(Number(setting.value) / (scale?.[name] ?? 1));
    }
    if (features) values[FEATURES] = String(flags);
    setBoard({ settings: read.found, values });
    setDraft(pendingDraft<Draft>(id) ?? values);
  }, [id, names, scale, features]);

  // First view, and again once the main Save has written the edits
  useEffect(() => {
    if (!board || !unsaved) void load();
  }, [unsaved]);

  const change = (name: string, value: string) => {
    if (!board) return;
    const next = { ...draft, [name]: value };
    setDraft(next);
    const store = usePendingWritesStore.getState();
    if (Object.keys(next).every((key) => next[key] === board.values[key])) {
      store.drop(id);
      return;
    }
    const { settings, values } = board;
    store.put<Draft>(id, {
      label,
      draft: next,
      needsReboot: true,
      write: async (edited) => {
        // A cleared field keeps the board's value
        const changed = Object.keys(settings).filter((n) => edited[n] !== values[n] && edited[n] !== '');
        const encode = (from: Draft) => Object.fromEntries(changed.map((n) => [
          n,
          settings[n]!.table ? from[n]! : Math.round(Number(from[n]) * (scale?.[n] ?? 1)),
        ]));
        if (changed.length > 0 && !await window.electronAPI.mspSetSettings(encode(edited))) return false;
        if (!features || edited[FEATURES] === values[FEATURES]) return true;
        // Only the switches touched here, another tab may have changed others
        const toggled = Number(values[FEATURES]) ^ Number(edited[FEATURES]);
        const current = await window.electronAPI.mspGetFeatures();
        const wanted = current === null ? null : ((current & ~toggled) | (Number(edited[FEATURES]) & toggled)) >>> 0;
        if (wanted !== null && await window.electronAPI.mspSetFeatures(wanted)) return true;
        if (changed.length > 0) await window.electronAPI.mspSetSettings(encode(values));
        return false;
      },
    });
  };

  return { board, draft, change, problem, retry: load };
}
