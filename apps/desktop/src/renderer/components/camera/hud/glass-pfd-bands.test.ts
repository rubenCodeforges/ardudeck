import { describe, expect, it } from 'vitest';
import { glassBarHeight, speedBandsFromParams } from './GlassPfdHud';

describe('speedBandsFromParams', () => {
  it('draws the normal arc in km/h from the plane limits in m/s', () => {
    expect(speedBandsFromParams(10, 25)).toEqual([[36, 90, '#16b83c']]);
  });

  it('draws nothing without both limits or with nonsense ones', () => {
    expect(speedBandsFromParams(undefined, 25)).toEqual([]);
    expect(speedBandsFromParams(10, undefined)).toEqual([]);
    expect(speedBandsFromParams(25, 10)).toEqual([]);
    expect(speedBandsFromParams(0, 0)).toEqual([]);
  });
});

describe('glassBarHeight', () => {
  it('follows the view size up to the scale cap', () => {
    expect(glassBarHeight(480, 240)).toBeCloseTo(18);
    expect(glassBarHeight(1100, 700)).toBeCloseTo(27);
  });
});
