import { describe, expect, it } from 'vitest';
import { LAYOUTS, pinAt } from '../instrument-displays/board-layouts';
import { MODULES, mounted } from './display-modules';
import { SPLIT_IDS, splitIds } from './areas';
import { fitOf, fits, surfaceOf } from './face-fit';
import { testedSource } from './sim-test';
import { roomOf } from './faces';
import { cockpitBoardId, COCKPIT_BOARDS, PRESETS, FACES, SINGLES, addScreen, boardConfig, divide, outputsOf, sharesWithoutCs, styled, toggleBearing, withStyle } from './cockpit-model';

const preset = (id: string) => PRESETS.find((p) => p.id === id)!.cockpit;

describe('boardConfig', () => {
  it('sends the upright size and turns wide screens', () => {
    expect(boardConfig(preset('warbird'), 'x').screens).toEqual([{ chip: 'st7796', w: 320, h: 480, rot: 1, flipH: false, flipV: false, layout: 'sixpack', invert: true }]);
    expect(boardConfig(preset('fighter'), 'x').screens[1]).toMatchObject({ w: 240, h: 320, rot: 0 });
  });
  it('mirrors the HUD, and removes it when there is none', () => {
    expect(boardConfig(preset('fighter'), 'x').hud).toMatchObject({ flipH: false, flipV: true, layout: 'fighterHud' });
    expect(boardConfig(preset('cessna'), 'x').hud).toBeNull();
  });
});

