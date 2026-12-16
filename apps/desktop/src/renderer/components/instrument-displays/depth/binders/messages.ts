import { attr, text, type Binder } from '../bind';

// Art: two 18 px mono lines, about 15 characters fit inside the r 94 ring.
const WIDTH = 15;
const NAMES = ['EMERG', 'ALERT', 'CRIT', 'ERROR', 'WARN', 'NOTICE', 'INFO', 'DEBUG'];
const STATES = {
  red: { bright: '#e13232', mid: '#6b1d20', dark: '#351418', pill: '#3a1518', accent: '#962526' },
  amber: { bright: '#f0aa1e', mid: '#715317', dark: '#3a2a0c', pill: '#3a2c10', accent: '#a07319' },
  normal: { bright: '#3b82f6', mid: '#1b3561', dark: '#111e33', pill: '#14243f', accent: '#2a59a6' },
};

const cut = (s: string) => (s.length > WIDTH ? `${s.slice(0, WIDTH - 1)}…` : s);

function wrap(msg: string): [string, string] {
  const words = msg.trim().split(/\s+/).filter(Boolean);
  let first = '';
  let i = 0;
  for (const w of words) {
    const next = first ? `${first} ${w}` : w;
    if (next.length > WIDTH) break;
    first = next;
    i++;
  }
  if (!first) {
    const flat = words.join(' ');
    return [flat.slice(0, WIDTH), cut(flat.slice(WIDTH))];
  }
  return [first, cut(words.slice(i).join(' '))];
}

export const messages: Binder = (svg, d) => {
  const c = d.sev <= 3 ? STATES.red : d.sev === 4 ? STATES.amber : STATES.normal;
  attr(svg, 'arcBright', 'stroke', c.bright);
  attr(svg, 'arcMid', 'stroke', c.mid);
  attr(svg, 'arcDark', 'stroke', c.dark);
  attr(svg, 'ring', 'stroke', c.pill);
  attr(svg, 'pill', 'fill', c.pill);
  attr(svg, 'accent', 'stroke', c.accent);
  attr(svg, 'sev', 'fill', c.bright);
  text(svg, 'sev', NAMES[Math.min(7, Math.max(0, Math.round(d.sev)))] ?? 'INFO');
  const [l1, l2] = d.message ? wrap(d.message) : ['--', ''];
  text(svg, 'line1', l1);
  text(svg, 'line2', l2);
};
