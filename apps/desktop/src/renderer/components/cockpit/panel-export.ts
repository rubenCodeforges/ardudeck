import { CUT_CORNER, cuts, type PanelPlan } from './panel-layout';

// The drawings carry numbers only, so they need no translation.
const f = (n: number) => String(Math.round(n * 1000) / 1000);
const RULER = 50;

/** 1:1 template. Red: cut. Blue: drill. Grey: outline of the circuit boards behind the panel. */
export function panelSvg(plan: PanelPlan): string {
  const { openings, holes } = cuts(plan); const m = 12; const W = Math.max(plan.w, RULER) + 2 * m; const H = plan.h + 2 * m + 8; const text = (x: number, y: number, s: string) => `<text x="${f(x)}" y="${f(y)}" font-size="3" font-family="sans-serif" text-anchor="middle" fill="#555" stroke="none">${s}</text>`;
  const cross = (x: number, y: number, r: number) => `<path d="M${f(x - r)} ${f(y)}H${f(x + r)}M${f(x)} ${f(y - r)}V${f(y + r)}"/>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}mm" height="${f(H)}mm" viewBox="${-m} ${-m} ${f(W)} ${f(H)}" fill="none" stroke-width="0.1">
<g id="board" stroke="#aaa" stroke-dasharray="1 1">${plan.screens.map((s) => `<rect x="${f(s.board.x)}" y="${f(s.board.y)}" width="${f(s.board.w)}" height="${f(s.board.h)}"/>`).join('')}</g>
<g id="cut" stroke="#f00"><rect x="0" y="0" width="${f(plan.w)}" height="${f(plan.h)}"/>${openings.map((o) => (o.round ? `<circle cx="${f(o.x + o.w / 2)}" cy="${f(o.y + o.h / 2)}" r="${f(o.w / 2)}"/>` : `<rect x="${f(o.x)}" y="${f(o.y)}" width="${f(o.w)}" height="${f(o.h)}" rx="${CUT_CORNER}"/>`)).join('')}</g>
<g id="drill" stroke="#00f">${holes.map((h) => `<circle cx="${f(h.x)}" cy="${f(h.y)}" r="${f(h.d / 2)}"/>${cross(h.x, h.y, h.d / 2 + 1)}`).join('')}</g>
<g id="note" stroke="#555">${openings.map((o) => cross(o.x + o.w / 2, o.y + o.h / 2, 2) + text(o.x + o.w / 2, o.y + o.h / 2 + 6, o.round ? `Ø ${o.w.toFixed(1)}` : `${o.w.toFixed(1)} × ${o.h.toFixed(1)}`)).join('')}${text(plan.w / 2, -3, `${f(plan.w)} × ${f(plan.h)} mm`)}<path d="M0 ${f(plan.h + 6)}h${RULER}m0 -1.5v3m-${RULER} -3v3"/>${text(RULER / 2, plan.h + 11, `${RULER} mm`)}</g>
</svg>
`;
}

