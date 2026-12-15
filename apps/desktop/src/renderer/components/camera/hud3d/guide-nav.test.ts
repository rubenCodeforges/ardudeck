import { describe, expect, it } from 'vitest';
import { approachNav, areaLevel, areaNav, glidePathPoint, lineNav, runwayEnds, runwayNumber } from './guide-nav';

// Runway pointing due north, 1 km long.
const RWY = { polygon: [{ lat: 45, lng: 15 }, { lat: 45.009, lng: 15 }] };
const M_PER_DEG_LAT = 111_195;

describe('guide-nav', () => {
  it('numbers runways from the landing course', () => {
    expect(runwayNumber(0)).toBe(36);
    expect(runwayNumber(184)).toBe(18);
    expect(runwayEnds(RWY, 0).number).toBe(36);
    expect(runwayEnds({ ...RWY, landingReverse: true }, 0).number).toBe(18);
    expect(runwayEnds({ ...RWY, landingReverse: true }, 0).designator).toBe('18');
  });

  it('numbers from the magnetic course and prefers the published designator', () => {
    // True 0 with 6 degrees east variation is magnetic 354: runway 35.
    expect(runwayEnds(RWY, 6).number).toBe(35);
    expect(runwayEnds({ ...RWY, runwayIdents: ['01L', '19R'] }, 6).designator).toBe('01L');
    expect(runwayEnds({ ...RWY, runwayIdents: ['01L', '19R'], landingReverse: true }, 6).designator).toBe('19R');
  });

  it('is centred on a 3 degree glide path straight out the approach', () => {
    const p = glidePathPoint(runwayEnds(RWY), 2000);
    const nav = approachNav(RWY, { lat: p.lat, lon: p.lng, altMsl: 100 + 2000 * Math.tan((3 * Math.PI) / 180) }, 100);
    expect(nav.distM).toBeCloseTo(2000, -1);
    expect(nav.locDevDeg).toBeCloseTo(0, 3);
    expect(nav.gpDevDeg).toBeCloseTo(0, 3);
    expect(nav.onApproach).toBe(true);
  });

  it('reads right of centreline and high as positive', () => {
    const p = glidePathPoint(runwayEnds(RWY), 2000);
    // Landing north, east of the centreline is right.
    const east = 50 / (M_PER_DEG_LAT * Math.cos((45 * Math.PI) / 180));
    const nav = approachNav(RWY, { lat: p.lat, lon: p.lng + east, altMsl: 300 }, 100);
    expect(nav.locDevDeg).toBeGreaterThan(1);
    expect(nav.gpDevDeg).toBeGreaterThan(0);
    expect(nav.heightDevM).toBeGreaterThan(80);
  });

  it('flags the far side of the runway as not on approach', () => {
    const nav = approachNav(RWY, { lat: 45.03, lon: 15, altMsl: 200 }, 100);
    expect(nav.onApproach).toBe(false);
  });

  it('gives signed cross-track and distance to go along a line', () => {
    const east = 20 / (M_PER_DEG_LAT * Math.cos((45 * Math.PI) / 180));
    const nav = lineNav(RWY, { lat: 45.0045, lon: 15 + east });
    expect(nav.xtkM).toBeCloseTo(20, 0);
    expect(nav.toGoM).toBeCloseTo(500, -1);
    expect(nav.trackDeg).toBeCloseTo(0, 1);
    expect(lineNav(RWY, { lat: 45.0045, lon: 15 - east }).xtkM).toBeCloseTo(-20, 0);
  });

  it('knows inside, edge distance and the warning levels of an area', () => {
    const area = { polygon: [{ lat: 45, lng: 15 }, { lat: 45, lng: 15.01 }, { lat: 45.01, lng: 15.01 }, { lat: 45.01, lng: 15 }] };
    const inside = areaNav(area, { lat: 45.0003, lon: 15.005 });
    expect(inside.inside).toBe(true);
    expect(inside.edgeM).toBeCloseTo(0.0003 * M_PER_DEG_LAT, -1);
    expect(inside.edgeBearingDeg).toBeCloseTo(180, 0);
    expect(areaLevel(inside, false)).toBe('caution');
    expect(areaLevel(inside, true)).toBe('warning');
    const far = areaNav(area, { lat: 45.02, lon: 15.005 });
    expect(far.inside).toBe(false);
    expect(areaLevel(far, true)).toBe('normal');
  });
});

describe('approach profiles', () => {
  it('follows the vehicle unless the runway overrides it', async () => {
    const { approachContext } = await import('./guide-nav');
    expect(approachContext({}, 'plane')).toEqual({ profile: 'glide', hoverM: 0 });
    expect(approachContext({}, 'vtol', 25)).toEqual({ profile: 'vtol', hoverM: 25 });
    expect(approachContext({}, 'copter').profile).toBe('vertical');
    expect(approachContext({ approachProfile: 'glide' }, 'vtol').hoverM).toBe(0);
  });

  it('ends a VTOL glide path at the hover height and points at the spot', () => {
    const ends = runwayEnds(RWY, 0);
    const p = glidePathPoint(ends, 1000);
    const h = 30 + 1000 * Math.tan((3 * Math.PI) / 180);
    const nav = approachNav(RWY, { lat: p.lat, lon: p.lng, altMsl: 100 + h, headingDeg: 0 }, 100, 30);
    expect(nav.gpDevDeg).toBeCloseTo(0, 3);
    expect(nav.heightAboveM).toBeCloseTo(h, 3);
    expect(nav.spotFwdM).toBeCloseTo(1000, -1);
    expect(Math.abs(nav.spotRightM)).toBeLessThan(1);
  });
});
