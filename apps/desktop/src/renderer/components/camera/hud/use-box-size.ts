import { useCallback, useLayoutEffect, useState } from 'react';

export interface BoxSize {
  w: number;
  h: number;
}

/** Live pixel size of an element, so overlays can scale or collapse with the instrument they sit in. */
export function useBoxSize(): [(el: HTMLElement | null) => void, BoxSize] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<BoxSize>({ w: 0, h: 0 });
  const ref = useCallback((node: HTMLElement | null) => setEl(node), []);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => setSize((p) => (p.w === el.clientWidth && p.h === el.clientHeight ? p : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, size];
}

/** Below this short side the text panels collapse to one line. */
export const COMPACT_BELOW_PX = 200;

/** Panel scale for a view of this short side: 1 at about 420 px and up to 1.15, never below 0.6. */
export function overlayScale(shortSide: number): number {
  return Math.max(0.6, Math.min(1.15, shortSide / 420));
}
