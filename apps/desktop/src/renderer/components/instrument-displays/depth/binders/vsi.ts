import { arcPath, attr, clamp, rotate, text, type Binder } from '../bind';

// Art: 0 at 9 o'clock, 13.5 deg per m/s, +up clockwise, needle drawn at +2.4.
const angle = (v: number) => 270 + v * 13.5;

export const vsi: Binder = (svg, d) => {
  const v = clamp(d.climb, -10, 10);
  const down = d.climb < -0.05;
  rotate(svg, 'needle', angle(v) - angle(2.4));
  attr(svg, 'arc', 'd', down ? arcPath(103, angle(v), 270) : arcPath(103, 270, angle(v)));
  attr(svg, 'arc', 'stroke', down ? '#f59e0b' : '#22c55e');
  attr(svg, 'accent', 'stroke', down ? '#f59e0b' : '#22c55e');
  attr(svg, 'needle-tip', 'fill', down ? '#f59e0b' : '#34d399');
  attr(svg, 'value', 'fill', down ? '#f59e0b' : '#34d399');
  text(svg, 'value', `${d.climb >= 0 ? '+' : '-'}${Math.abs(d.climb).toFixed(Math.abs(d.climb) < 9.95 ? 1 : 0)}`);
};
