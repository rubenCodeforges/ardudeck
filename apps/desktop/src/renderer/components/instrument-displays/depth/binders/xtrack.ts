import { clamp, show, text, translate, type Binder } from '../bind';

// Art: dots every 28 px are 2 m each (14 px per m), bar drawn at R 2.4 m.
const PX_PER_M = 14;
const MAX_PX = 60;

const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : m >= 100 ? `${Math.round(m)} m` : `${m.toFixed(1)} m`);

export const xtrack: Binder = (svg, d) => {
  const e = d.xtrack;
  show(svg, 'bar', e !== null);
  if (e === null) {
    text(svg, 'value', '-- m');
  } else {
    translate(svg, 'bar', clamp(e * PX_PER_M, -MAX_PX, MAX_PX) - 2.4 * PX_PER_M, 0);
    text(svg, 'value', `${e >= 0 ? 'R' : 'L'} ${metres(Math.abs(e))}`);
  }
  text(svg, 'wp', d.wpDist === null ? 'WP -- m' : `WP ${d.wpDist >= 1000 ? metres(d.wpDist) : `${Math.round(d.wpDist)} m`}`);
};
