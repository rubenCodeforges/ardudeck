import { useEffect } from 'react';
import { useCameraFeedbackStore, triggerSpacingAt, activeLeg } from '../stores/camera-feedback-store';
import { useTelemetryStore } from '../stores/telemetry-store';
import { useMissionStore } from '../stores/mission-store';
import { useVehicleMissionStore } from '../stores/vehicle-mission-store';

/** Feeds CAMERA_FEEDBACK into the store and, once a second, checks the flight for photos that never came. */
export function useCameraFeedbackFeed(): void {
  useEffect(() => {
    const store = useCameraFeedbackStore.getState;
    const unsub = window.electronAPI?.onCameraFeedback?.((f) => store().addFeedback(f));

    let wasArmed = useTelemetryStore.getState().flight.armed;
    let epoch = useVehicleMissionStore.getState().epoch;
    const timer = setInterval(() => {
      const tel = useTelemetryStore.getState();
      const armed = tel.flight.armed;
      // A new flight, or another vehicle, starts with a clean map.
      const nowEpoch = useVehicleMissionStore.getState().epoch;
      if ((armed && !wasArmed) || nowEpoch !== epoch) store().clear();
      wasArmed = armed;
      epoch = nowEpoch;

      const items = useVehicleMissionStore.getState().primary?.items ?? [];
      const currentSeq = useMissionStore.getState().currentSeq;
      const gps = tel.gps;
      store().tick({
        armed,
        pos: gps.fixType >= 2 && (gps.lat !== 0 || gps.lon !== 0) ? { lat: gps.lat, lng: gps.lon } : null,
        groundspeed: tel.vfrHud.groundspeed,
        spacingM: triggerSpacingAt(items, currentSeq),
        wp: currentSeq !== null ? currentSeq + 1 : null,
        leg: activeLeg(items, currentSeq),
        now: Date.now(),
      });
    }, 1000);

    return () => {
      unsub?.();
      clearInterval(timer);
    };
  }, []);
}
