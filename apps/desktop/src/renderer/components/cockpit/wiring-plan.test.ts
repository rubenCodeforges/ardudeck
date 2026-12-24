import { describe, expect, it } from 'vitest';
import { LAYOUTS } from '../instrument-displays/board-layouts';
import { COCKPIT_BOARDS } from './cockpit-model';
import { MODULES } from './display-modules';
import { overlaps, planWiring, type WireModule } from './wiring-plan';

const up = (p: { sck: number; mosi: number; dc: number; rst: number }, cs: number) => ({ SCK: p.sck, MOSI: p.mosi, DC: p.dc, RST: p.rst, CS: cs });
for (const b of COCKPIT_BOARDS) for (const id of b.boards) describe(id, () => {
  for (const n of [1, 2, 3]) for (const hud of [false, true]) {
    if (n + (hud ? 1 : 0) > b.outputs) continue;
    it(`${n} screens${hud ? ' and a HUD' : ''}: every pin has its wire and none hides another`, () => {
      for (const m of MODULES.filter((x) => !x.noCs)) {
        const screens: WireModule[] = Array.from({ length: n }, (_, i) => ({ type: m.id, title: '', cs: `CS ${i + 1}`, pins: up(b.pins, b.pins.cs[i]!) })); const own = b.pins.hud.own;
        const h: WireModule = { type: 'st7789-154', title: '', cs: 'CS', pins: up(own ?? b.pins, b.pins.hud.cs) };
        const plan = planWiring(LAYOUTS[id]!, hud && !own ? [...screens, h] : screens, hud && own ? [h] : []);
        expect(overlaps(plan), m.id).toEqual([]);
        const keys = new Set(plan.wires.map((w) => w.key)); for (const x of plan.modules) for (const p of x.names) expect(keys.has((x.up ? 'u' : 'd') + p.net), `${m.id} ${p.name}`).toBe(true);
      }
    });
  }
});
