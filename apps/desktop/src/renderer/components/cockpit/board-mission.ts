import { COCKPIT_WAYPOINTS, type CockpitWaypoint } from '../../../shared/cockpit-types';
import { useMissionStore } from '../../stores/mission-store';
import { currentPrimary, useVehicleMissionStore } from '../../stores/vehicle-mission-store';

const NAV_LAST = 95;
const NAV_RETURN_TO_LAUNCH = 20;

/** The vehicle's waypoints around the current one, under the numbers a cockpit board shows. */
function boardMission(): CockpitWaypoint[] {
  const items = currentPrimary(useVehicleMissionStore.getState())?.items ?? [];
  const points = items
    .filter((it) => it.command <= NAV_LAST && it.command !== NAV_RETURN_TO_LAUNCH && Number.isFinite(it.latitude) && Number.isFinite(it.longitude) && (it.latitude !== 0 || it.longitude !== 0))
    .map((it): CockpitWaypoint => [it.seq + 1, Math.round(it.latitude * 1e7), Math.round(it.longitude * 1e7)]);
  if (points.length <= COCKPIT_WAYPOINTS) return points;
  const next = points.findIndex((p) => p[0] >= (useMissionStore.getState().currentSeq ?? 0) + 1);
  const first = Math.max(0, Math.min((next < 0 ? points.length : next) - COCKPIT_WAYPOINTS / 4, points.length - COCKPIT_WAYPOINTS));
  return points.slice(first, first + COCKPIT_WAYPOINTS);
}

let told = '';
function tellBoards(): void {
  if (typeof window === 'undefined' || typeof window.electronAPI?.instrumentDisplayMission !== 'function') return;
  const points = boardMission(); const now = JSON.stringify(points);
  if (now === told) return;
  told = now;
  void window.electronAPI.instrumentDisplayMission(points).catch(() => undefined);
}

/** Keeps cockpit boards on USB on the vehicle's mission. Returns how to stop. */
export function watchBoardMission(): () => void {
  tellBoards();
  const stops = [useVehicleMissionStore.subscribe(tellBoards), useMissionStore.subscribe((s, was) => { if (s.currentSeq !== was.currentSeq) tellBoards(); })];
  return () => stops.forEach((stop) => stop());
}
