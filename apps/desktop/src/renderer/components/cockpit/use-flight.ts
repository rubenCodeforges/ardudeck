import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { EkfStatusData } from '../../../shared/telemetry-types';
import { useConnectionStore } from '../../stores/connection-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useMessagesStore } from '../../stores/messages-store';
import { useMissionStore } from '../../stores/mission-store';
import { useCameraFeedbackStore } from '../../stores/camera-feedback-store';
import { useRoiTargetStore } from '../../stores/roi-target-store';
import { toLocalMetres } from '../camera/hud/live-flight';
import { readLiveFaceData } from '../camera/hud/live-flight-source';
import type { ElementId } from './face-sources';
import type { DialFlight } from './dials';
import { flightAt, type Flight } from './flight';

/** What the pictures show: the connected aircraft, or the sample flight. */
export const usePreviewSource = create<{ wanted: 'aircraft' | 'sample' }>(() => ({ wanted: 'aircraft' }));
export function usePreviewIsLive(): boolean {
  const connected = useConnectionStore((s) => s.connectionState.isConnected); const wanted = usePreviewSource((s) => s.wanted);
  return connected && wanted === 'aircraft';
}
const isLive = () => useConnectionStore.getState().connectionState.isConnected && usePreviewSource.getState().wanted === 'aircraft';
/** The board reads these from messages the app does not keep, so the live picture here leaves them at rest. */
export const BOARD_ONLY: readonly ElementId[] = ['ball', 'gLoad', 'flapsGear', 'speedArcs'];

/** The board's own rule (telemetry.cpp): attitude known, started, and no variance near its limit. */
const EKF_ATTITUDE = 1; const EKF_UNINITIALIZED = 1024; const EKF_LIMIT = 0.8;
const ekfOk = (e: EkfStatusData | null | undefined) => !!e && !!(e.flags & EKF_ATTITUDE) && !(e.flags & EKF_UNINITIALIZED) && Math.max(e.velocity, e.posHoriz, e.posVert, e.compass) < EKF_LIMIT;
/** Degrees from the nose down to where the aircraft is going. Says nothing at walking pace. */
const pathBelowNose = (pitch: number, climb: number, speed: number) => (speed < 3 ? 0 : Math.max(-14, Math.min(14, pitch - (Math.atan2(climb, speed) * 180) / Math.PI)));
const HERE_M = 3;
/** Modes that fly to a point. In the others the autopilot may keep repeating its last target. */
const TO_A_POINT = new Set(['AUTO', 'GUIDED', 'RTL', 'SMART RTL', 'SMART_RTL', 'AUTO RTL', 'AUTO_RTL', 'QRTL', 'MISSION', 'RETURN']);
const direction = (east: number, north: number): number | null => (Math.hypot(east, north) < HERE_M ? null : ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360);
/** The waypoint as the autopilot reports it. Nothing reports the ROI, so it is the one set from here. */
function liveBearings({ flight, hasFix, hasHome }: ReturnType<typeof readLiveFaceData>): Flight['bearings'] {
  const t = useTelemetryStore.getState(); const nav = t.navController; const roi = useRoiTargetStore.getState().target; const lat = t.gps.lat || t.position.lat; const lon = t.gps.lon || t.position.lon;
  return { wp: nav && nav.wpDist > 0 && TO_A_POINT.has(flight.mode) ? (nav.targetBearing + 360) % 360 : null, roi: roi && hasFix ? direction(...toLocalMetres([lat, lon], roi.lat, roi.lon)) : null, home: hasFix && hasHome ? direction(-flight.x, -flight.y) : null };
}
/** As long as the board keeps a value that stopped coming (telemetry.cpp). */
const SENSOR_MS = 5000; const CAMERA_MS = 10000;
function liveDial(hasHome: boolean): DialFlight {
  const t = useTelemetryStore.getState(); const now = Date.now(); const nav = t.navController; const range = t.rangefinder; const steerPwm = t.servoOutput?.outputs[0] ?? 0; const said = useMessagesStore.getState().messages[0]; const photos = useCameraFeedbackStore.getState().photos; const last = photos[photos.length - 1]; const mission = useMissionStore.getState();
  const prox = Array.from({ length: 8 }, (_, i) => { const p = t.proximity[i]; return p && now - p.receivedAt < SENSOR_MS && p.distance > 0 && p.distance < p.max ? p.distance * 100 : null; });
  return {
    altMsl: t.position.alt, hasHome, fix: t.gps.fixType, fix2: t.gps2?.fixType ?? 0, sats2: t.gps2?.satellites ?? 0, hasGps2: !!t.gps2, windSpd: t.wind.speed, windDir: ((t.wind.direction % 360) + 360) % 360, hbMs: t.lastHeartbeat ? now - t.lastHeartbeat : null,
    ekf: t.ekf ? [t.ekf.velocity, t.ekf.posHoriz, t.ekf.posVert, t.ekf.compass, t.ekf.terrain] : null, missionCur: mission.currentSeq ?? 0, missionTotal: mission.missionItems?.length ?? 0,
    wpDist: nav ? nav.wpDist : null, wpBrg: nav ? nav.targetBearing : 0, xtrack: nav ? nav.xtrackError : null, range: range && now - range.receivedAt < SENSOR_MS ? { d: range.distance, min: range.min, max: range.max } : null, prox,
    steer: steerPwm >= 800 && steerPwm <= 2200 ? (steerPwm - 1500) / 5 : null, photos: photos.length, cameraOn: !!last && now - last.at < CAMERA_MS, message: said?.text ?? '', sev: said?.severity ?? 6,
    otherPacks: [1, 2].flatMap((i) => (t.batteries[i] ? [Math.max(0, t.batteries[i]!.remaining)] : [])),
  };
}
let armedAt = 0;
function liveFlight(): Flight {
  const data = readLiveFaceData(); const { flight } = data; const t = useTelemetryStore.getState(); const air = t.vfrHud.airspeed;
  if (!flight.armed) armedAt = 0; else armedAt ||= Date.now();
  return { ...flight, bearings: liveBearings(data), t: armedAt ? (Date.now() - armedAt) / 1000 : 0, spd: air > 0 ? air * 3.6 : flight.spd, g: 1, aoa: pathBelowNose(flight.pitch, flight.vs, t.vfrHud.groundspeed), mah: t.battery.mahDrawn ?? 0, ekf: ekfOk(t.ekf), dial: liveDial(data.hasHome && data.hasFix) };
}

