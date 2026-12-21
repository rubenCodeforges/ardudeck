import { useTranslation } from 'react-i18next';
import { Check, ExternalLink } from 'lucide-react';
import { useCameraStore } from '../../../stores/camera-store';
import { useMapKeysStore } from '../../../stores/map-keys-store';
import { useNavigationStore } from '../../../stores/navigation-store';
import { mapLayerName } from '../../../../shared/map-layers';
import { SVT_IMAGERY_LAYERS, validImagery } from './svt-satellite';
import { SVT_BUILDING_SOURCES, validBuildings } from './svt-building-sources';
import {
  SVT_3D_TILES_MODES,
  isValidCustomTilesUrl,
  valid3dTilesMode,
  type Svt3dTilesMode,
} from './svt-3d-tiles-sources';

/** Which of the map's satellite layers textures the synthetic-vision terrain. */
export function SvtImageryPicker({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const imagery = useCameraStore((s) => validImagery(s.svtImagery));
  const setImagery = useCameraStore((s) => s.setSvtImagery);
  return (
    <div className={disabled ? 'pointer-events-none opacity-50' : ''}>
      <div className="px-1.5 pb-0.5 pt-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:panel.imagerySource')}</div>
      {SVT_IMAGERY_LAYERS.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => setImagery(key)}
          className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-surface-raised ${imagery === key ? 'text-content' : 'text-content-secondary'}`}
        >
          <Check className={`h-3 w-3 shrink-0 ${imagery === key ? 'text-blue-400' : 'invisible'}`} />
          {mapLayerName(key)}
        </button>
      ))}
    </div>
  );
}

/** World-scale OGC 3D Tiles source for Synthetic Vision (off by default). */
export function Svt3dTilesPicker({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { t } = useTranslation();
  const mode = useCameraStore((s) => valid3dTilesMode(s.svt3dTilesMode));
  const setMode = useCameraStore((s) => s.setSvt3dTilesMode);
  const customUrl = useCameraStore((s) => s.svtCustomTilesUrl);
  const hasGoogleKey = useMapKeysStore((s) => s.google3dTiles);
  const hasCustomUrl = isValidCustomTilesUrl(customUrl);

  const openMapSettings = () => {
    onOpenSettings?.();
    useNavigationStore.getState().setView('settings', 'maps:svt-3d-tiles');
  };

  const isConfigured = (m: Svt3dTilesMode): boolean =>
    m === 'off' || (m === 'google' ? hasGoogleKey : hasCustomUrl);

  return (
    <div className="mb-1 border-b border-subtle pb-1">
      <div className="px-1.5 pb-0.5 pt-1 text-[10px] uppercase tracking-wide text-content-tertiary">
        {t('camera:panel.tiles3dSource')}
      </div>
      {SVT_3D_TILES_MODES.map((key) => {
        const ready = isConfigured(key);
        const active = mode === key;
        const tipKey = key === 'google'
          ? (ready ? 'camera:panel.tiles3d.googleTip' : 'camera:panel.tiles3d.googleNeedsKey')
          : key === 'custom'
            ? (ready ? 'camera:panel.tiles3d.customTip' : 'camera:panel.tiles3d.customNeedsUrl')
            : undefined;
        return (
          <button
            key={key}
            type="button"
            onClick={() => (ready ? setMode(key) : openMapSettings())}
            data-tip={tipKey ? t(tipKey) : undefined}
            className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-surface-raised ${
              active ? 'text-content' : ready ? 'text-content-secondary' : 'text-content-tertiary'
            }`}
          >
            <Check className={`h-3 w-3 shrink-0 ${active ? 'text-blue-400' : 'invisible'}`} />
            <span className="flex-1 truncate">{t(`camera:panel.tiles3d.${key}`)}</span>
            {!ready && (
              <span className="inline-flex items-center gap-0.5 text-[9px] text-sky-400 shrink-0">
                {t('camera:panel.tiles3d.configure')}
                <ExternalLink className="h-2.5 w-2.5" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Where the synthetic-vision buildings come from; independent of the imagery toggle. */
export function SvtBuildingsPicker({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const buildings = useCameraStore((s) => validBuildings(s.svtBuildings));
  const setBuildings = useCameraStore((s) => s.setSvtBuildings);
  const roofImagery = useCameraStore((s) => s.svtRoofImagery);
  const setRoofImagery = useCameraStore((s) => s.setSvtRoofImagery);
  const satellite = useCameraStore((s) => s.svtSatellite);
  const facades = useCameraStore((s) => s.svtFacades);
  const setFacades = useCameraStore((s) => s.setSvtFacades);
  const off = buildings === 'off';
  return (
    <div className={disabled ? 'pointer-events-none opacity-50' : ''}>
      <div className="px-1.5 pb-0.5 pt-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:panel.buildingsSource')}</div>
      {SVT_BUILDING_SOURCES.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => setBuildings(key)}
          data-tip={key === 'off' ? undefined : t(`camera:panel.buildings.${key}Tip`)}
          className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-surface-raised ${buildings === key ? 'text-content' : 'text-content-secondary'}`}
        >
          <Check className={`h-3 w-3 shrink-0 ${buildings === key ? 'text-blue-400' : 'invisible'}`} />
          {t(`camera:panel.buildings.${key}`)}
        </button>
      ))}
      <div className={off ? 'pointer-events-none opacity-50' : ''}>
        <label
          className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-surface-raised ${satellite ? 'text-content' : 'text-content-tertiary'}`}
          data-tip={satellite ? undefined : t('camera:panel.roofImageryNeedsSatellite')}
        >
          <input type="checkbox" checked={roofImagery} onChange={(e) => setRoofImagery(e.target.checked)} className="accent-blue-500" />
          {t('camera:panel.roofImagery')}
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-content hover:bg-surface-raised">
          <input type="checkbox" checked={facades} onChange={(e) => setFacades(e.target.checked)} className="accent-blue-500" />
          {t('camera:panel.facades')}
        </label>
      </div>
    </div>
  );
}
