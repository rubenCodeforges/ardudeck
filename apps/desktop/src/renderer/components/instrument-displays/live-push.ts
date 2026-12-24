import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface LivePushState {
  /** Settings taken by each board since the app started; every new one makes its badge pulse. */
  pushes: Record<string, number>;
  /** The user was told once that edits reach the board live. */
  told: boolean;
  toast: boolean;
  note: (board: string) => void;
  tell: () => void;
  closeToast: () => void;
}
export const useLivePush = create<LivePushState>()(persist((set) => ({
  pushes: {}, told: false, toast: false,
  note: (board) => set((s) => ({ pushes: { ...s.pushes, [board]: (s.pushes[board] ?? 0) + 1 } })),
  tell: () => set((s) => (s.told ? s : { told: true, toast: true })),
  closeToast: () => set({ toast: false }),
}), { name: 'ardudeck-live-push', partialize: ({ told }) => ({ told }) }));
