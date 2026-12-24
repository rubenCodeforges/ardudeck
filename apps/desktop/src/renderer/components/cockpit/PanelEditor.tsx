import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Download, ImagePlus, Move, Ruler, RotateCw, Trash2 } from 'lucide-react';
import { useCockpitStore } from '../../stores/cockpit-store';
import { type Cockpit } from './cockpit-model';
import { PANEL_LIMITS, cutout, distances, panelPlan, problemOf, snap, type Guide, type PanelPlan } from './panel-layout';
import { ModuleArt, mm } from './parts';

const MARGIN_MM = 14;
const STAGE_H = 440;
const PHOTO_PX = 1400;
type Point = { x: number; y: number };
type Tool = 'screens' | 'scale' | 'photo';

/** Writes the plan's places into the cockpit, so screens that had none keep theirs from now on. */
const pin = (k: Cockpit, plan: PanelPlan, change?: { index: number; x: number; y: number }): Cockpit => ({ ...k, panel: { w: plan.w, h: plan.h }, screens: k.screens.map((s, i) => ({ ...s, x: change?.index === i ? change.x : plan.screens[i]!.x, y: change?.index === i ? change.y : plan.screens[i]!.y })) });

async function shrink(file: File): Promise<{ src: string; ratio: number }> {
  const img = await createImageBitmap(file); const k = Math.min(1, PHOTO_PX / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); return { src: c.toDataURL('image/jpeg', 0.8), ratio: img.height / img.width };
}

/** A millimetre field that only changes the cockpit once the number is complete. */
function Mm({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }): JSX.Element {
  const { t } = useTranslation(); const [text, setText] = useState<string | null>(null);
  const done = () => { const n = Number((text ?? '').replace(',', '.')); if (text !== null && text.trim() && Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n))); setText(null); };
  return (
    <label className="flex items-center gap-1.5 text-xs text-content-secondary">{label}
      <input inputMode="decimal" value={text ?? String(Math.round(value * 10) / 10)} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} className="w-16 rounded-md border border-subtle bg-surface-input px-2 py-1 text-right text-xs tabular-nums text-content" />{t('companion:cockpit.panel.mm')}
    </label>
  );
}

