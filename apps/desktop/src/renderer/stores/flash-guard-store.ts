import { create } from 'zustand';

/** A flash without any progress for this long may hang, so the warning then offers a way out. */
export const FLASH_QUIET_MS = 120_000;

interface FlashGuardState {
  /** Flashes running now. */
  running: number;
  /** When the running flash last reported something. */
  lastSign: number;
  /** What was asked for while a flash runs; the warning is open while this is set. */
  held: (() => void) | null;
  sign: () => void;
  stay: () => void;
  leaveAnyway: () => void;
}

export const useFlashGuard = create<FlashGuardState>((set, get) => ({
  running: 0,
  lastSign: 0,
  held: null,
  sign: () => set({ lastSign: Date.now() }),
  stay: () => set({ held: null }),
  leaveAnyway: () => {
    const { held } = get();
    set({ running: 0, held: null });
    held?.();
  },
}));

/** Keeps the page, dialogs and the window open until `work` is done. */
export async function whileFlashing<T>(work: () => Promise<T>): Promise<T> {
  useFlashGuard.setState((s) => ({ running: s.running + 1, lastSign: Date.now() }));
  try {
    return await work();
  } finally {
    // The warning closes by itself: its reason is gone, and leaving was not confirmed.
    useFlashGuard.setState((s) => {
      const running = Math.max(0, s.running - 1);
      return { running, held: running > 0 ? s.held : null };
    });
  }
}

/** Runs `leave` now, or opens the warning while a board is being flashed. */
export function leaveUnlessFlashing(leave: () => void): void {
  if (useFlashGuard.getState().running === 0) leave();
  else useFlashGuard.setState({ held: leave });
}
