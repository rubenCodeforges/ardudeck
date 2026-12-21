import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef } from 'react';
import { CircleMarker, Marker, Polygon, Polyline, Popup, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import { EyeOff, Grid3x3, Home, Navigation, ZoomIn } from 'lucide-react';
import { useGuideStore, isMarker, type MapGuide, type MarkerIcon } from '../../stores/guide-store';
import { markerIconSvg } from '../guides/marker-icons';
import { useMissionStore } from '../../stores/mission-store';
import { MarkerCard, CardAction, ActiveGuideSwitch, ApproachSettings, CenterlineSwitch, ShowInVisionSwitch } from '../guides/MarkerCard';
import { isRemoteDeck } from '../guides/marker-actions';

export type GuidesOverlayMode = 'mission' | 'telemetry';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// A small dark chip just above its anchor, so a name never covers the middle of a shape or the flight lines.
function chipIcon(name: string, color: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [0, 0],
    html: `<div style="transform:translate(-50%,calc(-100% - 6px));display:inline-flex;align-items:center;gap:5px;white-space:nowrap;padding:2px 7px 2px 6px;border-radius:6px;background:rgba(15,23,42,.82);color:#f8fafc;font:600 11px/16px system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.35);pointer-events:none"><span style="width:7px;height:7px;border-radius:9999px;background:${color}"></span>${escapeHtml(name)}</div>`,
  });
}

/** A pin whose tip sits on the spot, with its icon in the head and the name beside it when labels are on. */
// The glyph sits above the pin body: `.leaflet-map-pane svg { z-index: 200 }` would otherwise bury it.
export function markerPinHtml(color: string, name: string | null, unsaved: boolean, icon?: MarkerIcon): string {
  const label = name
    ? `<div style="position:absolute;left:30px;top:5px;white-space:nowrap;padding:1px 6px;border-radius:5px;background:rgba(15,23,42,.82);color:#f8fafc;font:600 11px/16px system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.35);pointer-events:none">${escapeHtml(name)}</div>`
    : '';
  const dot = unsaved ? '<circle cx="24" cy="5" r="3.4" fill="#f59e0b" stroke="#fff" stroke-width="1.2"/>' : '';
  const head = icon && icon !== 'pin'
    ? `<div style="position:absolute;left:7px;top:6px;width:14px;height:14px;line-height:0;z-index:201">${markerIconSvg(icon, 14)}</div>`
    : '';
  const centre = icon && icon !== 'pin' ? '' : '<circle cx="14" cy="13" r="4.2" fill="#fff"/>';
  return `<div style="position:relative;width:28px;height:36px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))"><svg width="28" height="36" viewBox="0 0 28 36" style="position:absolute;left:0;top:0"><path d="M14 35C13.2 35 2 21.8 2 13.6 2 6.6 7.4 1.5 14 1.5S26 6.6 26 13.6C26 21.8 14.8 35 14 35z" fill="${color}" stroke="#fff" stroke-width="1.8"/>${centre}${dot}</svg>${head}${label}</div>`;
}

function markerIcon(color: string, name: string | null, unsaved: boolean, icon?: MarkerIcon): L.DivIcon {
  return L.divIcon({ className: '', html: markerPinHtml(color, name, unsaved, icon), iconSize: [28, 36], iconAnchor: [14, 35], popupAnchor: [0, -32] });
}

function labelAnchor(g: MapGuide): [number, number] | null {
  if (g.polygon.length === 0) return null;
  if (g.kind === 'line') {
    const m = g.polygon[Math.floor(g.polygon.length / 2)]!;
    return [m.lat, m.lng];
  }
  const top = g.polygon.reduce((best, p) => (p.lat > best.lat ? p : best), g.polygon[0]!);
  return [top.lat, top.lng];
}

function GuideLabel({ guide }: { guide: MapGuide }) {
  const anchor = labelAnchor(guide);
  const icon = useMemo(() => chipIcon(guide.name, guide.color), [guide.name, guide.color]);
  if (!anchor) return null;
  return <Marker position={anchor} icon={icon} interactive={false} keyboard={false} />;
}

/** Plain areas and notes are reference outlines; the rest are filled so they read as what they are. */
function polygonStyle(g: MapGuide): L.PathOptions {
  const outlineOnly = !g.role || g.role === 'area' || g.role === 'note';
  return {
    color: g.color,
    weight: outlineOnly ? 1.5 : 2.5,
    dashArray: outlineOnly ? '5, 6' : undefined,
    opacity: 0.95,
    fillColor: g.color,
    fillOpacity: outlineOnly ? 0.03 : g.role === 'nofly' ? 0.22 : 0.14,
  };
}

// Numbered survey-point marker in the guide's colour, white halo for legibility on any basemap.
function pointIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    className: 'guide-point-marker',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:${color};border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.5);color:#fff;font-size:9px;font-weight:700;font-family:ui-monospace,monospace;">${escapeHtml(label)}</div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