it('no two screens of a board share a select pin', () => {
  for (const b of COCKPIT_BOARDS) {
    const cs = [...b.pins.cs.slice(0, b.outputs - 1), b.pins.hud.cs];
    expect(new Set(cs).size).toBe(cs.length);
  }
});
it('the F-16 does not fit on a C3', () => { expect(outputsOf(preset('fighter'))).toBeGreaterThan(COCKPIT_BOARDS.find((b) => b.chip === 'ESP32-C3')!.outputs); });
it('a style keeps the displays and only picks layouts they can show', () => {
  for (const m of MODULES) for (const p of PRESETS) for (const n of [1, 2, 3]) {
    const kit = withStyle({ ...p.cockpit, screens: Array.from({ length: n }, () => ({ type: m.id, face: 'glass' as const })) }, p.id);
    expect(kit.screens.map((s) => s.type)).toEqual(Array(n).fill(m.id));
    for (const s of kit.screens) expect(fits(s.face, s), `${p.id} ${m.id} ${s.face}`).toBe(true);
  }
});
it('an added display gets a layout the others do not show yet', () => { const k = addScreen(preset('cessna'), 'st7789-154'); expect(new Set(k.screens.map((s) => s.face)).size).toBe(3); });
it('a display without CS must be alone on its wires', () => {
  const one = { ...preset('warbird'), screens: [{ type: 'st7789-13', face: 'fighter' as const }] };
  expect(sharesWithoutCs(one)).toBe(false); expect(boardConfig(one, 'x').screens[0]).toMatchObject({ noCs: true });
  expect(sharesWithoutCs(addScreen(one, 'st7789-154'))).toBe(true);
  expect(sharesWithoutCs({ ...one, hud: { style: 'heliHud', flipX: false, flipY: true } })).toBe(false);
  expect(sharesWithoutCs({ ...one, hud: { style: 'heliHud', flipX: false, flipY: true } }, true)).toBe(true);
});
it('asks for the chosen input first', () => { expect(boardConfig({ ...preset('cessna'), source: 'wifi' }, 'x').order).toEqual(['net', 'fc', 'usb']); });
it('every board has every pin', () => {
  for (const b of COCKPIT_BOARDS) for (const id of b.boards) {
    const { sck, mosi, dc, rst, cs, rx, tx, hud } = b.pins;
    for (const g of [sck, mosi, dc, rst, ...cs, rx, tx, hud.cs, ...Object.values(hud.own ?? {})]) expect(pinAt(LAYOUTS[id]!, g), `${id} ${g}`).toBeDefined();
  }
});
/** Five and six are a fixed set the user asks for, also on small glass, where the page says that the text is small. */
const FIXED_SET = new Set<string>(['five', 'six']);
describe('divided screens', () => {
  const FW_MIN = 40;
  it('every division of every display, either way round, adds only what reads well, and the firmware takes it', () => {
    for (const m of MODULES.filter((x) => !x.round)) for (const rot of [0, 1]) for (const id of SPLIT_IDS) {
      const s = divide({ type: m.id, rot, face: 'glass' }, id); const on = mounted(s);
      for (const a of s.areas!.slice(1)) if (!FIXED_SET.has(id) && surfaceOf(on, a).w >= 76 && surfaceOf(on, a).h >= 76) expect(fitOf(a.face, surfaceOf(on, a)).level, `${m.id} ${rot} ${id} ${a.face}`).not.toBe('tiny');
      const sent = boardConfig({ ...preset('warbird'), screens: [s] }, 'x').screens[0]!;
      for (const a of sent.areas!) expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= on.w && a.y + a.h <= on.h && a.w >= FW_MIN && a.h >= FW_MIN).toBe(true);
      expect(sent.layout).toBe(sent.areas![0]!.layout);
    }
  });
  it('keeps the picked instrument, and no instrument twice', () => { const s = divide({ type: 'st7796-35', face: 'glass' }, 'grid'); expect(s.areas![0]!.face).toBe('glass'); expect(new Set(s.areas!.map((a) => a.face)).size).toBe(4); });
});
it('a style never adds or takes away a HUD, only changes its symbols', () => {
  for (const p of PRESETS) expect(withStyle(preset('cessna'), p.id).hud).toBeNull();
  const own = { ...preset('warbird'), hud: { style: 'fighterHud' as const, flipX: true, flipY: false } }; expect(withStyle(own, 'apache').hud).toEqual({ ...own.hud, style: 'heliHud' }); expect(withStyle(own, 'cessna').hud).toEqual(own.hud);
});
it('a style puts several instruments on a single screen and one on each of several, all readable', () => {
  for (const m of MODULES) for (const rot of [0, 1]) for (const p of PRESETS) {
    const one = withStyle({ ...preset('cessna'), screens: [{ type: m.id, rot, face: 'boxes', areas: [{ x: 0, y: 0, w: 1, h: 1, face: 'boxes' }] }] }, p.id); const s = one.screens[0]!; const on = mounted(s);
    if (m.round) expect(s.areas?.length, p.id).toBeGreaterThan(1); for (const a of s.areas ?? []) if (!a.face.startsWith('arc-')) expect(fitOf(a.face, surfaceOf(on, a)).level, `${p.id} ${m.id} ${rot} ${a.face}`).not.toBe('tiny');
    expect(styled(one, p.id)).toBe(true); expect(styled({ ...one, screens: [{ ...s, areas: undefined, face: 'vsi' }] }, p.id)).toBe(false); expect(boardConfig(one, 'x').look).toBe(p.id);
    const three = withStyle({ ...preset('cessna'), screens: [1, 2, 3].map(() => ({ type: m.id, face: 'boxes' as const })) }, p.id); expect(new Set(three.screens.map((x) => x.face)).size).toBe(3); expect(three.screens.some((x) => x.areas)).toBe(false);
  }
});
it('round glass: every division works, and nothing a board gets lies beyond the edge', () => {
  for (const id of splitIds(true)) {
    const s = divide({ type: 'gc9a01-128', face: 'adi' }, id); const on = mounted(s); const sent = boardConfig({ ...preset('warbird'), screens: [s] }, 'x').screens[0]!;
    s.areas!.forEach((a, i) => {
      if (!FIXED_SET.has(id)) expect(fitOf(a.face, surfaceOf(on, a)).level, `${id} ${a.face}`).not.toBe('tiny'); const b = sent.areas![i]!; expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(40);
      const boxed = ['fighter', 'glass', 'map', 'radar', 'systems', 'sixpack', 'boxes'].includes(a.face); const cx = b.x + b.w / 2 - 120; const cy = b.y + b.h / 2 - 120;
      if (a.face.startsWith('arc-')) return;
      expect(boxed ? Math.hypot(Math.abs(cx) + b.w / 2, Math.abs(cy) + b.h / 2) : Math.hypot(cx, cy) + b.w / 2, `${id} ${a.face}`).toBeLessThanOrEqual(120.5);
    });
  }
  expect(splitIds(false)).not.toContain('ring');
});
it('the middle of a ring keeps what the screen showed', () => { const r = divide({ type: 'gc9a01-128', face: 'map' }, 'ring'); expect(r.areas!.map((a) => a.face)).toEqual(['arc-batt', 'arc-thr', 'map']); });
const half = (extra: object) => ({ type: 'gc9a01-128', face: 'fighter' as const, areas: [{ x: 0, y: 0, w: 1, h: 0.5, face: 'fighter' as const, ...extra }, { x: 0, y: 0.5, w: 1, h: 0.5, face: 'map' as const }] });
const sentArea = (extra: object) => boardConfig({ ...preset('warbird'), screens: [half(extra)] }, 'x').screens[0]!.areas![0]!;
it('an instrument fits by itself, and the board gets its size, its window and its enlargement', () => {
  const fit = sentArea({}); expect(fit.zoom).toBeUndefined(); expect(fit.clip).toEqual({ x: 0, y: 0, w: 240, h: 120 });
  const big = sentArea({ zoom: 1.5 }); expect(big.zoom).toBe(150); expect(big.w).toBe(Math.round(fit.w * 1.5)); expect(Math.abs(big.x + big.w / 2 - fit.x - fit.w / 2)).toBeLessThanOrEqual(1); expect(big.clip).toEqual(fit.clip);
  expect(sentArea({ dx: 10 / 240 }).x).toBe(fit.x + 10); const full = sentArea({ fill: true }); expect([full.x, full.y, full.w, full.h, full.clip]).toEqual([0, 0, 240, 120, undefined]);
});
it('says when the edge cuts something off, and warns by the size text really has', () => {
  const on = mounted(half({})); const at = (extra: object) => surfaceOf(on, half(extra).areas[0]!);
  expect(at({}).cut).toBe(false); expect(at({ zoom: 1.5 }).cut).toBe(true); expect(at({ fill: true }).cut).toBe(true);
  expect(fitOf('fighter', at({})).level).toBe('ok'); expect(fitOf('fighter', at({ zoom: 0.6 })).level).toBe('tiny');
});
it('a simulator test looks at USB first, but leaves a cockpit on Wi-Fi alone', () => {
  const kit = preset('warbird'); expect(testedSource({ ...kit, source: 'fc' }, true).source).toBe('usb'); expect(testedSource({ ...kit, source: 'fc' }, false).source).toBe('fc'); expect(testedSource({ ...kit, source: 'wifi' }, true).source).toBe('wifi');
});
it('a bridge on board comes first and only Wi-Fi makes the board forget it', () => {
  const kit = preset('warbird'); const b = boardConfig({ ...kit, source: 'bridge' }, 'x'); expect(b.order[0]).toBe('bridge'); expect(b.bridge).toEqual({ via: 'espnow' }); expect(boardConfig({ ...kit, source: 'bridge', via: 'wifi' }, 'x').bridge).toEqual({ via: 'wifi' }); expect(boardConfig({ ...kit, source: 'wifi' }, 'x').bridge).toBeNull();
  for (const source of ['fc', 'usb'] as const) { const c = boardConfig({ ...kit, source }, 'x'); expect('bridge' in c, 'keeps the saved network').toBe(false); expect(c.order[0]).toBe(source); }
});
it('a board model is what the user picked, never a guess', () => {
  const esp32 = COCKPIT_BOARDS[0]!; expect(cockpitBoardId(esp32, undefined, undefined)).toBeUndefined(); expect(cockpitBoardId(esp32, undefined, 'devkitc38', 'devkit30')).toBe('devkitc38'); expect(cockpitBoardId(esp32, 'xiao-s3')).toBeUndefined();
});
it('every instrument works in every area: drawn whole, smaller if it has to be, and taken by the board', () => {
  const small = { x: 0, y: 0, w: 0.25, h: 0.2 };
  for (const type of ['gc9a01-128', 'st7735-18', 'st7789-154']) for (const face of [...FACES, ...SINGLES]) {
    const whole = boardConfig({ ...preset('warbird'), screens: [{ type, face }] }, 'x').screens[0]!; for (const a of whole.areas ?? []) expect(a.zoom ?? 100).toBeGreaterThanOrEqual(50);
    const on = mounted({ type }); const box = { ...small, x: 0.375, y: 0.4, face }; const part = surfaceOf(on, box); const [w, h] = roomOf(face);
    expect(part.w >= w - 1 && part.h >= h - 1, `${type} ${face} ${part.w} ${part.h}`).toBe(true);
    const a = boardConfig({ ...preset('warbird'), screens: [{ type, face, areas: [box] }] }, 'x').screens[0]!.areas![0]!; expect(a.zoom ?? 100).toBeGreaterThanOrEqual(20); expect(Math.min(a.w, a.h)).toBeGreaterThanOrEqual(16);
  }
});

it('points out the waypoint, the ROI and home unless switched off, and tells the board', () => {
  const kit = preset('cessna'); expect(boardConfig(kit, 'x').bearings).toEqual(['wp', 'roi', 'home']);
  const less = toggleBearing(kit, 'roi'); expect(boardConfig(less, 'x').bearings).toEqual(['wp', 'home']); expect(toggleBearing(less, 'roi').bearings).toEqual(['wp', 'roi', 'home']); expect(withStyle(less, 'apache').bearings).toEqual(['wp', 'home']);
});
