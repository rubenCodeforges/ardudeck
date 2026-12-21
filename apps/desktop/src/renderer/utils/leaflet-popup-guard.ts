import L from 'leaflet';

/**
 * Leaflet 1.9 Popup._adjustPan stops the running pan animation before it reads this._map.
 * Stopping fires moveend synchronously, and a moveend handler can close this popup
 * (fast clicks between markers), leaving this._map null:
 * "Cannot read properties of null (reading 'layerPointToContainerPoint')".
 */
export function installLeafletPopupGuard(): void {
  const proto = L.Popup.prototype as unknown as { _adjustPan: () => void; _map: L.Map | null; __guarded?: boolean };
  if (proto.__guarded) return;
  const original = proto._adjustPan;
  proto._adjustPan = function (this: typeof proto) {
    const map = this._map as (L.Map & { _panAnim?: { stop: () => void } }) | null;
    if (!map) return;
    map._panAnim?.stop();
    if (!this._map) return;
    original.call(this);
  };
  proto.__guarded = true;
}
