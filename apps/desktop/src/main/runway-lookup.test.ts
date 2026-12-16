import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { parseCsv } = await import('./runway-lookup');

describe('parseCsv', () => {
  it('handles quotes, embedded commas and empty fields', () => {
    expect(parseCsv('"a","b,c",,1\n2,"x ""y""",3\n')).toEqual([['a', 'b,c', '', '1'], ['2', 'x "y"', '3']]);
  });
});
