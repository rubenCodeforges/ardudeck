import { describe, expect, it } from 'vitest';
import { appendTrail, buildFlight, fenceRings, toLocalMetres, TRAIL_MAX_POINTS, type FlightInputs } from './live-flight';

const base: FlightInputs = {
  position: [47.0, 8.0], home: [47.0, 8.0], roll: 0, pitch: 0, heading: 90, vNorth: 0, vEast: 0, groundspeedMs: 0, altitudeM: 100, climbMs: 0,
  throttle: 50, volt: 16, amps: 10, batteryPct: 80, sats: 12, hdop: 0.8, linkPct: 99, mode: 'Auto', armed: true,
  waypoints: [], activeWaypoint: 0, trail: [], traffic: [], timeS: 0,
};

describe('toLocalMetres', () => {
  it('puts north and east in y and x', () => {
    const [x, y] = toLocalMetres([47, 8], 47.001, 8.001);
    expect(y).toBeCloseTo(111.32, 1);
    expect(x).toBeCloseTo(111.32 * Math.cos((47 * Math.PI) / 180), 1);
  });
});

describe('buildFlight', () => {
  it('converts speed to km/h and upper-cases the mode', () => {
    const { flight } = buildFlight({ ...base, groundspeedMs: 10, mode: 'Loiter' });
    expect(flight.spd).toBeCloseTo(36);
    expect(flight.mode).toBe('LOITER');
  });

  it('takes the track from the velocity and the heading when standing still', () => {
    expect(buildFlight({ ...base, vNorth: 0, vEast: 5 }).flight.track).toBeCloseTo(90);
    expect(buildFlight({ ...base, vNorth: 0.1, vEast: 0.1, heading: 200 }).flight.track).toBe(200);
  });

  it('keeps the active waypoint inside the route and survives an empty one', () => {
    expect(buildFlight({ ...base, waypoints: [], activeWaypoint: 3 }).flight.wp).toBe(0);
    const f = buildFlight({ ...base, waypoints: [[47.001, 8], [47.002, 8]], activeWaypoint: 9 }).flight;
    expect(f.wp).toBe(1);
    expect(f.wps[1]![1]).toBeCloseTo(222.64, 1);
  });

  it('reports no fix and no home instead of inventing them', () => {
    const r = buildFlight({ ...base, position: [0, 0], home: null });
    expect(r.hasFix).toBe(false);
    expect(r.hasHome).toBe(false);
  });

  it('derives a load factor from the bank angle and caps it', () => {
    expect(buildFlight({ ...base, roll: 60 }).flight.g).toBeCloseTo(2, 1);
    expect(buildFlight({ ...base, roll: 89 }).flight.g).toBeLessThanOrEqual(5);
  });

  it('maps traffic into the same frame with the altitude gap rounded', () => {
    const t = buildFlight({ ...base, traffic: [{ lat: 47.001, lon: 8, heading: 305, dAltM: 39.6 }] }).flight.traffic[0]!;
    expect(t.y).toBeCloseTo(111.32, 1);
    expect(t.dAlt).toBe(40);
  });
});

describe('fenceRings', () => {
  it('turns a circle into a closed ring of the right radius', () => {
    const [ring] = fenceRings([47, 8], [], [{ center: { lat: 47, lon: 8 }, radius: 200 }]);
    expect(ring!.length).toBeGreaterThan(8);
    for (const [x, y] of ring!) expect(Math.hypot(x, y)).toBeCloseTo(200, 3);
  });

  it('drops polygons with fewer than three points', () => {
    expect(fenceRings([47, 8], [{ type: 'inclusion', vertices: [{ lat: 47, lon: 8 }, { lat: 47.1, lon: 8 }] }], [])).toEqual([]);
  });
});

describe('appendTrail', () => {
  it('ignores a point that has barely moved', () => {
    const t = appendTrail([[47, 8]], [47.000001, 8]);
    expect(t).toHaveLength(1);
  });

  it('keeps at most TRAIL_MAX_POINTS', () => {
    let t: [number, number][] = [];
    for (let i = 0; i < TRAIL_MAX_POINTS + 20; i++) t = appendTrail(t, [47 + i * 0.001, 8]) as [number, number][];
    expect(t).toHaveLength(TRAIL_MAX_POINTS);
    expect(t[t.length - 1]![0]).toBeCloseTo(47 + (TRAIL_MAX_POINTS + 19) * 0.001);
  });
});
