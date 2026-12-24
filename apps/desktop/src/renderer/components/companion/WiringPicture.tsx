import type { Layout, Pin } from '../instrument-displays/board-layouts';
import { WIRE_COLOR, lanes, placeWires, type RowId, type Signal } from './wiring';

const MONO = 'ui-monospace, monospace';
const PCB = '#0f1822';
const GOLD = '#d4a72c';
/** Telemetry sockets on Pixhawk-style autopilots, in the order of the connector standard. */
const SOCKET: { label: string; signal?: Signal }[] = [{ label: '5V', signal: '5v' }, { label: 'TX', signal: 'tx' }, { label: 'RX', signal: 'rx' }, { label: 'CTS' }, { label: 'RTS' }, { label: 'GND', signal: 'gnd' }];

/** The device the wires come from. */
export interface Source { title: string; port?: string; tx: string; rx: string; /** Telemetry socket, else a row of pads. */ socket: boolean }

interface Props {
  label: string; source: Source; board: { name: string; layout: Layout; /** A computer with a 40-pin header: pins are counted, not printed. */ header: boolean };
  way: 'uart' | 'usb'; gpio: { tx: number; rx: number }; pins?: Partial<Record<Signal, string>>; signals: Signal[];
  /** A separate 5 V supply and the pins it goes to. */
  supply?: { name: string; pins: Partial<Record<Signal, string>> };
  pinWord: string;
}

interface Run { key: string; color: string; from: number; fromY: number; to: number; row: RowId; col: number; pin: Pin }

