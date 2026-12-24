import type { ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  DASHED_LINES,
  LINE_LENGTH_OPTIONS,
  MAP_LINE_COLORS,
  MAP_LINE_IDS,
  SMART_LINE_COLORS,
  isLineOn,
  lineLength,
  useMapLinesStore,
  type MapLineId,
  type MapLineLength,
  type MapLinesMode,
} from '../../stores/map-lines-store';
import { useSettingsStore } from '../../stores/settings-store';
import { TRAIL_MINUTES } from './flight-trail';

const SMART_LABEL_KEYS: Partial<Record<MapLineId, string>> = {
  gpsTrack: 'motion',
  heading: 'headingDrift',
  targetBearing: 'targetEta',
};

/** Mode, per-line switches and per-line length. Shared by Layers, the Lines chip and the vehicle menu. */
export function VehicleLinesSection(): ReactElement {
  const { t } = useTranslation();
  const visible = useMapLinesStore((s) => s.visible);
  const mode = useMapLinesStore((s) => s.mode);
  const lengths = useMapLinesStore((s) => s.lengths);
  const { toggle, setMode, setLength } = useMapLinesStore.getState();
  const colors = mode === 'smart' ? SMART_LINE_COLORS : MAP_LINE_COLORS;
  const trailMinutes = useSettingsStore((s) => s.telemTrailMinutes);
  const setTrailMinutes = useSettingsStore((s) => s.setTelemTrailMinutes);

  const label = (id: MapLineId) => {
    const smartKey = mode === 'smart' ? SMART_LABEL_KEYS[id] : undefined;
    return t(`panels:mapPanel.lines.${smartKey ?? id}`);
  };
  const lengthLabel = (l: MapLineLength) =>
    t(l === 'short' ? 'panels:mapPanel.lines.lengthShort' : l === 'speed' ? 'panels:mapPanel.lines.lengthSpeed' : 'panels:mapPanel.lines.lengthEdge');

  return (
    <div className="text-xs select-none" onContextMenu={(e) => e.preventDefault()}>
      <div className="px-2.5 pt-1.5 pb-1 text-[11px] uppercase tracking-wide text-content-tertiary">{t('panels:mapPanel.lines.section')}</div>
      <div className="mx-1.5 mb-1 flex rounded-md border border-subtle bg-surface p-0.5">
        {(['smart', 'classic'] as MapLinesMode[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`flex-1 rounded px-2 py-1 transition-colors ${mode === m ? 'bg-surface-raised text-content font-medium shadow-sm' : 'text-content-secondary hover:text-content'}`}
          >
            {t(m === 'smart' ? 'panels:mapPanel.lines.modeSmart' : 'panels:mapPanel.lines.modeClassic')}
          </button>
        ))}
      </div>
      {MAP_LINE_IDS.map((id) => {
        const on = isLineOn(visible, id);
        const options = LINE_LENGTH_OPTIONS[id];
        const current = lineLength(lengths, id);
        const dashed = DASHED_LINES[mode].includes(id);
        return (
          <div key={id} className="rounded px-2.5 py-1 hover:bg-surface-raised">
            <button type="button" onClick={() => toggle(id)} className="flex w-full min-w-0 items-center gap-2 text-left text-content">
              <input type="checkbox" readOnly checked={on} className="pointer-events-none shrink-0" tabIndex={-1} />
              <span
                className="w-4 shrink-0"
                style={{ borderTop: `2px ${dashed ? 'dashed' : 'solid'} ${colors[id]}`, filter: 'drop-shadow(0 0 1px rgba(127,127,127,0.9))' }}
              />
              <span className={`truncate ${on ? '' : 'text-content-tertiary'}`}>{label(id)}</span>
            </button>
            {options && (
              <div className={`ml-[2.75rem] mt-1 flex overflow-hidden rounded border border-subtle text-[10.5px] ${on ? '' : 'opacity-50'}`}>
                {options.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLength(id, l)}
                    className={`flex-1 whitespace-nowrap px-1.5 py-0.5 transition-colors ${current === l ? 'bg-surface-raised text-content font-medium' : 'text-content-tertiary hover:text-content'}`}
                  >
                    {lengthLabel(l)}
                  </button>
                ))}
              </div>
            )}
            {id === 'trail' && (
              <div className={`ml-[2.75rem] mt-1 flex overflow-hidden rounded border border-subtle text-[10.5px] ${on ? '' : 'opacity-50'}`}>
                {TRAIL_MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTrailMinutes(m)}
                    className={`flex-1 whitespace-nowrap px-1.5 py-0.5 transition-colors ${trailMinutes === m ? 'bg-surface-raised text-content font-medium' : 'text-content-tertiary hover:text-content'}`}
                  >
                    {m > 0 ? t('panels:mapPanel.lines.trailMinutes', { minutes: m }) : t('panels:mapPanel.lines.trailWhole')}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Opened by right-clicking the vehicle when no fleet menu claims it. */
export function VehicleLinesMenu(): ReactElement | null {
  const menuAt = useMapLinesStore((s) => s.menuAt);
  const closeMenu = useMapLinesStore((s) => s.closeMenu);
  if (!menuAt) return null;
  const width = 280;
  const left = Math.max(8, Math.min(menuAt.x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(menuAt.y, window.innerHeight - 300));
  return createPortal(
    <>
      <div className="fixed inset-0 z-[2000]" onClick={closeMenu} onContextMenu={(e) => { e.preventDefault(); closeMenu(); }} />
      <div className="fixed z-[2001] rounded-lg border border-subtle bg-surface-solid py-1 shadow-xl" style={{ left, top, width }}>
        <VehicleLinesSection />
      </div>
    </>,
    document.body,
  );
}
