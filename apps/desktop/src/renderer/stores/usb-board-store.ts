import { create } from 'zustand';
import type { BoardFirmware } from '../../shared/board-firmware';
import type { CockpitHello } from '../../shared/cockpit-types';
import { useFlashGuard } from './flash-guard-store';

/** An ESP32 plugged into this computer. */
export interface UsbBoard extends Partial<Omit<BoardFirmware, 'fw'>> { port: string; serial?: string; state: 'new' | 'reading' | 'read'; /** Null: it said nothing we know. */ fw?: BoardFirmware['fw'] | null; hello?: CockpitHello; at: number }

interface UsbBoards {
  boards: UsbBoard[];
  /** The page with the board card is open, so boards are read without a popup. */
  watching: boolean;
  /** Something else owns the serial link for now, such as Doom. */
  held: boolean;
  /** Set by the USB watcher, which alone opens ports for this. */
  ask: ((port: string, serial: string | undefined) => void) | null;
  sync: (ports: { path: string; serialNumber?: string }[]) => void;
  put: (port: string, patch: Partial<UsbBoard>) => void;
}
export const useUsbBoards = create<UsbBoards>((set) => ({
  boards: [], watching: false, held: false, ask: null,
  sync: (ports) => set((s) => {
    const next = ports.map((p) => s.boards.find((b) => b.port === p.path && b.serial === p.serialNumber) ?? { port: p.path, serial: p.serialNumber, state: 'new' as const, at: 0 });
    return next.length === s.boards.length && next.every((b, i) => b === s.boards[i]) ? s : { boards: next };
  }),
  put: (port, patch) => set((s) => ({ boards: s.boards.map((b) => (b.port === port ? { ...b, ...patch, at: Date.now() } : b)) })),
}));

// After a flash a board may run something else; whoever flashed it and already knows has said so meanwhile.
let began = 0;
useFlashGuard.subscribe((s, was) => {
  if (s.running && !was.running) began = Date.now();
  if (!s.running && was.running) useUsbBoards.setState((u) => ({ boards: u.boards.map((b) => (b.at < began ? { port: b.port, serial: b.serial, state: 'new', at: 0 } : b)) }));
});
