import type { RemoteDeckBackground } from '../../shared/ipc-channels';

// Messages between the desktop's Remote Deck pane and its preview frame (the phone page in edit mode).
export const CANVAS_LAYOUT_MESSAGE = 'ardudeck-canvas-layout';
export const CANVAS_COMMAND_MESSAGE = 'ardudeck-canvas-command';
export const CANVAS_READY_MESSAGE = 'ardudeck-canvas-ready';

export type CanvasCommandBody =
  | { action: 'toggle'; id: string }
  | { action: 'bg'; bg: RemoteDeckBackground }
  | { action: 'arrange' }
  | { action: 'reset' };

export type CanvasCommand = CanvasCommandBody & { type: typeof CANVAS_COMMAND_MESSAGE };

/** A fresh phone starts small: the ball and the three numbers a pilot glances at most. */
export const DEFAULT_PHONE_INSTRUMENTS = ['attitude', 'battery', 'altitude', 'speed'];

/** Instruments whose controls send flight commands: never on a view-only phone. */
export const PHONE_HIDDEN_INSTRUMENTS = new Set(['controls', 'flight-mode', 'rtk', 'sticks', 'in-flight-adjust', 'steer']);
