import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FileDown, MapPin, FolderClosed, Eye, Layers } from 'lucide-react';
import { useGuideStore, isMarker, type MapGuide } from '../../stores/guide-store';
import { useMissionStore } from '../../stores/mission-store';
import { GUIDE_EXPORT_FORMATS, formatKeepsShapes, type GuideExportFormat } from '../../../shared/guide-files';

export type ExportScope = 'markers' | 'project' | 'visible' | 'all';
const SCOPES: Array<{ id: ExportScope; icon: typeof MapPin }> = [
  { id: 'markers', icon: MapPin },
  { id: 'project', icon: FolderClosed },
  { id: 'visible', icon: Eye },
  { id: 'all', icon: Layers },
];

const FORMAT_KEY = 'ardudeck:guide-export-format';

function readFormat(): GuideExportFormat {
  try {
    const v = localStorage.getItem(FORMAT_KEY) as GuideExportFormat | null;
    return v && GUIDE_EXPORT_FORMATS.includes(v) ? v : 'kml';
  } catch {
    return 'kml';
  }
}

function pick(guides: MapGuide[], scope: ExportScope): MapGuide[] {
  switch (scope) {
    case 'markers': return guides.filter((g) => isMarker(g));
    case 'project': return guides.filter((g) => g.scope === 'project');
    case 'visible': return guides.filter((g) => g.visible);
    case 'all': return guides;
  }
}

export function ExportGuidesDialog({ initialScope = 'markers', onClose }: { initialScope?: ExportScope; onClose: () => void }) {
  const { t } = useTranslation();
  const guides = useGuideStore((s) => s.guides);
  const projectName = useMissionStore((s) => s.projectRef?.name ?? '');
  const [scope, setScope] = useState<ExportScope>(initialScope);
  const [format, setFormat] = useState<GuideExportFormat>(readFormat);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const counts = useMemo(() => Object.fromEntries(SCOPES.map((s) => [s.id, pick(guides, s.id).length])) as Record<ExportScope, number>, [guides]);
  const chosen = useMemo(() => pick(guides, scope), [guides, scope]);
  const kept = formatKeepsShapes(format) ? chosen : chosen.filter((g) => g.kind === 'points');
  const dropped = chosen.length - kept.length;

  const run = async () => {
    setBusy(true);
    setResult(null);
    try { localStorage.setItem(FORMAT_KEY, format); } catch { /* remembered per viewer only */ }
    const title = scope === 'markers' ? `${projectName ? `${projectName} ` : ''}${t('map:markers.fileMarkers')}`.trim() : projectName || t('map:markers.fileGuides');
    const res = await useGuideStore.getState().exportGuides(kept, format, title);
    setBusy(false);
    if (res.ok) setResult({ ok: true, text: t('map:markers.exported', { count: kept.length, path: res.path ?? '' }) });
    else if (res.error) setResult({ ok: false, text: res.error });
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[4000]" onMouseDown={onClose}>
      <div className="bg-surface-solid rounded-xl border border-subtle w-full max-w-md mx-4 overflow-hidden shadow-2xl" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={t('map:markers.exportTitle')}>
        <div className="px-5 py-4 border-b border-subtle flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-sky-500/10 grid place-items-center">
            <FileDown className="w-4 h-4 text-sky-500" />
          </div>
          <h2 className="text-base font-semibold text-content">{t('map:markers.exportTitle')}</h2>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div>
            <div className="text-xs font-medium text-content-secondary mb-2">{t('map:markers.exportWhat')}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {SCOPES.map(({ id, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScope(id)}
                  disabled={counts[id] === 0}
                  aria-pressed={scope === id}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${scope === id ? 'border-blue-500/70 bg-blue-500/10 text-content' : 'border-subtle text-content-secondary hover:text-content hover:bg-surface-raised'}`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${scope === id ? 'text-blue-500' : ''}`} />
                  <span className="flex-1">{t(`map:markers.scopeOption.${id}`)}</span>
                  <span className="font-mono tabular-nums text-content-tertiary">{counts[id]}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-content-secondary mb-2">{t('map:markers.exportFormat')}</div>
            <div className="space-y-1">
              {GUIDE_EXPORT_FORMATS.map((f) => (
                <label key={f} className={`flex items-center gap-3 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${format === f ? 'border-blue-500/70 bg-blue-500/10' : 'border-subtle hover:bg-surface-raised'}`}>
                  <input type="radio" name="guide-format" checked={format === f} onChange={() => setFormat(f)} className="accent-blue-600" />
                  <span className="w-16 text-xs font-semibold text-content">{t(`map:markers.format.${f}`)}</span>
                  <span className="text-[11px] text-content-secondary">{t(`map:markers.formatHint.${f}`)}</span>
                </label>
              ))}
            </div>
          </div>

          {dropped > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-content">
              {t('map:markers.csvDrops', { count: dropped })}
            </div>
          )}
          {result && (
            <div className={`text-[11px] break-all ${result.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>{result.text}</div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-subtle flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 px-4 py-2.5 bg-surface-raised text-content rounded-lg hover:brightness-110 transition">
            {result?.ok ? t('common:close') : t('common:cancel')}
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy || kept.length === 0}
            className="flex-1 px-4 py-2.5 rounded-lg font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors disabled:bg-blue-600/30 disabled:text-white/50 disabled:cursor-not-allowed"
          >
            {t('map:markers.exportCount', { count: kept.length })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
