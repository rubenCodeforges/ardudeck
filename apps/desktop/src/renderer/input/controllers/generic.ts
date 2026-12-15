// Typical shapes for controllers ArduDeck has no drawing for, built from the axes and buttons they report.
import type { DeviceShape, DrawnController, GenericId, Part, PartBind, PartExtra, PartKind } from './types';

type XY = [number, number];
type Stops = Array<[number, string]>;
const W: XY = [205, 205];
const P = (id: string, name: string, kind: PartKind, bind: PartBind, x: number, y: number, fn = '', extra?: PartExtra): Part => ({
  id,
  name,
  kind,
  bind,
  x,
  y,
  fn,
  ...extra,
});
const c = (id: string, inner: string): string => `<g class="ctl" data-p="${id}">${inner}</g>`;
const lg = (id: string, st: Stops, v?: number): string =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${v ? 0 : 1}" y2="${v ? 1 : 0}">${st.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const rgr = (id: string, st: Stops, x = 0.4, y = 0.35): string =>
  `<radialGradient id="${id}" cx="${x}" cy="${y}" r=".7">${st.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`;
const DEFS = `<defs>${lg('gBlk', [
  [0, '#1a1b1e'],
  [0.18, '#4a4d53'],
  [0.34, '#232529'],
  [0.75, '#17181b'],
  [0.93, '#3a3d43'],
  [1, '#141517'],
])}${lg(
  'gFace',
  [
    [0, '#34373d'],
    [1, '#17181b'],
  ],
  1,
)}${lg('gBr', [
  [0, '#26282c'],
  [0.22, '#7d8187'],
  [0.4, '#45484d'],
  [0.7, '#2a2c30'],
  [1, '#1a1b1e'],
])}${lg(
  'gPan',
  [
    [0, '#24262a'],
    [1, '#111214'],
  ],
  1,
)}${lg('gSil', [
  [0, '#8b8f95'],
  [0.3, '#eceef0'],
  [0.55, '#a9adb2'],
  [0.8, '#e3e5e8'],
  [1, '#777b81'],
])}${lg('gGry', [
  [0, '#7f8786'],
  [0.4, '#c3c9c7'],
  [1, '#747c7b'],
])}${lg(
  'gGryV',
  [
    [0, '#d3d8d6'],
    [1, '#7c8483'],
  ],
  1,
)}${lg('gBat', [
  [0, '#6b6256'],
  [0.35, '#f4efe4'],
  [0.6, '#b5ab99'],
  [1, '#57503f'],
])}${rgr('gDome', [
  [0, '#8a8d93'],
  [0.35, '#3c3f45'],
  [1, '#0e0f11'],
])}${rgr('gTrim', [
  [0, '#ffffff'],
  [0.5, '#d2d5d2'],
  [1, '#8d9290'],
])}${rgr('gRed', [
  [0, '#ff8a80'],
  [0.4, '#dc1f26'],
  [1, '#8a0c12'],
])}${lg('gRedL', [
  [0, '#8a1218'],
  [0.4, '#d8343a'],
  [1, '#7a0e14'],
])}</defs>`;
const DEFS2 =
  DEFS +
  `<defs>${lg(
    'pBlk',
    [
      [0, '#4a4d54'],
      [0.5, '#2a2c31'],
      [1, '#17181b'],
    ],
    1,
  )}${lg(
    'pGry',
    [
      [0, '#5a5d63'],
      [0.6, '#3b3e44'],
      [1, '#26282c'],
    ],
    1,
  )}${lg(
    'pWht',
    [
      [0, '#ffffff'],
      [0.6, '#e9ebee'],
      [1, '#b9bec6'],
    ],
    1,
  )}${rgr(
    'pCap',
    [
      [0, '#1b1c1f'],
      [0.55, '#2f3238'],
      [0.8, '#4d5057'],
      [1, '#1c1d20'],
    ],
    0.5,
    0.5,
  )}${rgr(
    'pWell',
    [
      [0, '#050506'],
      [0.8, '#121316'],
      [1, '#34373d'],
    ],
    0.5,
    0.5,
  )}${rgr(
    'pLea',
    [
      [0, '#3a3c41'],
      [1, '#17181a'],
    ],
    0.5,
    0.2,
  )}${lg('gGrn', [
    [0, '#0d5a34'],
    [0.5, '#1fb268'],
    [1, '#0d5a34'],
  ])}${lg(
    'pTi',
    [
      [0, '#8d9299'],
      [0.5, '#5f646b'],
      [1, '#3d4147'],
    ],
    1,
  )}</defs>`;
