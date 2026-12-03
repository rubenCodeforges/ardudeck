/**
 * Live survey progress on the flight (telemetry) map.
 *
 * While a mission with survey groups is being flown, tints the flown portion
 * of each group's path green and - when the group's generatorResult carries
 * TOPAS-style cells - colours each cell by state (untouched / in progress /
 * completed). The Survey map instrument is the matching compact readout ("Survey 1:
 * 62% - cell 4/10 - ETA 12 min") for the map's overlay chrome.
 *
 * Everything is self-subscribed and memoized so full-rate telemetry ticks
 * don't rebuild the layers: recompute happens on currentSeq changes and on a
 * throttled (1 Hz) vehicle position sample.
 */
import React from 'react';
import { Polygon, Polyline } from 'react-leaflet';
import { useSurveyProgressEntries } from './use-survey-progress';

export { useSurveyProgressEntries } from './use-survey-progress';

const COMPLETED_COLOR = '#22c55e';
const IN_PROGRESS_COLOR = '#f59e0b';

const CELL_PATH_OPTIONS = {
  untouched: {
    weight: 1,
    opacity: 0.55,
    dashArray: '4, 4',
    fillOpacity: 0.04,
  },
  inProgress: {
    color: IN_PROGRESS_COLOR,
    weight: 1.5,
    opacity: 0.8,
    fillColor: IN_PROGRESS_COLOR,
    fillOpacity: 0.15,
  },
  completed: {
    color: COMPLETED_COLOR,
    weight: 1,
    opacity: 0.7,
    fillColor: COMPLETED_COLOR,
    fillOpacity: 0.28,
  },
} as const;

export const SurveyProgressOverlay = React.memo(function SurveyProgressOverlay() {
  const entries = useSurveyProgressEntries();
  if (entries.length === 0) return null;

  return (
    <>
      {entries.map((e) => (
        <React.Fragment key={e.groupId}>
          {e.cellStates.map(({ cell, state }, ci) => (
            <Polygon
              // cellId comes from an untrusted blob and may not be unique;
              // the index disambiguates without destabilising typical keys.
              key={`cell-${e.groupId}-${cell.cellId}-${ci}`}
              positions={cell.polygon.map((p) => [p.lat, p.lng] as [number, number])}
              interactive={false}
              pathOptions={
                state === 'untouched'
                  ? { ...CELL_PATH_OPTIONS.untouched, color: e.color, fillColor: e.color }
                  : CELL_PATH_OPTIONS[state]
              }
            />
          ))}
          {e.progress.completedPath.length > 1 && (
            <Polyline
              positions={e.progress.completedPath.map((p) => [p.lat, p.lng] as [number, number])}
              interactive={false}
              pathOptions={{ color: COMPLETED_COLOR, weight: 3, opacity: 0.95 }}
            />
          )}
        </React.Fragment>
      ))}
    </>
  );
});



