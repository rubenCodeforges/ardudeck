import type { Layout, Pin } from '../instrument-displays/board-layouts';

export interface PinTag { tag: string; color: string }
const MONO = 'ui-monospace, monospace';
const PITCH = 30;

/** A board with the name of each wire at its pin, like the display wizard's pinout. Boards with two rows per side work too. */
export function TaggedBoard({ layout, name, tags, label }: { layout: Layout; name: string; tags: Map<Pin, PinTag>; label: string }): JSX.Element {
  const double = !!layout.topInner;
  const boardW = layout.top.length * PITCH + 24;
  const width = Math.max(520, boardW + 60);
  const left = (width - boardW) / 2;
  const room = 30 + Math.max(...[...tags.values()].map((v) => v.tag.length)) * 7;
  const boardH = double ? 176 : 110;
  const height = boardH + room * 2;
  const ys = double ? { top: room + 20, topInner: room + 48, bottomInner: room + 128, bottom: room + 156 } : { top: room + 20, topInner: 0, bottomInner: 0, bottom: room + 90 };

  const row = (id: keyof typeof ys) => (layout[id] ?? []).map((p, i) => {
    const up = id.startsWith('top'); const inner = id.endsWith('Inner');
    const x = left + 12 + PITCH / 2 + i * PITCH; const y = ys[id]; const use = tags.get(p);
    const end = up ? room - 12 : room + boardH + 12; const lx = inner ? x + PITCH / 2 : x;
    const ty = double ? (inner ? (up ? y + 16 : y - 10) : up ? y - 9.5 : y + 16) : up ? y + 20 : y - 13;
    return (
      <g key={`${id}${i}`}>
        <circle cx={x} cy={y} r={6} fill="#0b0f14" stroke={use ? use.color : '#d4a72c'} strokeWidth={use ? 3 : 1.6} />
        {!(double && use && !inner) && <text x={x} y={ty} textAnchor="middle" fontSize={p.silk.length > 3 ? 7.5 : p.silk.length > 2 ? 8.5 : 10} fontWeight={700} fill={use ? '#f3f4f6' : p.shown ? '#cbd5e1' : '#7b8694'} fontFamily={MONO}>{p.silk}</text>}
        {use && <path d={inner ? `M${lx} ${end} V${up ? y - 14 : y + 14} L${x + 4} ${up ? y - 5 : y + 5}` : `M${x} ${end} V${up ? y - 6 : y + 6}`} fill="none" stroke={use.color} strokeWidth={2.5} />}
        {use && <text transform={`translate(${lx + 4}, ${up ? end - 5 : end + 5}) rotate(-90)`} textAnchor={up ? 'start' : 'end'} fontSize={11} fontWeight={700} fill={use.color} fontFamily={MONO}>{use.tag}</text>}
      </g>
    );
  });

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto w-full" style={{ maxHeight: 300 }} role="img" aria-label={`${label}: ${[...tags].map(([p, v]) => `${v.tag} > ${p.silk}`).join(', ')}`}>
      <rect x={left} y={room} width={boardW} height={boardH} rx={8} fill="#0f1822" />
      <rect x={left - 8} y={room + boardH / 2 - 26} width={22} height={52} rx={3} fill="#111827" stroke="#374151" />
      <rect x={left + boardW - 14} y={room + boardH / 2 - 14} width={24} height={28} rx={4} fill="#c9ced6" />
      <text x={left + boardW / 2} y={room + boardH / 2 + 4} textAnchor="middle" fontSize={11} fill="#9ca3af">{name}</text>
      {row('top')}{row('topInner')}{row('bottomInner')}{row('bottom')}
    </svg>
  );
}
