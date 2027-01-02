import type { Layout, Pin } from '../instrument-displays/board-layouts';
import type { ExtraId } from './cockpit-model';
import { moduleOf, type DisplayModule } from './display-modules';

// Pin names as printed on modules and boards. i18n-exempt
const NET: Record<string, string> = { GND: 'GND', VCC: '3V3', BLK: '3V3', LED: '3V3', SCL: 'SCK', SCK: 'SCK', SDA: 'MOSI', MOSI: 'MOSI', RES: 'RST', RESET: 'RST', DC: 'DC', A0: 'DC', CS: 'CS', SDI: 'MOSI', LCD_CS: 'CS', LCD_RST: 'RST', LCD_RS: 'DC' };
/** The usual other name, for people whose notes say SCK and MOSI. */
export const OTHER_NAME: Record<string, string> = { SCL: 'SCK', SDA: 'MOSI', SDI: 'MOSI', MOSI: 'SDI', LCD_RS: 'DC', T_CLK: 'SCL', T_CS: 'RST', T_SDI: 'SDA' };
/** Supplies are the same wire for every screen; the rest depends on the board. */
const SUPPLY = ['GND', '3V3', '5V'] as const; type Supply = (typeof SUPPLY)[number]; const isSupply = (net: string): net is Supply => (SUPPLY as readonly string[]).includes(net);
const netOf = (m: { vcc?: '5V' }, name: string): string => (name === 'VCC' && m.vcc ? m.vcc : NET[name]!);
/** The pin row of a module with the net of each pin; one without stays empty. */
const rowOf = (m: { type: string; extras?: readonly ExtraId[] }): { name: string; net?: string }[] => { const d = moduleOf(m.type); return [...d.pins.map((name) => ({ name, net: netOf(d, name) })), ...(d.spare ?? []).map((name) => ({ name, net: m.extras?.map((id) => d[id]?.[name]).find(Boolean) }))]; };
/** Swapping the two supplies can kill a screen, so their wires say the voltage. */
const VOLTS: Record<string, string> = { '3V3': ' 3.3V', '5V': ' 5V' };
const wireName = (n: { net: string; tags: string[] }) => n.tags.join(', ') + (VOLTS[n.net] ?? '');
export const NET_COLOR: Record<string, string> = { SCK: '#e58e09', MOSI: '#3b82f6', DC: '#a855f7', RST: '#ec4899', CS: '#22a351', '3V3': '#dc2626', '5V': '#06b6d4', GND: '#7c8a9e', TSDA: '#84cc16', TSCL: '#b45309' };

export interface WireModule { type: string; title: string; /** GPIO per signal. */ pins: { SCK: number; MOSI: number; DC: number; RST: number; CS: number; TSDA?: number; TSCL?: number }; extras?: readonly ExtraId[]; /** Told apart on the board, like CS 2. */ cs: string }
export interface PlacedModule extends WireModule { module: DisplayModule; x: number; y: number; stripY: number; w: number; names: { name: string; x: number; net: string }[]; /** Pins that get no wire. */ spare: { name: string; x: number }[]; turned: boolean; up: boolean }
export interface Wire { key: string; color: string; path: string; dots: [number, number][]; tag: string; tagX: number; tagY: number; tagUp: boolean; pin: Pin }
export interface Plan { w: number; h: number; board: { x: number; y: number; w: number; h: number; rows: { pin: Pin; x: number; y: number; inner: boolean; up: boolean }[] }; modules: PlacedModule[]; wires: Wire[] }

export const PITCH = 30; export const STRIP_PITCH = 20; export const ART_H = 84; export const STRIP_H = 68;
const LANE = 10; const CHAR = 6.4; const EDGE = 34; const GAP = 28;
type Spot = { pin: Pin; x: number; y: number; inner: boolean; up: boolean };

