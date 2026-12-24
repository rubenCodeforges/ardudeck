import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useMissionStore } from '../../../stores/mission-store';
import { useVehicleMissionStore, currentPrimary } from '../../../stores/vehicle-mission-store';
import { useTrafficStore } from '../../../stores/traffic-store';
import { useFenceStore } from '../../../stores/fence-store';
import { useActiveVehicleStore } from '../../../stores/active-vehicle-store';
import { useMapHomeStore } from '../../map/instruments/registry';
import { resolveHudHome } from './home-readout';
import { appendTrail, buildFlight, fenceRings, type LatLon, type LiveFlight } from './live-flight';

export interface LiveFaceData extends LiveFlight {
  fence: [number, number][][];
}

const TRAFFIC_MAX_RANGE_M = 6000;

let trail: LatLon[] = [];
let trailVehicle: string | null = null;

/** Current telemetry as cockpit-face data. Reads the stores directly so a canvas can redraw without React renders. */
export function readLiveFaceData(): LiveFaceData {
  const t = useTelemetryStore.getState();
  const activeKey = useActiveVehicleStore.getState().activeVehicleKey;
  if (activeKey !== trailVehicle) {
    trailVehicle = activeKey;
    trail = [];
  }

  const lat = t.gps.lat || t.position.lat;
  const lon = t.gps.lon || t.position.lon;
  const position: LatLon | null = lat || lon ? [lat, lon] : null;
  if (position) trail = appendTrail(trail, position);

  const home = resolveHudHome(useMapHomeStore.getState().home, useMissionStore.getState().homePosition);

  const mission = currentPrimary(useVehicleMissionStore.getState());
  const route = (mission?.items ?? []).filter(
    (it) => Number.isFinite(it.latitude) && Number.isFinite(it.longitude) && (it.latitude !== 0 || it.longitude !== 0),
  );
  const currentSeq = useMissionStore.getState().currentSeq;
  const activeWaypoint = Math.max(0, route.findIndex((it) => it.seq === currentSeq));

  const ownAltMsl = t.position.alt || t.gps.alt || 0;
  const traffic = position
    ? useTrafficStore.getState().contacts
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon))
        .map((c) => ({ c, d: Math.hypot((c.lat - lat) * 111_320, (c.lon - lon) * 111_320 * Math.cos((lat * Math.PI) / 180)) }))
        .filter((x) => x.d <= TRAFFIC_MAX_RANGE_M)
        .map(({ c }) => ({ lat: c.lat, lon: c.lon, heading: c.trackDeg ?? 0, dAltM: c.altMeters != null ? c.altMeters - ownAltMsl : 0 }))
    : [];

  const rssi = t.rcChannels.rssi;
  const linkPct = !rssi || rssi >= 255 ? 0 : rssi <= 100 ? rssi : (rssi / 254) * 100;

  const live = buildFlight({
    position,
    home,
    roll: t.attitude.roll,
    pitch: t.attitude.pitch,
    heading: t.vfrHud.heading || t.attitude.yaw,
    vNorth: t.position.vx ?? 0,
    vEast: t.position.vy ?? 0,
    groundspeedMs: t.vfrHud.groundspeed,
    altitudeM: t.position.relativeAlt || t.vfrHud.alt,
    climbMs: t.vfrHud.climb,
    throttle: t.vfrHud.throttle,
    volt: t.battery.voltage,
    amps: t.battery.current,
    batteryPct: t.battery.remaining,
    sats: t.gps.satellites,
    hdop: t.gps.hdop,
    linkPct,
    mode: t.flight.mode,
    armed: t.flight.armed,
    waypoints: route.map((it): LatLon => [it.latitude, it.longitude]),
    activeWaypoint,
    trail,
    traffic,
    timeS: Date.now() / 1000,
  });

  const fenceState = useFenceStore.getState();
  const origin: LatLon = home ?? route.map((it): LatLon => [it.latitude, it.longitude])[0] ?? position ?? [0, 0];
  return { ...live, fence: fenceRings(origin, fenceState.polygons, fenceState.circles) };
}
