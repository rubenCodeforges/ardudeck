import { createContext } from 'react';

/** The pixel size the pilot dragged this instrument to, or null for its own preset size. Provided per instrument by the layer. */
export const InstrumentSizeContext = createContext<{ w: number; h: number } | null>(null);

export interface FreeSizeLimits {
  minW: number;
  maxW: number;
  aspect: number;
}

/** Size after dragging the corner by (dx, dy) screen-space px at zoom `scale`: width follows dx at the fixed aspect, Shift lets height follow dy. */
export function dragFreeSize(
  start: { w: number; h: number },
  dx: number,
  dy: number,
  scale: number,
  free: FreeSizeLimits,
  shift: boolean,
): { w: number; h: number } {
  const w = Math.round(Math.max(free.minW, Math.min(free.maxW, start.w + dx / scale)));
  const minH = Math.round(free.minW / free.aspect);
  const h = shift
    ? Math.round(Math.max(minH, Math.min(free.maxW, start.h + dy / scale)))
    : Math.round(w / free.aspect);
  return { w, h };
}

export interface FreeSizeSpec extends FreeSizeLimits {
  /** The size the instrument has when none was dragged, by display mode id. */
  defaultSize: (mode: string) => [number, number];
}

export const VISION_SIZES = { small: [240, 135], medium: [320, 180], large: [480, 270] } as const;

/** The Vision window's corner grip drags a free pixel size; 16:9 unless Shift is held. */
export const VISION_FREE_SIZE: FreeSizeSpec = {
  minW: 160,
  maxW: 1280,
  aspect: 16 / 9,
  defaultSize: (mode) => [...VISION_SIZES[mode === 'small' ? 'small' : mode === 'large' ? 'large' : 'medium']] as [number, number],
};
