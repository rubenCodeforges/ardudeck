import type { Layout, Pin } from '../instrument-displays/board-layouts';

export type Signal = 'tx' | 'rx' | 'gnd' | '5v';
export const WIRE_COLOR: Record<Signal | 'usb', string> = { tx: '#d97706', rx: '#16a34a', gnd: '#7c8a9e', '5v': '#dc2626', usb: '#0284c7' };

export type RowId = 'top' | 'topInner' | 'bottomInner' | 'bottom';
export interface Spot { pin: Pin; row: RowId; col: number }
const ROWS: RowId[] = ['top', 'topInner', 'bottomInner', 'bottom'];

/** The board turned half a turn, so the pins that matter face the flight controller. */
export function turned(l: Layout): Layout {
  const rev = (p?: Pin[]) => (p ? [...p].reverse() : undefined);
  return { ...l, top: rev(l.bottom)!, bottom: rev(l.top)!, topInner: rev(l.bottomInner), bottomInner: rev(l.topInner) };
}

function spots(l: Layout): Spot[] {
  return ROWS.flatMap((row) => (l[row] ?? []).map((pin, col) => ({ pin, row, col })));
}

/** Physical pins for TX and RX, and the GND and 5 V pins nearest to them on the same side where there are any. `pins` names them outright. */
export function placeWires(layout: Layout, gpio: { tx: number; rx: number }, pins?: Partial<Record<Signal, string>>): { layout: Layout; turned: boolean; at: Partial<Record<Signal, Spot>> } {
  const near = (l: Layout) => { const s = spots(l).filter((x) => x.pin.gpio === gpio.tx || x.pin.gpio === gpio.rx); return s.filter((x) => x.row === 'top' || x.row === 'topInner').length; };
  const back = turned(layout);
  const flip = near(back) > near(layout);
  const use = flip ? back : layout;
  const all = spots(use);
  const tx = all.find((s) => s.pin.gpio === gpio.tx); const rx = all.find((s) => s.pin.gpio === gpio.rx);
  const mid = ((tx?.col ?? 0) + (rx?.col ?? tx?.col ?? 0)) / 2;
  const side = (s: Spot) => (s.row.startsWith('top') ? 0 : 100);
  const supply = (power: 'GND' | '5V', named?: string) => (named ? all.find((s) => s.pin.silk === named) : all.filter((s) => s.pin.power === power).sort((a, b) => side(a) + Math.abs(a.col - mid) - side(b) - Math.abs(b.col - mid))[0]);
  return { layout: use, turned: flip, at: { tx, rx, gnd: supply('GND', pins?.gnd), '5v': supply('5V', pins?.['5v']) } };
}

/** Order of the horizontal runs, top first, so wires going the same way never cross each other. */
export function lanes<T extends { from: number; to: number }>(wires: T[]): T[] {
  const left = wires.filter((w) => w.to < w.from).sort((a, b) => a.from - b.from);
  const right = wires.filter((w) => w.to >= w.from).sort((a, b) => b.from - a.from);
  return [...left, ...right];
}

/** A round GC9A01 module's pins, in the order it prints them. */
export const SCREEN_WIRES = ['VCC', 'GND', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BLK'] as const;
export type ScreenWire = (typeof SCREEN_WIRES)[number];
export interface ScreenPins { scl: number; sda: number; res: number; dc: number; cs: number }
export const SCREEN_COLOR: Record<ScreenWire, string> = { VCC: '#dc2626', GND: '#7c8a9e', SCL: '#d97706', SDA: '#3b82f6', RES: '#0d9488', DC: '#a855f7', CS: '#16a34a', BLK: '#dc2626' };

/** Physical pins for the screen. It gets a ground pin of its own where the board has a second one. */
export function placeScreen(layout: Layout, pins: ScreenPins, takenGnd?: string): { layout: Layout; turned: boolean; sharedGnd: boolean; wires: { name: ScreenWire; spot: Spot }[] } {
  const want = Object.values(pins);
  const onTop = (l: Layout) => spots(l).filter((s) => s.row.startsWith('top') && s.pin.gpio !== undefined && want.includes(s.pin.gpio)).length;
  const back = turned(layout);
  const flip = onTop(back) > onTop(layout);
  const use = flip ? back : layout;
  const all = spots(use);
  const cols = all.filter((s) => s.pin.gpio !== undefined && want.includes(s.pin.gpio)).map((s) => s.col);
  const mid = cols.reduce((a, b) => a + b, 0) / Math.max(1, cols.length);
  const far = (s: Spot) => (s.row.startsWith('top') ? 0 : 100) + Math.abs(s.col - mid);
  const power = (p: 'GND' | '3V3') => all.filter((s) => s.pin.power === p).sort((a, b) => far(a) - far(b));
  // The key names the same physical pin whichever way round the board is drawn.
  const grounds = power('GND');
  const own = grounds.filter((s) => pinKey(use, s, flip) !== takenGnd);
  const gnd = own[0] ?? grounds[0];
  const at = (gpio: number) => all.find((s) => s.pin.gpio === gpio);
  const v33 = power('3V3')[0];
  const spot: Record<ScreenWire, Spot | undefined> = { VCC: v33, GND: gnd, SCL: at(pins.scl), SDA: at(pins.sda), RES: at(pins.res), DC: at(pins.dc), CS: at(pins.cs), BLK: v33 };
  return { layout: use, turned: flip, sharedGnd: own.length === 0, wires: SCREEN_WIRES.flatMap((name) => (spot[name] ? [{ name, spot: spot[name]! }] : [])) };
}

/** A pin's place on the board as `LAYOUTS` draws it. */
export function pinKey(l: Layout, s: Spot, flipped: boolean): string {
  if (!flipped) return `${s.row}${s.col}`;
  const other: Record<RowId, RowId> = { top: 'bottom', bottom: 'top', topInner: 'bottomInner', bottomInner: 'topInner' };
  return `${other[s.row]}${l[s.row]!.length - 1 - s.col}`;
}
