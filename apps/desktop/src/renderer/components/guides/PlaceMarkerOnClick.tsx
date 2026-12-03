import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import type maplibregl from 'maplibre-gl';

/** While active, the next click on the Leaflet map places a marker; Esc cancels. */
export function PlaceMarkerOnClick({ onPlace, onCancel }: { onPlace: (lat: number, lng: number) => void; onCancel: () => void }) {
  const map = useMap();
  const cb = useRef({ onPlace, onCancel });
  cb.current = { onPlace, onCancel };
  useEffect(() => {
    const el = map.getContainer();
    const prev = el.style.cursor;
    el.style.cursor = 'crosshair';
    const click = (e: L.LeafletMouseEvent) => cb.current.onPlace(e.latlng.lat, e.latlng.lng);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') cb.current.onCancel(); };
    map.once('click', click);
    window.addEventListener('keydown', key);
    return () => {
      el.style.cursor = prev;
      map.off('click', click);
      window.removeEventListener('keydown', key);
    };
  }, [map]);
  return null;
}

/** The same for the MapLibre (3D) map. */
export function usePlaceMarkerOnClick3D(map: maplibregl.Map | null, active: boolean, onPlace: (lat: number, lng: number) => void, onCancel: () => void): void {
  const cb = useRef({ onPlace, onCancel });
  cb.current = { onPlace, onCancel };
  useEffect(() => {
    if (!map || !active) return;
    const canvas = map.getCanvas();
    const prev = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';
    const click = (e: maplibregl.MapMouseEvent) => cb.current.onPlace(e.lngLat.lat, e.lngLat.lng);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') cb.current.onCancel(); };
    map.once('click', click);
    window.addEventListener('keydown', key);
    return () => {
      canvas.style.cursor = prev;
      map.off('click', click);
      window.removeEventListener('keydown', key);
    };
  }, [map, active]);
}
