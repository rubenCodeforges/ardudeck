import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MapPin, Spline, Waypoints } from 'lucide-react';
import { useGuideStore } from '../../stores/guide-store';

const OPTIONS = [
  { id: 'markers', icon: MapPin, color: 'text-orange-500' },
  { id: 'set', icon: Waypoints, color: 'text-yellow-500' },
  { id: 'line', icon: Spline, color: 'text-teal-500' },
] as const;

/** Asked once per import when a file holds loose points that could be markers, one point set or pylons along a line. */
export function GuideImportChoice() {
  const { t } = useTranslation();
  const pending = useGuideStore((s) => s.pendingPointImport);
  const [choice, setChoice] = useState<(typeof OPTIONS)[number]['id']>('markers');
  if (!pending) return null;
  const finish = (as: Parameters<ReturnType<typeof useGuideStore.getState>['finishPointImport']>[0]) => {
    useGuideStore.getState().finishPointImport(as);
    setChoice('markers');
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[4000]">
      <div className="bg-surface-solid rounded-xl border border-subtle w-full max-w-md mx-4 overflow-hidden shadow-2xl" role="dialog" aria-label={t('map:markers.importChoiceTitle')}>
        <div className="px-5 py-4 border-b border-subtle">
          <h2 className="text-base font-semibold text-content">{t('map:markers.importChoiceTitle')}</h2>
          <p className="mt-1 text-xs text-content-secondary">{t('map:markers.importChoiceBody', { count: pending.points.length, file: pending.fileName })}</p>
        </div>
        <div className="px-5 py-4 space-y-1.5">
          {OPTIONS.map(({ id, icon: Icon, color }) => (
            <label key={id} className={`flex items-start gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors ${choice === id ? 'border-blue-500/70 bg-blue-500/10' : 'border-subtle hover:bg-surface-raised'}`}>
              <input type="radio" name="import-points" checked={choice === id} onChange={() => setChoice(id)} className="mt-0.5 accent-blue-600" />
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${color}`} />
              <span>
                <span className="block text-xs font-medium text-content">{t(`map:markers.importAs.${id}`, { count: pending.points.length })}</span>
                <span className="block text-[11px] text-content-secondary">{t(`map:markers.importAsHint.${id}`)}</span>
              </span>
            </label>
          ))}
          {pending.added > 0 && <div className="pt-1 text-[11px] text-content-tertiary">{t('map:markers.importAlsoAdded', { count: pending.added })}</div>}
        </div>
        <div className="px-5 py-4 border-t border-subtle flex gap-3">
          <button type="button" onClick={() => finish('cancel')} className="flex-1 px-4 py-2.5 bg-surface-raised text-content rounded-lg hover:brightness-110 transition">
            {t('map:markers.skipPoints')}
          </button>
          <button type="button" onClick={() => finish(choice)} className="flex-1 px-4 py-2.5 rounded-lg font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors">
            {t('map:markers.importPoints')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
