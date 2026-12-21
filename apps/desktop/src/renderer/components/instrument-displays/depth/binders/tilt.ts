import { attr, clamp, rotate, text, type Binder } from '../bind';

// Art scale: green to 20 deg, amber to 35, red to the 45 deg end stop.
const state = (r: number): [string, string] => (r <= 20 ? ['#34d399', '#22c55e'] : r <= 35 ? ['#f59e0b', '#f59e0b'] : ['#ef4444', '#ef4444']);

export const tilt: Binder = (svg, d) => {
  const r = Math.round(d.roll);
  const [light, base] = state(Math.abs(d.roll));
  rotate(svg, 'roll', clamp(d.roll, -45, 45), 120, 108);
  attr(svg, 'light-stroke', 'stroke', light);
  attr(svg, 'light-fill', 'fill', light);
  attr(svg, 'value', 'fill', light);
  attr(svg, 'stroke', 'stroke', base);
  text(svg, 'value', r === 0 ? '0°' : `${Math.abs(r)}° ${r < 0 ? 'L' : 'R'}`);
  const p = Math.round(d.pitch);
  text(svg, 'pitch', `PITCH ${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}°`);
};
