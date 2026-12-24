import { expect, it } from 'vitest';
import { inchesFromScale, scaleFromInches, type MonitorView } from './monitor-scale';

const mac: MonitorView = { width: 1512, height: 982, ratio: 2, outer: 1512, inner: 1512 };
it('a 14.2 inch monitor of 1512 by 982 points has 5 points per millimetre', () => { expect(scaleFromInches(14.2, mac)).toBeCloseTo(5, 1); expect(inchesFromScale(scaleFromInches(27, mac), mac)).toBeCloseTo(27); });
it('follows the zoom of the app, and is not misled by docked tools', () => {
  expect(scaleFromInches(14.2, { ...mac, ratio: 2.4, inner: 1260 })).toBeCloseTo(scaleFromInches(14.2, mac) / 1.2); expect(scaleFromInches(14.2, { ...mac, inner: 900 })).toBe(scaleFromInches(14.2, mac));
});
