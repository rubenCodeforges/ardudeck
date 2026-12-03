import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import maplibregl from 'maplibre-gl';
import { Crosshair } from 'lucide-react';
import { useGuideStore, isMarker, type MapGuide } from '../../stores/guide-store';
import { MarkerCard, CardAction } from './MarkerCard';
import { markerPinHtml } from '../mission/GuidesOverlay';

const SOURCE = 'ardudeck-guides';
const NO_GUIDES: MapGuide[] = [];
const LAYERS = ['ardudeck-guides-fill', 'ardudeck-guides-outline', 'ardudeck-guides-line', 'ardudeck-guides-points'] as const;

function featureCollection(guides: MapGuide[]): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const g of guides) {
    if (!g.visible) continue;
    const props = { color: g.color, name: g.name, outline: !g.role || g.role === 'area' || g.role === 'note' ? 1 : 0, nofly: g.role === 'nofly' ? 1 : 0 };
    if (g.kind === 'points') {
      if (isMarker(g)) continue;
      for (const p of g.polygon) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } });
    } else if (g.kind === 'line') {
      if (g.polygon.length >= 2) features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: g.polygon.map((p) => [p.lng, p.lat]) } });
    } else if (g.polygon.length >= 3) {
      const ring = (r: MapGuide['polygon']) => [...r.map((p) => [p.lng, p.lat]), [r[0]!.lng, r[0]!.lat]];
      features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring(g.polygon), ...g.holes.filter((h) => h.length >= 3).map(ring)] } });
    }
  }
  return { type: 'FeatureCollection', features };
}

function ensureLayers(map: maplibregl.Map, data: GeoJSON.FeatureCollection): void {
  const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (src) {
    src.setData(data);
    return;
  }
  map.addSource(SOURCE, { type: 'geojson', data });
  map.addLayer({ id: LAYERS[0], type: 'fill', source: SOURCE, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['==', ['get', 'nofly'], 1], 0.22, ['==', ['get', 'outline'], 1], 0.04, 0.14] } });
  map.addLayer({ id: LAYERS[1], type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['==', ['get', 'outline'], 1], 1.5, 2.5], 'line-dasharray': [3, 3] } });
  map.addLayer({ id: LAYERS[2], type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': 0.9 } });
  map.addLayer({ id: LAYERS[3], type: 'circle', source: SOURCE, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 4.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } });
}

function removeLayers(map: maplibregl.Map): void {
  try {
    for (const id of [...LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    /* the map is already gone */
  }
}

/** Guides and markers on the 3D telemetry map; a marker opens the same card as on the 2D map. */
export function Guides3DLayer({ map, visible }: { map: maplibregl.Map | null; visible: boolean }) {
  const { t } = useTranslation();
  const guides = useGuideStore((s) => s.guides);
  const showLabels = useGuideStore((s) => s.showLabels);
  const openSeq = useGuideStore((s) => s.openSeq);
  const openId = useGuideStore((s) => s.openMarkerId);
  const pins = useRef(new Map<string, { marker: maplibregl.Marker; key: string }>());
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const [card, setCard] = useState<{ id: string; el: HTMLElement } | null>(null);
  const lastOpenSeq = useRef(openSeq);
  const focusSeq = useGuideStore((s) => s.focusSeq);
  const lastFocusSeq = useRef(focusSeq);

  useEffect(() => {
    if (focusSeq === lastFocusSeq.current) return;
    lastFocusSeq.current = focusSeq;
    const b = useGuideStore.getState().focusBounds;
    if (!map || !b) return;
    map.fitBounds([[b[0][1], b[0][0]], [b[1][1], b[1][0]]], { padding: 80, maxZoom: 18, duration: 600 });
  }, [focusSeq, map]);

  const shown = useMemo(() => (visible ? guides : NO_GUIDES), [visible, guides]);

  useEffect(() => {
    if (!map) return;
    const data = featureCollection(shown);
    const apply = () => {
      if (!map.isStyleLoaded()) return;
      if (shown.length === 0) removeLayers(map);
      else ensureLayers(map, data);
    };
    apply();
    map.on('styledata', apply);
    return () => { map.off('styledata', apply); };
  }, [map, shown]);

  useEffect(() => () => { if (map) removeLayers(map); }, [map]);

  const openCard = (g: MapGuide) => {
    if (!map) return;
    popupRef.current?.remove();
    const el = document.createElement('div');
    const p = g.polygon[0]!;
    const popup = new maplibregl.Popup({ className: 'guide-popup', offset: 28, maxWidth: '320px', closeOnClick: true })
      .setLngLat([p.lng, p.lat])
      .setDOMContent(el)
      .addTo(map);
    popup.on('close', () => setCard((c) => (c?.el === el ? null : c)));
    popupRef.current = popup;
    setCard({ id: g.id, el });
  };

  useEffect(() => {
    if (!map) return;
    const markers = visible ? guides.filter((g) => g.visible && isMarker(g)) : [];
    const keep = new Set(markers.map((g) => g.id));
    for (const [id, pin] of pins.current) {
      if (!keep.has(id)) {
        pin.marker.remove();
        pins.current.delete(id);
      }
    }
    for (const g of markers) {
      const p = g.polygon[0]!;
      const key = `${g.color}|${showLabels ? g.name : ''}|${g.unsaved ? 1 : 0}|${g.icon ?? ''}`;
      const existing = pins.current.get(g.id);
      if (existing && existing.key === key) {
        existing.marker.setLngLat([p.lng, p.lat]);
        continue;
      }
      existing?.marker.remove();
      const el = document.createElement('div');
      el.style.cursor = 'pointer';
      el.innerHTML = markerPinHtml(g.color, showLabels ? g.name : null, !!g.unsaved, g.icon);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const latest = useGuideStore.getState().guides.find((x) => x.id === g.id);
        if (latest) openCard(latest);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, 1] }).setLngLat([p.lng, p.lat]).addTo(map);
      pins.current.set(g.id, { marker, key });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, guides, visible, showLabels]);

  useEffect(() => () => {
    for (const pin of pins.current.values()) pin.marker.remove();
    pins.current.clear();
    popupRef.current?.remove();
  }, []);

  useEffect(() => {
    if (openSeq === lastOpenSeq.current) return;
    lastOpenSeq.current = openSeq;
    const g = openId ? useGuideStore.getState().guides.find((x) => x.id === openId) : undefined;
    if (g && isMarker(g) && map) {
      const p = g.polygon[0]!;
      const open = () => openCard(g);
      map.once('moveend', open);
      map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 17), duration: 800 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSeq, openId, map]);

  const cardGuide = card ? guides.find((g) => g.id === card.id) : undefined;
  useEffect(() => {
    if (card && !cardGuide) popupRef.current?.remove();
  }, [card, cardGuide]);

  if (!card || !cardGuide || !map) return null;
  const p = cardGuide.polygon[0]!;
  return createPortal(
    <MarkerCard
      guide={cardGuide}
      actions={
        <CardAction onClick={() => map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 18), duration: 600 })} icon={<Crosshair className="w-3.5 h-3.5" />}>
          {t('map:markers.zoom')}
        </CardAction>
      }
    />,
    card.el,
  );
}
