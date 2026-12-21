import { app } from 'electron';

/** Instrument displays and Doom are not released yet: an installed ArduDeck never opens a port for them. The renderer has its own gate. */
export function displaysEnabled(): boolean {
  return !app.isPackaged;
}
