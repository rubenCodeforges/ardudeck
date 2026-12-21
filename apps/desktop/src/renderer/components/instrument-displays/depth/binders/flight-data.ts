import { pad3, text, type Binder } from '../bind';

const alt = (m: number) => (Math.abs(m) < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

export const flightData: Binder = (svg, d) => {
  text(svg, 'speed', `${d.spd.toFixed(1)} m/s`);
  text(svg, 'alt', alt(d.rel));
  text(svg, 'hdg', `HDG ${pad3(d.hdg)}°`);
};
