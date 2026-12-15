import type { LogListEntry } from '../mavlink-log/index.js';

export interface FcLogDownload {
  data: Uint8Array | null;
  source: 'sitl-file' | 'mavlink';
}

/** The focused vehicle's onboard logs, for the test driver: no save dialog, no UI. */
export interface FcLogBridge {
  list(): Promise<LogListEntry[]>;
  download(logId: number, logSize: number): Promise<FcLogDownload>;
}

let bridge: FcLogBridge | null = null;

export function setFcLogBridge(next: FcLogBridge): void {
  bridge = next;
}

export function getFcLogBridge(): FcLogBridge | null {
  return bridge;
}
