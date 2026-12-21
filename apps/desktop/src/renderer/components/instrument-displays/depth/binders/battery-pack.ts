import { arcPath, attr, clamp, pt, text, type Binder } from '../bind';

// Rings sweep 290 deg, from -145 (empty) to +145 (full); the art draws the inner ring at 22 %.
const R = 77;
const A0 = -145;
const SWEEP = 290;

const state = (pct: number) =>
  pct > 40 ? { value: '#22c55e', label: '#34d399', bezel: '#1e8040' }
  : pct > 20 ? { value: '#f59e0b', label: '#fbbf24', bezel: '#a07319' }
  : { value: '#ef4444', label: '#f87171', bezel: '#962526' };

export const batteryPack: Binder = (svg, d) => {
  const pct = clamp(d.batt, 0, 100);
  const s = state(pct);
  const end = A0 + (SWEEP * pct) / 100;
  attr(svg, 'fill', 'd', arcPath(R, A0, end));
  attr(svg, 'fill', 'stroke', s.value);
  const [x, y] = pt(R, end);
  attr(svg, 'knob', 'cx', x.toFixed(1));
  attr(svg, 'knob', 'cy', y.toFixed(1));
  attr(svg, 'knob', 'stroke', s.value);
  text(svg, 'pct', `${Math.round(pct)}%`);
  attr(svg, 'pct', 'fill', s.value);
  attr(svg, 'label', 'fill', s.label);
  text(svg, 'volt', `${d.volt.toFixed(1)} V`);
  attr(svg, 'bezel', 'stroke', s.bezel);
};
