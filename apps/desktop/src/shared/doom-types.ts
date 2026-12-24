/** Game data converted for the ESP32 Doom firmware, kept in userData/doom. */
export interface DoomGameData {
  /** File name the user picked, or doom1.wad for the shareware download. */
  name: string;
  shareware: boolean;
  wadBytes: number;
  whxBytes: number;
}

export type DoomPrepareStep = 'read' | 'download' | 'convert' | 'done';

export interface DoomPrepareProgress {
  step: DoomPrepareStep;
  /** 0..100 within the step. */
  percent: number;
}

/** Failures the renderer turns into its own text. */
export type DoomError = 'cancelled' | 'not-a-wad' | 'download-failed' | 'checksum' | 'convert-failed' | 'too-large' | 'no-firmware' | 'port-failed';

export type DoomPrepareResult = { ok: true; data: DoomGameData } | { ok: false; error: DoomError; detail?: string };

/** Lines from the board: the frame body without "$" and "*CS", for example "SFX,1,DSPISTOL,64,128,0". */
export interface DoomFrame {
  type: string;
  fields: string[];
}

/** The Doom image for each chip it runs on. */
export const DOOM_IMAGES: Record<string, string> = {
  esp32: 'doom-esp32dev.bin',
  esp32c3: 'doom-c3-supermini.bin',
  esp32s3: 'doom-xiao-s3.bin',
};

/** Where the WHX lands in flash, and how much room the partition has. */
export const DOOM_WHX_OFFSET = '0x190000';
export const DOOM_WHX_MAX_BYTES = 0x1f0000;
