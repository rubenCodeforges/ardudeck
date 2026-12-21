import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Popup } from 'react-leaflet';
import { Info, MapPin } from 'lucide-react';
import { useCoordinateFormat } from '../../utils/coordinate-format';

/** Right-click menu on the telemetry map while "go to" is not available: drop a marker on the spot. */
export function DropMarkerMenu({ lat, lon, reason, onDrop, onClose }: { lat: number; lon: number; reason: string | null; onDrop: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { format } = useCoordinateFormat();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // A new position array or handler object on every telemetry render would close and reopen the popup.
  const position = useMemo<[number, number]>(() => [lat, lon], [lat, lon]);
  const handlers = useMemo(() => ({ remove: () => closeRef.current() }), []);
  return (
    <Popup position={position} className="guide-popup" closeButton={false} eventHandlers={handlers} minWidth={220}>
      <div className="space-y-2 text-xs w-[220px]" onClick={(e) => e.stopPropagation()}>
        <div className="font-mono text-[11px] text-content-secondary">{format(lat, lon)}</div>
        <button
          type="button"
          onClick={onDrop}
          className="w-full h-8 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium inline-flex items-center justify-center gap-1.5"
          autoFocus
        >
          <MapPin className="w-3.5 h-3.5" />
          {t('map:markers.dropHere')}
        </button>
        {reason && (
          <div className="flex items-start gap-1.5 text-[11px] text-content-tertiary">
            <Info className="w-3.5 h-3.5 shrink-0 mt-px" />
            <span>{reason}</span>
          </div>
        )}
      </div>
    </Popup>
  );
}
