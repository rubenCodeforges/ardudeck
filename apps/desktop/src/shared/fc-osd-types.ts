/** The flight controller's own OSD, received as MSP DisplayPort. */

export type FcOsdLink =
  | { kind: 'serial'; port: string; baud: number }
  | { kind: 'tcp'; host: string; tcpPort: number };

/** waiting: open, nothing drawn yet. silent: it drew and has stopped. lost: not open, tried again every few seconds. */
export type FcOsdState = 'off' | 'waiting' | 'live' | 'silent' | 'lost';

/** Whose symbol numbers the cells use. */
export type FcOsdSymbols = 'ardupilot' | 'betaflight' | 'inav';

export interface FcOsdStatus {
  state: FcOsdState;
  error?: string;
}

export interface FcOsdFrame {
  cols: number;
  rows: number;
  symbols: FcOsdSymbols;
  /** Row by row: bits 0 to 7 character, 8 and 9 font page, 15 blinking. */
  cells: Uint16Array;
}