const PT = 72 / 25.4;
const PAGES: [number, number][] = [[210, 297], [297, 210], [297, 420], [420, 297]];
/** The same drawing as a PDF at 1:1, on A4 or A3 when it fits, else on a page of its own size. */
export function panelPdf(plan: PanelPlan): string {
  const { openings, holes } = cuts(plan); const needW = Math.max(plan.w, RULER) + 16; const needH = plan.h + 32; const [pw, ph] = PAGES.find(([w, h]) => needW <= w && needH <= h) ?? [needW, needH];
  const ox = (pw - plan.w) / 2; const oy = (ph - plan.h) / 2; const X = (x: number) => f((ox + x) * PT); const Y = (y: number) => f((ph - oy - y) * PT); const L = (n: number) => f(n * PT);
  const line = (x1: number, y1: number, x2: number, y2: number) => `${X(x1)} ${Y(y1)} m ${X(x2)} ${Y(y2)} l S`; const cross = (x: number, y: number, r: number) => `${line(x - r, y, x + r, y)}\n${line(x, y - r, x, y + r)}`;
  const box = (x: number, y: number, w: number, h: number) => `${X(x)} ${Y(y + h)} ${L(w)} ${L(h)} re S`;
  const k = 0.5523; const circle = (x: number, y: number, r: number) => `${X(x + r)} ${Y(y)} m ${[[1, k, k, 1, 0, 1], [-k, 1, -1, k, -1, 0], [-1, -k, -k, -1, 0, -1], [k, -1, 1, -k, 1, 0]].map((q) => `${X(x + q[0]! * r)} ${Y(y + q[1]! * r)} ${X(x + q[2]! * r)} ${Y(y + q[3]! * r)} ${X(x + q[4]! * r)} ${Y(y + q[5]! * r)} c`).join(' ')} S`;
  // Helvetica is about half as wide as it is high; close enough to centre a few digits. Ø and × are octal for WinAnsi.
  const text = (x: number, y: number, s: string) => `BT /F1 8 Tf ${f((ox + x) * PT - s.replace(/\\\d{3}/g, '0').length * 2.1)} ${Y(y)} Td (${s}) Tj ET`;
  const body = ['0.3 w [3 3] 0 d 0.65 G', ...plan.screens.map((s) => box(s.board.x, s.board.y, s.board.w, s.board.h)), '[] 0 d 1 0 0 RG', box(0, 0, plan.w, plan.h), ...openings.map((o) => (o.round ? circle(o.x + o.w / 2, o.y + o.h / 2, o.w / 2) : box(o.x, o.y, o.w, o.h))), '0 0 1 RG', ...holes.flatMap((h) => [circle(h.x, h.y, h.d / 2), cross(h.x, h.y, h.d / 2 + 1)]), '0.3 G 0.3 g', ...openings.flatMap((o) => [cross(o.x + o.w / 2, o.y + o.h / 2, 2), text(o.x + o.w / 2, o.y + o.h / 2 + 6, o.round ? `\\330 ${o.w.toFixed(1)}` : `${o.w.toFixed(1)} \\327 ${o.h.toFixed(1)}`)]), text(plan.w / 2, -3, `${f(plan.w)} \\327 ${f(plan.h)} mm`), line(0, plan.h + 6, RULER, plan.h + 6), line(0, plan.h + 4.5, 0, plan.h + 7.5), line(RULER, plan.h + 4.5, RULER, plan.h + 7.5), text(RULER / 2, plan.h + 11, `${RULER} mm`)].join('\n');
  const parts = ['<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw * PT)} ${f(ph * PT)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  let out = '%PDF-1.4\n'; const at = parts.map((p, i) => { const o = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return o; }); const xref = out.length;
  return `${out}xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

export const PLATE_MM = 3;
/** A flat front plate to print: the openings and the screw holes, nothing else. */
export async function panelStl(plan: PanelPlan): Promise<ArrayBuffer> {
  const { ExtrudeGeometry, Mesh, Path, Shape } = await import('three'); const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  const { openings, holes } = cuts(plan); const r = 2; const { w, h } = plan; const s = new Shape(); const up = (y: number) => h - y;
  s.moveTo(r, 0).lineTo(w - r, 0).quadraticCurveTo(w, 0, w, r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h).lineTo(r, h).quadraticCurveTo(0, h, 0, h - r).lineTo(0, r).quadraticCurveTo(0, 0, r, 0);
  for (const o of openings) { const p = new Path(); if (o.round) p.absarc(o.x + o.w / 2, up(o.y + o.h / 2), o.w / 2, 0, 2 * Math.PI, true); else p.moveTo(o.x, up(o.y)).lineTo(o.x + o.w, up(o.y)).lineTo(o.x + o.w, up(o.y + o.h)).lineTo(o.x, up(o.y + o.h)).lineTo(o.x, up(o.y)); s.holes.push(p); }
  for (const q of holes) { const p = new Path(); p.absarc(q.x, up(q.y), q.d / 2 + 0.1, 0, 2 * Math.PI, true); s.holes.push(p); }
  const mesh = new Mesh(new ExtrudeGeometry(s, { depth: PLATE_MM, bevelEnabled: false, curveSegments: 48 })); const view = new STLExporter().parse(mesh, { binary: true }) as unknown as DataView;
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

export function saveFile(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
