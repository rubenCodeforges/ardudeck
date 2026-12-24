import { describe, expect, it } from 'vitest';
import { dragFreeSize, VISION_FREE_SIZE } from './instrument-size-context';

const START = { w: 320, h: 180 };

describe('dragFreeSize', () => {
  it('keeps 16:9 and follows the horizontal drag by default', () => {
    expect(dragFreeSize(START, 160, 500, 1, VISION_FREE_SIZE, false)).toEqual({ w: 480, h: 270 });
  });

  it('lets height move on its own with Shift', () => {
    expect(dragFreeSize(START, 80, 120, 1, VISION_FREE_SIZE, true)).toEqual({ w: 400, h: 300 });
  });

  it('divides the drag by the instrument zoom', () => {
    expect(dragFreeSize(START, 100, 0, 2, VISION_FREE_SIZE, false)).toEqual({ w: 370, h: 208 });
  });

  it('stays inside its limits', () => {
    expect(dragFreeSize(START, -999, -999, 1, VISION_FREE_SIZE, false)).toEqual({ w: 160, h: 90 });
    expect(dragFreeSize(START, 9999, 0, 1, VISION_FREE_SIZE, false).w).toBe(1280);
    expect(dragFreeSize(START, 0, -999, 1, VISION_FREE_SIZE, true).h).toBe(90);
  });

  it('offers the three preset sizes as defaults', () => {
    expect(VISION_FREE_SIZE.defaultSize('small')).toEqual([240, 135]);
    expect(VISION_FREE_SIZE.defaultSize('analog')).toEqual([320, 180]);
    expect(VISION_FREE_SIZE.defaultSize('large')).toEqual([480, 270]);
  });
});
