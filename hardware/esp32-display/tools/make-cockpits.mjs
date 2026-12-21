#!/usr/bin/env node
// Draws the cockpit gauges (warbird, six-pack, jet glass) into the desktop's page art:
//   node tools/make-cockpits.mjs
// Dial marks come from depth/cockpit-scales.json, the same numbers the binders turn the needles with.
// Flat colours only. Moving parts carry data-bind and are drawn at 12 o'clock.
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const DEPTH = process.env.DEPTH_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '../../../apps/desktop/src/renderer/components/instrument-displays/depth');
const scales = JSON.parse(readFileSync(join(DEPTH, 'cockpit-scales.json'), 'utf8'));

const SANS = "'Inter', -apple-system, 'SF Pro Display', 'Helvetica Neue', sans-serif";
const MONO = "'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, monospace";
const FACE_R = 103;

const n = (v) => String(+v.toFixed(2));
const at = (r, a) => [120 + Math.sin((a * Math.PI) / 180) * r, 120 - Math.cos((a * Math.PI) / 180) * r];
const line = (x1, y1, x2, y2, c, w, cap) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${c}" stroke-width="${w}"${cap ? ' stroke-linecap="round"' : ''}/>`;
const tick = (a, r0, r1, c, w) => line(...at(r0, a), ...at(r1, a), c, w);
const circle = (x, y, r, fill, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${fill}"${extra}/>`;
const ring = (r, c, w) => circle(120, 120, r, 'none', ` stroke="${c}" stroke-width="${w}"`);
const rect = (x, y, w, h, fill, rx = 0, extra = '') => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${rx}" fill="${fill}"${extra}/>`;
const poly = (pts, fill, extra = '') => `<polygon points="${pts.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="${fill}"${extra}/>`;
const text = (x, y, s, size, fill, { mono = false, bind = '', anchor = 'middle' } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-family="${mono ? MONO : SANS}" font-size="${size}" font-weight="700" fill="${fill}" text-anchor="${anchor}" dominant-baseline="central"${bind ? ` data-bind="${bind}"` : ''}>${s}</text>`;
const label = (a, r, s, size, fill, opt) => text(...at(r, a), s, size, fill, opt);
const arc = (r, a0, a1, c, w, extra = '') => {
  const [x0, y0] = at(r, a0), [x1, y1] = at(r, a1);
  return `<path d="M ${n(x0)} ${n(y0)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${n(x1)} ${n(y1)}" fill="none" stroke="${c}" stroke-width="${w}"${extra}/>`;
};
const group = (bind, body) => `<g data-bind="${bind}">${body}</g>`;

const range = (from, to, step) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
const angleOn = (s, v) => s.from + ((v - s.min) / (s.max - s.min)) * (s.to - s.from);

// ---- The three looks -------------------------------------------------------

const W = { face: '#15140f', bezel: '#2b2922', edge: '#4a463a', ink: '#eadfbe', dim: '#a89f83', lume: '#d7e2a2', hub: '#2b2922', num: 23 };
const S = { face: '#0b0c0e', bezel: '#2d3138', edge: '#555b65', ink: '#f5f6f7', dim: '#b4b9c1', lume: '#f5f6f7', hub: '#2d3138', num: 21 };
const J = { face: '#040806', bezel: '#12171a', edge: '#24472f', ink: '#43f08a', dim: '#2c9a5a', cyan: '#5fd4ff', white: '#eafff2' };

function bezel(c) {
  const screws = c === W ? [45, 135, 225, 315].map((a) => {
    const [x, y] = at(111.5, a);
    const s = Math.SQRT1_2 * 3.4;
    return circle(x, y, 4.6, '#6b6553') + line(x - s, y + s, x + s, y - s, W.face, 1.6);
  }).join('') : '';
  return ring(111.5, c.bezel, 17) + ring(FACE_R, c.edge, 1.5) + screws;
}
const face = (c) => circle(120, 120, 104, c.face);

/** Broad lume blade with a dark root, as on 1940s gauges. */
const blade = (c, tip = 40) => poly([[120, tip], [125.5, tip + 16], [123.5, 104], [116.5, 104], [114.5, tip + 16]], c.lume) + rect(117, 104, 6, 40, c.dim, 0);
/** Slim white needle with a counterweight, as on light aircraft gauges. */
const slim = (c, tip = 34) => poly([[120, tip], [122.8, tip + 12], [122.8, 120], [117.2, 120], [117.2, tip + 12]], c.lume) + rect(116, 120, 8, 24, '#5d636d', 3);
const needle = (c, tip) => (c === W ? blade(c, tip) : slim(c, tip));
const hub = (c) => circle(120, 120, 10, c.hub) + circle(120, 120, 3.5, c.edge);

function scaleMarks(c, s, fmt, { numR = 72, out = 99 } = {}) {
  let o = '';
  for (const v of range(s.min, s.max, s.minor)) {
    const major = Math.abs(v / s.major - Math.round(v / s.major)) < 1e-6;
    const a = angleOn(s, v);
    o += tick(a, major ? out - 14 : out - 8, out, c.ink, major ? 3.5 : 2);
    if (major) o += label(a, String(fmt(v)).length > 2 ? numR - 5 : numR, fmt(v), c.num, c.ink);
  }
  return o;
}

function altimeterMarks(c, { numR = 72, out = 99 } = {}) {
  let o = '';
  for (let i = 0; i < 50; i++) {
    const major = i % 5 === 0;
    o += tick(i * 7.2, major ? out - 14 : out - 7, out, c.ink, major ? 3.5 : 1.8);
    if (major) o += label(i * 7.2, numR, i / 5, c.num + 2, c.ink);
  }
  return o;
}

function vsiMarks(c, numR = 72) {
  let o = '';
  for (let v = -scales.vsi.max; v <= scales.vsi.max; v++) {
    const major = v % 5 === 0;
    const a = -90 + v * scales.vsi.degPerUnit;
    o += tick(a, major ? 85 : 92, 99, c.ink, major ? 3.5 : 1.8);
    if (major) o += label(a, numR, Math.abs(v), c.num, c.ink);
  }
  return o;
}

const steam = (c, dial, title, unit, moving, extra = '') => face(c) + dial + title + unit + extra + moving + hub(c) + bezel(c);

function fuelDial(c, s) {
  const names = { 0: 'E', 50: '½', 100: 'F' };
  let o = arc(95, s.from, angleOn(s, 20), '#d8452f', 8);
  for (const v of range(0, 100, s.minor)) {
    const major = v % 25 === 0;
    const a = angleOn(s, v);
    o += tick(a, major ? 83 : 90, 99, c.ink, v % 50 === 0 ? 4 : 2.2);
    if (names[v]) o += label(a, 68, names[v], 25, v === 0 ? '#ec6a54' : c.ink);
  }
  return o;
}
const voltWindow = (c) => rect(84, 160, 72, 26, '#000', 3, ` stroke="${c.edge}" stroke-width="1.5"`) + text(120, 173.5, '23.8 V', 18, c.ink, { mono: true, bind: 'volts' });

function attitude(c, { sky, ground, horizon, plane, numbers }) {
  const k = scales.pitchPxPerDeg;
  let ladder = '';
  for (const p of [-30, -20, -10, 10, 20, 30]) {
    const y = 120 - p * k;
    const half = c === W ? 16 : 24;
    ladder += line(120 - half, y, 120 + half, y, c.ink, 2.2, true);
    if (numbers) ladder += text(120 - half - 15, y, Math.abs(p), 16, c.ink) + text(120 + half + 15, y, Math.abs(p), 16, c.ink);
  }
  if (c === S) for (const p of [-25, -15, -5, 5, 15, 25]) ladder += line(109, 120 - p * k, 131, 120 - p * k, c.ink, 2, true);
  const world = rect(-200, -400, 640, 520, sky) + rect(-200, 120, 640, 520, ground) + line(-200, 120, 440, 120, horizon, 3) + `<g clip-path="url(#cL)">${ladder}</g>`;
  const pointer = poly([[120, 36], [127, 50], [113, 50]], c === W ? c.lume : '#ffffff');
  const banks = [-90, -60, -30, -20, -10, 0, 10, 20, 30, 60, 90].map((a) => tick(a, a % 30 === 0 ? 87 : 92, 102, c.ink, a % 30 === 0 ? 3.5 : 2)).join('');
  return `<clipPath id="cA"><circle cx="120" cy="120" r="104"/></clipPath><clipPath id="cL"><circle cx="120" cy="120" r="62"/></clipPath>`
    + `<g clip-path="url(#cA)"><g data-bind="roll"><g data-bind="pitch">${world}</g>${pointer}</g></g>` + banks + plane + bezel(c);
}

const COMPASS = { 0: 'N', 30: 3, 60: 6, 90: 'E', 120: 12, 150: 15, 180: 'S', 210: 21, 240: 24, 270: 'W', 300: 30, 330: 33 };
function rose(c, { turned, out = 99, numR = 73, size = 22, letters = c.ink }) {
  let o = '';
  for (let a = 0; a < 360; a += 5) o += tick(a, a % 30 === 0 ? out - 13 : a % 10 === 0 ? out - 10 : out - 6, out, c.ink, a % 30 === 0 ? 3.5 : 2);
  for (const [d, s] of Object.entries(COMPASS)) {
    const a = Number(d);
    const isLetter = typeof s === 'string';
    const body = isLetter || !turned ? label(a, numR, s, isLetter ? size + 4 : size - 3, isLetter ? letters : c.ink) : label(a, numR, s, size - 3, c.ink);
    // A turning card carries its figures round with it.
    o += turned ? `<g transform="rotate(${a} 120 120)">${text(120, 120 - numR, s, isLetter ? size + 4 : size - 3, isLetter ? letters : c.ink)}</g>` : body;
  }
  return o;
}

// ---- Jet glass -------------------------------------------------------------

const glassFace = () => face(J) + ring(86, '#0f2418', 11);
const caret = group('caret', poly([[120, 22], [128.5, 38], [111.5, 38]], J.white));
const valueArc = (from) => arc(86, from, from + 1, J.ink, 11, ' data-bind="arc"');
const jetBox = (w, y = 120, h = 46) => rect(120 - w / 2, y - h / 2, w, h, '#000', 4, ` stroke="${J.ink}" stroke-width="2"`);
function glassMarks(s, fmt, numR = 66) {
  let o = '';
  for (const v of range(s.min, s.max, s.minor)) {
    const major = Math.abs(v / s.major - Math.round(v / s.major)) < 1e-6;
    const a = angleOn(s, v);
    o += tick(a, major ? 79 : 93, 99, J.ink, major ? 2.5 : 1.5);
    if (major) o += label(a, numR, fmt(v), 16, J.dim, { mono: true });
  }
  return o;
}
const glass = (s, marks, title, unit, value, w, extra = '') =>
  glassFace() + valueArc(s.from) + marks + caret + jetBox(w) + text(120, 121, value, w > 98 ? 32 : 36, J.white, { mono: true, bind: 'value' })
  + text(120, 84, title, 17, J.cyan, { mono: true }) + text(120, 158, unit, 16, J.dim, { mono: true }) + extra + bezel(J);

function jetAttitude() {
  const k = scales.pitchPxPerDeg;
  let ladder = '';
  for (const p of [-30, -20, -10, 10, 20, 30]) {
    const y = 120 - p * k;
    for (const side of [-1, 1]) {
      const x = (d) => 120 + side * d;
      if (p > 0) ladder += line(x(18), y, x(42), y, J.ink, 2.5);
      else for (const d of [18, 27, 36]) ladder += line(x(d), y, x(d + 6), y, J.ink, 2.5);
      ladder += line(x(42), y, x(42), y + (p > 0 ? 7 : -7), J.ink, 2.5);
      ladder += text(x(56), y, Math.abs(p), 16, J.ink, { mono: true });
    }
  }
  const world = rect(-200, 120, 640, 520, '#0a1f12') + line(-200, 120, 98, 120, J.ink, 3) + line(142, 120, 440, 120, J.ink, 3) + `<g clip-path="url(#cL)">${ladder}</g>`;
  const banks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map((a) => tick(a, a % 30 === 0 ? 89 : 93, 101, J.ink, a === 0 ? 3.5 : 2)).join('');
  const jet = circle(120, 120, 6, 'none', ` stroke="${J.white}" stroke-width="2.5"`) + line(98, 120, 114, 120, J.white, 2.5) + line(126, 120, 142, 120, J.white, 2.5) + line(120, 104, 120, 114, J.white, 2.5);
  return face(J) + `<clipPath id="cA"><circle cx="120" cy="120" r="104"/></clipPath><clipPath id="cL"><circle cx="120" cy="120" r="76"/></clipPath>`
    + `<g clip-path="url(#cA)"><g data-bind="roll"><g data-bind="pitch">${world}</g>${poly([[120, 33], [126, 45], [114, 45]], J.white)}</g></g>` + banks + jet
    + rect(93, 178, 54, 25, '#000', 3, ` stroke="${J.ink}" stroke-width="2"`) + text(120, 191, '042', 20, J.white, { mono: true, bind: 'heading' }) + bezel(J);
}

const jetAltMarks = Array.from({ length: 50 }, (_, i) => tick(i * 7.2, i % 5 ? 93 : 79, 99, J.ink, i % 5 ? 1.5 : 2.5) + (i % 5 ? '' : label(i * 7.2, 66, i / 5, 16, J.dim, { mono: true }))).join('');
const jetVsiMarks = Array.from({ length: 41 }, (_, i) => {
  const v = i - 20;
  const a = -90 + v * scales.vsi.degPerUnit;
  return tick(a, v % 5 ? 93 : 79, 99, J.ink, v % 5 ? 1.5 : 2.5) + (v % 5 ? '' : label(a, 68, Math.abs(v), 16, J.dim, { mono: true }));
}).join('');

// ---- Pages -----------------------------------------------------------------

const capt = (c, y, s, size = 16) => text(120, y, s, size, c.dim);
const warPlane = line(52, 120, 98, 120, W.lume, 6, true) + line(142, 120, 188, 120, W.lume, 6, true) + `<path d="M 98 120 A 22 22 0 0 0 142 120" fill="none" stroke="${W.lume}" stroke-width="5"/>` + circle(120, 120, 4, W.lume);
const sixPlane = line(48, 120, 96, 120, '#ff8a1f', 6) + line(144, 120, 192, 120, '#ff8a1f', 6) + poly([[120, 120], [146, 138], [94, 138]], '#ff8a1f') + poly([[120, 127], [132, 135], [108, 135]], '#7a4a22');
const topPlane = `<path d="M 120 84 L 120 154" fill="none" stroke="#ff8a1f" stroke-width="7" stroke-linecap="round"/>` + line(88, 116, 152, 116, '#ff8a1f', 7, true) + line(106, 148, 134, 148, '#ff8a1f', 6, true);

const PAGES = {
  'warbird-asi': steam(W, scaleMarks(W, scales.warbird.asi, (v) => v), capt(W, 152, 'AIR SPEED'), capt(W, 172, 'M.P.H.'), group('needle', needle(W))),
  'warbird-attitude': attitude(W, { sky: '#54707c', ground: '#1b1912', horizon: W.ink, plane: warPlane, numbers: false }),
  'warbird-altimeter': steam(W, altimeterMarks(W), capt(W, 150, 'ALTITUDE'), capt(W, 168, 'FEET'), group('thousands', poly([[120, 70], [129, 88], [124, 120], [116, 120], [111, 88]], W.ink)) + group('hundreds', needle(W, 34))),
  'warbird-vsi': steam(W, vsiMarks(W), capt(W, 91, 'CLIMB'), capt(W, 149, '100 FT/MIN'), group('needle', needle(W))),
  'warbird-heading': steam(W, rose(W, { turned: false, numR: 74 }), '', '', group('needle', poly([[120, 34], [130, 56], [123, 56], [123, 184], [117, 184], [117, 56], [110, 56]], W.lume) + rect(112, 170, 16, 5, W.lume))),
  'warbird-power': steam(W, scaleMarks(W, scales.warbird.power, (v) => v), capt(W, 156, 'POWER'), capt(W, 176, '%', 18), group('needle', needle(W))),
  'warbird-fuel': steam(W, fuelDial(W, scales.warbird.fuel), capt(W, 146, 'FUEL'), '', group('needle', needle(W)), voltWindow(W)),

  'sixpack-asi': steam(S, scaleMarks(S, scales.sixpack.asi, (v) => v), capt(S, 91, 'AIRSPEED'), capt(S, 152, 'KNOTS'), group('needle', needle(S))),
  'sixpack-attitude': attitude(S, { sky: '#2f7fd0', ground: '#7a4a22', horizon: '#ffffff', plane: sixPlane, numbers: true }),
  'sixpack-altimeter': steam(S, altimeterMarks(S), capt(S, 150, 'ALT'), capt(S, 168, 'FEET'), group('thousands', poly([[120, 68], [128, 84], [123, 120], [117, 120], [112, 84]], S.ink)) + group('hundreds', needle(S, 32))),
  'sixpack-vsi': steam(S, vsiMarks(S), text(86, 92, 'UP', 16, S.dim) + text(86, 148, 'DN', 16, S.dim), text(139, 148, '100 FPM', 16, S.dim), group('needle', needle(S))),
  'sixpack-heading': face(S) + group('card', rose(S, { turned: true, numR: 74 })) + poly([[120, 36], [128, 18], [112, 18]], '#ff8a1f') + topPlane + bezel(S),
  'sixpack-power': steam(S, scaleMarks(S, scales.sixpack.power, (v) => v), capt(S, 156, 'POWER'), capt(S, 176, '%', 18), group('needle', needle(S))),
  'sixpack-fuel': steam(S, fuelDial(S, scales.sixpack.fuel), capt(S, 146, 'FUEL'), '', group('needle', needle(S)), voltWindow(S)),

  'jet-asi': glass(scales.jet.asi, glassMarks(scales.jet.asi, (v) => v), 'AIRSPEED', 'KT', '34', 88),
  'jet-attitude': jetAttitude(),
  'jet-altimeter': glass({ from: 0 }, jetAltMarks, 'ALT', 'FT', '394', 100),
  'jet-vsi': glass({ from: -90 }, jetVsiMarks, 'V/S', 'FT/MIN', '+280', 100),
  'jet-heading': face(J) + group('card', rose({ ...J, num: 18 }, { turned: true, size: 20, letters: J.white })) + group('bug', group('bug-mark', poly([[120, 46], [108, 22], [132, 22]], J.cyan))) + poly([[120, 40], [127, 20], [113, 20]], J.white)
    + jetBox(82, 120, 44) + text(120, 121, '042', 34, J.white, { mono: true, bind: 'value' }) + bezel(J),
  'jet-power': glass(scales.jet.power, glassMarks(scales.jet.power, (v) => v), 'THRUST', '%', '40', 78),
  'jet-fuel': glass(scales.jet.fuel, glassMarks(scales.jet.fuel, (v) => ({ 0: 'E', 100: 'F' })[v] ?? ''), 'FUEL %', '', '64', 78, text(120, 160, '23.8 V', 18, J.ink, { mono: true, bind: 'volts' })),
};

for (const [id, body] of Object.entries(PAGES)) {
  const own = body.replace(/(id="|url\(#)(c[AL])/g, `$1${id}-$2`); // inline art shares one id space
  writeFileSync(join(DEPTH, 'art', `${id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240" role="img" aria-label="${id}">${own}</svg>\n`);
}
console.log(`${Object.keys(PAGES).length} pages written`);
