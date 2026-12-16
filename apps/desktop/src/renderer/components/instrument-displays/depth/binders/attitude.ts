import { clamp, rotate, text, translate, type Binder } from '../bind';

// Art: ladder 3 px per degree, horizon drawn at 0 deg pitch (y 120), like the board.
const PX_PER_DEG = 3;
const BAKED_PITCH = 0;

const signed = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v)}°`;

export const attitude: Binder = (svg, d) => {
  rotate(svg, 'roll', -clamp(d.roll, -180, 180));
  translate(svg, 'pitch', 0, (clamp(d.pitch, -40, 40) - BAKED_PITCH) * PX_PER_DEG);
  text(svg, 'pitch-value', signed(Math.round(d.pitch)));
};
