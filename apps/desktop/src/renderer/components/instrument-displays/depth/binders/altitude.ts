import { arcPath, attr, rotate, show, text, wrap360, type Binder } from '../bind';

// Art: one turn per 100 m (labels 0 to 9 are tens of metres), pointer and arc drawn at 120 m = 72 deg.
const angle = (rel: number) => wrap360(rel * 3.6);

export const altitude: Binder = (svg, d) => {
  const a = angle(d.rel);
  rotate(svg, 'pointer', a - 72);
  attr(svg, 'arc', 'd', d.rel < 0 ? arcPath(105, Math.max(a, 0.1), 360) : arcPath(105, 0, Math.min(a, 359.9)));
  show(svg, 'arc', d.rel < 0 ? a <= 359.5 : a >= 0.5);
  text(svg, 'value', String(Math.round(d.rel)));
  text(svg, 'msl', `MSL ${Math.round(d.alt)}`);
};
