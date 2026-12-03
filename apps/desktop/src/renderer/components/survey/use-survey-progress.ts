/**
 * Per-survey progress for the flight map. Kept free of react-leaflet so the
 * Survey map instrument (and the instrument registry) load without a DOM.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMissionStore } from '../../stores/mission-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useConnectionStore } from '../../stores/connection-store';
import { isSurveyGroup } from '../../../shared/mission-group-types';
import { commandHasLocation, hasValidCoordinates } from '../../../shared/mission-types';
import type { LatLng } from './survey-types';
import {
  computeGroupProgress,
  computeCellStates,
  extractProgressCells,
  type CellProgress,
  type GroupProgress,
  type ProgressWaypoint,
} from './survey-progress';

const POSITION_SAMPLE_MS = 1000;

/** GPS position sampled at most once per second (null without a 2D+ fix). */
function useThrottledVehiclePos(): LatLng | null {
  const [pos, setPos] = useState<LatLng | null>(null);

  useEffect(() => {
    let last = 0;
    const sample = () => {
      const { gps } = useTelemetryStore.getState();
      const valid = gps.fixType >= 2 && gps.lat !== 0 && gps.lon !== 0;
      setPos((prev) => {
        if (!valid) return prev === null ? prev : null;
        if (prev && prev.lat === gps.lat && prev.lng === gps.lon) return prev;
        return { lat: gps.lat, lng: gps.lon };
      });
    };
    sample();
    const unsub = useTelemetryStore.subscribe(() => {
      const now = Date.now();
      if (now - last < POSITION_SAMPLE_MS) return;
      last = now;
      sample();
    });
    return unsub;
  }, []);

  return pos;
}

export interface SurveyProgressEntry {
  groupId: string;
  name: string;
  color: string;
  progress: GroupProgress;
  cellStates: CellProgress[];
}

export function useSurveyProgressEntries(): SurveyProgressEntry[] {
  const isConnected = useConnectionStore((s) => s.connectionState.isConnected);
  const missionItems = useMissionStore((s) => s.missionItems);
  const groups = useMissionStore((s) => s.groups);
  const currentSeq = useMissionStore((s) => s.currentSeq);
  const vehiclePos = useThrottledVehiclePos();

  return useMemo(() => {
    if (!isConnected || currentSeq === null) return [];
    // Non-reactive read: refreshed by the 1 Hz position sample above, which
    // is plenty for an ETA readout.
    const groundspeed = useTelemetryStore.getState().vfrHud.groundspeed;

    const entries: SurveyProgressEntry[] = [];
    for (const g of groups) {
      if (!isSurveyGroup(g) || !g.visible) continue;
      const items: ProgressWaypoint[] = missionItems
        .filter(
          (it) =>
            it.groupId === g.id &&
            commandHasLocation(it.command) &&
            hasValidCoordinates(it.latitude, it.longitude),
        )
        .map((it) => ({ seq: it.seq, lat: it.latitude, lng: it.longitude }));
      if (items.length === 0) continue;

      const progress = computeGroupProgress(items, currentSeq, vehiclePos, groundspeed);
      if (!progress.started) continue;

      const cells = extractProgressCells(g.generatorResult);
      entries.push({
        groupId: g.id,
        name: g.name,
        color: g.color,
        progress,
        cellStates: cells.length > 0 ? computeCellStates(cells, items, currentSeq) : [],
      });
    }
    return entries;
  }, [isConnected, missionItems, groups, currentSeq, vehiclePos]);
}
