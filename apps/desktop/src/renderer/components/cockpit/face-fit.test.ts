import { describe, expect, it } from 'vitest';
import { MODULES, mounted, turnBox } from './display-modules';
import { fitOf, wholeFor } from './face-fit';
import type { FaceId } from './faces';

const FACES: FaceId[] = ['fighter', 'glass', 'map', 'radar', 'systems', 'sixpack'];
const level = (face: FaceId, type: string, rot?: number) => fitOf(face, wholeFor(face, mounted({ type, rot }))).level;

it('every display has at least four layouts that work, either way round', () => {
  for (const m of MODULES) for (const rot of [0, 1]) expect(FACES.filter((f) => level(f, m.id, rot) !== 'tiny').length, `${m.id} ${rot}`).toBeGreaterThanOrEqual(4);
});
it('warns about small text', () => {
  expect(level('sixpack', 'gc9a01-128')).toBe('small');
  expect(level('sixpack', 'st7735-18')).toBe('tiny');
  expect(level('glass', 'gc9a01-128')).toBe('ok');
  expect(level('sixpack', 'st7796-35')).toBe('ok');
});
describe('modules', () => {
  it.each(MODULES.map((m) => [m.id, m] as const))('%s: picture inside the glass, square pixels, pins on the board', (_id, m) => {
    const { active: a, glass: g } = m;
    expect(a.x >= g.x && a.y >= g.y && a.x + a.w <= g.x + g.w + 0.01 && a.y + a.h <= g.y + g.h + 0.01).toBe(true);
    expect(a.w / m.px.w).toBeCloseTo(a.h / m.px.h, 3);
    expect(m.pin[0] + (m.pins.length - 1) * 2.54).toBeLessThan(m.w);
    expect(m.pins.some((p) => p.endsWith('CS'))).toBe(!m.noCs);
  });
  it('four quarter turns end where they began', () => {
    const m = MODULES[4]!; let b = m.active; let board = m;
    for (let i = 0; i < 4; i++) { b = turnBox(board, b, 1); board = { ...board, w: board.h, h: board.w }; }
    expect(b.x).toBeCloseTo(m.active.x); expect(b.y).toBeCloseTo(m.active.y);
  });
});
