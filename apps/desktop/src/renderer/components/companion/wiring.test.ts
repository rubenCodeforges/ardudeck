import { describe, expect, it } from 'vitest';
import { LAYOUTS } from '../instrument-displays/board-layouts';
import { COMPANION_TEMPLATES } from './companion-templates';
import { ESP32_BOARDS } from './esp32-boards';
import { TEMPLATE_LINKS } from './template-links';
import { lanes, pinKey, placeScreen, placeWires } from './wiring';

describe('placeWires', () => {
  it('finds the pins as the board prints them', () => {
    const at = placeWires(LAYOUTS.devkit30!, { tx: 17, rx: 16 }).at;
    expect([at.tx!.pin.silk, at.rx!.pin.silk, at['5v']!.pin.silk]).toEqual(['TX2', 'RX2', 'VIN']);
  });
  it('turns the board when its serial pins are on the far side', () => {
    const r = placeWires(LAYOUTS['s3-devkitc1']!, { tx: 6, rx: 5 });
    expect(r.turned).toBe(true);
    expect([r.at.tx!.row, r.at.gnd!.row, r.at['5v']!.row]).toEqual(['top', 'top', 'top']);
  });
  const esp = COMPANION_TEMPLATES.filter((t) => t.flashMethod === 'serial');
  it.each(esp.flatMap((t) => t.boardVariants.flatMap((chip) => ESP32_BOARDS.filter((b) => b.chip === chip).map((b) => [t.id, b.id, chip] as const))))('%s on %s has a pin for every wire', (id, board, chip) => {
    const at = placeWires(LAYOUTS[board]!, TEMPLATE_LINKS[id]!.pins![chip]!).at;
    for (const s of ['tx', 'rx', 'gnd', '5v'] as const) expect(at[s], s).toBeDefined();
  });
});

it('every layout has two equal sides', () => {
  for (const l of Object.values(LAYOUTS)) if (l.topInner) expect(l.topInner).toHaveLength(l.top.length);
});

it('puts the run that starts nearest its end first', () => {
  expect(lanes([{ from: 10, to: 100 }, { from: 20, to: 110 }]).map((w) => w.from)).toEqual([20, 10]);
  expect(lanes([{ from: 110, to: 20 }, { from: 100, to: 10 }]).map((w) => w.from)).toEqual([100, 110]);
});

describe('placeScreen', () => {
  const link = TEMPLATE_LINKS['esp32-mavlink-bridge']!;
  const boards = ESP32_BOARDS.filter((b) => link.screen![b.chip]);
  it.each(boards.map((b) => [b.id, b.chip] as const))('%s has a pin for all eight wires, none of them used already', (id, chip) => {
    const fc = placeWires(LAYOUTS[id]!, link.pins![chip]!);
    const s = placeScreen(LAYOUTS[id]!, link.screen![chip]!, pinKey(fc.layout, fc.at.gnd!, fc.turned));
    expect(s.wires).toHaveLength(8);
    const taken = [fc.at.tx!, fc.at.rx!, fc.at['5v']!, ...(s.sharedGnd ? [] : [fc.at.gnd!])].map((x) => pinKey(fc.layout, x, fc.turned));
    for (const w of s.wires) expect(taken, w.name).not.toContain(pinKey(s.layout, w.spot, s.turned));
  });
});
