import { clamp, attr, rotate, show, text, type Binder } from '../bind';

// Art: piecewise scale read off the ticks (metres to degrees), pointer drawn at 3.2 m.
const KNOTS: [number, number][] = [[0, 0], [2, 54], [5, 135], [10, 205], [20, 270]];
// Art zones: red to 1.5 m, amber to 4 m, green beyond.
const zone = (m: number) => (m < 1.5 ? '#f87171' : m < 4 ? '#fbbf24' : '#34d399');
const glow = (m: number) => (m < 1.5 ? '#ef4444' : m < 4 ? '#f59e0b' : '#22c55e');

function angle(m: number): number {
  const v = clamp(m, 0, 20);
  let [m0, a0] = KNOTS[0]!;
  for (const [m1, a1] of KNOTS.slice(1)) {
    if (v <= m1) return a0 + ((v - m0) / (m1 - m0)) * (a1 - a0);
    [m0, a0] = [m1, a1];
  }
  return 270;
}

export const rangefinder: Binder = (svg, d) => {
  const r = d.range;
  show(svg, 'pointer', r !== null);
  if (r === null) {
    text(svg, 'value', '--');
    attr(svg, 'unit', 'fill', '#94a3b8');
    attr(svg, 'glow', 'stop-color', '#f59e0b');
    return;
  }
  const m = clamp(r.d, r.min, r.max);
  rotate(svg, 'pointer', angle(m) - angle(3.2));
  text(svg, 'value', m >= 100 ? m.toFixed(0) : m.toFixed(1));
  attr(svg, 'unit', 'fill', zone(m));
  attr(svg, 'glow', 'stop-color', glow(m));
};