/** The user's board with every wire on its physical pin, the flight controller above it. */
export function WiringPicture({ label, source, board, way, gpio, pins, signals, supply, pinWord }: Props): JSX.Element {
  const placed = placeWires(board.layout, gpio, pins);
  const l = placed.layout;
  const double = !!l.topInner;
  const count = Math.max(l.top.length, l.bottom.length);
  const pitch = board.header ? 22 : 30;
  const boardW = board.header ? 720 : count * pitch + 24;
  const width = Math.max(560, boardW + 110);
  const boardX = (width - boardW) / 2;
  const pinX = (col: number) => boardX + (board.header ? 26 : 12) + pitch / 2 + col * pitch;

  const srcPins = source.socket ? SOCKET : [...(signals.includes('5v') ? [{ label: '5V', signal: '5v' as const }] : []), { label: 'G', signal: 'gnd' as const }, { label: source.tx, signal: 'tx' as const }, { label: source.rx, signal: 'rx' as const }];
  const srcPitch = 28;
  const srcW = Math.max(230, srcPins.length * srcPitch + 60);
  const uart = way === 'uart';
  const wanted = uart ? signals : [];
  const targets = wanted.map((s) => placed.at[s === 'tx' ? 'rx' : s === 'rx' ? 'tx' : s]).filter((x) => !!x);
  const mid = targets.length ? targets.reduce((a, x) => a + pinX(x!.col), 0) / targets.length : width / 2;
  const supplyW = 150;
  const room = supply ? supplyW + 24 : 0;
  const offset = (i: number) => srcW / 2 + (i - (srcPins.length - 1) / 2) * srcPitch;
  const ends = targets.map((x) => pinX(x!.col) + (x!.row.endsWith('Inner') ? pitch / 2 : 0));
  const base = Math.min(width - srcW - 16, Math.max(8 + room, mid - srcW / 2));
  // Moved until no wire leaves right above another wire's pin, where one would hide the other.
  const gap = (x: number) => Math.min(99, ...srcPins.flatMap((_p, i) => ends.map((e) => Math.abs(x + offset(i) - e))));
  const srcX = [0, 3, 6, 9, 12].map((n) => base + n).sort((p, q) => Math.min(6, gap(q)) - Math.min(6, gap(p)))[0]!;
  const srcPinX = (i: number) => srcX + offset(i);
  const srcBottom = 92;

  const runs: Run[] = [];
  const add = (key: string, color: string, from: number, fromY: number, signal: Signal, named?: string) => {
    const spot = named ? placeWires(board.layout, gpio, { [signal]: named }).at[signal] : placed.at[signal];
    if (spot) runs.push({ key, color, from, fromY, to: pinX(spot.col) + (spot.row.endsWith('Inner') ? pitch / 2 : 0), row: spot.row, col: spot.col, pin: spot.pin });
  };
  if (uart) srcPins.forEach((p, i) => { if (p.signal && signals.includes(p.signal)) add(p.signal, WIRE_COLOR[p.signal], srcPinX(i), source.socket ? srcBottom + 8 : 86, p.signal === 'tx' ? 'rx' : p.signal === 'rx' ? 'tx' : p.signal); });
  if (supply) { add('supply-5v', WIRE_COLOR['5v'], 56, 84, '5v', supply.pins['5v']); add('supply-gnd', WIRE_COLOR.gnd, 108, 84, 'gnd', supply.pins.gnd); }

  const down = runs.filter((r) => r.row.startsWith('bottom'));
  const right = (r: Run) => r.to > boardX + boardW / 2;
  const edge = (r: Run) => (right(r) ? boardX + boardW + 22 : boardX - 22) + (right(r) ? 1 : -1) * 9 * down.filter((d) => right(d) === right(r)).indexOf(r);
  const order = lanes(runs.map((r) => ({ ...r, to: r.row.startsWith('bottom') ? edge(r) : r.to })));
  const laneY = (key: string) => srcBottom + 26 + order.findIndex((r) => r.key === key) * 11;
  const tagTop = srcBottom + 26 + runs.length * 11 + 6;
  const tag = (p: Pin): { name: string; gpio: string } => ({ name: board.header ? `${pinWord} ${p.silk}` : p.silk, gpio: p.note ?? (p.gpio !== undefined ? `GPIO ${p.gpio}` : board.header && p.power ? p.power : '') });
  const tagLength = (side: Run[]) => Math.max(34, ...side.map((r) => { const n = tag(r.pin); return 16 + n.name.length * 7.6 + (n.gpio ? 6 + n.gpio.length * 5.5 : 0); }));
  const topTag = tagLength(runs.filter((r) => !r.row.startsWith('bottom')));
  const boardY = runs.length ? tagTop + topTag : srcBottom + 70;
  const rowY: Record<RowId, number> = board.header
    ? { top: boardY + 18, topInner: boardY + 40, bottomInner: 0, bottom: 0 }
    : { top: boardY + 20, topInner: boardY + 48, bottomInner: boardY + (double ? 128 : 0), bottom: boardY + (double ? 156 : 90) };
  const boardH = board.header ? 190 : (double ? 176 : 110);
  const bottomLane = boardY + boardH + tagLength(down) + 10;
  const height = down.length ? bottomLane + 12 * down.length + 4 : boardY + boardH + 14;

  const used = new Map(runs.map((r) => [`${r.row}${r.col}`, r]));

  const row = (id: RowId, list: Pin[]) => list.map((p, i) => {
    const run = used.get(`${id}${i}`);
    const x = pinX(i); const y = rowY[id];
    const inward = id === 'top' || id === 'bottomInner' ? 1 : -1;
    const ty = double ? (id === 'top' ? y - 9.5 : id === 'topInner' ? y + 16 : id === 'bottomInner' ? y - 10 : y + 16) : y + (inward > 0 ? 20 : -13);
    return (
      <g key={`${id}${i}`}>
        <circle cx={x} cy={y} r={board.header ? 5 : 6} fill="#0b0f14" stroke={run ? run.color : GOLD} strokeWidth={run ? 3 : 1.6} />
        {!board.header && !(double && run && !id.endsWith('Inner')) && <text x={x} y={ty} textAnchor="middle" fontSize={p.silk.length > 3 ? 7.5 : p.silk.length > 2 ? 8.5 : 10} fontWeight={700} fill={run ? '#f3f4f6' : p.shown ? '#cbd5e1' : '#7b8694'} fontFamily={MONO}>{p.silk}</text>}
      </g>
    );
  });

  const path = (r: Run) => {
    const y = laneY(r.key); const inner = r.row.endsWith('Inner'); const px = pinX(r.col); const py = rowY[r.row];
    if (r.row.startsWith('top')) return `M${r.from} ${r.fromY} V${y} H${r.to} V${inner ? py - 14 : py - 6}${inner ? ` L${px + 4} ${py - 5}` : ''}`;
    const e = edge(r); const b = bottomLane + 12 * down.indexOf(r);
    return `M${r.from} ${r.fromY} V${y} H${e} V${b} H${r.to} V${inner ? py + 14 : py + 6}${inner ? ` L${px + 4} ${py + 5}` : ''}`;
  };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto w-full" style={{ maxHeight: 440 }} role="img" aria-label={`${label}: ${runs.map((r) => `${r.key.replace('supply-', `${supply?.name} `)} > ${tag(r.pin).name}`).join(', ')}`}>
      {/* Flight controller or receiver */}
      <rect x={srcX} y={4} width={srcW} height={srcBottom - 10} rx={8} fill={PCB} />
      <text x={srcX + srcW / 2} y={26} textAnchor="middle" fontSize={12.5} fontWeight={600} fill="#f3f4f6">{source.title}</text>
      {uart ? (
        <g>
          {source.port && <text x={srcX + srcW / 2} y={45} textAnchor="middle" fontSize={12} fontWeight={700} fontFamily={MONO} fill="#fbbf24">{source.port}</text>}
          {source.socket && <rect x={srcPinX(0) - 18} y={54} width={(srcPins.length - 1) * srcPitch + 36} height={srcBottom - 46} rx={4} fill="#e5e7eb" stroke="#9ca3af" />}
          {srcPins.map((p, i) => {
            const on = p.signal && signals.includes(p.signal);
            return (
              <g key={p.label}>
                <text x={srcPinX(i)} y={69} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily={MONO} fill={source.socket ? (on ? '#111827' : '#9ca3af') : '#f3f4f6'}>{p.label}</text>
                {source.socket ? <rect x={srcPinX(i) - 4} y={76} width={8} height={20} rx={1.5} fill={on ? WIRE_COLOR[p.signal!] : '#9ca3af'} /> : <circle cx={srcPinX(i)} cy={80} r={6} fill="#0b0f14" stroke={on ? WIRE_COLOR[p.signal!] : GOLD} strokeWidth={3} />}
              </g>
            );
          })}
        </g>
      ) : <g><rect x={srcX + srcW / 2 - 17} y={srcBottom - 24} width={34} height={22} rx={5} fill="#c9ced6" /><text x={srcX + srcW / 2} y={srcBottom - 30} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily={MONO} fill="#f3f4f6">USB</text></g>}
      {supply && (
        <g>
          <rect x={4} y={18} width={supplyW + 4} height={srcBottom - 24} rx={8} fill={PCB} />
          <text x={4 + (supplyW + 4) / 2} y={40} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="#f3f4f6">{supply.name}</text>
          {[{ x: 56, n: '5V', c: WIRE_COLOR['5v'] }, { x: 108, n: 'GND', c: WIRE_COLOR.gnd }].map((s) => <g key={s.n}><text x={s.x} y={64} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily={MONO} fill="#f3f4f6">{s.n}</text><circle cx={s.x} cy={78} r={6} fill="#0b0f14" stroke={s.c} strokeWidth={3} /></g>)}
        </g>
      )}

      {/* The board */}
      <rect x={boardX} y={boardY} width={boardW} height={boardH} rx={8} fill={PCB} />
      {board.header ? (
        <g>
          <rect x={pinX(0) - 13} y={boardY + 6} width={19 * pitch + 26} height={46} rx={2} fill="#0b0f14" />
          <text x={pinX(0)} y={boardY + 66} textAnchor="middle" fontSize={10} fontFamily={MONO} fill="#9ca3af">1</text><text x={pinX(19)} y={boardY + 66} textAnchor="middle" fontSize={10} fontFamily={MONO} fill="#9ca3af">39</text>
          <rect x={boardX + 150} y={boardY + 84} width={74} height={74} rx={5} fill="#c9ced6" />
          <rect x={boardX + 270} y={boardY + 92} width={50} height={58} rx={3} fill="#0b0f14" />
          {[0, 1, 2].map((i) => <rect key={i} x={boardX + boardW - 96} y={boardY + 10 + i * 59} width={104} height={50} rx={3} fill="#c9ced6" stroke="#6b7280" />)}
          <text x={boardX + 440} y={boardY + 126} textAnchor="middle" fontSize={14} fontWeight={600} fill="#e5e7eb">{board.name}</text>
        </g>
      ) : (
        <g>
          <rect x={placed.turned ? boardX + boardW - 14 : boardX - 8} y={boardY + boardH / 2 - 26} width={22} height={52} rx={3} fill="#111827" stroke="#374151" />
          <rect x={placed.turned ? boardX - 10 : boardX + boardW - 14} y={boardY + boardH / 2 - 14} width={24} height={28} rx={4} fill="#c9ced6" />
          <text x={boardX + boardW / 2} y={boardY + boardH / 2 + 4} textAnchor="middle" fontSize={11} fill="#9ca3af">{board.name}</text>
        </g>
      )}
      {row('top', l.top)}
      {l.topInner && row('topInner', l.topInner)}
      {l.bottomInner && row('bottomInner', l.bottomInner)}
      {row('bottom', l.bottom)}

      {/* Wires, then their names */}
      {runs.map((r) => <path key={r.key} d={path(r)} fill="none" stroke={r.color} strokeWidth={3} strokeLinejoin="round" />)}
      {!uart && <path d={`M${srcX + srcW / 2} ${srcBottom - 4} V${srcBottom + 18} H${width - 12} V${boardY + 35} H${boardX + boardW + 10}`} fill="none" stroke={WIRE_COLOR.usb} strokeWidth={5} strokeLinejoin="round" />}
      {runs.map((r) => {
        const up = r.row.startsWith('top'); const n = tag(r.pin);
        return (
          <text key={r.key} transform={`translate(${r.to - 6}, ${up ? boardY - 6 : boardY + boardH + 6}) rotate(-90)`} textAnchor={up ? 'start' : 'end'} fontFamily={MONO} fill={r.color} fontSize={12.5} fontWeight={700}>
            {n.name}{n.gpio && <tspan fontSize={9} fontWeight={500} dx={5}>{n.gpio}</tspan>}
          </text>
        );
      })}
    </svg>
  );
}
