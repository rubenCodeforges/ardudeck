import { arcPath, attr, clamp, pt, show, text, type Binder } from '../bind';

// Arc sweeps 290 deg from -145 (0 %) to +145 (100 %).
const R = 103;
const A0 = -145;
const SWEEP = 290;

const GREEN = { arc: '#22c55e', dot: '#34d399', bezel: '#1e8040', rank: 0 };
const AMBER = { arc: '#f59e0b', dot: '#fbbf24', bezel: '#a07319', rank: 1 };
const RED = { arc: '#ef4444', dot: '#f87171', bezel: '#962526', rank: 2 };

export const link: Binder = (svg, d) => {
  const rssi = d.rssi === null ? null : clamp(d.rssi, 0, 100);
  const sig = rssi === null ? GREEN : rssi >= 50 ? GREEN : rssi >= 25 ? AMBER : RED;
  const age = d.hbMs ?? 99999;
  const hb = age >= 3000 ? RED : age >= 1500 ? AMBER : GREEN;
  const end = A0 + (SWEEP * (rssi ?? 0)) / 100;
  attr(svg, 'arc', 'd', arcPath(R, A0, end));
  attr(svg, 'arc', 'stroke', sig.arc);
  show(svg, 'arc', rssi !== null);
  show(svg, 'knob', rssi !== null);
  const [x, y] = pt(R, end);
  attr(svg, 'knob', 'cx', x.toFixed(1));
  attr(svg, 'knob', 'cy', y.toFixed(1));
  text(svg, 'rssi', rssi === null ? '--' : `${Math.round(rssi)}%`);
  text(svg, 'hb', d.hbMs === null ? '-- ms' : d.hbMs < 10000 ? `${Math.round(d.hbMs)} ms` : `${Math.round(d.hbMs / 1000)} s`);
  attr(svg, 'hbDot', 'fill', hb.dot);
  attr(svg, 'hbGlow', 'fill', hb.arc);
  attr(svg, 'hbLine', 'stroke', hb.arc);
  attr(svg, 'bezel', 'stroke', (hb.rank >= sig.rank ? hb : sig).bezel);
};
