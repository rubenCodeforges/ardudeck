import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, MapPinPlus } from 'lucide-react';
import { useGuideStore } from '../../stores/guide-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useCoordinateFormat } from '../../utils/coordinate-format';
import { vehicleFix } from './marker-actions';

/** Adds a marker at typed coordinates, read in the format chosen in Settings (MGRS or UTM when a cargo adds them), any other known format as a fallback. */
export function MarkerCoordsInput({ onAdded }: { onAdded?: (name: string) => void }) {
  const { t } = useTranslation();
  const { parse, format, current } = useCoordinateFormat();
  const [text, setText] = useState('');
  const parsed = useMemo(() => (text.trim() ? parse(text.trim()) : null), [text, parse]);
  const example = useMemo(() => {
    const fix = vehicleFix();
    return fix ? format(fix.lat, fix.lng) : format(47.3769, 8.5417);
  }, [format]);
  const formatName = current.labelKey ? t(current.labelKey) : current.label;

  const add = () => {
    if (!parsed) return;
    const g = useGuideStore.getState().addMarker({ lat: parsed.lat, lng: parsed.lon });
    if (!useSettingsStore.getState().telemShowGuides) useSettingsStore.getState().setTelemShowGuides(true);
    useGuideStore.getState().openMarker(g.id);
    setText('');
    onAdded?.(g.name);
  };

  return (
    <div className="space-y-1">
      <div className="text-[11px] text-content-secondary">{t('map:markers.byCoords', { format: formatName })}</div>
      <div className="flex gap-1.5">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); e.stopPropagation(); }}
          placeholder={example}
          spellCheck={false}
          className={`min-w-0 flex-1 h-8 px-2 rounded-md bg-surface-input border text-xs font-mono text-content placeholder:text-content-tertiary focus:outline-none ${text.trim() && !parsed ? 'border-red-500/60' : 'border-subtle focus:border-blue-500/60'}`}
          aria-label={t('map:markers.byCoords', { format: formatName })}
          data-testid="marker-coords-input"
        />
        <button
          type="button"
          onClick={add}
          disabled={!parsed}
          className="h-8 px-2.5 rounded-md bg-blue-600 text-white text-xs font-medium inline-flex items-center gap-1 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed"
          data-tip={t('map:markers.addAtCoords')}
        >
          <MapPinPlus className="w-3.5 h-3.5" />
          {t('map:markers.add')}
        </button>
      </div>
      {text.trim() && (
        <div className={`text-[10px] flex items-center gap-1 ${parsed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
          {parsed ? <><Check className="w-3 h-3" />{t('map:markers.coordsRead', { lat: parsed.lat.toFixed(6), lon: parsed.lon.toFixed(6) })}</> : t('map:markers.coordsUnread', { format: formatName })}
        </div>
      )}
    </div>
  );
}