// Pans/zooms to a guide when the store's focus trigger bumps (same trigger-counter pattern as the mission FitToBounds handler).
function GuideFocusHandler() {
  const map = useMap();
  const focusSeq = useGuideStore((s) => s.focusSeq);
  const focusBounds = useGuideStore((s) => s.focusBounds);
  const lastSeqRef = useRef(focusSeq);

  useEffect(() => {
    if (focusSeq === lastSeqRef.current || !focusBounds) return;
    lastSeqRef.current = focusSeq;
    map.fitBounds(focusBounds, { padding: [60, 60], maxZoom: 18 });
  }, [focusSeq, focusBounds, map]);

  return null;
}

interface CardProps {
  mode: GuidesOverlayMode;
  onFlyTo?: (lat: number, lng: number) => void;
}

function MarkerActions({ guide, pointIndex, mode, onFlyTo }: CardProps & { guide: MapGuide; pointIndex: number }) {
  const { t } = useTranslation();
  const map = useMap();
  const p = guide.polygon[pointIndex] ?? guide.polygon[0]!;
  return (
    <>
      {mode === 'telemetry' && onFlyTo && !isRemoteDeck() && (
        <CardAction primary onClick={() => { map.closePopup(); onFlyTo(p.lat, p.lng); }} icon={<Navigation className="w-3.5 h-3.5" />}>
          {t('map:markers.flyHere')}
        </CardAction>
      )}
      {mode === 'mission' && (
        <CardAction onClick={() => { useMissionStore.getState().setHomePosition(p.lat, p.lng); map.closePopup(); }} icon={<Home className="w-3.5 h-3.5" />}>
          {t('mission:guidesOverlay.setHomeHere')}
        </CardAction>
      )}
      <CardAction iconOnly onClick={() => map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 18), { duration: 0.8 })} icon={<ZoomIn className="w-3.5 h-3.5" />}>
        {t('map:markers.zoom')}
      </CardAction>
    </>
  );
}

const finitePoint = (p: { lat: number; lng: number } | undefined): boolean => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

function MarkerPin({ guide, showLabel, mode, onFlyTo }: CardProps & { guide: MapGuide; showLabel: boolean }) {
  const map = useMap();
  const ref = useRef<L.Marker | null>(null);
  const openSeq = useGuideStore((s) => s.openSeq);
  const openId = useGuideStore((s) => s.openMarkerId);
  const lastSeq = useRef(openSeq);
  const icon = useMemo(() => markerIcon(guide.color, showLabel ? guide.name : null, !!guide.unsaved, guide.icon), [guide.color, guide.name, showLabel, guide.unsaved, guide.icon]);
  const p = guide.polygon[0]!;

  useEffect(() => {
    if (openSeq === lastSeq.current) return;
    lastSeq.current = openSeq;
    if (openId !== guide.id) return;
    // Fly first and open the card when the map has arrived: the card's own pan would cancel the flight.
    const target = L.latLng(guide.polygon[0]!.lat, guide.polygon[0]!.lng);
    const zoom = Math.max(map.getZoom(), 17);
    const open = () => ref.current?.openPopup();
    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0 || !Number.isFinite(map.getZoom())) return;
    if (map.getCenter().distanceTo(target) < 5 && map.getZoom() >= zoom) {
      open();
      return;
    }
    map.once('moveend', open);
    map.flyTo(target, zoom, { duration: 0.8 });
    return () => { map.off('moveend', open); };
  }, [openSeq, openId, guide.id, map]);

  return (
    <Marker ref={ref} position={[p.lat, p.lng]} icon={icon} zIndexOffset={600}>
      <Popup className="guide-popup" minWidth={260} maxWidth={300} autoPanPadding={[40, 40]}>
        <MarkerCard guide={guide} actions={<MarkerActions guide={guide} pointIndex={0} mode={mode} onFlyTo={onFlyTo} />} />
      </Popup>
    </Marker>
  );
}

