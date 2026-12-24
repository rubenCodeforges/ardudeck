import type { Layout } from '../instrument-displays/board-layouts';
import { SCREEN_COLOR, lanes, placeScreen, type RowId, type ScreenPins, type Spot } from './wiring';

const MONO = 'ui-monospace, monospace';
const PCB = '#0f1822';
const PITCH = 30;
const SCREEN_W = 260;
/** Where the module's pins are, below its glass. */
const PIN_Y = 142;

interface Run { name: string; color: string; from: number; to: number; spot: Spot }

/** The round status screen above the user's board, every wire on its physical pin. `taken` is the ground pin the flight controller uses. */
export function ScreenPicture({ label, title, board, pins, taken }: { label: string; title: string; board: { name: string; layout: Layout }; pins: ScreenPins; taken?: string }): JSX.Element {
  const placed = placeScreen(board.layout, pins, taken);
  const l = placed.layout;
  const double = !!l.topInner;
  const boardW = Math.max(l.top.length, l.bottom.length) * PITCH + 24;
  const width = Math.max(560, boardW + 150);
  const boardX = (width - boardW) / 2;
  const pinX = (s: Spot) => boardX + 12 + PITCH / 2 + s.col * PITCH;
  const endX = (s: Spot) => pinX(s) + (s.row.endsWith('Inner') ? PITCH / 2 : 0);
  const wires = placed.wires;

  const offset = (i: number) => SCREEN_W / 2 + (i - (wires.length - 1) / 2) * 28;
  const ends = wires.map((w) => endX(w.spot));
  const base = Math.min(width - SCREEN_W - 8, Math.max(8, ends.reduce((a, b) => a + b, 0) / ends.length - SCREEN_W / 2));
  // Moved until no wire leaves right above another wire's pin, where one would hide the other.
  const gap = (x: number) => Math.min(6, ...wires.flatMap((_w, i) => ends.map((e) => Math.abs(x + offset(i) - e))));
  const sx = [0, 3, 6, 9, 12, -3, -6, -9, -12].map((n) => base + n).sort((p, q) => gap(q) - gap(p))[0]!;

  const runs: Run[] = wires.map((w, i) => ({ ...w, color: SCREEN_COLOR[w.name], from: sx + offset(i), to: endX(w.spot) }));
  const down = runs.filter((r) => r.spot.row.startsWith('bottom'));
  const right = (r: Run) => r.to > boardX + boardW / 2;
  const edge = (r: Run) => (right(r) ? boardX + boardW + 22 : boardX - 22) + (right(r) ? 1 : -1) * 9 * down.filter((d) => right(d) === right(r)).indexOf(r);
  const order = lanes(runs.map((r) => ({ name: r.name, from: r.from, to: down.includes(r) ? edge(r) : r.to })));
  const laneY = (r: Run) => PIN_Y + 24 + order.findIndex((o) => o.name === r.name) * 11;
  const tag = (s: Spot) => ({ name: s.pin.silk, gpio: s.pin.note ?? (s.pin.gpio !== undefined ? `GPIO ${s.pin.gpio}` : '') });
  const tagLength = (side: Run[]) => Math.max(34, ...side.map((r) => { const n = tag(r.spot); return 16 + n.name.length * 7.6 + (n.gpio ? 6 + n.gpio.length * 5.5 : 0); }));
  const boardH = double ? 176 : 110;
  const boardY = PIN_Y + 30 + runs.length * 11 + tagLength(runs.filter((r) => !down.includes(r)));
  const rowY: Record<RowId, number> = { top: boardY + 20, topInner: boardY + 48, bottomInner: boardY + 128, bottom: boardY + (double ? 156 : 90) };
  const bottomLane = boardY + boardH + tagLength(down) + 10;
  const height = down.length ? bottomLane + 12 * down.length + 4 : boardY + boardH + 14;
  const used = new Map(runs.map((r) => [`${r.spot.row}${r.spot.col}`, r]));

  const row = (id: RowId) => (l[id] ?? []).map((p, col) => {
    const run = used.get(`${id}${col}`); const x = pinX({ pin: p, row: id, col }); const y = rowY[id];
    const ty = double ? (id === 'top' ? y - 9.5 : id === 'bottomInner' ? y - 10 : y + 16) : y + (id === 'top' ? 20 : -13);
    return (
      <g key={`${id}${col}`}>
        <circle cx={x} cy={y} r={6} fill="#0b0f14" stroke={run ? run.color : '#d4a72c'} strokeWidth={run ? 3 : 1.6} />
        {!(double && run && !id.endsWith('Inner')) && <text x={x} y={ty} textAnchor="middle" fontSize={p.silk.length > 3 ? 7.5 : p.silk.length > 2 ? 8.5 : 10} fontWeight={700} fill={run ? '#f3f4f6' : p.shown ? '#cbd5e1' : '#7b8694'} fontFamily={MONO}>{p.silk}</text>}
      </g>
    );
  });

  const path = (r: Run) => {
    const up = r.spot.row.startsWith('top'); const inner = r.spot.row.endsWith('Inner'); const px = pinX(r.spot); const py = rowY[r.spot.row]; const s = up ? -1 : 1;
    const end = `V${py + s * (inner ? 14 : 6)}${inner ? ` L${px + 4} ${py + s * 5}` : ''}`;
    return up ? `M${r.from} ${PIN_Y + 6} V${laneY(r)} H${r.to} ${end}` : `M${r.from} ${PIN_Y + 6} V${laneY(r)} H${edge(r)} V${bottomLane + 12 * down.indexOf(r)} H${r.to} ${end}`;
  };
  // VCC and BLK meet above the one 3V3 pin.
  const power = runs.filter((r) => r.name === 'VCC' || r.name === 'BLK');
  const lower = power.sort((a, b) => laneY(b) - laneY(a))[0]!;
  const joint = down.includes(lower) ? { x: lower.to, y: bottomLane + 12 * Math.min(...power.map((r) => down.indexOf(r))) } : { x: lower.to, y: laneY(lower) };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto w-full" style={{ maxHeight: 460 }} role="img" aria-label={`${label}: ${runs.map((r) => `${r.name} > ${tag(r.spot).name}`).join(', ')}`}>
      <rect x={sx} y={4} width={SCREEN_W} height={PIN_Y + 10} rx={10} fill={PCB} />
      <circle cx={sx + SCREEN_W / 2} cy={60} r={50} fill="#05060a" stroke="#4b5563" strokeWidth={2} />
      <circle cx={sx + SCREEN_W / 2} cy={60} r={42} fill="none" stroke="#2563eb" strokeOpacity={0.5} strokeWidth={1.5} />
      <text x={sx + SCREEN_W / 2} y={57} textAnchor="middle" fontSize={11} fontWeight={600} fill="#f3f4f6">{title}</text>
      <text x={sx + SCREEN_W / 2} y={72} textAnchor="middle" fontSize={9.5} fontFamily={MONO} fill="#9ca3af">GC9A01</text>
      {runs.map((r) => <g key={r.name}><text x={r.from} y={PIN_Y - 12} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily={MONO} fill="#f3f4f6">{r.name}</text><circle cx={r.from} cy={PIN_Y} r={6} fill="#0b0f14" stroke={r.color} strokeWidth={3} /></g>)}

      <rect x={boardX} y={boardY} width={boardW} height={boardH} rx={8} fill={PCB} />
      <rect x={placed.turned ? boardX + boardW - 14 : boardX - 8} y={boardY + boardH / 2 - 26} width={22} height={52} rx={3} fill="#111827" stroke="#374151" />
      <rect x={placed.turned ? boardX - 10 : boardX + boardW - 14} y={boardY + boardH / 2 - 14} width={24} height={28} rx={4} fill="#c9ced6" />
      <text x={boardX + boardW / 2} y={boardY + boardH / 2 + 4} textAnchor="middle" fontSize={11} fill="#9ca3af">{board.name}</text>
      {row('top')}{row('topInner')}{row('bottomInner')}{row('bottom')}

      {runs.map((r) => <path key={r.name} d={path(r)} fill="none" stroke={r.color} strokeWidth={2.5} strokeLinejoin="round" />)}
      <circle cx={joint.x} cy={joint.y} r={4.5} fill={SCREEN_COLOR.VCC} />
      {runs.filter((r) => r.name !== 'BLK').map((r) => {
        const up = !down.includes(r); const n = tag(r.spot);
        return <text key={r.name} transform={`translate(${r.to - 6}, ${up ? boardY - 6 : boardY + boardH + 6}) rotate(-90)`} textAnchor={up ? 'start' : 'end'} fontFamily={MONO} fill={r.color} fontSize={12.5} fontWeight={700}>{n.name}{n.gpio && <tspan fontSize={9} fontWeight={500} dx={5}>{n.gpio}</tspan>}</text>;
      })}
    </svg>
  );
}
