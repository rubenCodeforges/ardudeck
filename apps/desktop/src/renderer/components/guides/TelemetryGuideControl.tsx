import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Eye, EyeOff, Monitor, Pentagon, PlaneLanding, Spline, Trash2 } from 'lucide-react';
import { ui } from '../ui/ui-hooks';
import { isMarker, minGuidePoints, useGuideStore, type MapGuide } from '../../stores/guide-store';
import { getPolygonPick, startPick, subscribeModuleMapLayers } from '../../modules/module-map-registry';
import { useSettingsStore } from '../../stores/settings-store';

function clippingBox(el: HTMLElement): { top: number; bottom: number } {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p);
    if (o.overflow !== 'visible' || o.overflowY !== 'visible') {
      const r = p.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

function GuideRow({ guide, onFocus }: { guide: MapGuide; onFocus?: () => void }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const { focusGuide, toggleGuide, patchGuide, removeGuide } = useGuideStore.getState();
  const kind = guide.kind ?? 'polygon';
  const Icon = guide.role === 'takeoff' ? PlaneLanding : kind === 'line' ? Spline : Pentagon;

  const focus = () => {
    onFocus?.();
    useSettingsStore.getState().setTelemShowGuides(true);
    if (!guide.visible) toggleGuide(guide.id);
    focusGuide(guide.id);
  };

  return (
    <div className="group flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-surface-raised/70">
      <button type="button" onClick={focus} className="flex-1 min-w-0 flex items-center gap-2 text-left">
        <span className="w-5 h-5 rounded grid place-items-center shrink-0" style={{ backgroundColor: guide.color }}>
          <Icon className="w-3 h-3 text-white" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-xs truncate ${guide.visible ? 'text-content' : 'text-content-tertiary line-through'}`}>
            {guide.name}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => patchGuide(guide.id, { showInVision: !guide.showInVision })}
        className={`w-6 h-6 grid place-items-center rounded transition-colors ${guide.showInVision ? 'text-sky-400 bg-sky-500/15' : 'text-content-tertiary hover:text-content'}`}
        data-tip={t('map:markers.showInVisionGuideTip')}
        aria-pressed={!!guide.showInVision}
      >
        <Monitor className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => toggleGuide(guide.id)}
        className="w-6 h-6 grid place-items-center rounded text-content-tertiary hover:text-content"
        aria-pressed={guide.visible}
      >
        {guide.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-60" />}
      </button>
      <button
        type="button"
        onClick={() => (confirm ? removeGuide(guide.id) : setConfirm(true))}
        onMouseLeave={() => setConfirm(false)}
        className={confirm ? 'h-6 px-1.5 rounded text-[10px] font-medium bg-red-600 text-white' : 'w-6 h-6 grid place-items-center rounded text-content-tertiary hover:text-red-500 opacity-0 group-hover:opacity-100'}
        data-tip={confirm ? undefined : t('map:markers.delete')}
      >
        {confirm ? t('map:markers.confirmDelete') : <Trash2 className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

/** Telemetry map button next to Mark: draw a line, area, or runway directly into the shared planner guides list. */
export function TelemetryGuideControl({
  notify,
  onFocus,
  onBeforeDraw,
}: {
  notify: (text: string) => void;
  onFocus?: () => void;
  onBeforeDraw?: () => void;
}) {
  const { t } = useTranslation();
  const guides = useGuideStore((s) => s.guides);
  const showGuides = useSettingsStore((s) => s.telemShowGuides);
  const setShowGuides = useSettingsStore((s) => s.setTelemShowGuides);
  const [open, setOpen] = useState(false);
  const [drawing, setDrawing] = useState(() => getPolygonPick() !== null);
  const [room, setRoom] = useState<{ up: boolean; max: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const shapeGuides = useMemo(() => guides.filter((g) => !isMarker(g)), [guides]);

  useEffect(() => subscribeModuleMapLayers(() => setDrawing(getPolygonPick() !== null)), []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const measure = () => {
      if (!box.current) return;
      const r = box.current.getBoundingClientRect();
      const clip = clippingBox(box.current);
      const below = clip.bottom - r.bottom - 12;
      const above = r.top - clip.top - 12;
      const up = below < 340 && above > below;
      setRoom({ up, max: Math.max(160, up ? above : below) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  const drawGuide = async (draw: 'line' | 'polygon' | 'runway') => {
    setOpen(false);
    onBeforeDraw?.();
    onFocus?.();
    if (!showGuides) setShowGuides(true);
    const geometry = draw === 'polygon' ? 'polygon' : 'line';
    const prompt = t(draw === 'runway' ? 'map:markers.drawRunwayPrompt' : `mission:guidesPanel.drawPrompt.${geometry}`);
    const points = await startPick(prompt, geometry === 'line' ? 'path' : 'polygon');
    if (!points || points.length < minGuidePoints(geometry)) return;
    const store = useGuideStore.getState();
    const n = store.guides.filter((g) => (g.kind ?? 'polygon') === geometry && (draw === 'runway') === (g.role === 'takeoff')).length + 1;
    const name = draw === 'runway' ? t('map:markers.runwayName', { n }) : t(`mission:guidesPanel.defaultName.${geometry}`, { n });
    const g = store.upsertGuide({ name, kind: geometry, polygon: points, role: draw === 'runway' ? 'takeoff' : 'area', scope: 'project' });
    notify(t('map:markers.guideAdded', { name: g.name }));
  };

  return (
    <div ref={box} className="relative self-stretch flex items-stretch shadow-lg rounded" data-testid="telemetry-guide">
      <button
        {...ui('button', { variant: 'secondary', active: open || drawing })}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex-1 px-2 py-1 text-xs rounded transition-colors flex items-center gap-1.5 ${
          drawing ? 'bg-blue-600 text-white' : open ? 'bg-surface-raised text-content' : 'bg-surface text-content hover:bg-surface-raised'
        }`}
        data-tip={open ? undefined : t('map:markers.guideTip')}
        aria-expanded={open}
      >
        <Spline className={`w-3.5 h-3.5 shrink-0 ${drawing ? 'text-white' : 'text-amber-500'}`} />
        <span className="flex-1 text-left">{t('map:markers.guide')}</span>
        {shapeGuides.length > 0 && <span className="font-mono tabular-nums text-[11px] opacity-80">{shapeGuides.length}</span>}
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute right-0 w-72 flex flex-col rounded-xl border border-subtle bg-surface-solid shadow-2xl overflow-hidden z-[1200] ${room?.up ? 'bottom-full mb-1' : 'top-full mt-1'}`}
          style={{ maxHeight: room?.max, visibility: room ? 'visible' : 'hidden' }}
        >
          <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-subtle">
            <span className="flex-1 text-xs font-semibold text-content">{t('map:markers.guidesTitle')}</span>
            <span className="text-[11px] text-content-secondary">{t('map:markers.showOnMap')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={showGuides}
              onClick={() => setShowGuides(!showGuides)}
              className={`w-8 h-[18px] rounded-full relative transition-colors ${showGuides ? 'bg-blue-600' : 'bg-surface-inset'}`}
            >
              <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-all ${showGuides ? 'left-[16px]' : 'left-[2px]'}`} />
            </button>
          </div>

          <div className="shrink-0 p-2 border-b border-subtle">
            <div className="px-0.5 pb-1.5 text-[10px] font-medium text-content-tertiary">{t('map:markers.drawTitle')}</div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => void drawGuide('line')}
                className="flex items-center justify-center gap-1.5 h-8 rounded-md border border-subtle bg-surface text-xs text-content hover:bg-surface-raised"
                data-tip={t('map:markers.drawLineTip')}
              >
                <Spline className="w-3.5 h-3.5 text-amber-500" />
                {t('map:markers.drawLine')}
              </button>
              <button
                type="button"
                onClick={() => void drawGuide('polygon')}
                className="flex items-center justify-center gap-1.5 h-8 rounded-md border border-subtle bg-surface text-xs text-content hover:bg-surface-raised"
                data-tip={t('map:markers.drawAreaTip')}
              >
                <Pentagon className="w-3.5 h-3.5 text-sky-400" />
                {t('map:markers.drawArea')}
              </button>
              <button
                type="button"
                onClick={() => void drawGuide('runway')}
                className="flex items-center justify-center gap-1.5 h-8 rounded-md border border-subtle bg-surface text-xs text-content hover:bg-surface-raised"
                data-tip={t('map:markers.drawRunwayTip')}
              >
                <PlaneLanding className="w-3.5 h-3.5 text-emerald-500" />
                {t('map:markers.drawRunway')}
              </button>
            </div>
          </div>

          <div className="min-h-[2.5rem] max-h-60 flex-1 overflow-y-auto py-1">
            {shapeGuides.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-content-tertiary">{t('map:markers.guidesEmpty')}</div>
            ) : (
              shapeGuides.map((g) => <GuideRow key={g.id} guide={g} onFocus={onFocus} />)
            )}
          </div>
        </div>
      )}
    </div>
  );
}
