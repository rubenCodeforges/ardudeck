/**
 * Live data source for the green fighter HUD over the camera video. The HUD
 * itself (FighterHud) is pure; this maps the telemetry store into it, including
 * NED velocity so the flight-path marker reflects true track (with wind drift).
 */

import { memo, useRef } from 'react';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useMissionStore } from '../../../stores/mission-store';
import { useVehicleMissionView } from '../../../stores/vehicle-mission-store';
import { useTrafficStore } from '../../../stores/traffic-store';
import { useHudStore } from '../../../stores/hud-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { useActiveVehicleStore } from '../../../stores/active-vehicle-store';
import { useFleetTelemetryStore } from '../../../stores/fleet-telemetry-store';
import { mavFrameToAltFrame } from '../../../../shared/mission-types';
import { bearingDeg, haversineMeters } from '../../../utils/osd/live-telemetry';
import { wrap180 } from './hud-geometry';
import { useMapHomeStore } from '../../map/instruments/registry';
import { computeHomeReadout, resolveHudHome } from './home-readout';
import { resolveHudProfile } from './hud-config';
import { useLinkHistory } from './useLinkHistory';
import { FighterHud, type FighterHudValues, type HudContact, type HudWaypointTarget } from './FighterHud';
import type { FramePoseBus } from '../hud3d/frame-pose-bus';

const TRAFFIC_MAX_RANGE_M = 25_000;
const MAX_TRAFFIC_CONTACTS = 16;

interface LiveHudProps { vfovDeg?: number; hfovDeg?: number; framePoses?: FramePoseBus }

