import { pad3, rotate, show, text, wrap360, type Binder } from '../bind';

const dist = (m: number) => (m < 10000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

export const home: Binder = (svg, d) => {
  rotate(svg, 'arrow', wrap360(d.homeBrg));
  show(svg, 'arrow', d.homeDist !== null);
  text(svg, 'dist', d.homeDist !== null ? dist(d.homeDist) : '-- m');
  text(svg, 'brg', d.homeDist !== null ? `BRG ${pad3(d.homeBrg)}°` : 'BRG ---°');
};
