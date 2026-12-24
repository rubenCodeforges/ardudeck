import { describe, expect, it } from 'vitest';
import { MIN_AREA_PX, SPLITS, SPLIT_IDS, borders, moveBorder, pixels, removeArea, splitArea, splitOf, type Area } from './areas';

const make = (id: keyof typeof SPLITS, wide = false): Area[] => SPLITS[id](wide).map((b) => ({ ...b, face: 'map' as const }));
/** Every pixel belongs to exactly one area. */
function tiled(areas: Area[], w = 240, h = 320): boolean {
  const hits = new Uint8Array(w * h);
  for (const a of areas) { const p = pixels(a, w, h); for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) hits[y * w + x]!++; }
  return hits.every((n) => n === 1);
}
describe('areas', () => {
  it('ready-made divisions fill every screen', () => { for (const id of SPLIT_IDS) for (const wide of [true, false]) for (const [w, h] of [[240, 320], [320, 240], [128, 160], [480, 320]] as const) { expect(tiled(make(id, wide), w, h), id).toBe(true); expect(splitOf(make(id, wide), wide)).toBe(id); } });
  it('a 2x2 has borders whose halves move alone', () => {
    const grid = make('grid'); const b = borders(grid).find((x) => x.up && x.from === 0)!; expect(b.before.length + b.after.length).toBe(2);
    const moved = moveBorder(grid, b, 0.7, 240, 320); expect(tiled(moved)).toBe(true); expect(moved[0]!.w).toBeCloseTo(0.7, 1); expect(moved[2]!.w).toBe(0.5); expect(splitOf(moved, false)).toBeUndefined();
  });
  it('a border across two areas moves both', () => { const b = borders(make('three')).find((x) => !x.up)!; expect([b.before, b.after]).toEqual([[0], [1, 2]]); expect(tiled(moveBorder(make('three'), b, 0.33, 240, 320))).toBe(true); });
  it('stops before an area gets too small', () => { const s = make('side'); const m = moveBorder(s, borders(s)[0]!, 0.001, 240, 320); expect(pixels(m[0]!, 240, 320).w).toBeGreaterThanOrEqual(MIN_AREA_PX); expect(tiled(m)).toBe(true); });
  it('splitting, moving and removing in any order leaves no gap', () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
    for (let run = 0; run < 40; run++) {
      let a = make('side');
      for (let i = 0; i < 12; i++) {
        const what = rnd(3); const bs = borders(a);
        if (what === 0 && a.length < 6) a = splitArea(a, rnd(a.length), rnd(2) === 0, 'asi'); else if (what === 1 && a.length > 1) { const n = a.length; a = removeArea(a, rnd(n)); expect(a.length).toBe(n - 1); } else if (bs.length) a = moveBorder(a, bs[rnd(bs.length)]!, rnd(100) / 100, 240, 320);
        expect(tiled(a), JSON.stringify(a)).toBe(true);
      }
    }
  });
});
