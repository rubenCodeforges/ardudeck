import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { AREA_STEP_PX, ZOOM, borders, isRing, moveBorder, nudge as nudgeArea, pixels, zoomTo, type Area, type Border } from './areas';

/** Lies over the enlarged picture: click an area to fill it, drag a border to resize. In the picked area, dragging moves the instrument and the wheel scales it. */
export function AreaOverlay({ areas, w, h, round, zoom, bad, picked, onPick, onChange }: { areas: Area[]; w: number; h: number; round: boolean; zoom: number; /** What is wrong with each area. */ bad: (string | null)[]; picked: number; onPick: (i: number) => void; onChange: (areas: Area[]) => void }): JSX.Element {
  const { t } = useTranslation(); const box = useRef<HTMLDivElement>(null); const drag = useRef<{ start: Area[]; border: Border } | null>(null); const [sizes, setSizes] = useState(false); const stop = () => { drag.current = null; setSizes(false); };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; const r = box.current?.getBoundingClientRect(); if (!d || !r) return;
    onChange(moveBorder(d.start, d.border, d.border.up ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height, w, h));
  };
  const nudge = (e: React.KeyboardEvent, b: Border) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (!by) return;
    e.preventDefault(); onChange(moveBorder(areas, b, b.at + (by * AREA_STEP_PX) / (b.up ? w : h), w, h));
  };
  const ring = isRing(areas); const held = useRef<{ x: number; y: number; area: Area } | null>(null); const now = useRef({ areas, picked, onChange }); now.current = { areas, picked, onChange };
  const adjust = (i: number, next: Area) => onChange(areas.map((a, j) => (j === i ? next : a)));
  // React listens to the wheel passively, so the page would scroll along.
  useEffect(() => {
    const el = box.current; if (!el) return;
    const wheel = (e: WheelEvent) => { const { areas: all, picked: at, onChange: change } = now.current; const a = all[at]; if (!a || !(e.target as HTMLElement).closest('[aria-pressed="true"]')) return; e.preventDefault(); if (e.deltaY) change(all.map((x, i) => (i === at ? zoomTo(a, (a.zoom ?? 1) - Math.sign(e.deltaY) * ZOOM.step) : x))); };
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <div ref={box} className={`absolute inset-0 ${round ? 'overflow-hidden rounded-full' : ''}`}>
      {areas.map((a, i) => { const full = pixels(a, w, h); const rim = w / 6; const p = ring && i < 2 ? { ...full, x: i ? w - rim : 0, w: rim } : full; const on = i === picked; return (
        <button key={i} type="button" aria-pressed={on} aria-label={t('companion:cockpit.areas.area', { n: i + 1, what: t(`companion:cockpit.face.${a.face}`) })} onClick={() => onPick(i)}
          onPointerDown={(e) => { if (!on) return; e.currentTarget.setPointerCapture(e.pointerId); held.current = { x: e.clientX, y: e.clientY, area: a }; }} onPointerMove={(e) => { const g = held.current; if (g) adjust(i, nudgeArea(g.area, Math.round((e.clientX - g.x) / zoom), Math.round((e.clientY - g.y) / zoom), w, h)); }} onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }}
          onKeyDown={(e) => { const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!by || !on) return; e.preventDefault(); adjust(i, nudgeArea(a, by[0]!, by[1]!, w, h)); }}
          className={`absolute touch-none ${on ? 'cursor-move' : ''} ${ring && i === 2 ? 'rounded-full' : ''} ${areas.length === 1 ? '' : on ? 'shadow-[inset_0_0_0_3px_#3b82f6]' : 'hover:shadow-[inset_0_0_0_2px_rgba(255,255,255,.55)]'}`} style={{ left: p.x * zoom, top: p.y * zoom, width: p.w * zoom, height: p.h * zoom }}>
          {sizes && <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 text-[11px] tabular-nums text-white">{p.w} × {p.h}</span>}
          {bad[i] && <span title={bad[i] ?? undefined} className="absolute left-1/2 top-1.5 -translate-x-1/2 rounded bg-amber-500 p-1 text-black"><AlertTriangle className="h-3.5 w-3.5" /></span>}
        </button>
      ); })}
      {(ring ? [] : borders(areas)).map((b) => (
        <div key={`${b.up} ${b.before.join()} ${b.after.join()}`} role="separator" tabIndex={0} aria-orientation={b.up ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(b.at * 100)} aria-label={t('companion:cockpit.areas.border')}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { start: areas, border: b }; setSizes(true); }} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onKeyDown={(e) => nudge(e, b)}
          className={`group absolute flex touch-none items-center justify-center focus:outline-none ${b.up ? 'w-3.5 -translate-x-1/2 cursor-col-resize' : 'h-3.5 -translate-y-1/2 cursor-row-resize'}`}
          style={b.up ? { left: `${b.at * 100}%`, top: `${b.from * 100}%`, height: `${(b.to - b.from) * 100}%` } : { top: `${b.at * 100}%`, left: `${b.from * 100}%`, width: `${(b.to - b.from) * 100}%` }}>
          <span className={`rounded-full bg-white shadow ring-1 ring-black/40 group-hover:bg-blue-400 group-focus-visible:bg-blue-400 ${b.up ? 'h-9 w-1.5' : 'h-1.5 w-9'}`} />
        </div>
      ))}
    </div>
  );
}