const LiveGreenHud = memo(function LiveGreenHud({ vfovDeg, hfovDeg, framePoses }: LiveHudProps) {
  const t = useTelemetryStore();
  const missionHome = useMissionStore((s) => s.homePosition);
  const currentSeq = useMissionStore((s) => s.currentSeq);
  const { items: missionItems } = useVehicleMissionView();
  const trafficContacts = useTrafficStore((s) => s.contacts);
  const mapHome = useMapHomeStore((s) => s.home);
  const config = useHudStore((s) => s.config);
  const mavType = useConnectionStore((s) => s.connectionState.mavType);
  const profile = resolveHudProfile(config.profile, mavType);
  const widgets = profile === 'ground' ? config.widgetsGround : config.widgets;
  const linkHistory = useLinkHistory(widgets.linkGraph);

  const lat = t.gps.lat || t.position.lat;
  const lon = t.gps.lon || t.position.lon;
  const heading = t.vfrHud.heading || t.attitude.yaw;
  const ownAltMsl = t.position.alt || t.gps.alt || 0;
  const ownRelAlt = t.position.relativeAlt || t.vfrHud.alt || 0;
  const resolvedHome = resolveHudHome(mapHome, missionHome);

  const homeReadout = computeHomeReadout(lat, lon, heading, resolvedHome);

  // Longitudinal speed trend + acceleration caret: smoothed derivative of
  // airspeed (when valid) or groundspeed over ~0.8s EMA window.
  const speedRef = useRef<{ speed: number; time: number; accel: number } | null>(null);
  const curSpeed = t.vfrHud.airspeed > 0.5 ? t.vfrHud.airspeed : t.vfrHud.groundspeed;
  const nowMs = Date.now();
  let accelMs2 = 0;
  if (speedRef.current) {
    const dt = (nowMs - speedRef.current.time) / 1000;
    if (dt >= 0.08 && dt <= 3.0) {
      const rawA = (curSpeed - speedRef.current.speed) / dt;
      const alpha = Math.min(1, dt / 0.8);
      const nextA = speedRef.current.accel + alpha * (Math.max(-12, Math.min(12, rawA)) - speedRef.current.accel);
      speedRef.current = { speed: curSpeed, time: nowMs, accel: nextA };
    } else if (dt > 3.0) {
      speedRef.current = { speed: curSpeed, time: nowMs, accel: 0 };
    }
    accelMs2 = Math.abs(speedRef.current.accel) < 0.08 ? 0 : speedRef.current.accel;
  } else {
    speedRef.current = { speed: curSpeed, time: nowMs, accel: 0 };
  }
  const speedTrendMs = accelMs2 * 6;

  // Next / active waypoint Target Designator (TD) box with distance + ETE
  let wpTarget: HudWaypointTarget | null = null;
  if (widgets.wpTargetBox && (lat || lon) && missionItems.length > 0) {
    const validWps = missionItems.filter(
      (it) => Number.isFinite(it.latitude) && Number.isFinite(it.longitude) && (it.latitude !== 0 || it.longitude !== 0),
    );
    const activeWp =
      (currentSeq != null ? validWps.find((it) => it.seq === currentSeq) : undefined) ?? validWps[0];
    if (activeWp) {
      const horizDist = haversineMeters(lat, lon, activeWp.latitude, activeWp.longitude);
      const homeAltMsl = ownAltMsl - ownRelAlt;
      const wpAltMsl = mavFrameToAltFrame(activeWp.frame) === 'asl' ? activeWp.altitude : homeAltMsl + activeWp.altitude;
      const dAlt = wpAltMsl - ownAltMsl;
      const slantDist = Math.hypot(horizDist, dAlt);
      const gsH = Math.max(t.vfrHud.groundspeed, Math.hypot(t.position.vx ?? 0, t.position.vy ?? 0));
      wpTarget = {
        label: `WP ${activeWp.seq + 1}`,
        bearingRel: wrap180(bearingDeg(lat, lon, activeWp.latitude, activeWp.longitude) - heading),
        elevation: (Math.atan2(dAlt, Math.max(horizDist, 1)) * 180) / Math.PI,
        distanceM: t.navController?.wpDist && t.navController.wpDist > 0 ? t.navController.wpDist : slantDist,
        eteSec: gsH > 0.8 ? horizDist / gsH : null,
        altDeltaM: dAlt,
      };
    }
  }

  // Swarm contacts + ADS-B/OGN/RemoteID traffic boxes
  const activeVehicleKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const knownVehicles = useActiveVehicleStore((s) => s.knownVehicles);
  const formations = useActiveVehicleStore((s) => s.formations);
  const byVehicle = useFleetTelemetryStore((s) => s.byVehicle);
  const contacts: HudContact[] = [];
  if (activeVehicleKey && (lat || lon)) {
    const ownAlt = t.position.relativeAlt;
    for (const info of Object.values(knownVehicles)) {
      if (info.key === activeVehicleKey) continue;
      const tel = byVehicle[info.key];
      const cLat = tel?.gps?.lat || tel?.position?.lat;
      const cLon = tel?.gps?.lon || tel?.position?.lon;
      if (!cLat || !cLon) continue;
      const distanceM = haversineMeters(lat, lon, cLat, cLon);
      const dAlt = (tel?.position?.relativeAlt ?? 0) - ownAlt;
      contacts.push({
        key: info.key,
        label: `SYS ${info.sysid}`,
        bearingRel: wrap180(bearingDeg(lat, lon, cLat, cLon) - heading),
        elevation: (Math.atan2(dAlt, Math.max(distanceM, 1)) * 180) / Math.PI,
        distanceM,
        altDeltaM: dAlt,
        kind: 'swarm',
        leader: info.key in formations,
      });
    }
  }

  if (widgets.traffic && (lat || lon) && trafficContacts.length > 0) {
    const nearTraffic = trafficContacts
      .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon))
      .map((c) => ({ c, distanceM: haversineMeters(lat, lon, c.lat, c.lon) }))
      .filter((x) => x.distanceM <= TRAFFIC_MAX_RANGE_M)
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, MAX_TRAFFIC_CONTACTS);

    for (const { c, distanceM } of nearTraffic) {
      const dAlt = c.altMeters != null ? c.altMeters - ownAltMsl : 0;
      const absAlt = Math.abs(dAlt);
      const threat: HudContact['threat'] =
        distanceM < 500 && absAlt < 100
          ? 'danger'
          : distanceM < 2000 && absAlt < 300
            ? 'warn'
            : 'normal';
      contacts.push({
        key: `trf:${c.id}`,
        label: (c.callsign?.trim() || c.registration || c.uasId || c.id).slice(0, 10).toUpperCase(),
        bearingRel: wrap180(bearingDeg(lat, lon, c.lat, c.lon) - heading),
        elevation: (Math.atan2(dAlt, Math.max(distanceM, 1)) * 180) / Math.PI,
        distanceM,
        altDeltaM: c.altMeters != null ? dAlt : undefined,
        verticalRateMps: c.verticalRateMps,
        kind: c.source,
        threat,
      });
    }
  }

  // Steering output: servo 1 is the ground-steering output on ArduPilot
  // Rover's conventional wiring. 0/undefined PWM means "no output yet".
  let steer: number | undefined;
  const steerPwm = t.servoOutput?.outputs[0];
  if (steerPwm && steerPwm >= 800 && steerPwm <= 2200) {
    steer = Math.max(-100, Math.min(100, ((steerPwm - 1500) / 500) * 100));
  }

  const v: FighterHudValues = {
    roll: t.attitude.roll,
    pitch: t.attitude.pitch,
    heading,
    airspeed: t.vfrHud.airspeed,
    groundspeed: t.vfrHud.groundspeed,
    altitude: t.position.relativeAlt || t.vfrHud.alt,
    vario: t.vfrHud.climb,
    throttle: t.vfrHud.throttle,
    vx: t.position.vx,
    vy: t.position.vy,
    vz: t.position.vz,
    batteryVoltage: t.battery.voltage,
    batteryPercent: t.battery.remaining,
    current: t.battery.current,
    mode: t.flight.mode,
    armed: t.flight.armed,
    distance: homeReadout?.distance ?? null,
    homeDirection: homeReadout?.direction ?? null,
    gpsSats: t.gps.satellites,
    hdop: t.gps.hdop,
    lat,
    lon,
    windSpeed: t.wind.speed,
    vtolState: t.vtolState,
    linkHistory,
    linkLabel: 'RC LINK',
    steer,
    wpDistance: t.navController?.wpDist,
    xtrackError: t.navController?.xtrackError,
    accelMs2,
    speedTrendMs,
    wpTarget,
    contacts,
  };

  // A transition is the least forgiving phase of a VTOL flight and the mode
  // name never mentions it, so the cell appears on its own for an airframe
  // that reports one. Other vehicles keep it off unless the user asks.
  const hudConfig = t.vtolState == null || widgets.vtolState
    ? config
    : profile === 'ground'
      ? { ...config, widgetsGround: { ...config.widgetsGround, vtolState: true } }
      : { ...config, widgets: { ...config.widgets, vtolState: true } };

  return <FighterHud v={v} config={hudConfig} profile={profile} vfovDeg={vfovDeg} hfovDeg={hfovDeg} framePoses={framePoses} />;
});

export const LiveFighterHud = memo(function LiveFighterHud(props: LiveHudProps) {
  return <LiveGreenHud {...props} />;
});
