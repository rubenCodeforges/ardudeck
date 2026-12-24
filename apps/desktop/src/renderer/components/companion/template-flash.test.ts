import { describe, expect, it } from 'vitest';
import type { FlashProgress } from '../../../shared/firmware-types';
import { nextProgress, samePort, variantForChip, type TemplateProgress } from './template-flash';

const run = (steps: [FlashProgress['state'], number][]) => {
  const seen: TemplateProgress[] = [{ stage: 'download', percent: 0 }];
  for (const [state, progress] of steps) seen.push(nextProgress(seen.at(-1)!, { state, progress }));
  return seen;
};

describe('nextProgress', () => {
  it('never goes back over a real DroneBridge run', () => {
    const seen = run([['preparing', 0], ['preparing', 15], ['preparing', 0], ['preparing', 10], ['preparing', 50], ['preparing', 55], ['preparing', 0],
      ['erasing', 0], ['flashing', 1], ['flashing', 50], ['flashing', 99], ['verifying', 99], ['complete', 100], ['complete', 95]]);
    const percents = seen.map((s) => s.percent);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(seen.map((s) => s.stage).filter((s, i, all) => s !== all[i - 1])).toEqual(['download', 'erase', 'write', 'verify', 'info']);
  });

  it('keeps the stage when a late preparing message arrives', () => {
    expect(nextProgress({ stage: 'write', percent: 60 }, { state: 'preparing', progress: 0 })).toEqual({ stage: 'write', percent: 60 });
  });
});

describe('variantForChip', () => {
  const variants = ['ESP32', 'ESP32-S2', 'ESP32-S3', 'ESP32-C3', 'ESP32-C6'];
  it.each([['ESP32-D0WD-V3', 'ESP32'], ['ESP32-C3 (QFN32) (revision v0.4)', 'ESP32-C3'], ['ESP32-S3 (revision v0.2)', 'ESP32-S3'], ['ESP32-H2', null]])('%s', (chip, want) => {
    expect(variantForChip(variants, chip)).toBe(want);
  });
});

it('samePort treats tty and cu as one device', () => {
  expect(samePort('/dev/tty.usbserial-1', '/dev/cu.usbserial-1')).toBe(true);
  expect(samePort(undefined, undefined)).toBe(false);
});
