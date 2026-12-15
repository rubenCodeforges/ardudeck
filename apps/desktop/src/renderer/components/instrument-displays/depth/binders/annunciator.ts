import { attr, text, type Binder } from '../bind';

interface Level { arc: string; glow: number; label: string; big: string; bezel: string; rank: number }
const OK: Level = { arc: '#22c55e', glow: 0.14, label: '#94a3b8', big: '#34d399', bezel: '#1e8040', rank: 0 };
const WARN: Level = { arc: '#f59e0b', glow: 0.35, label: '#fbbf24', big: '#fbbf24', bezel: '#a07319', rank: 1 };
const BAD: Level = { arc: '#ef4444', glow: 0.35, label: '#f87171', big: '#f87171', bezel: '#962526', rank: 2 };
const OFF: Level = { arc: '#27344a', glow: 0.14, label: '#94a3b8', big: '#94a3b8', bezel: '#1e8040', rank: -1 };

const EKF_NAMES = ['VELOCITY', 'POSITION H', 'POSITION V', 'MAGNETIC', 'TERRAIN'];

const paint = (svg: SVGSVGElement, k: string, l: Level) => {
  attr(svg, `arc-${k}`, 'stroke', l.arc);
  attr(svg, `glow-${k}`, 'stroke', l.arc);
  attr(svg, `glow-${k}`, 'opacity', l.glow);
  attr(svg, `label-${k}`, 'fill', l.label);
};

export const annunciator: Binder = (svg, d) => {
  const age = d.hbMs ?? 99999;
  const lnk = age >= 3000 ? BAD : age >= 1500 ? WARN : OK;
  const gps = d.fix >= 3 ? OK : d.fix === 2 ? WARN : BAD;
  const pct = Math.round(d.batt);
  const bat = pct <= 15 ? BAD : pct <= 30 ? WARN : OK;
  const worstEkf = d.ekf ? Math.max(...d.ekf) : 0;
  const ekf = !d.ekf ? OFF : worstEkf >= 0.8 ? BAD : worstEkf >= 0.5 ? WARN : OK;
  const arm = d.armed ? OK : OFF;
  paint(svg, 'lnk', lnk);
  paint(svg, 'gps', gps);
  paint(svg, 'bat', bat);
  paint(svg, 'ekf', ekf);
  paint(svg, 'arm', arm);

  const alerts: [Level, string, string][] = [
    [lnk, 'LINK', d.hbMs === null ? 'LOST' : `HB ${(age / 1000).toFixed(1)} s`],
    [gps, 'GPS', d.fix === 2 ? '2D FIX' : 'NO FIX'],
    [bat, 'BATT', `${bat === BAD ? 'CRIT' : 'LOW'} ${pct}%`],
    [ekf, 'EKF', EKF_NAMES[d.ekf ? d.ekf.indexOf(worstEkf) : 0] ?? ''],
  ];
  const top = alerts.reduce<[Level, string, string] | null>((a, b) => (b[0].rank > 0 && (!a || b[0].rank > a[0].rank) ? b : a), null);
  const [lvl, title, detail] = top ?? [OK, 'OK', 'ALL CLEAR'];
  text(svg, 'title', title);
  attr(svg, 'title', 'fill', lvl.big);
  text(svg, 'detail', detail);
  attr(svg, 'bezel', 'stroke', lvl.bezel);
};
