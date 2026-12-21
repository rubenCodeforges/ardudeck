import { describe, expect, it } from 'vitest';
import type { MapGuide } from '../../../../shared/guide-types';
import { guideWorldPaths, MAX_OVERLAY_GUIDES, RUNWAY_EXTENSION_M } from './guide-paths';
import { haversineMeters } from '../../../utils/osd/live-telemetry';

const LAT = 52.0;
const LON = 4.5;

function guide(over: Partial<MapGuide>): MapGuide {
  return { id: 'g', name: 'G', polygon: [], holes: [], visible: true, color: '#e2e8f0', ...over };
}

describe('guideWorldPaths', () => {
  it('drapes a line guide as a thin line', () => {
    const g = guide({ kind: 'line', polygon: [{ lat: LAT, lng: LON }, { lat: LAT + 0.001, lng: LON }] });
    const paths = guideWorldPaths([g], LAT, LON);
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatchObject({ id: 'guide:g', kind: 'line' });
    expect(paths[0]!.points.every((p) => p.altMsl === undefined)).toBe(true);
  });

  it('closes an area outline', () => {
    const g = guide({ polygon: [{ lat: LAT, lng: LON }, { lat: LAT + 0.001, lng: LON }, { lat: LAT, lng: LON + 0.001 }] });
    const [p] = guideWorldPaths([g], LAT, LON);
    expect(p!.kind).toBe('ribbon');
    expect(p!.points).toHaveLength(4);
    expect(p!.points[3]).toEqual(p!.points[0]);
  });

  it('turns a take-off / landing line into a runway strip with a dashed, ticked centreline', () => {
    const g = guide({ kind: 'line', role: 'takeoff', polygon: [{ lat: LAT, lng: LON }, { lat: LAT + 0.01, lng: LON }] });
    const paths = guideWorldPaths([g], LAT, LON);
    expect(paths[0]).toMatchObject({ id: 'guide:g', kind: 'ribbon' });
    const extA = paths.filter((p) => p.id.startsWith('guide:g:ext-a:d'));
    expect(extA.length).toBe(10);
    const far = extA[extA.length - 1]!.points[1]!;
    expect(far.lat).toBeLessThan(LAT);
    expect(haversineMeters(LAT, LON, far.lat, far.lon)).toBeCloseTo(RUNWAY_EXTENSION_M, -1);
    expect(paths.filter((p) => p.id.startsWith('guide:g:ext-a:t'))).toHaveLength(2);
    expect(paths.some((p) => p.id.startsWith('guide:g:ext-z:'))).toBe(true);
  });

  it('leaves out the centreline when the guide hides it', () => {
    const g = guide({ kind: 'line', role: 'takeoff', hideCenterline: true, polygon: [{ lat: LAT, lng: LON }, { lat: LAT + 0.01, lng: LON }] });
    expect(guideWorldPaths([g], LAT, LON).map((p) => p.id)).toEqual(['guide:g']);
  });

  it('skips markers, point sets, hidden and far guides', () => {
    const list = [
      guide({ id: 'm', kind: 'points', polygon: [{ lat: LAT, lng: LON }] }),
      guide({ id: 's', kind: 'points', polygon: [{ lat: LAT, lng: LON }, { lat: LAT, lng: LON + 0.001 }] }),
      guide({ id: 'h', kind: 'line', visible: false, polygon: [{ lat: LAT, lng: LON }, { lat: LAT + 0.001, lng: LON }] }),
      guide({ id: 'f', kind: 'line', polygon: [{ lat: LAT + 1, lng: LON }, { lat: LAT + 1.001, lng: LON }] }),
    ];
    expect(guideWorldPaths(list, LAT, LON)).toEqual([]);
  });

  it('without the HUD widget keeps only guides pinned with Show in Vision', () => {
    const line = [{ lat: LAT, lng: LON }, { lat: LAT + 0.001, lng: LON }];
    const list = [guide({ id: 'a', kind: 'line', polygon: line }), guide({ id: 'b', kind: 'line', polygon: line, showInVision: true })];
    expect(guideWorldPaths(list, LAT, LON, false).map((p) => p.id)).toEqual(['guide:b']);
    expect(guideWorldPaths(list, LAT, LON, true)).toHaveLength(2);
  });

  it('keeps only the nearest guides', () => {
    const list = Array.from({ length: MAX_OVERLAY_GUIDES + 5 }, (_, i) =>
      guide({ id: `l${i}`, kind: 'line', polygon: [{ lat: LAT + i * 0.001, lng: LON }, { lat: LAT + i * 0.001, lng: LON + 0.001 }] }),
    );
    const ids = guideWorldPaths(list, LAT, LON).map((p) => p.id);
    expect(ids).toHaveLength(MAX_OVERLAY_GUIDES);
    expect(ids[0]).toBe('guide:l0');
    expect(ids).not.toContain(`guide:l${MAX_OVERLAY_GUIDES + 4}`);
  });
});
