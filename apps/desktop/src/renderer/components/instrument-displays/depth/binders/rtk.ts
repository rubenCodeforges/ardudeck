import { attr, text, type Binder } from '../bind';

const RED = { text: '#f87171', arc: '#ef4444', bezel: '#962526' };
const GREEN = { text: '#34d399', arc: '#22c55e', bezel: '#1e8040' };
const GOLD = { text: '#fbbf24', arc: '#f59e0b', bezel: '#a07319' };
const OFF = { text: '#94a3b8', arc: '#27344a', bezel: '#3a4252' };

const state = (fix: number) =>
  fix >= 6 ? { word: 'RTK', ...GOLD }
  : fix === 5 ? { word: 'FLOAT', ...GOLD }
  : fix === 4 ? { word: 'DGPS', ...GREEN }
  : fix === 3 ? { word: '3D', ...GREEN }
  : fix === 2 ? { word: '2D', ...RED }
  : { word: 'NONE', ...RED };

export const rtk: Binder = (svg, d) => {
  const g1 = state(d.fix);
  const g2 = d.hasGps2 ? state(d.fix2) : { word: 'NONE', ...OFF };
  text(svg, 'sats1', String(Math.round(d.sats)));
  text(svg, 'fix1', g1.word);
  attr(svg, 'fix1', 'fill', g1.text);
  attr(svg, 'arc1', 'stroke', g1.arc);
  text(svg, 'sats2', d.hasGps2 ? String(Math.round(d.sats2)) : '--');
  text(svg, 'fix2', g2.word);
  attr(svg, 'fix2', 'fill', g2.text);
  attr(svg, 'arc2', 'stroke', g2.arc);
  text(svg, 'hdop', `HDOP ${d.hdop.toFixed(1)}`);
  attr(svg, 'bezel', 'stroke', g1.bezel);
};
