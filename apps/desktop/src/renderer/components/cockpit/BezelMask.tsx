import type { BezelHole } from './cockpit-model';

/** The printed bezel over a screen: dark where it covers the glass, open at each hole. Lets clicks through. */
export function BezelMask({ holes, w, h, zoom, round }: { holes: readonly BezelHole[]; w: number; h: number; zoom: number; round: boolean }): JSX.Element {
  const windows = holes.map((b) => ({ ...(b.window ?? b), round: b.round }));
  const hole = (b: (typeof windows)[number]) => b.round
    ? `M${b.x} ${b.y + b.h / 2}a${b.w / 2} ${b.h / 2} 0 1 0 ${b.w} 0a${b.w / 2} ${b.h / 2} 0 1 0 ${-b.w} 0Z`
    : `M${b.x} ${b.y}h${b.w}v${b.h}h${-b.w}Z`;
  return (
    <svg className="pointer-events-none absolute left-0 top-0" width={w * zoom} height={h * zoom} viewBox={`0 0 ${w} ${h}`} style={{ borderRadius: round ? '50%' : undefined }}>
      <path d={`M0 0H${w}V${h}H0Z ${windows.map(hole).join(' ')}`} fillRule="evenodd" fill="#111827" fillOpacity={0.72} />
      {windows.map((b, i) => b.round ? <ellipse key={i} cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={b.w / 2} ry={b.h / 2} fill="none" stroke="#9ca3af" strokeOpacity={0.6} strokeWidth={1 / zoom} /> : <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#9ca3af" strokeOpacity={0.6} strokeWidth={1 / zoom} />)}
    </svg>
  );
}
