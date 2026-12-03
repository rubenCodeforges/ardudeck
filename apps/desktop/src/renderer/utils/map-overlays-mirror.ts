import { useGuideStore, type MapGuide } from '../stores/guide-store';
import { useCameraFeedbackStore } from '../stores/camera-feedback-store';
import { useSettingsStore } from '../stores/settings-store';
import { sanitizeGuides } from '../../shared/guide-types';

type CameraState = ReturnType<typeof useCameraFeedbackStore.getState>;

/** What the primary window's map draws on top of the vehicle: markers, guides and camera photos. */
export interface MapOverlaysMirrorSnapshot {
  v: 1;
  guides: MapGuide[];
  showGuides: boolean;
  camera: Pick<CameraState, 'photos' | 'missed' | 'pendingMissed' | 'stopped'>;
}

const PUBLISH_MS = 500;

/** Primary window only: keeps Remote Deck showing the same markers, guides and photos. */
export function startMapOverlaysMirror(): () => void {
  const api = window.electronAPI as { publishMapOverlaysMirror?: (s: MapOverlaysMirrorSnapshot) => Promise<void> } | undefined;
  if (!api?.publishMapOverlaysMirror) return () => {};
  let timer: number | null = null;
  const publish = () => {
    timer = null;
    const cam = useCameraFeedbackStore.getState();
    void api.publishMapOverlaysMirror!({
      v: 1,
      guides: useGuideStore.getState().guides,
      showGuides: useSettingsStore.getState().telemShowGuides,
      camera: { photos: cam.photos, missed: cam.missed, pendingMissed: cam.pendingMissed, stopped: cam.stopped },
    }).catch(() => {});
  };
  const schedule = () => {
    if (timer === null) timer = window.setTimeout(publish, PUBLISH_MS);
  };
  publish();
  const offGuides = useGuideStore.subscribe((s, p) => { if (s.guides !== p.guides) schedule(); });
  const offCamera = useCameraFeedbackStore.subscribe((s, p) => {
    if (s.photos !== p.photos || s.missed !== p.missed || s.pendingMissed !== p.pendingMissed || s.stopped !== p.stopped) schedule();
  });
  const offSettings = useSettingsStore.subscribe((s) => s.telemShowGuides, schedule);
  return () => {
    offGuides();
    offCamera();
    offSettings();
    if (timer !== null) window.clearTimeout(timer);
  };
}

/** Remote Deck: show what the primary window shows. Nothing here is saved locally. */
export function applyMapOverlaysMirror(raw: unknown): void {
  const snap = raw as Partial<MapOverlaysMirrorSnapshot> | null;
  if (!snap || snap.v !== 1) return;
  const guides = sanitizeGuides(snap.guides);
  useGuideStore.setState({ guides });
  if (typeof snap.showGuides === 'boolean' && useSettingsStore.getState().telemShowGuides !== snap.showGuides) {
    useSettingsStore.setState({ telemShowGuides: snap.showGuides });
  }
  const cam = snap.camera;
  if (cam && Array.isArray(cam.photos) && Array.isArray(cam.missed) && Array.isArray(cam.pendingMissed)) {
    useCameraFeedbackStore.setState({ photos: cam.photos, missed: cam.missed, pendingMissed: cam.pendingMissed, stopped: cam.stopped ?? null });
  }
}

/** Pull the cached snapshot now and follow every push. */
export function followMapOverlaysMirror(): () => void {
  const api = window.electronAPI as {
    requestMapOverlaysMirror?: () => Promise<unknown>;
    onMapOverlaysMirror?: (cb: (s: unknown) => void) => () => void;
  } | undefined;
  void api?.requestMapOverlaysMirror?.().then(applyMapOverlaysMirror).catch(() => {});
  return api?.onMapOverlaysMirror?.(applyMapOverlaysMirror) ?? (() => {});
}
