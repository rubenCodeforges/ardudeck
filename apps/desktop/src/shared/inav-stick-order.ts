import type { StickChannelMap } from './rc-map.js';

export const INAV_AETR: StickChannelMap = { roll: 1, pitch: 2, throttle: 3, yaw: 4 };
export const INAV_TAER: StickChannelMap = { throttle: 1, roll: 2, pitch: 3, yaw: 4 };

export type InavStickCheck =
  | { ok: true }
  | { ok: false; reason: 'armed' | 'silent' | 'mismatch'; reported?: StickChannelMap };

/** `needed`: sticks were refused until the order is confirmed. `mismatch`: it stopped matching while armed. */
export type InavStickEvent = { kind: 'needed'; reported?: StickChannelMap } | { kind: 'mismatch' };