/** Board in the middle, the screens above it, a HUD with its own wires below: every wire from the printed pin to the printed pin. */
export function planWiring(layout: Layout, above: WireModule[], below: WireModule[]): Plan {
  const double = !!layout.topInner; const boardW = layout.top.length * PITCH + 24; const boardH = double ? 176 : 110;
  const strip = (m: WireModule) => { const d = moduleOf(m.type); return (d.pins.length + (d.spare?.length ?? 0)) * STRIP_PITCH + 12; }; const span = (ms: WireModule[]) => ms.reduce((a, m) => a + strip(m) + GAP, -GAP);
  const nets = (ms: WireModule[]) => { const seen = new Map<string, { net: string; want: number | Supply; tags: string[] }>(); for (const m of ms) for (const { name, net } of rowOf(m)) { if (!net) continue; const want = isSupply(net) ? net : m.pins[net as keyof WireModule['pins']]!; const key = `${net}${want}`; const tag = net === 'CS' && m.cs !== 'CS' ? m.cs : name; const had = seen.get(key); if (had) { if (!had.tags.includes(tag)) had.tags.push(tag); } else seen.set(key, { net, want, tags: [tag] }); } return [...seen].map(([key, v]) => ({ key, ...v })); };
  const up = nets(above); const down = nets(below);
  const match = (p: Pin, want: number | Supply) => (typeof want === 'number' ? p.gpio === want : p.power === want);
  const isUp = (id: string) => id.startsWith('top'); const has = (rows: (Pin[] | undefined)[], want: number | Supply) => rows.some((r) => r?.some((p) => match(p, want)));
  const top = [layout.top, layout.topInner]; const bottom = [layout.bottom, layout.bottomInner];
  // Wires to pins on the side away from their module run around the end of the board, in lanes of their own.
  const farUp = up.filter((n) => !has(top, n.want)).length; const farDown = down.filter((n) => !has(bottom, n.want)).length;
  const w = Math.max(boardW + 2 * (EDGE + 10 * (farUp + farDown)), Math.max(span(above), span(below)) + 2 * EDGE); const bx = (w - boardW) / 2;
  const topLanes = up.length + farDown; const bottomLanes = down.length + farUp;
  const room = (near: typeof up, rows: typeof top, far: typeof up) => { const all = [...near, ...far.filter((n) => !has(rows, n.want))]; return all.length ? 20 + CHAR * (Math.max(...all.map((n) => wireName(n).length)) + (double ? 5 : 0)) : 0; };
  const TAG = room(up, bottom, down); const FOOT = room(down, top, up);
  const head = ART_H + 6 + STRIP_H; const laneTop = head + 14; const boardY = (above.length ? laneTop + topLanes * LANE : farDown * LANE) + TAG;
  const laneBottom = boardY + boardH + FOOT; const footY = laneBottom + bottomLanes * LANE + 14; const h = below.length ? footY + head : laneBottom + bottomLanes * LANE + 6;
  const rowY: Record<string, number> = double ? { top: 20, topInner: 48, bottomInner: 128, bottom: 156 } : { top: 20, bottom: 90 };
  const rows: Spot[] = (['top', 'topInner', 'bottomInner', 'bottom'] as const).flatMap((id) => (layout[id] ?? []).map((pin, i) => ({ pin, x: bx + 12 + PITCH / 2 + i * PITCH, y: boardY + rowY[id]!, inner: id.endsWith('Inner'), up: isUp(id) })));
  const exit = (s: Spot) => s.x + (s.inner ? PITCH / 2 : 0);

  const group = (ms: WireModule[], isAbove: boolean, shift: number): PlacedModule[] => {
    let x = (w - span(ms)) / 2 + shift;
    return ms.map((m) => {
      const module = moduleOf(m.type); const pinsAtTop = module.pin[1] < module.h / 2; const turned = pinsAtTop === isAbove; const row = rowOf(m); const order = turned ? row.reverse() : row; const at = x; x += strip(m) + GAP;
      return { ...m, module, turned, up: isAbove, x: at, w: strip(m), y: isAbove ? 0 : footY + STRIP_H + 6, stripY: isAbove ? ART_H + 6 : footY, names: order.flatMap(({ name, net }, i) => (net ? [{ name, net: `${net}${isSupply(net) ? net : m.pins[net as keyof WireModule['pins']]}`, x: at + 6 + STRIP_PITCH / 2 + i * STRIP_PITCH }] : [])), spare: order.flatMap(({ name, net }, i) => (net ? [] : [{ name, x: at + 6 + STRIP_PITCH / 2 + i * STRIP_PITCH }])) };
    });
  };
  const route = (ms: PlacedModule[], list: typeof up, isAbove: boolean, farFrom: number, edgeFrom: number) => {
    let far = 0; const centre = w / 2;
    const ends = list.map((n) => {
      const xs = ms.flatMap((m) => m.names.filter((p) => p.net === n.key).map((p) => p.x)); const mid = xs.reduce((a, b) => a + b, 0) / xs.length;
      const all = rows.filter((r) => match(r.pin, n.want)); const near = all.filter((r) => r.up === isAbove); const spot = (near.length ? near : all).sort((a, b) => Math.abs(exit(a) - mid) - Math.abs(exit(b) - mid))[0];
      // Around the end of the board, in step with the pins.
      const k = near.length ? -1 : far++; const e = edgeFrom + k; const at = !spot ? 0 : near.length ? exit(spot) : spot.x < centre ? bx - 23 - e * 10 : bx + boardW + 23 + e * 10;
      return { n, xs, spot, near: near.length > 0, at, k };
    });
    // A wire coming up below another's module pin has to turn off before it gets there.
    const under = (a: typeof ends[number], b: typeof ends[number]) => a !== b && !!a.spot && b.xs.some((x) => Math.abs(x - a.at) < 4);
    const left = [...ends]; const order: typeof ends = []; let clash = 0;
    while (left.length) { const free = left.findIndex((a) => !left.some((b) => under(a, b))); if (free < 0) clash += 1; order.push(left.splice(Math.max(0, free), 1)[0]!); }
    const wires = ends.flatMap((end): Wire[] => {
      const { n, xs, spot, near, at, k } = end; if (!spot) return [];
      const i = order.indexOf(end); const lane = isAbove ? laneTop + i * LANE : laneBottom + (bottomLanes - 1 - i) * LANE;
      const x0 = exit(spot); const pinY = spot.y + (spot.up ? -6 : 6); const out = spot.up ? boardY - 10 : boardY + boardH + 10; const from = spot.inner ? `M${spot.x + 4} ${spot.y + (spot.up ? -5 : 5)}L${x0} ${spot.y + (spot.up ? -14 : 14)}V` : `M${x0} ${pinY}V`;
      let path: string;
      if (near) path = `${from}${lane}`; else { path = `${from}${isAbove ? laneBottom + k * LANE : laneTop + (farFrom + k) * LANE}H${at}V${lane}`; }
      const all = [...xs, at]; const modY = isAbove ? head : footY; const lo = Math.min(...all); const hi = Math.max(...all); path += `M${lo} ${lane}H${hi}` + xs.map((x) => `M${x} ${lane}V${modY}`).join('');
      const dots = all.filter((x, j) => x > lo && x < hi && all.indexOf(x) === j).map((x): [number, number] => [x, lane]);
      return [{ key: `${isAbove ? 'u' : 'd'}${n.key}`, color: NET_COLOR[n.net]!, path, dots, tag: wireName(n), tagX: x0 + (double ? 10 : 13), tagY: out, tagUp: spot.up, pin: spot.pin }];
    });
    return { wires, clash };
  };
  const best = (ms: WireModule[], list: typeof up, isAbove: boolean, farFrom: number, edgeFrom: number) => {
    const tries = Array.from({ length: 31 }, (_, i) => (i % 2 ? i + 1 : -i) / 2).map((s) => { const placed = group(ms, isAbove, s); return { placed, ...route(placed, list, isAbove, farFrom, edgeFrom) }; });
    return tries.sort((a, b) => a.clash - b.clash)[0]!;
  };
  const a = best(above, up, true, 0, 0); const b = best(below, down, false, up.length, farUp);
  // One pin can serve both sides; its name is written once.
  const wires = [...a.wires, ...b.wires].map((x, i, all) => (all.findIndex((y) => y.pin === x.pin) < i ? { ...x, tag: '' } : x));
  return { w, h, board: { x: bx, y: boardY, w: boardW, h: boardH, rows }, modules: [...a.placed, ...b.placed], wires };
}
/** Pairs of wires that would lie on top of each other, for the tests. */
export function overlaps(plan: Plan): string[] {
  const parts = plan.wires.flatMap((w) => { const out: { key: string; x: number; a: number; b: number }[] = []; let x = 0; let y = 0; for (const [, c, p] of w.path.matchAll(/([MLHV])([^MLHV]*)/g)) { const n = p!.trim().split(/\s+/).map(Number); if (c === 'M' || c === 'L') [x, y] = n as [number, number]; else if (c === 'H') x = n[0]!; else { out.push({ key: w.key, x, a: Math.min(y, n[0]!), b: Math.max(y, n[0]!) }); y = n[0]!; } } return out; });
  return parts.flatMap((p, i) => parts.slice(i + 1).filter((q) => q.key.slice(1) !== p.key.slice(1) && Math.abs(q.x - p.x) < 4 && Math.min(p.b, q.b) - Math.max(p.a, q.a) > 1).map((q) => `${p.key}/${q.key}@${Math.round(p.x)}`));
}
