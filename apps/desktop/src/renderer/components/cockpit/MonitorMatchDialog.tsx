import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { CARD, inchesFromScale, scaleFromInches, type MonitorView } from './monitor-scale';

const PAD = 28; const STEP = 1.0025; const INCHES = { min: 4, max: 120 };
/** Matches page pixels to millimetres: the outline of a bank card to hold the real one against, or the monitor's size. */
export function MonitorMatchDialog({ scale: was, view, onSave, onClose }: { scale: number; view: MonitorView; onSave: (scale: number) => void; onClose: () => void }): JSX.Element {
  const { t } = useTranslation(); const stage = useRef<HTMLDivElement>(null); const grab = useRef<{ x: number; y: number; w: number } | null>(null); const [room, setRoom] = useState({ w: 0, h: 0 });
  const [scale, setScale] = useState(was); const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => { const el = stage.current; if (!el) return; const see = new ResizeObserver(() => setRoom({ w: el.clientWidth - 2 * PAD, h: el.clientHeight - 2 * PAD })); see.observe(el); return () => see.disconnect(); }, []);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
  const most = room.w ? Math.min(room.w / CARD.w, room.h / CARD.h) : Infinity; const least = 120 / CARD.w; const drag = (next: number) => { setTyped(null); setScale(Math.max(least, Math.min(most, next))); };
  const w = CARD.w * scale; const h = CARD.h * scale; const inches = inchesFromScale(scale, view);
  const type = (text: string) => { setTyped(text); const n = Number(text.replace(',', '.')); if (n >= INCHES.min && n <= INCHES.max) setScale(scaleFromInches(n, view)); };
  return createPortal(
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label={t('companion:cockpit.detail.match')} className="flex max-h-full w-full max-w-[980px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl">
        <div className="flex items-center justify-between gap-6 border-b border-subtle px-6 py-4">
          <div><h2 className="text-sm font-semibold text-content">{t('companion:cockpit.detail.match')}</h2><p className="mt-1 text-xs text-content-secondary">{t('companion:cockpit.match.how')}</p></div>
          <button type="button" onClick={onClose} aria-label={t('common:close')} className="self-start rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
        </div>
        <div ref={stage} className="relative h-[560px] min-h-[260px] shrink overflow-hidden bg-surface-input">
          <div className="absolute border-2 border-blue-500 bg-blue-600/10" style={{ left: PAD, top: PAD, width: w, height: h, borderRadius: CARD.r * scale }}>
            <svg className="absolute inset-0 h-full w-full text-blue-500" viewBox="0 0 85.6 53.98" aria-hidden><rect x="9" y="17" width="12" height="9.5" rx="1.6" fill="none" stroke="currentColor" strokeWidth=".5" opacity=".5" />{[0, 1, 2, 3].map((i) => <line key={i} x1={9 + i * 17.5} x2={22 + i * 17.5} y1="34" y2="34" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity=".35" />)}</svg>
            <span className="absolute inset-x-0 bottom-[12%] text-center text-xs tabular-nums text-content-secondary">{t('companion:cockpit.detail.size', { w: CARD.w, h: CARD.h })}</span>
            <button type="button" autoFocus aria-label={t('companion:cockpit.match.corner')} title={t('companion:cockpit.match.corner')}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab.current = { x: e.clientX, y: e.clientY, w }; }}
              onPointerMove={(e) => { const g = grab.current; if (!g) return; const dx = e.clientX - g.x; const dy = e.clientY - g.y; const k = CARD.h / CARD.w; drag((g.w + (dx + dy * k) / (1 + k * k)) / CARD.w); }}
              onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
              onKeyDown={(e) => { const up = e.key === 'ArrowRight' || e.key === 'ArrowDown'; const down = e.key === 'ArrowLeft' || e.key === 'ArrowUp'; if (!up && !down) return; e.preventDefault(); drag(scale * (up ? STEP : 1 / STEP)); }}
              className="absolute -bottom-3.5 -right-3.5 h-7 w-7 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-blue-600 shadow-lg hover:bg-blue-500 focus-visible:ring-4 focus-visible:ring-blue-500/40" />
          </div>
        </div>
        <div className="flex items-center gap-3 border-t border-subtle px-6 py-3">
          <label className="mr-auto flex items-center gap-2 text-sm text-content-secondary">{t('companion:cockpit.match.orType')}
            <input inputMode="decimal" value={typed ?? inches.toFixed(1)} onChange={(e) => type(e.target.value)} onBlur={() => setTyped(null)} className="w-20 rounded-lg border border-subtle bg-surface-input px-2.5 py-1.5 text-right text-sm tabular-nums text-content" />{t('companion:cockpit.match.inches')}
          </label>
          <button type="button" onClick={onClose} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('common:cancel')}</button>
          <button type="button" onClick={() => { onSave(scale); onClose(); }} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500">{t('common:save')}</button>
        </div>
      </div>
    </div>, document.body);
}
