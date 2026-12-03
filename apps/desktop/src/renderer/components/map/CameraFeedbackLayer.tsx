import { memo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { useCameraFeedbackStore, type CameraPhoto, type CameraPhotoKind, type MissedPhoto } from '../../stores/camera-feedback-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useMapInstrumentsStore, resolveInstrumentVisible } from '../../stores/map-instruments-store';
import { useSurveyProgressEntries } from '../survey/use-survey-progress';
import { formatAltitudeFromMeters, formatDistanceFromMeters } from '../../../shared/user-units.js';

type Kind = CameraPhotoKind | 'missed';

const STYLE: Record<Kind, { fill: string; glyph: string; border: string }> = {
  confirmed: { fill: '#22c55e', glyph: '#052e16', border: '2px solid rgba(17,24,39,.9)' },
  triggered: { fill: '#f59e0b', glyph: '#451a03', border: '2px solid rgba(17,24,39,.9)' },
  bad: { fill: '#ef4444', glyph: '#450a0a', border: '2px solid rgba(17,24,39,.9)' },
  missed: { fill: 'transparent', glyph: '#f87171', border: '2px dashed #f87171' },
};


const ICONS = new Map<Kind, L.DivIcon>();
function iconFor(kind: Kind): L.DivIcon {
  let icon = ICONS.get(kind);
  if (!icon) {
    const s = STYLE[kind];
    icon = L.divIcon({
      className: '',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
      html: `<div style="width:20px;height:20px;box-sizing:border-box;border-radius:50%;display:flex;align-items:center;justify-content:center;background:${s.fill};border:${s.border};box-shadow:0 1px 3px rgba(0,0,0,.6)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${s.glyph}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></div>`,
    });
    ICONS.set(kind, icon);
  }
  return icon;
}

function clock(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const PhotoMarker = memo(function PhotoMarker({ photo }: { photo: CameraPhoto }) {
  const { t } = useTranslation();
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  return (
    <Marker position={[photo.lat, photo.lng]} icon={iconFor(photo.kind)}>
      <Popup>
        <div className="space-y-1 text-xs min-w-[180px]">
          <div className="font-semibold">{t(`panels:cameraFeedback.title_${photo.kind}`)}</div>
          <div className="text-content-secondary">{t(`panels:cameraFeedback.tip_${photo.kind}`)}</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono">
            <span className="font-sans text-content-secondary">{t('panels:cameraFeedback.image')}</span><span>#{photo.imgIdx}</span>
            <span className="font-sans text-content-secondary">{t('panels:cameraFeedback.time')}</span><span>{clock(photo.at)}</span>
            <span className="font-sans text-content-secondary">{t('panels:cameraFeedback.altitude')}</span><span>{formatAltitudeFromMeters(photo.altRel, altitudeUnit)}</span>
            <span className="font-sans text-content-secondary">{t('panels:cameraFeedback.attitude')}</span><span>{photo.roll.toFixed(1)}° / {photo.pitch.toFixed(1)}°</span>
          </div>
        </div>
      </Popup>
    </Marker>
  );
});

const MissedMarker = memo(function MissedMarker({ missed }: { missed: MissedPhoto }) {
  const { t } = useTranslation();
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  return (
    <Marker position={[missed.lat, missed.lng]} icon={iconFor('missed')}>
      <Popup>
        <div className="space-y-1 text-xs min-w-[180px]">
          <div className="font-semibold">{t('panels:cameraFeedback.title_missed')}</div>
          <div className="text-content-secondary">{t('panels:cameraFeedback.tip_missed')}</div>
          <div className="text-content-secondary">{t('panels:cameraFeedback.spacing', { spacing: formatDistanceFromMeters(missed.spacingM, distanceUnit) })}</div>
          <div className="font-mono">{clock(missed.at)}</div>
        </div>
      </Popup>
    </Marker>
  );
});

/** Camera icons on the telemetry map. Nothing at all until the autopilot reports a first photo. */
export function CameraFeedbackLayer() {
  const photos = useCameraFeedbackStore((s) => s.photos);
  const missed = useCameraFeedbackStore((s) => s.missed);
  const pending = useCameraFeedbackStore((s) => s.pendingMissed);
  const hidden = useCameraFeedbackStore((s) => s.hidden);
  if (photos.length === 0 && missed.length === 0 && pending.length === 0) return null;
  return (
    <>
      {photos.filter((p) => !hidden[p.kind]).map((p) => <PhotoMarker key={p.id} photo={p} />)}
      {!hidden.missed && [...missed, ...pending].map((m) => <MissedMarker key={m.id} missed={m} />)}
    </>
  );
}

/** Brings the Survey instrument up once per flight, when a survey is being flown or the first photo arrives. */
export function SurveyInstrumentAutoShow(): null {
  const surveying = useSurveyProgressEntries().length > 0;
  const hasPhotos = useCameraFeedbackStore((s) => s.photos.length > 0 || s.missed.length > 0 || s.pendingMissed.length > 0);
  const autoShown = useCameraFeedbackStore((s) => s.autoShown);
  useEffect(() => {
    if (autoShown || (!surveying && !hasPhotos)) return;
    const instruments = useMapInstrumentsStore.getState();
    if (!resolveInstrumentVisible(instruments.visible, 'survey')) instruments.toggle('survey');
    useCameraFeedbackStore.getState().markAutoShown();
  }, [autoShown, surveying, hasPhotos]);
  return null;
}
