import { attr, show, text, type Binder } from '../bind';

const SEGMENTS = 24;

const state = (fix: number) =>
  fix <= 1 ? { word: 'NO FIX', text: '#f87171', seg: '#f87171', glow: '#ef4444', bezel: '#962526' }
  : fix === 2 ? { word: '2D FIX', text: '#fbbf24', seg: '#fbbf24', glow: '#f59e0b', bezel: '#a07319' }
  : { word: ['3D FIX', 'DGPS', 'RTK FLOAT', 'RTK FIXED'][Math.min(fix, 6) - 3]!, text: '#34d399', seg: '#34d399', glow: '#22c55e', bezel: '#1e8040' };

export const gps: Binder = (svg, d) => {
  const s = state(d.fix);
  const lit = Math.min(SEGMENTS, Math.max(0, Math.round(d.sats)));
  for (let i = 0; i < SEGMENTS; i++) {
    attr(svg, `seg${i}`, 'stroke', i < lit ? s.seg : '#1b2434');
    attr(svg, `glow${i}`, 'stroke', s.glow);
    show(svg, `glow${i}`, i < lit);
  }
  text(svg, 'sats', String(Math.round(d.sats)));
  text(svg, 'fix', s.word);
  attr(svg, 'fix', 'fill', s.text);
  text(svg, 'hdop', `HDOP ${d.hdop.toFixed(1)}`);
  attr(svg, 'bezel', 'stroke', s.bezel);
};
