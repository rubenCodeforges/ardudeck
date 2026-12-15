import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Crosshair, Eraser, FileDown, FileUp, MapPin, Pentagon, PlaneLanding, Spline, Trash2 } from 'lucide-react';
import { ui } from '../ui/ui-hooks';
import { useGuideStore, isMarker, minGuidePoints, type MapGuide } from '../../stores/guide-store';
import { startPick } from '../../modules/module-map-registry';
import { useSettingsStore } from '../../stores/settings-store';
import { dropMarkerAtVehicle } from './marker-actions';
import { ExportGuidesDialog } from './ExportGuidesDialog';
import { MARKER_ICON_GLYPHS } from './marker-icons';
import { MarkerCoordsInput } from './MarkerCoordsInput';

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

function relativeTime(ms: number, lang: string): string {
  const diff = (ms - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

function MarkerRow({ guide, lang, onFocus }: { guide: MapGuide; lang: string; onFocus?: () => void }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const { openMarker, removeGuide } = useGuideStore.getState();
  const Glyph = MARKER_ICON_GLYPHS[guide.icon ?? 'pin'];
  const show = () => {
    onFocus?.();
    useSettingsStore.getState().setTelemShowGuides(true);
    if (!guide.visible) useGuideStore.getState().toggleGuide(guide.id);
    openMarker(guide.id);
  };
  return (
    <div className="group flex items-center gap-2 px-2.5 py-1.5 hover:bg-surface-raised/70">
      <button type="button" onClick={show} className="flex-1 min-w-0 flex items-center gap-2 text-left">
        <span className="w-6 h-6 rounded-md grid place-items-center shrink-0" style={{ backgroundColor: guide.color }}>
          <Glyph className="w-3.5 h-3.5 text-white" strokeWidth={2.4} />
        </span>
        <span className="min-w-0">
          <span className="block text-xs text-content truncate">{guide.name}</span>
          <span className="block text-[10px] text-content-tertiary truncate">
            {guide.markedAt ? relativeTime(guide.markedAt, lang) : guide.source ?? t('map:markers.noTime')}
            {guide.notes ? ` · ${guide.notes}` : ''}
          </span>
        </span>
        {guide.unsaved && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" data-tip={t('map:markers.unsaved')} />}
      </button>
      <button type="button" onClick={show} className="w-6 h-6 grid place-items-center rounded text-content-tertiary hover:text-content opacity-0 group-hover:opacity-100" data-tip={t('map:markers.showOnMap')}>
        <Crosshair className="w-3.5 h-3.5" />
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

/** Telemetry map control: one click drops a marker under the vehicle; the arrow opens the list, import and export. */
export function TelemetryMarkersControl({ notify, onFocus, placing, onPlace }: { notify: (text: string) => void; onFocus?: () => void; placing?: boolean; onPlace?: () => void }) {
  const { t, i18n } = useTranslation();
  const guides = useGuideStore((s) => s.guides);
  const showGuides = useSettingsStore((s) => s.telemShowGuides);
  const setShowGuides = useSettingsStore((s) => s.setTelemShowGuides);
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [room, setRoom] = useState<{ up: boolean; max: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const markers = useMemo(() => guides.filter((g) => isMarker(g)).sort((a, b) => (b.markedAt ?? 0) - (a.markedAt ?? 0)), [guides]);
  const otherCount = guides.length - markers.length;
  const unsaved = markers.filter((g) => g.unsaved).length;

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
      const up = below < 420 && above > below;
      setRoom({ up, max: Math.max(160, up ? above : below) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  const markAtVehicle = () => {
    setOpen(false);
    const g = dropMarkerAtVehicle();
    if (!g) {
      notify(t('map:markers.noFix'));
      return;
    }
    if (!showGuides) setShowGuides(true);
    notify(t('map:markers.dropped', { name: g.name }));
  };

  const drawGuide = async (draw: 'line' | 'polygon' | 'runway') => {
    setOpen(false);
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

  const importFile = () => {
    setOpen(false);
    void useGuideStore.getState().importGuides().then((res) => {
      if (res.ok && !res.pending) {
        if (!useSettingsStore.getState().telemShowGuides) setShowGuides(true);
        notify(t('mission:guidesButton.added', { count: res.count ?? 0 }));
      } else if (!res.ok && res.error) notify(res.error);
    });
  };

  return (
    <div ref={box} className="relative self-stretch flex items-stretch shadow-lg rounded" data-testid="telemetry-markers" data-tour="telemetry-mark">
      <button
        {...ui('button', { variant: 'secondary' })}
        type="button"
        onClick={() => (onPlace ? onPlace() : markAtVehicle())}
        className={`flex-1 pl-2 pr-1.5 py-1 text-xs rounded-l transition-colors flex items-center gap-1.5 ${placing ? 'bg-blue-600 text-white' : 'bg-surface text-content hover:bg-surface-raised'}`}
        data-tip={onPlace ? t('map:markers.markPlaceTip') : t('map:markers.markTip')}
        aria-pressed={!!placing}
      >
        <MapPin className={`w-3.5 h-3.5 shrink-0 ${placing ? 'text-white' : 'text-orange-500'}`} />
        {t('map:markers.mark')}
      </button>
      <button
        {...ui('button', { variant: 'secondary', active: open })}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`px-1.5 py-1 text-xs rounded-r border-l border-subtle transition-colors flex items-center gap-1 ${open ? 'bg-surface-raised text-content' : 'bg-surface text-content-secondary hover:bg-surface-raised hover:text-content'}`}
        data-tip={open ? undefined : t('map:markers.listTip')}
        aria-expanded={open}
      >
        {markers.length > 0 && <span className="font-mono tabular-nums">{markers.length}</span>}
        {unsaved > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute right-0 w-72 flex flex-col rounded-xl border border-subtle bg-surface-solid shadow-2xl overflow-hidden z-[1200] ${room?.up ? 'bottom-full mb-1' : 'top-full mt-1'}`}
          style={{ maxHeight: room?.max, visibility: room ? 'visible' : 'hidden' }}
        >
          <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-subtle">
            <span className="flex-1 text-xs font-semibold text-content">{t('map:markers.title')}</span>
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
          {otherCount > 0 && (
            <div className="shrink-0 px-3 py-1.5 text-[10px] text-content-tertiary border-b border-subtle">{t('map:markers.otherGuides', { count: otherCount })}</div>
          )}
          <div className="min-h-[3rem] max-h-72 flex-1 overflow-y-auto py-1">
            {markers.length === 0
              ? <div className="px-3 py-5 text-center text-[11px] text-content-tertiary">{t('map:markers.empty')}</div>
              : markers.map((g) => <MarkerRow key={g.id} guide={g} lang={i18n.language} onFocus={onFocus} />)}
          </div>
          {unsaved > 0 && (
            <div className="shrink-0 px-3 py-2 border-t border-subtle text-[11px] text-amber-600 dark:text-amber-400">{t('map:markers.unsavedHint', { count: unsaved })}</div>
          )}
          <div className="shrink-0 p-1.5 border-t border-subtle">
            <button type="button" onClick={markAtVehicle} className="w-full flex items-center gap-2 h-8 px-2 rounded-md text-xs text-content hover:bg-surface-raised">
              <MapPin className="w-3.5 h-3.5 text-orange-500" />
              <span className="flex-1 text-left">{t('map:markers.markAtVehicle')}</span>
              <kbd className="rounded border border-subtle px-1 font-mono text-[10px] text-content-secondary">M</kbd>
            </button>
            <div className="px-1 pt-1.5">
              <MarkerCoordsInput onAdded={(name) => { onFocus?.(); notify(t('map:markers.dropped', { name })); }} />
            </div>
          </div>
          <div className="shrink-0 p-1.5 border-t border-subtle">
            <div className="px-1 pb-1 text-[10px] font-medium text-content-tertiary">{t('map:markers.drawTitle')}</div>
            <div className="grid grid-cols-3 gap-1" data-tour="telemetry-draw-guide">
              <button type="button" onClick={() => void drawGuide('line')} className="flex items-center justify-center gap-1.5 h-8 rounded-md text-xs text-content hover:bg-surface-raised" data-tip={t('map:markers.drawLineTip')}>
                <Spline className="w-3.5 h-3.5 text-amber-500" />
                {t('map:markers.drawLine')}
              </button>
              <button type="button" onClick={() => void drawGuide('polygon')} className="flex items-center justify-center gap-1.5 h-8 rounded-md text-xs text-content hover:bg-surface-raised" data-tip={t('map:markers.drawAreaTip')}>
                <Pentagon className="w-3.5 h-3.5 text-slate-400" />
                {t('map:markers.drawArea')}
              </button>
              <button type="button" onClick={() => void drawGuide('runway')} className="flex items-center justify-center gap-1.5 h-8 rounded-md text-xs text-content hover:bg-surface-raised" data-tip={t('map:markers.drawRunwayTip')}>
                <PlaneLanding className="w-3.5 h-3.5 text-emerald-500" />
                {t('map:markers.drawRunway')}
              </button>
            </div>
          </div>
          <div className="shrink-0 grid grid-cols-3 gap-1 p-1.5 border-t border-subtle">
            <button type="button" onClick={importFile} className="flex items-center justify-center gap-1.5 h-8 rounded-md text-xs text-content hover:bg-surface-raised">
              <FileUp className="w-3.5 h-3.5 text-sky-500" />
              {t('map:markers.import')}
            </button>
            <button type="button" onClick={() => { setOpen(false); setExporting(true); }} disabled={guides.length === 0} className="flex items-center justify-center gap-1.5 h-8 rounded-md text-xs text-content hover:bg-surface-raised disabled:opacity-40">
              <FileDown className="w-3.5 h-3.5 text-violet-500" />
              {t('map:markers.export')}
            </button>
            <button
              type="button"
              onClick={() => { if (confirmClear) { useGuideStore.getState().clearMarkers(); setConfirmClear(false); } else setConfirmClear(true); }}
              onMouseLeave={() => setConfirmClear(false)}
              disabled={markers.length === 0}
              className={`flex items-center justify-center gap-1.5 h-8 rounded-md text-xs disabled:opacity-40 ${confirmClear ? 'bg-red-600 text-white hover:bg-red-500 font-medium' : 'text-content hover:bg-red-500/10 hover:text-red-500'}`}
              data-tip={confirmClear ? undefined : t('map:markers.clearAllTip')}
            >
              <Eraser className={`w-3.5 h-3.5 ${confirmClear ? 'text-white' : 'text-red-500'}`} />
              {confirmClear ? t('map:markers.confirmClearAll', { count: markers.length }) : t('map:markers.clearAll')}
            </button>
          </div>
          <div className="shrink-0 px-3 pb-2 text-[10px] text-content-tertiary">{t('map:markers.howTo')}</div>
        </div>
      )}
      {exporting && <ExportGuidesDialog initialScope={markers.length > 0 ? 'markers' : 'visible'} onClose={() => setExporting(false)} />}
    </div>
  );
}
