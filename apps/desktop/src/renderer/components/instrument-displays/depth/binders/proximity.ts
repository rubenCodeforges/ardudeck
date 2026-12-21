import { attr, rotate, show, text, type Binder } from '../bind';

const DIM = { red: '#6b1d20', amber: '#715317', green: '#185c32' };
const BRIGHT = { red: '#e13232', amber: '#f0aa1e', green: '#28be5a' };
const EMPTY = '#1d222c';
const level = (cm: number) => (cm < 150 ? 'red' : cm < 400 ? 'amber' : 'green');

export const proximity: Binder = (svg, d) => {
  let near: number | null = null;
  let nearIdx = 0;
  for (let i = 0; i < 8; i++) {
    const cm = d.prox[i] ?? null;
    if (cm !== null && (near === null || cm < near)) { near = cm; nearIdx = i; }
    if (cm === null) {
      attr(svg, `dim${i}`, 'fill', EMPTY);
      show(svg, `br${i}`, false);
    } else {
      attr(svg, `dim${i}`, 'fill', DIM[level(cm)]);
      attr(svg, `br${i}`, 'fill', BRIGHT[level(cm)]);
      show(svg, `br${i}`, true);
    }
  }
  const alert = near !== null && level(near) === 'red';
  show(svg, 'near', alert);
  if (alert) rotate(svg, 'near', nearIdx * 45 - 270);
  text(svg, 'value', near === null ? '-- M' : `${(near / 100).toFixed(1)} M`);
  attr(svg, 'value', 'fill', near === null ? '#8b9099' : BRIGHT[level(near)]);
};
