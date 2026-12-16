import { clamp, rotate, text, type Binder } from '../bind';

// Art: 15 m/s at 12 o'clock, 9.66 deg per m/s, needle drawn at 17.4.
const angle = (v: number) => (v - 15) * 9.66;

export const speed: Binder = (svg, d) => {
  rotate(svg, 'needle', angle(clamp(d.spd, 2, 28)) - angle(17.4));
  text(svg, 'value', d.spd.toFixed(1));
};
