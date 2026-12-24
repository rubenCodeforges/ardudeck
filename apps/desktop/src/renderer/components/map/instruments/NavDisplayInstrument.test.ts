import { describe, expect, it } from 'vitest';
import { NAV_RANGES_M, clampRange, stepRange, wheelToLogDelta } from './NavDisplayInstrument';

describe('stepRange', () => {
  it('steps out and in through the list and stops at the ends', () => {
    expect(stepRange(250, 1)).toBe(500);
    expect(stepRange(1000, -1)).toBe(500);
    expect(stepRange(250, -1)).toBe(250);
    expect(stepRange(5000, 1)).toBe(5000);
  });

  it('wraps for the click-to-cycle key', () => {
    expect(stepRange(5000, 1, true)).toBe(250);
    expect(stepRange(250, -1, true)).toBe(5000);
  });

  it('snaps a value between steps to the next range up before stepping', () => {
    expect(stepRange(700, 1)).toBe(2000);
    expect(stepRange(9999, 1, true)).toBe(250);
  });

  it('covers 250 m to 5 km', () => {
    expect(NAV_RANGES_M[0]).toBe(250);
    expect(NAV_RANGES_M[NAV_RANGES_M.length - 1]).toBe(5000);
  });
});

describe('wheelToLogDelta', () => {
  it('follows the scroll amount, not the number of events', () => {
    let sum = 0;
    for (let i = 0; i < 14; i++) sum += wheelToLogDelta(10, 0);
    expect(sum).toBeCloseTo(wheelToLogDelta(140, 0));
    expect(sum).toBeCloseTo(1);
  });

  it('scrolling up zooms in, line-mode wheels count as lines', () => {
    expect(wheelToLogDelta(-30, 0)).toBeLessThan(0);
    expect(wheelToLogDelta(3, 1)).toBeCloseTo(120 / 140);
  });

  it('clamps to the 250 m to 5 km span', () => {
    expect(clampRange(100)).toBe(250);
    expect(clampRange(9000)).toBe(5000);
    expect(clampRange(777)).toBe(777);
  });
});