export function GuidesOverlay({ mode = 'mission', onFlyTo }: { mode?: GuidesOverlayMode; onFlyTo?: (lat: number, lng: number) => void }) {
  const { t } = useTranslation();
  const guides = useGuideStore((s) => s.guides);
  const showLabels = useGuideStore((s) => s.showLabels);
  const toggleGuide = useGuideStore((s) => s.toggleGuide);
  const startSurveyFromGuide = useGuideStore((s) => s.startSurveyFromGuide);

  const visible = guides.filter((g) => g.visible && g.kind !== 'points' && g.kind !== 'line' && g.polygon.length >= 3);
  const markers = guides.filter((g) => g.visible && isMarker(g) && finitePoint(g.polygon[0]));
  const pointSets = guides.filter((g) => g.visible && g.kind === 'points' && g.polygon.length > 1);
  const lines = guides.filter((g) => g.visible && g.kind === 'line' && g.polygon.length >= 2);
  const planning = mode === 'mission';

  const shapePopup = (g: MapGuide, kindLabel: string | null) => (
    <Popup className="guide-popup" minWidth={200}>
      <div className="space-y-2 min-w-[11rem] text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: g.color }} />
          <span className="font-semibold text-content truncate">{g.name}</span>
        </div>
        {kindLabel && <div className="text-[11px] text-content-tertiary">{kindLabel}</div>}
        {g.notes && <div className="text-[11px] text-content-secondary whitespace-pre-wrap">{g.notes}</div>}
        <div className="flex flex-wrap gap-1.5">
          {planning && (
            <CardAction primary onClick={() => startSurveyFromGuide(g.id)} icon={<Grid3x3 className="w-3.5 h-3.5" />}>
              {g.kind === 'line' ? t('mission:guidesOverlay.corridorSurvey') : t('mission:guidesOverlay.planSurveyHere')}
            </CardAction>
          )}
          {!isRemoteDeck() && <CardAction onClick={() => toggleGuide(g.id)} icon={<EyeOff className="w-3.5 h-3.5" />}>
            {g.kind === 'line' ? t('mission:guidesOverlay.hideLine') : t('mission:guidesOverlay.hideGuide')}
          </CardAction>}
        </div>
        {!isRemoteDeck() && <ShowInVisionSwitch guide={g} />}
        {!isRemoteDeck() && g.kind === 'line' && g.role === 'takeoff' && <CenterlineSwitch guide={g} />}
        {!isRemoteDeck() && g.kind === 'line' && g.role === 'takeoff' && <ApproachSettings guide={g} />}
        {!isRemoteDeck() && g.kind !== 'points' && !(g.kind === 'line' && g.role === 'takeoff') && <ActiveGuideSwitch guide={g} />}
      </div>
    </Popup>
  );

  return (
    <>
      <GuideFocusHandler />
      {pointSets.map((g) =>
        g.polygon.map((p, i) => {
          if (!finitePoint(p)) return null;
          const label = g.pointLabels?.[i] ?? t('mission:guidesOverlay.pointN', { n: i + 1 });
          const card = (
            <Popup className="guide-popup" minWidth={260} maxWidth={300}>
              <MarkerCard guide={g} pointIndex={i} actions={<MarkerActions guide={g} pointIndex={i} mode={mode} onFlyTo={onFlyTo} />} />
            </Popup>
          );
          // Many points (soil samples, a grid of checkpoints) read better as small dots with a hover label.
          if (g.role === 'poi' || g.role === 'takeoff' || g.polygon.length > 30) {
            return (
              <CircleMarker
                key={`${g.id}-${i}`}
                center={[p.lat, p.lng]}
                radius={g.role === 'takeoff' ? 6 : 3.5}
                pathOptions={{ color: '#0f172a', weight: 1, opacity: 0.9, fillColor: g.color, fillOpacity: 1 }}
              >
                <Tooltip direction="top">{`${g.name}: ${label}`}</Tooltip>
                {card}
              </CircleMarker>
            );
          }
          // Long labels don't fit the 20px badge - number there, label in the card.
          const lbl = g.pointLabels?.[i];
          const badge = lbl && lbl.length <= 3 ? lbl : String(i + 1);
          return (
            <Marker key={`${g.id}-${i}`} position={[p.lat, p.lng]} icon={pointIcon(g.color, badge)}>
              {card}
            </Marker>
          );
        }),
      )}
      {lines.map((g) => (
        <Polyline
          key={g.id}
          positions={g.polygon.map((p) => [p.lat, p.lng] as [number, number])}
          pathOptions={{ color: g.color, weight: 3, dashArray: g.role && g.role !== 'area' ? undefined : '10, 6', opacity: 0.9 }}
        >
          {shapePopup(g, t('mission:guidesOverlay.referenceLine', { count: g.polygon.length }))}
        </Polyline>
      ))}
      {visible.map((g) => {
        const positions = [
          g.polygon.map((p) => [p.lat, p.lng] as [number, number]),
          ...g.holes.filter((h) => h.length >= 3).map((h) => h.map((p) => [p.lat, p.lng] as [number, number])),
        ];
        return (
          <Polygon key={g.id} positions={positions} pathOptions={polygonStyle(g)}>
            {shapePopup(g, null)}
          </Polygon>
        );
      })}
      {showLabels && [...visible, ...lines].map((g) => <GuideLabel key={`label-${g.id}`} guide={g} />)}
      {markers.map((g) => <MarkerPin key={g.id} guide={g} showLabel={showLabels} mode={mode} onFlyTo={onFlyTo} />)}
    </>
  );
}