export function PanelEditor({ kit, setKit, picked, onPick, title }: { kit: Cockpit; setKit: (f: (k: Cockpit) => Cockpit) => void; picked: number; onPick: (i: number) => void; title: (i: number) => string }): JSX.Element {
  const { t } = useTranslation(); const photo = useCockpitStore((s) => s.photo); const setPhoto = useCockpitStore((s) => s.setPhoto);
  const box = useRef<HTMLDivElement>(null); const file = useRef<HTMLInputElement>(null); const drag = useRef<{ from: Point; start: Point } | null>(null);
  const [room, setRoom] = useState(760); const [tool, setTool] = useState<Tool>('screens'); const [guides, setGuides] = useState<Guide[]>([]); const [marks, setMarks] = useState<Point[]>([]); const [badPhoto, setBadPhoto] = useState(false);
  useEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setRoom(e.clientWidth)); o.observe(e); setRoom(e.clientWidth); return () => o.disconnect(); }, []);
  const plan = panelPlan(kit); const scale = Math.min(room / (plan.w + 2 * MARGIN_MM), STAGE_H / (plan.h + 2 * MARGIN_MM)); const left = (room - plan.w * scale) / 2; const top = (STAGE_H - plan.h * scale) / 2;
  const problem = problemOf(plan); const index = Math.min(Math.max(picked, 0), plan.screens.length - 1); const me = plan.screens[index]!; const d = distances(plan, index); const px = (n: number) => n * scale;
  const move = (i: number, x: number, y: number) => setKit((k) => pin(k, panelPlan(k), { index: i, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }));
  const size = (p: Partial<{ w: number; h: number }>) => setKit((k) => { const was = panelPlan(k); return { ...pin(k, was), panel: { w: p.w ?? was.w, h: p.h ?? was.h } }; });
  const turn = () => { const rot = (me.rot + 1) % 4; setKit((k) => { const q = pin(k, panelPlan(k)); return { ...q, screens: q.screens.map((s, i) => (i === index ? { ...s, rot } : s)) }; }); };
  const at = (e: React.PointerEvent): Point => { const r = box.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - left) / scale, y: (e.clientY - r.top - top) / scale }; };

  const pick = async (f: File | undefined) => {
    if (!f) return; setBadPhoto(false);
    try { const { src, ratio } = await shrink(f); setPhoto({ src, ratio, w: plan.w, x: 0, y: 0 }); setMarks([]); setTool('scale'); } catch { setBadPhoto(true); }
  };
  const onStage = (e: React.PointerEvent) => {
    const p = at(e);
    if (tool === 'scale' && photo) setMarks((m) => (m.length === 2 ? [p] : [...m, p]));
    else if (tool === 'photo' && photo) { drag.current = { from: p, start: { x: photo.x, y: photo.y } }; e.currentTarget.setPointerCapture(e.pointerId); }
  };
  const onStageMove = (e: React.PointerEvent) => { if (tool !== 'photo' || !photo || !drag.current) return; const p = at(e); const { from, start } = drag.current; setPhoto({ ...photo, x: start.x + p.x - from.x, y: start.y + p.y - from.y }); };
  const apart = marks.length === 2 ? Math.hypot(marks[0]!.x - marks[1]!.x, marks[0]!.y - marks[1]!.y) : 0;
  /** Scales the photo around its first mark, so that mark stays where it was. */
  const setScale = (real: number) => { if (!photo || apart < 0.5) return; const k = real / apart; const [a, b] = marks as [Point, Point]; setPhoto({ ...photo, w: photo.w * k, x: a.x + (photo.x - a.x) * k, y: a.y + (photo.y - a.y) * k }); setMarks([a, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }]); };

  const save = async (kind: 'svg' | 'pdf' | 'stl') => {
    const x = await import('./panel-export'); const name = `ardudeck-panel-${Math.round(plan.w)}x${Math.round(plan.h)}.${kind}`;
    if (kind === 'svg') x.saveFile(name, x.panelSvg(plan), 'image/svg+xml'); else if (kind === 'pdf') x.saveFile(name, x.panelPdf(plan), 'application/pdf'); else x.saveFile(name, await x.panelStl(plan), 'model/stl');
  };
  const button = 'flex items-center gap-1.5 rounded-lg border border-subtle px-2.5 py-1.5 text-xs text-content-secondary hover:bg-surface-raised hover:text-content disabled:opacity-40';
  const toolButton = (id: Tool, Icon: typeof Move, label: string) => <button type="button" aria-pressed={tool === id} onClick={() => { setTool(tool === id ? 'screens' : id); setMarks([]); }} className={`${button} ${tool === id ? 'border-blue-500 bg-blue-600/10 !text-content' : ''}`}><Icon className="h-3.5 w-3.5" />{label}</button>;
  const v = me.view; const dims: [number, number, number, number, number][] = [[0, v.y + v.h / 2, v.x, v.y + v.h / 2, d.left], [v.x + v.w, v.y + v.h / 2, v.x + v.w + d.right, v.y + v.h / 2, d.right], [v.x + v.w / 2, 0, v.x + v.w / 2, v.y, d.top], [v.x + v.w / 2, v.y + v.h, v.x + v.w / 2, v.y + v.h + d.bottom, d.bottom]];
  dims[0]![0] = v.x - d.left; dims[2]![1] = v.y - d.top;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Mm label={t('companion:cockpit.panel.width')} value={plan.w} {...PANEL_LIMITS} onChange={(w) => size({ w })} />
        <Mm label={t('companion:cockpit.panel.height')} value={plan.h} {...PANEL_LIMITS} onChange={(h) => size({ h })} />
        <span className="flex-1" />
        {photo && <>{toolButton('scale', Ruler, t('companion:cockpit.panel.setScale'))}{toolButton('photo', Move, t('companion:cockpit.panel.movePhoto'))}<button type="button" aria-label={t('companion:cockpit.panel.removePhoto')} title={t('companion:cockpit.panel.removePhoto')} onClick={() => { setPhoto(null); setTool('screens'); setMarks([]); }} className={button}><Trash2 className="h-3.5 w-3.5" /></button></>}
        <button type="button" onClick={() => file.current?.click()} className={button}><ImagePlus className="h-3.5 w-3.5" />{t(photo ? 'companion:cockpit.panel.changePhoto' : 'companion:cockpit.panel.addPhoto')}</button>
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {tool === 'scale' && photo && (
        <div role="status" className="flex items-center gap-4 rounded-lg border border-blue-500/40 bg-blue-600/10 px-3 py-2 text-xs text-content">
          <span className="flex-1">{t(marks.length < 2 ? 'companion:cockpit.panel.clickTwo' : 'companion:cockpit.panel.enterDistance')}</span>
          {marks.length === 2 && <Mm label={t('companion:cockpit.panel.distance')} value={apart} min={1} max={2000} onChange={setScale} />}
          <button type="button" onClick={() => { setTool('screens'); setMarks([]); }} className="rounded-md bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-500">{t('companion:cockpit.panel.done')}</button>
        </div>
      )}
      {badPhoto && <p role="alert" className="text-xs text-red-500">{t('companion:cockpit.panel.badPhoto')}</p>}
      <div ref={box} onPointerDown={onStage} onPointerMove={onStageMove} onPointerUp={() => { drag.current = null; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}
        className={`relative touch-none select-none overflow-hidden rounded-2xl border border-subtle bg-surface-input ${tool === 'scale' ? 'cursor-crosshair' : tool === 'photo' ? 'cursor-move' : ''}`} style={{ height: STAGE_H }}>
        {photo && <img src={photo.src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: left + px(photo.x), top: top + px(photo.y), width: px(photo.w), height: px(photo.w * photo.ratio) }} />}
        <div className={`pointer-events-none absolute rounded-md border-2 ${photo ? 'border-blue-500' : 'border-slate-500 bg-[#3a4146] shadow-lg'}`} style={{ left, top, width: px(plan.w), height: px(plan.h) }} />
        {plan.screens.map((s, i) => (
          <div key={i} role="button" tabIndex={0} aria-label={title(i)} aria-pressed={i === index}
            onPointerDown={(e) => { if (tool !== 'screens') return; e.stopPropagation(); onPick(i); drag.current = { from: at(e), start: { x: s.x, y: s.y } }; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (tool !== 'screens' || !drag.current || i !== index) return; const p = at(e); const { from, start } = drag.current; const to = snap(plan, i, start.x + p.x - from.x, start.y + p.y - from.y); setGuides(to.guides); move(i, to.x, to.y); }}
            onPointerUp={() => { drag.current = null; setGuides([]); }}
            onKeyDown={(e) => { const step = e.shiftKey ? 5 : 0.5; const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key]; if (by) { e.preventDefault(); onPick(i); move(i, s.x + by[0], s.y + by[1]); } }}
            className={`absolute rounded-sm outline-offset-2 ${tool === 'screens' ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'} ${i === index ? 'outline outline-2 outline-blue-500' : 'outline-none focus-visible:outline-2 focus-visible:outline-blue-400'}`} style={{ left: left + px(s.board.x), top: top + px(s.board.y) }}>
            <ModuleArt module={s.module} rot={s.rot} face={kit.screens[i]!.face} areas={kit.screens[i]!.areas} scale={scale} />
          </div>
        ))}
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <g transform={`translate(${left} ${top}) scale(${scale})`}>
            {plan.screens.map((s, i) => { const c = cutout(s); return s.round ? <circle key={i} cx={s.x} cy={s.y} r={c.w / 2} fill="none" stroke="#f43f5e" strokeWidth={1.2 / scale} /> : <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx=".8" fill="none" stroke="#f43f5e" strokeWidth={1.2 / scale} />; })}
            {guides.map((g, i) => <line key={i} x1={g.axis === 'x' ? g.at : -MARGIN_MM} x2={g.axis === 'x' ? g.at : plan.w + MARGIN_MM} y1={g.axis === 'x' ? -MARGIN_MM : g.at} y2={g.axis === 'x' ? plan.h + MARGIN_MM : g.at} stroke="#22d3ee" strokeWidth={1 / scale} strokeDasharray={`${4 / scale} ${3 / scale}`} />)}
            {tool === 'screens' && dims.map(([x1, y1, x2, y2, n], i) => n > 1.5 && <g key={i}><line {...{ x1, y1, x2, y2 }} stroke="#facc15" strokeWidth={1.2 / scale} /><g transform={`translate(${(x1 + x2) / 2} ${(y1 + y2) / 2}) scale(${1 / scale})`}><rect x="-17" y="-8" width="34" height="16" rx="4" fill="#111827" /><text textAnchor="middle" y="4" fontSize="11" fontWeight="600" fill="#fde047">{mm(n)}</text></g></g>)}
            {marks.map((m, i) => <g key={i} transform={`translate(${m.x} ${m.y}) scale(${1 / scale})`}><circle r="6" fill="none" stroke="#fff" strokeWidth="3.5" /><circle r="6" fill="none" stroke="#2563eb" strokeWidth="2" /><circle r="1.4" fill="#2563eb" /></g>)}
            {marks.length === 2 && <line x1={marks[0]!.x} y1={marks[0]!.y} x2={marks[1]!.x} y2={marks[1]!.y} stroke="#2563eb" strokeWidth={2 / scale} />}
          </g>
        </svg>
      </div>
      {problem && <p role="alert" className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{t(`companion:cockpit.panel.${problem}`)}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-xs font-medium text-content">{title(index)}</span>
        <Mm label={t('companion:cockpit.panel.centreX')} value={me.x} min={0} max={plan.w} onChange={(x) => move(index, x, me.y)} />
        <Mm label={t('companion:cockpit.panel.centreY')} value={me.y} min={0} max={plan.h} onChange={(y) => move(index, me.x, y)} />
        <button type="button" onClick={turn} className={button}><RotateCw className="h-3.5 w-3.5" />{t('companion:cockpit.panel.turn')}</button>
        <div className="ml-auto flex shrink-0 items-center gap-2"><span className="text-xs text-content-secondary">{t('companion:cockpit.panel.template')}</span>
        {(['svg', 'pdf', 'stl'] as const).map((k) => <button key={k} type="button" disabled={problem === 'outside'} title={t(`companion:cockpit.panel.about.${k}`)} onClick={() => void save(k)} className={button}><Download className="h-3.5 w-3.5" />{k.toUpperCase()}</button>)}</div>
      </div>
      <p className="text-[11px] text-content-tertiary">{t('companion:cockpit.panel.note')}</p>
    </div>
  );
}
