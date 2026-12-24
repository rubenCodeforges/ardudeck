// Live telemetry as the `Flight` the cockpit faces draw; positions are metres east/north of home.

import type { Flight } from '../../cockpit/flight';

const M_PER_DEG = 111_320;
const DEG = Math.PI / 180;
const FENCE_CIRCLE_SIDES = 36;

export type LatLon = readonly [number, number];

/** Metres east and north of `origin`. Flat-earth is exact enough inside a 5 km display. */
export function toLocalMetres(origin: LatLon, lat: number, lon: number): [number, number] {
  return [(lon - origin[1]) * Math.cos(origin[0] * DEG) * M_PER_DEG, (lat - origin[0]) * M_PER_DEG];
}

export interface FlightInputs {
  /** Vehicle position; null or (0,0) means no fix. */
  position: LatLon | null;
  home: LatLon | null;
  roll: number;
  pitch: number;
  heading: number;
  /** m/s over the ground, north and east. */
  vNorth: number;
  vEast: number;
  groundspeedMs: number;
  altitudeM: number;
  climbMs: number;
  throttle: number;
  volt: number;
  amps: number;
  batteryPct: number;
  sats: number;
  hdop: number;
  /** 0..100 */
  linkPct: number;
  mode: string;
  armed: boolean;
  waypoints: readonly LatLon[];
  /** Index into `waypoints` of the active one. */
  activeWaypoint: number;
  trail: readonly LatLon[];
  traffic: readonly { lat: number; lon: number; heading: number; dAltM: number }[];
  timeS: number;
}

export interface LiveFlight {
  flight: Flight;
  /** False until the vehicle has a fix: faces then draw no route, home or trail. */
  hasFix: boolean;
  hasHome: boolean;
}

const finite = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);

export function buildFlight(i: FlightInputs): LiveFlight {
  const hasFix = !!i.position && (i.position[0] !== 0 || i.position[1] !== 0);
  const hasHome = !!i.home && (i.home[0] !== 0 || i.home[1] !== 0);
  // Without a home the first waypoint, else the vehicle, is the origin so the picture still has a frame.
  const origin: LatLon = hasHome ? i.home! : i.waypoints[0] ?? i.position ?? [0, 0];
  const local = (p: LatLon): [number, number] => toLocalMetres(origin, p[0], p[1]);
  const [x, y] = hasFix ? local(i.position!) : [0, 0];
  const speed = Math.hypot(i.vNorth, i.vEast);
  const track = speed > 0.5 ? (Math.atan2(i.vEast, i.vNorth) / DEG + 360) % 360 : i.heading;
  const wps = i.waypoints.map(local);
  const wp = Math.max(0, Math.min(Math.max(0, wps.length - 1), i.activeWaypoint));
  const roll = finite(i.roll);

  const flight: Flight = {
    t: i.timeS,
    roll,
    pitch: finite(i.pitch),
    hdg: ((finite(i.heading) % 360) + 360) % 360,
    track,
    spd: finite(i.groundspeedMs) * 3.6,
    alt: finite(i.altitudeM),
    vs: finite(i.climbMs),
    // The autopilot reports no load factor over MAVLink's HUD message: a coordinated turn gives 1/cos(bank).
    g: 1 / Math.max(0.2, Math.cos(roll * DEG)),
    aoa: 0,
    slip: 0,
    thr: finite(i.throttle),
    volt: finite(i.volt),
    amps: finite(i.amps),
    mah: 0,
    batt: finite(i.batteryPct),
    sats: finite(i.sats),
    hdop: finite(i.hdop),
    link: Math.round(finite(i.linkPct)),
    mode: i.mode.toUpperCase(),
    armed: i.armed,
    flaps: 0,
    gear: false,
    ekf: true,
    warn: null,
    x,
    y,
    trail: i.trail.map(local),
    wps,
    wp,
    traffic: i.traffic.map((t) => {
      const [tx, ty] = local([t.lat, t.lon]);
      return { x: tx, y: ty, hdg: t.heading, dAlt: Math.round(t.dAltM) };
    }),
  };
  return { flight, hasFix, hasHome };
}

/** Fence polygons and circles as x,y rings in the same frame as the Flight. */
export function fenceRings(
  origin: LatLon,
  polygons: readonly { type: 'inclusion' | 'exclusion'; vertices: readonly { lat: number; lon: number }[] }[],
  circles: readonly { center: { lat: number; lon: number }; radius: number }[],
): [number, number][][] {
  const rings: [number, number][][] = [];
  for (const p of polygons) {
    if (p.vertices.length >= 3) rings.push(p.vertices.map((v) => toLocalMetres(origin, v.lat, v.lon)));
  }
  for (const c of circles) {
    const [cx, cy] = toLocalMetres(origin, c.center.lat, c.center.lon);
    const ring: [number, number][] = [];
    for (let k = 0; k < FENCE_CIRCLE_SIDES; k++) {
      const a = (k / FENCE_CIRCLE_SIDES) * 2 * Math.PI;
      ring.push([cx + Math.sin(a) * c.radius, cy + Math.cos(a) * c.radius]);
    }
    rings.push(ring);
  }
  return rings;
}

export const TRAIL_MAX_POINTS = 90;
export const TRAIL_MIN_STEP_M = 4;

export function appendTrail(trail: readonly LatLon[], p: LatLon): LatLon[] {
  const last = trail[trail.length - 1];
  if (last && Math.hypot(...toLocalMetres(last, p[0], p[1])) < TRAIL_MIN_STEP_M) return trail as LatLon[];
  const next = [...trail, p];
  return next.length > TRAIL_MAX_POINTS ? next.slice(next.length - TRAIL_MAX_POINTS) : next;
}
