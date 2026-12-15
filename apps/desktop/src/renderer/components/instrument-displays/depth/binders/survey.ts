import { arcPath, attr, clamp, rotate, text, type Binder } from '../bind';

// Art: progress track runs from -135 to +135 deg at r 102, drawn at 32 % done.
const angle = (pct: number) => -135 + 2.7 * pct;

export const survey: Binder = (svg, d) => {
  const pct = d.missionTotal > 0 ? Math.round(clamp(d.missionCur / d.missionTotal, 0, 1) * 100) : 0;
  attr(svg, 'arc', 'd', arcPath(102, -135, angle(pct)));
  rotate(svg, 'trail', angle(pct) - angle(32));
  text(svg, 'photos', String(Math.max(0, Math.round(d.photos))));
  text(svg, 'done', `${pct}% DONE`);
};