const F = (u: string, s?: string): string => `style="--f:${u.startsWith('#') ? u : `url(#${u})`};--s:${s || '#08090a'}"`;
const rings = (x: number, y: number, r: number, n: number, col: string, o = 0.5): string =>
  Array.from(
    { length: n },
    (_, i) => `<circle cx="${x}" cy="${y}" r="${(r * (i + 1)) / (n + 1)}" fill="none" stroke="${col}" stroke-width="1.6" opacity="${o}"/>`,
  ).join('');
const hatR = (ids: string[], x: number, y: number, r: number, cap: string, mid?: string): string => {
  const q = r * 0.7071,
    i = r * 0.34,
    j = i * 0.7071,
    w = [
      [`M${-q} ${-q}A${r} ${r} 0 0 1 ${q} ${-q}L${j} ${-j}A${i} ${i} 0 0 0 ${-j} ${-j}Z`],
      [`M${q} ${-q}A${r} ${r} 0 0 1 ${q} ${q}L${j} ${j}A${i} ${i} 0 0 0 ${j} ${-j}Z`],
      [`M${q} ${q}A${r} ${r} 0 0 1 ${-q} ${q}L${-j} ${j}A${i} ${i} 0 0 0 ${j} ${j}Z`],
      [`M${-q} ${q}A${r} ${r} 0 0 1 ${-q} ${-q}L${-j} ${-j}A${i} ${i} 0 0 0 ${-j} ${j}Z`],
    ];
  return (
    `<g class="dome" data-h="${ids.join(' ')}" data-m="${mid || ''}">${cap}</g>` +
    ids.map((id, k) => c(id, `<path class="wz" transform="translate(${x} ${y})" d="${w[k]![0]}"/>`)).join('') +
    (mid ? c(mid, `<circle class="wz" cx="${x}" cy="${y}" r="${i}"/>`) : '')
  );
};
const scr = (x: number, y: number, r = 8): string =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#gSil)" stroke="#111"/><circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="#2a2b2d"/>`;
const pedal = (id: string, x: number, w: number): string =>
  c(
    id,
    `<rect x="${x - w / 2 - 4}" y="286" width="${w + 8}" height="132" fill="transparent"/><path d="M${x} 300V416" stroke="#59626f" stroke-width="7"/><g class="pv"><rect class="k" x="${x - w / 2}" y="306" width="${w}" height="72" rx="7"/>${[0, 1, 2, 3].flatMap((i) => [-1, 1].map((j) => `<circle cx="${x + (j * w) / 5}" cy="${318 + i * 16}" r="3" fill="#1c2028"/>`)).join('')}</g>`,
  );
const sym = (s: XY, g: XY[][]): string => {
  const f = (a: XY): string => a.map((v) => +v.toFixed(1)).join(' ');
  const m = ([x, y]: XY): XY => [640 - x, y];
  let d = `M${f(s)}`;
  let p = s;
  const r: XY[][] = [];
  for (const q of g) {
    d += `C${q.map(f).join(' ')}`;
    r.unshift([q[1]!, q[0]!, p]);
    p = q[2]!;
  }
  for (const q of r) d += `C${q.map((v) => f(m(v))).join(' ')}`;
  return `${d}Z`;
};
const rs = (x: number, y: number, r: number, a: string, b: string, press = ''): string =>
  `<circle cx="${x}" cy="${y}" r="${r * 1.22}" fill="url(#pWell)" stroke="#000"/><g class="ctl" data-s="${a} ${b}" data-r="${r * 0.75}"><g class="mv"><circle class="k" ${F('pCap', '#000')} cx="${x}" cy="${y}" r="${r}"/><circle cx="${x}" cy="${y}" r="${r * 0.86}" fill="none" stroke="#6b7078" stroke-width="1.4" stroke-dasharray="2 2.5"/><circle cx="${x}" cy="${y}" r="${r * 0.66}" fill="#232529" stroke="#0c0d0f"/>${press ? `<g class="ctl" data-p="${press}" pointer-events="none"><circle class="k" ${F('#2d3036', '#4d5158')} cx="${x}" cy="${y}" r="${r * 0.3}"/></g>` : ''}</g></g>`;
const num = (i: number, x: number, y: number, r = 13): string =>
  c(
    `b${i}`,
    `<circle class="k" ${F('gDome', '#050506')} cx="${x}" cy="${y}" r="${r}"/><text x="${x}" y="${y + r * 0.42}" font-size="${r * 1.25}" font-weight="700" fill="#e5e7eb" text-anchor="middle" font-family="Inter,system-ui,sans-serif" pointer-events="none">${i + 1}</text>`,
  );
const petals = ([x, y]: XY, f: string, st: string, col: string): string =>
  (
    [
      ['h0', 0],
      ['h1', 90],
      ['h2', 180],
      ['h3', 270],
    ] as const
  )
    .map(([i, a]) =>
      c(
        i,
        `<path class="k" ${F(f, st)} transform="translate(${x} ${y}) rotate(${a})" d="M-11 -36Q-11 -41 -6 -41H6Q11 -41 11 -36V-20L0 -8L-11 -20Z"/><path transform="translate(${x} ${y}) rotate(${a})" d="M0 -35l4 7h-8z" fill="${col}" pointer-events="none"/>`,
      ),
    )
    .join('');
const kno = (id: string, x: number, y: number, r: number): string =>
  `<circle cx="${x}" cy="${y}" r="${r * 1.18}" fill="#08090a"/>` +
  c(
    id,
    `<circle class="k" ${F('gDome', '#000')} cx="${x}" cy="${y}" r="${r}"/><g class="rt" data-o="${x} ${y}"><circle cx="${x}" cy="${y}" r="${r * 0.86}" fill="none" stroke="#70757c" stroke-width="${r * 0.22}" stroke-dasharray="1.6 1.6"/><path d="M${x} ${y - r * 0.2}V${y - r * 0.85}" stroke="#fff" stroke-width="${r * 0.16}" stroke-linecap="round"/></g>`,
  );
const slot = (id: string, x: number, y: number, h: number, w = 34): string =>
  `<rect x="${x - 8}" y="${y - h / 2 - 8}" width="16" height="${h + 16}" rx="8" fill="#050506" stroke="#4d5158"/>` +
  c(
    id,
    `<rect x="${x - w / 2 - 4}" y="${y - h / 2 - 14}" width="${w + 8}" height="${h + 28}" fill="transparent"/><g class="mvy" data-t="${h / 2}"><rect class="k" ${F('gGryV', '#22252a')} x="${x - w / 2}" y="${y - 12}" width="${w}" height="24" rx="7"/><path d="M${x - w / 2 + 6} ${y - 4}H${x + w / 2 - 6}M${x - w / 2 + 6} ${y}H${x + w / 2 - 6}M${x - w / 2 + 6} ${y + 4}H${x + w / 2 - 6}" stroke="#3b403f" stroke-width="1.6"/></g>`,
  );
const cap = (x: number, y: number): string =>
  `<text x="${x}" y="${y}" font-size="12.5" fill="var(--text-secondary)" text-anchor="middle" font-family="Inter,system-ui,sans-serif" pointer-events="none">{{typical}}</text>`;
const DIRS: Array<[string, number, number]> = [
  ['up', 0, -1],
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
];
const hatParts = (axis: number, x: number, y: number, d: number): Part[] =>
  axis < 0 ? [] : DIRS.map(([n, a, b], i) => P(`h${i}`, `Hat ${n}`, 'bt', ['h', axis, i], x + a * d, y + b * d));

export interface GenericDrawing extends DrawnController {
  art: string;
}

export const MAX_BUTTONS = 36;
const MAX_AXES = 8;

const DEFAULT_SHAPE: Record<GenericId, DeviceShape> = {
  wheel: { axes: 4, hat: -1, buttons: 12 },
  flightstick: { axes: 6, hat: 9, buttons: 12 },
  joystick: { axes: 6, hat: 9, buttons: 12 },
  gamepad: { axes: 4, hat: 9, buttons: 12 },
};

export function genericDrawing(id: GenericId, name: string, reported: DeviceShape | null): GenericDrawing {
  const shape = reported ?? DEFAULT_SHAPE[id];
  const A: number[] = [];
  for (let i = 0; i < shape.axes; i++) if (i !== shape.hat && A.length < MAX_AXES) A.push(i);
  const N = Math.min(shape.buttons, MAX_BUTTONS);
  const p: Part[] = [];
  const B = (i: number, x: number, y: number, n = `Button ${i + 1}`, extra?: PartExtra): void => {
    p.push(P(`b${i}`, n, 'bt', ['b', i], x, y, '', extra));
  };
  let a = DEFS2;
  if (id === 'wheel') {
    const [X, Y] = W;
    p.push(P('st', 'Axis 1, wheel', 'ax', ['a', A[0] ?? 0], X, Y - 146, '', { rot: 1 }));
    const pd = A.slice(1, 4),
      ex = A.slice(4),
      px = [[500], [462, 540], [438, 500, 562]][pd.length - 1] ?? [];
    pd.forEach((i, j) => p.push(P('p' + i, `Axis ${i + 1}, pedal`, 'pd', ['p', i], px[j]!, 340)));
    a += `<path d="M396 276H604L612 420Q612 434 598 434H402Q388 434 388 420Z" fill="url(#gPan)" stroke="#4d5158" stroke-width="2"/><path d="M400 398H600" stroke="#000" stroke-width="3"/>${pd.map((i, j) => pedal('p' + i, px[j]!, 46).replace('class="k"', `class="k" ${F('gSil', '#3a3d43')}`)).join('')}`;
    ex.forEach((i, j) => {
      const x = 440 + j * 44;
      p.push(P('a' + i, 'Axis ' + (i + 1), 'ax', ['a', i], x, 160));
      a += slot('a' + i, x, 160, 90, 30);
    });
    a += `<path d="M150 316H260L280 436H130Z" fill="url(#pBlk)" stroke="#08090a" stroke-width="2"/><g class="whl">${c('st', `<circle class="k rim" style="fill:none;stroke:transparent;stroke-width:30" cx="${X}" cy="${Y}" r="140"/><circle cx="${X}" cy="${Y}" r="140" fill="none" stroke="#0b0c0e" stroke-width="32"/><circle cx="${X}" cy="${Y}" r="141" fill="none" stroke="#33363c" stroke-width="22"/><circle cx="${X}" cy="${Y}" r="147" fill="none" stroke="#6a6f77" stroke-width="2.5" opacity=".7"/><circle cx="${X}" cy="${Y}" r="130" fill="none" stroke="#8d9299" stroke-width="1.2" stroke-dasharray="5 5" opacity=".7"/><path d="M${X - 8} ${Y - 157}h16v33h-16z" fill="#3b82f6"/>`)}
<path d="M${X - 128} ${Y - 20}Q${X - 60} ${Y - 34} ${X - 48} ${Y - 58}H${X + 48}Q${X + 60} ${Y - 34} ${X + 128} ${Y - 20}L${X + 126} ${Y + 20}Q${X + 66} ${Y + 22} ${X + 50} ${Y + 58}L${X + 26} ${Y + 128}H${X - 26}L${X - 50} ${Y + 58}Q${X - 66} ${Y + 22} ${X - 126} ${Y + 20}Z" fill="url(#pBlk)" stroke="#5d6269" stroke-width="2"/><circle cx="${X}" cy="${Y}" r="32" fill="url(#gDome)" stroke="#0a0b0c" stroke-width="2"/>`;
    const ring: XY[] = [
      [-92, 0],
      [92, 0],
      [-66, -14],
      [66, -14],
      [-66, 14],
      [66, 14],
      [-40, -40],
      [40, -40],
      [-42, 40],
      [42, 40],
      [-18, -46],
      [18, -46],
      [-16, 52],
      [16, 52],
      [-14, 78],
      [14, 78],
      [-12, 102],
      [12, 102],
    ];
    for (let i = 0; i < Math.min(N, 18); i++) {
      const [x, y] = ring[i]!;
      B(i, X + x, Y + y, undefined, { rot: 1 });
      a += num(i, X + x, Y + y, 11);
    }
    a += '</g>';
    for (let i = 18; i < N; i++) {
      const x = 410 + ((i - 18) % 8) * 26,
        y = 44 + Math.floor((i - 18) / 8) * 27;
      B(i, x, y);
      a += num(i, x, y, 10.5);
    }
    a += cap(322, 464);
    return { name, viewBox: '24 20 596 452', rover: true, parts: p, art: a };
  }
  if (id === 'gamepad') {
    const q = A.length > 5 ? [A[0]!, A[1]!, A[2]!, A[5]!] : A.slice(0, 4),
      ex = A.filter((i) => !q.includes(i));
    const L: XY = [246, 236],
      R: XY = [394, 236],
      d: XY = [160, 164],
      f: XY = [480, 164];
    (
      [
        ['lx', 0, L, 'Left stick ↔'],
        ['ly', 1, L, 'Left stick ↕'],
        ['rx', 2, R, 'Right stick ↔'],
        ['ry', 3, R, 'Right stick ↕'],
      ] as Array<[string, number, XY, string]>
    ).forEach(([id, j, xy, n]) => p.push(P(id, n, 'ax', q[j] == null ? ['x', 0] : ['a', q[j]!], xy[0], xy[1])));
    p.push(...hatParts(shape.hat, d[0], d[1], 28));
    const at: XY[] = [
      [f[0] - 31, f[1]],
      [f[0], f[1] + 31],
      [f[0] + 31, f[1]],
      [f[0], f[1] - 31],
      [158, 92],
      [482, 92],
      [156, 56],
      [484, 56],
      [286, 150],
      [354, 150],
      L,
      R,
    ];
    for (let i = 0; i < N; i++) {
      const xy: XY = at[i] || [232 + ((i - 12) % 6) * 35, 322 + Math.floor((i - 12) / 6) * 28];
      B(i, xy[0], xy[1], i === 10 ? 'Button 11, left stick' : i === 11 ? 'Button 12, right stick' : undefined);
    }
    const t = (i: number, d: string, x: number, y: number, f: string): string =>
      N > i
        ? c(
            'b' + i,
            `<path class="k" ${F(f, '#08090a')} d="${d}"/><text x="${x}" y="${y}" font-size="13" font-weight="700" fill="#e5e7eb" text-anchor="middle" pointer-events="none">${i + 1}</text>`,
          )
        : '';
    a += `${t(6, 'M108 92C110 54 134 34 160 34C188 34 202 54 206 86Z', 156, 54, 'pBlk')}${t(7, 'M532 92C530 54 506 34 480 34C452 34 438 54 434 86Z', 484, 54, 'pBlk')}${t(4, 'M100 118Q110 70 156 64H226V100L108 130Z', 172, 83, 'pGry')}${t(5, 'M540 118Q530 70 484 64H414V100L532 130Z', 468, 83, 'pGry')}
<path d="${sym(
      [320, 92],
      [
        [
          [360, 92],
          [400, 90],
          [436, 88],
        ],
        [
          [480, 86],
          [516, 98],
          [528, 124],
        ],
        [
          [552, 180],
          [574, 300],
          [574, 352],
        ],
        [
          [574, 396],
          [552, 414],
          [528, 414],
        ],
        [
          [500, 414],
          [488, 388],
          [474, 356],
        ],
        [
          [462, 322],
          [450, 304],
          [430, 302],
        ],
        [
          [400, 300],
          [350, 300],
          [320, 300],
        ],
      ],
    )}" fill="url(#pBlk)" stroke="#5d6269" stroke-width="2"/><path d="M74 320Q96 340 146 340M566 320Q544 340 494 340" fill="none" stroke="#000" stroke-width="2" opacity=".7"/>
<circle cx="160" cy="164" r="50" fill="#1b1c1f" stroke="#0a0b0c"/><circle cx="480" cy="164" r="52" fill="#1b1c1f" stroke="#0a0b0c"/>${shape.hat < 0 ? '' : petals(d, 'gDome', '#050506', '#8d9299')}
${[L, R].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="47" fill="url(#pBlk)" stroke="#0a0b0c" stroke-width="2"/>`).join('')}${rs(...L, 32, 'lx', 'ly', N > 10 ? 'b10' : '')}${rs(...R, 32, 'rx', 'ry', N > 11 ? 'b11' : '')}`;
    for (let i = 0; i < N; i++)
      if (i < 4 || i > 11) {
        const q2 = p.find((v) => v.id === `b${i}`)!;
        a += num(i, q2.x, q2.y, i < 4 ? 15 : 11);
      } else if (i == 8 || i == 9) a += num(i, at[i]![0], at[i]![1], 11);
    ex.forEach((i, j) => {
      const x = 302 + j * 36;
      if (j > 1) return;
      p.push(P('a' + i, `Axis ${i + 1}`, 'ax', ['a', i], x, 212));
      a += slot('a' + i, x, 212, 40, 22);
    });
    a += cap(320, 452);
    return { name, viewBox: '30 4 580 462', parts: p, art: a };
  }
  if (A.length === 1) {
    p.push(P('tl', `Axis ${A[0]! + 1}, lever`, 'ax', ['a', A[0]!], 320, 170));
    a += `<path d="M190 40H450Q478 42 484 72L512 392Q514 424 482 426H158Q126 424 128 392L156 72Q162 42 190 40Z" fill="url(#gFace)" stroke="#6a6f77" stroke-width="2"/><rect x="306" y="70" width="28" height="216" rx="14" fill="#050506" stroke="#4d5158" stroke-width="2"/>${c('tl', `<rect x="230" y="66" width="180" height="224" fill="transparent"/><g class="mvy" data-t="76"><path class="k" ${F('gBlk', '#08090a')} d="M232 154Q232 140 248 140H392Q408 140 408 154V190Q408 206 392 206H248Q232 206 232 190Z"/><path d="M250 156H390M250 190H390" stroke="#6a6f77" stroke-width="2" opacity=".6"/></g>`)}`;
    for (let i = 0; i < N; i++) {
      const x = 320 + ((i % 9) - (Math.min(9, N - Math.floor(i / 9) * 9) - 1) / 2) * 36,
        y = 324 + Math.floor(i / 9) * 28;
      B(i, x, y);
      a += num(i, x, y, 11.5);
    }
    a += cap(320, 448);
    return { name, viewBox: '60 10 520 450', parts: p, art: a };
  }
  const X = 320;
  p.push(P('x', 'Axis 1, stick ↔', 'ax', ['a', A[0] ?? 0], X, 196, ''), P('y', 'Axis 2, stick ↕', 'ax', ['a', A[1] ?? 1], X, 212, ''));
  const [tw, tl, ...ex] = A.slice(2);
  if (tw != null) p.push(P('tw', `Axis ${tw + 1}, twist`, 'ax', ['a', tw], X + 52, 268));
  if (tl != null) p.push(P('tl', `Axis ${tl + 1}, lever`, 'ax', ['a', tl], 166, 300));
  a += `<path d="M176 196H464Q500 198 512 236L552 386Q560 436 508 440H132Q80 436 88 386L128 236Q140 198 176 196Z" fill="#08090a" transform="translate(0 7)"/><path d="M176 196H464Q500 198 512 236L552 386Q560 436 508 440H132Q80 436 88 386L128 236Q140 198 176 196Z" fill="url(#gFace)" stroke="#6a6f77" stroke-width="2"/><path d="M180 208H460Q488 210 498 240L534 384" fill="none" stroke="#8d9299" stroke-width="1.5" opacity=".35"/>${(
    [
      [154, 222],
      [486, 222],
      [110, 418],
      [530, 418],
    ] as XY[]
  )
    .map(([x, y]) => scr(x, y, 6))
    .join('')}`;
  if (tl != null) a += slot('tl', 166, 300, 92, 52);
  ex.forEach((i, j) => {
    const x = 462 + (j % 2) * 44 - (j > 1 ? 8 : 0),
      y = 266 + Math.floor(j / 2) * 48;
    p.push(P('a' + i, 'Axis ' + (i + 1), 'ax', ['a', i], x, y));
    a += kno('a' + i, x, y, 16);
  });
  const m = N - 6,
    per = m > 14 ? 12 : m > 8 ? Math.ceil(m / 2) : Math.min(6, Math.max(3, Math.ceil(m / 2))),
    st = Math.min(44, 390 / per);
  for (let i = 6; i < N; i++) {
    const j = i - 6,
      R = Math.floor(j / per),
      c0 = Math.min(per, m - R * per),
      x = X + ((j % per) - (c0 - 1) / 2) * st,
      y = 372 + R * (m > per * 2 ? 25 : 36);
    B(i, x, y);
    a += num(i, x, y, m > per * 2 ? 10.5 : 13);
  }
  a += `<ellipse cx="${X}" cy="296" rx="84" ry="46" fill="#08090a"/><ellipse cx="${X}" cy="292" rx="78" ry="42" fill="url(#pWell)" stroke="#4d5158"/>${[64, 50].map((q, i) => `<ellipse cx="${X}" cy="${286 - i * 6}" rx="${q}" ry="${q * 0.5}" fill="#1b1c1f" stroke="#33363c"/>`).join('')}<g class="head">`;
  if (tw != null)
    a += c(
      'tw',
      `<path class="k" ${F('pGry', '#08090a')} d="M262 268Q264 250 290 246H350Q376 250 378 268Q374 290 320 294Q266 290 262 268Z"/><path d="M277 274l-8-7 10-5M363 274l8-7-10-5" fill="none" stroke="#cfd3d8" stroke-width="2"/>`,
    );
  if (N > 0) {
    B(0, X - 40, 30, 'Button 1, trigger');
    a += c('b0', `<path class="k" ${F('gRedL', '#3a0608')} d="M292 34L262 26Q250 40 260 62Q268 78 290 80Z"/>`);
  }
  a += `<g class="ctl" data-s="x y" data-r="44"><path class="k soft" ${F('gBlk', '#5d6269')} d="M276 40Q282 4 322 2Q364 4 374 40Q382 74 368 104Q356 132 358 166Q368 182 358 196Q370 212 360 226Q368 246 370 264Q346 280 320 280Q294 280 272 264L282 196Q286 160 276 128Q262 80 276 40Z"/></g><path d="M288 44Q294 16 323 14Q353 16 361 44Q366 78 352 98Q322 110 296 98Q280 78 288 44Z" fill="#101114" stroke="#4d5158"/>`;
  if (N > 1) {
    B(1, 273, 112, 'Button 2, thumb');
    a += c('b1', `<ellipse class="k" ${F('gSil', '#4d5158')} cx="277" cy="112" rx="9" ry="16" transform="rotate(-12 277 112)"/>`);
  }
  (
    [
      [303, 34],
      [345, 34],
      [304, 84],
      [344, 84],
    ] as XY[]
  ).forEach(([x, y], j) => {
    if (N > j + 2) {
      B(j + 2, x, y);
      a += num(j + 2, x, y, 10);
    }
  });
  if (shape.hat >= 0) {
    p.push(...hatParts(shape.hat, 324, 59, 12));
    a += hatR(
      ['h0', 'h1', 'h2', 'h3'],
      324,
      59,
      15,
      `<circle cx="324" cy="59" r="14" fill="url(#gDome)" stroke="#000"/>${rings(324, 59, 12, 2, '#8a8e95', 0.7)}`,
    );
  }
  a += `</g>${cap(X, 462)}`;
  return { name, viewBox: '20 -14 600 484', parts: p, art: a };
}
