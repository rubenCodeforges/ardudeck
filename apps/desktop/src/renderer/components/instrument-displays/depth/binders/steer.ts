import { arcPath, attr, clamp, rotate, show, text, type Binder } from '../bind';

// Art: both arcs span 55 deg per 100 %; throttle from 12 o'clock, steering from 6 o'clock (right is clockwise-negative).
const DEG = 0.55;
const ACTIVE = '#14b8a6';
const IDLE = '#94a3b8';

export const steer: Binder = (svg, d) => {
  const t = clamp(d.thr, -100, 100);
  const ta = t * DEG;
  show(svg, 'thrArc', Math.abs(t) >= 0.5);
  attr(svg, 'thrArc', 'd', t >= 0 ? arcPath(103, 0, ta) : arcPath(103, ta, 0));
  text(svg, 'thr', `THR ${t < 0 ? '-' : '+'}${Math.round(Math.abs(t))}%`);

  const s = d.steer;
  const on = s !== null;
  show(svg, 'steerArc', on && Math.abs(s) >= 0.5);
  show(svg, 'pointer', on);
  if (s === null) {
    text(svg, 'value', '--');
    attr(svg, 'left', 'fill', IDLE);
    attr(svg, 'right', 'fill', IDLE);
    return;
  }
  const v = clamp(s, -100, 100);
  const a = 180 - v * DEG;
  attr(svg, 'steerArc', 'd', v >= 0 ? arcPath(103, a, 180) : arcPath(103, 180, a));
  rotate(svg, 'pointer', a - (180 - 22 * DEG));
  const n = Math.round(Math.abs(v));
  text(svg, 'value', n === 0 ? '0%' : `${v > 0 ? 'R' : 'L'} ${n}%`);
  attr(svg, 'left', 'fill', n > 0 && v < 0 ? ACTIVE : IDLE);
  attr(svg, 'right', 'fill', n > 0 && v > 0 ? ACTIVE : IDLE);
};
