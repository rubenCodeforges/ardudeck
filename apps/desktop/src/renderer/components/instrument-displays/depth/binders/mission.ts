import { arcPath, attr, clamp, rotate, text, type Binder } from '../bind';

// Art: progress track runs from -135 to +135 deg at r 102, drawn at waypoint 7 of 22.
const angle = (f: number) => -135 + 270 * f;

const dist = (m: number) => (m >= 10000 ? `${(m / 1000).toFixed(1)} KM` : `${Math.round(m)} M`);

export const mission: Binder = (svg, d) => {
  const total = Math.max(0, d.missionTotal);
  const f = total > 0 ? clamp(d.missionCur / total, 0, 1) : 0;
  attr(svg, 'arc', 'd', arcPath(102, -135, angle(f)));
  rotate(svg, 'knob', angle(f) - angle(7 / 22));
  text(svg, 'cur', total > 0 ? String(d.missionCur) : '--');
  text(svg, 'sub', d.wpDist === null ? `OF ${total}` : `OF ${total} · ${dist(d.wpDist)}`);
};
