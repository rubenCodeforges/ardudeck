import { expect, it } from 'vitest';
import { PRESETS, addScreen, type Cockpit } from './cockpit-model';
import { MODULES } from './display-modules';
import { panelPdf, panelStl, panelSvg, PLATE_MM } from './panel-export';
import { cuts, distances, panelPlan, problemOf, snap } from './panel-layout';

const fighter = PRESETS[0]!.cockpit;
it('the first plan of any displays, turned any way, has no problem', () => {
  for (const a of MODULES) for (const b of MODULES) for (const rot of [0, 1, 2, 3]) expect(problemOf(panelPlan({ ...fighter, screens: [{ type: a.id, face: 'fighter', rot }, { type: b.id, face: 'map' }] })), `${a.id} ${b.id} ${rot}`).toBeNull();
});
it('keeps placed screens and puts a new one beside them', () => {
  const kit: Cockpit = { ...fighter, panel: { w: 200, h: 100 }, screens: [{ type: 'st7789-154', face: 'radar', x: 30, y: 50 }] };
  const plan = panelPlan(addScreen(kit, 'st7789-20')); expect(plan.screens[0]).toMatchObject({ x: 30, y: 50 }); expect(problemOf(plan)).toBeNull(); expect(plan.screens[1]!.x).toBeGreaterThan(50);
});
it('finds colliding boards and openings over the edge', () => {
  const at = (x: number) => panelPlan({ ...fighter, panel: { w: 200, h: 100 }, screens: [{ type: 'st7789-154', face: 'radar', x: 50, y: 50 }, { type: 'st7789-154', face: 'map', x, y: 50 }] });
  expect(problemOf(at(70))).toBe('overlap'); expect(problemOf(at(195))).toBe('outside'); expect(problemOf(at(100))).toBeNull();
});
it('snaps to the middle of the panel and to a neighbour', () => {
  const plan = panelPlan({ ...fighter, panel: { w: 200, h: 100 }, screens: [{ type: 'st7789-154', face: 'radar', x: 50, y: 40 }, { type: 'st7789-154', face: 'map', x: 120, y: 60 }] });
  expect(snap(plan, 1, 100.7, 40.6)).toMatchObject({ x: 100, y: 40 }); expect(snap(plan, 1, 141.3, 70.2)).toMatchObject({ x: 141.5, y: 70, guides: [] });
  expect(distances(plan, 1).left).toBeCloseTo(120 - 50 - 27.72);
});
it('drawings are 1:1', () => {
  const plan = panelPlan({ ...fighter, panel: { w: 180, h: 90 } }); const svg = panelSvg(plan);
  expect(svg).toMatch(/width="204mm" height="122mm" viewBox="-12 -12 204 122"/); expect(svg).toContain('width="31.2" height="41.4"');
  const pdf = panelPdf(plan); expect(pdf).toContain('/MediaBox [0 0 595.276 841.89]'); expect(pdf).toContain(`${Math.round((180 * 72 / 25.4) * 1000) / 1000} ${Math.round((90 * 72 / 25.4) * 1000) / 1000} re S`);
  expect(pdf.slice(Number(/startxref\n(\d+)/.exec(pdf)![1]), Number(/startxref\n(\d+)/.exec(pdf)![1]) + 4)).toBe('xref');
});
it('the plate is closed, flat and has the panel\'s volume less the holes', async () => {
  const plan = panelPlan({ ...fighter, panel: { w: 180, h: 90 }, screens: [...fighter.screens.slice(0, 2), { type: 'gc9a01-128', face: 'map' }] }); const d = new DataView(await panelStl(plan)); const n = d.getUint32(80, true); let vol = 0; const edges = new Map<string, number>();
  for (let i = 0; i < n; i++) { const p = [0, 1, 2].map((v) => [0, 1, 2].map((a) => d.getFloat32(84 + i * 50 + 12 + v * 12 + a * 4, true))); const [a, b, c] = p as [number[], number[], number[]]; vol += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6; for (let e = 0; e < 3; e++) { const k = [p[e]!, p[(e + 1) % 3]!].map((q) => q.map((x) => x.toFixed(3)).join()); const same = `${k[0]}|${k[1]}`; const back = `${k[1]}|${k[0]}`; if (edges.get(back)) edges.set(back, edges.get(back)! - 1); else edges.set(same, (edges.get(same) ?? 0) + 1); } }
  expect([...edges.values()].filter(Boolean)).toHaveLength(0);
  const { openings, holes } = cuts(plan); const area = 180 * 90 - openings.reduce((s, o) => s + (o.round ? (Math.PI * o.w ** 2) / 4 : o.w * o.h), 0) - holes.reduce((s, h) => s + Math.PI * (h.d / 2 + 0.1) ** 2, 0);
  expect(Math.abs(vol) / PLATE_MM / area).toBeCloseTo(1, 2);
});
