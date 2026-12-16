import { attr, text, type Binder } from '../bind';

const BG = [0x0a, 0x0c, 0x11];
const hex = (c: number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (bright: string, a: number) => {
  const c = [1, 3, 5].map((i) => parseInt(bright.slice(i, i + 2), 16));
  return hex(c.map((v, i) => BG[i]! + (v - BG[i]!) * a));
};

const GREEN = { c: '#28be5a', bezel: '#1e8040' };
const AMBER = { c: '#f0aa1e', bezel: '#a07319' };
const RED = { c: '#e13232', bezel: '#962526' };
const WHITE = { c: '#bcc9dc', bezel: '#5a6376' };

const modeState = (m: string) =>
  ['AUTO', 'RTL', 'LOITER', 'QLOITER', 'QAUTO'].includes(m) ? GREEN
  : ['LAND', 'QLAND', 'QRTL'].includes(m) ? RED
  : ['GUIDED', 'ALT HOLD', 'FBWA', 'FBWB', 'QHOVER', 'STABILIZE'].includes(m) ? AMBER
  : WHITE;

export const flightMode: Binder = (svg, d) => {
  const m = d.mode || '--';
  const s = modeState(m);
  if (s !== GREEN) {
    // Ring layers are the mode colour faded into the face at the strengths drawn for green.
    attr(svg, 'ring0', 'stroke', mix(s.c, 0.15));
    attr(svg, 'ring1', 'stroke', mix(s.c, 0.35));
    attr(svg, 'ring2', 'stroke', s.c);
    attr(svg, 'ring3', 'stroke', mix(s.c, 0.2));
  }
  attr(svg, 'bezel', 'stroke', s.bezel);
  text(svg, 'mode', m);
  attr(svg, 'mode', 'fill', s.c);
  attr(svg, 'mode', 'font-size', m.length <= 7 ? 40 : Math.max(20, Math.round((40 * 7) / m.length)));
  if (d.armed) return;
  text(svg, 'armed', 'DISARMED');
  attr(svg, 'armed', 'fill', '#8b9099');
  attr(svg, 'pill', 'x', 64);
  attr(svg, 'pill', 'width', 112);
  attr(svg, 'pill', 'fill', '#15181e');
  attr(svg, 'pill', 'stroke', '#5a6376');
};
