import { attr, show, text, type Binder } from '../bind';

const NAMES = ['VELOCITY', 'POSITION H', 'POSITION V', 'MAGNETIC', 'TERRAIN'];

const GREEN = { bright: '#28be5a', dark: '#1a6e39', bezel: '#1e8040' };
const AMBER = { bright: '#f0aa1e', dark: '#886318', bezel: '#a07319' };
const RED = { bright: '#e13232', dark: '#801c1c', bezel: '#962526' };
const OFF = { bright: '#3a4252', dark: '#1d222c', bezel: '#3a4252' };

const state = (v: number) => (v >= 0.8 ? RED : v >= 0.5 ? AMBER : GREEN);

export const ekf: Binder = (svg, d) => {
  const v = d.ekf ?? [0, 0, 0, 0, 0];
  for (let i = 0; i < 5; i++) {
    const s = d.ekf ? state(v[i] ?? 0) : OFF;
    attr(svg, `seg${i}`, 'fill', s.bright);
    attr(svg, `dark${i}`, 'fill', s.dark);
    attr(svg, `label${i}`, 'fill', s.bright);
  }
  const s3 = d.ekf ? state(v[3] ?? 0) : OFF;
  show(svg, 'halo3', s3 === AMBER || s3 === RED);
  attr(svg, 'halo3', 'stroke', s3 === RED ? '#2c1313' : '#2c2413');
  const worst = Math.max(...v);
  const wi = v.indexOf(worst);
  const s = d.ekf ? state(worst) : OFF;
  text(svg, 'status', !d.ekf ? '--' : worst >= 0.8 ? 'BAD' : worst >= 0.5 ? 'WARN' : 'OK');
  attr(svg, 'status', 'fill', s.bright);
  text(svg, 'detail', d.ekf ? NAMES[wi] ?? '' : 'NO DATA');
  attr(svg, 'detail', 'fill', d.ekf ? s.bright : '#8b9099');
  show(svg, 'detail', !d.ekf || worst >= 0.5);
  attr(svg, 'bezel', 'stroke', s.bezel);
};
