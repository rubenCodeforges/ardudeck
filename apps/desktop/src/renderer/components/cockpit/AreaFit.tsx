import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw } from 'lucide-react';
import { ZOOM, nudge, unadjusted, zoomTo, type Area } from './areas';
import { Chips } from './parts';

const NUDGE_PX = 2;
/** Size and place of the instrument in the picked area. */
export function AreaFit({ area, w, h, cut, rim = false, onChange }: { area: Area; /** A gauge along the edge of the glass, which has no other size to fill. */ rim?: boolean; w: number; h: number; cut: boolean; onChange: (a: Area) => void }): JSX.Element {
  const { t } = useTranslation(); const zoom = area.zoom ?? 1; const own = area.fill || area.zoom !== undefined || !!area.dx || !!area.dy;
  const move = 'rounded-md border border-subtle p-1 text-content-secondary hover:bg-surface-raised hover:text-content disabled:opacity-30';
  return (
    <div className="space-y-2.5 rounded-xl border border-subtle p-3">
      <div className="flex items-center gap-3">
        <div className="w-[150px]"><Chips label={t('companion:cockpit.areas.size')} items={[{ id: 'fit', label: t('companion:cockpit.areas.fit') }, { id: 'fill', label: t('companion:cockpit.areas.fill'), disabled: rim }]} value={area.fill ? 'fill' : 'fit'} onPick={(id) => onChange({ ...unadjusted(area), ...(id === 'fill' ? { fill: true } : {}) })} /></div>
        <div className="flex flex-1 justify-end gap-1">
          {([[ArrowLeft, -1, 0, 'left'], [ArrowUp, 0, -1, 'up'], [ArrowDown, 0, 1, 'down'], [ArrowRight, 1, 0, 'right']] as const).map(([Icon, x, y, key]) => <button key={key} type="button" title={t(`companion:cockpit.areas.move.${key}`)} aria-label={t(`companion:cockpit.areas.move.${key}`)} onClick={() => onChange(nudge(area, x * NUDGE_PX, y * NUDGE_PX, w, h))} className={move}><Icon className="h-3.5 w-3.5" /></button>)}
          <button type="button" disabled={!own} title={t('companion:cockpit.areas.reset')} aria-label={t('companion:cockpit.areas.reset')} onClick={() => onChange(unadjusted(area))} className={move}><RotateCcw className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <label className="flex items-center gap-3 text-xs text-content-secondary">{t('companion:cockpit.areas.scale')}
        <input type="range" min={ZOOM.min} max={ZOOM.max} step={ZOOM.step} value={zoom} onChange={(e) => onChange(zoomTo(area, Number(e.target.value)))} className="min-w-0 flex-1 accent-blue-500" />
        <span className="w-10 text-right tabular-nums text-content">{Math.round(zoom * 100)} %</span>
      </label>
      <p className={`text-[11px] ${cut ? 'text-amber-600 dark:text-amber-400' : 'text-content-tertiary'}`}>{t(cut ? 'companion:cockpit.areas.cutOff' : 'companion:cockpit.areas.hint')}</p>
    </div>
  );
}
