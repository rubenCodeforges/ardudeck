import { useEffect, useMemo, useRef, useState } from 'react';
import { approxDistanceM, lonLatToLocal, loadElevationGrid, sampleElevation, type ElevationGrid } from '../svt/svt-terrain';

const HALF_SIZE_M = 6_000;
const RELOAD_DISTANCE_M = 2_500;

export type TerrainSampler = (lat: number, lon: number) => number | null;

/** Terrain elevation around the vehicle for views without a Synthetic Vision scene (live video). */
export function useTerrainSampler(lat: number, lon: number, enabled: boolean): TerrainSampler | null {
  const [grid, setGrid] = useState<ElevationGrid | null>(null);
  const loading = useRef(false);
  const ok = enabled && Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0);
  const stale = ok && (!grid || approxDistanceM(grid.centerLat, grid.centerLon, lat, lon) > RELOAD_DISTANCE_M);

  const at = useRef({ lat, lon });
  at.current = { lat, lon };
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  useEffect(() => {
    if (!stale || loading.current) return;
    loading.current = true;
    loadElevationGrid(at.current.lat, at.current.lon, 'low', HALF_SIZE_M)
      .then((g) => { if (mounted.current) setGrid(g); })
      .catch(() => { /* no terrain: callers fall back to the home datum */ })
      .finally(() => { loading.current = false; });
  }, [stale]);

  return useMemo(() => {
    if (!grid || !enabled) return null;
    return (pLat: number, pLon: number) => {
      const { x, z } = lonLatToLocal(grid, pLat, pLon);
      if (Math.abs(x) > grid.halfSizeM || Math.abs(z) > grid.halfSizeM) return null;
      return sampleElevation(grid, pLat, pLon);
    };
  }, [grid, enabled]);
}