const draws = new Set<(f: Flight) => void>(); let frame = 0; let start = 0; let fontsReady = false; let last = 0;
/** As fast as the boards themselves; more only costs battery. */
const FRAME_MS = 1000 / 31;
const loop = (now: number) => {
  start ||= now;
  if (now - last >= FRAME_MS) { last = now; const f = isLive() ? liveFlight() : flightAt(17 + (now - start) / 1000); draws.forEach((d) => d(f)); }
  frame = draws.size ? requestAnimationFrame(loop) : 0;
};

/** Runs `draw` with one flight for every picture, so the screens and the view agree. Still pictures show the sample. */
export function useFlightPicture(draw: (c: CanvasRenderingContext2D, f: Flight) => void, w: number, h: number, live = true): React.RefObject<HTMLCanvasElement> {
  const ref = useRef<HTMLCanvasElement>(null); const fn = useRef(draw); fn.current = draw;
  useEffect(() => {
    const paint = (f: Flight) => { const c = ref.current?.getContext('2d'); if (c) { c.setTransform(1, 0, 0, 1, 0, 0); fn.current(c, f); } };
    const still = !live || (!isLive() && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!still) draws.add(paint);
    const go = () => { fontsReady = true; paint(flightAt(17)); if (!still && !frame) frame = requestAnimationFrame(loop); };
    if (fontsReady) go(); else void Promise.all(['700 12px "B612 Mono"', '700 12px B612'].map((f) => document.fonts.load(f))).then(go);
    return () => { draws.delete(paint); };
  }, [w, h, live]);
  useEffect(() => { if (!live && fontsReady) { const c = ref.current?.getContext('2d'); if (c) { c.setTransform(1, 0, 0, 1, 0, 0); fn.current(c, flightAt(17)); } } });
  return ref;
}
