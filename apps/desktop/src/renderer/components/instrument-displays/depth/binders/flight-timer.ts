import { attr, clock, pt, text, type Binder } from '../bind';

// 60 second ticks; the knob rides r 106.95 at 6 deg per second, ticks lit up to it.
const KNOB_R = 106.95;
// The art lights ticks 0..34 as a dark-to-bright gradient; it is stretched over the lit run.
const DRAWN_LAST = 34;
const DIM = '#1d222c';

export const flightTimer: Binder = (svg, d) => {
  const t = Math.max(0, Math.floor(d.flightS));
  const sec = t % 60;
  const ticks = Array.from({ length: 60 }, (_, i) => svg.querySelector<SVGElement>(`[data-bind="tick${i}"]`));
  const ramp = ticks.slice(0, DRAWN_LAST + 1).map((el) => el?.getAttribute('stroke') ?? DIM);
  ticks.forEach((el, i) => {
    if (!el) return;
    const c = i > sec ? DIM : ramp[sec === 0 ? DRAWN_LAST : Math.round((i * DRAWN_LAST) / sec)]!;
    el.setAttribute('stroke', c);
  });
  const [x, y] = pt(KNOB_R, sec * 6);
  attr(svg, 'knob', 'cx', x.toFixed(1));
  attr(svg, 'knob', 'cy', y.toFixed(1));
  const hms = clock(t);
  text(svg, 'time', t < 3600 ? hms.slice(3) : hms);
  attr(svg, 'time', 'font-size', t < 3600 ? 48 : 34);
  attr(svg, 'time', 'fill', d.armed ? '#28be5a' : '#8b9099');
  text(svg, 'armed', d.armed ? 'ARMED' : 'DISARMED');
  text(svg, 'batt', `BATT ${Math.round(d.batt)}%`);
};
