import { commandHasLocation, hasValidCoordinates, type MissionItem } from '../../../shared/mission-types';
import { t } from '../../../shared/i18n/index.js';
import { useGuideStore } from '../../stores/guide-store';
import { useSurveyStore } from '../../stores/survey-store';

export const locatedWaypoints = (items: MissionItem[]): MissionItem[] =>
  items.filter((w) => commandHasLocation(w.command) && hasValidCoordinates(w.latitude, w.longitude));

/** The waypoints become a polygon guide in mission order, and a survey draft opens on it right away (#164). */
export function surveyFromWaypoints(source: MissionItem[]): void {
  const located = locatedWaypoints(source);
  if (located.length < 3) return;
  const res = useGuideStore.getState().addSurveyedPoints(
    located.map((w) => ({ lat: w.latitude, lng: w.longitude, label: `WP ${w.seq + 1}` })),
    { connect: true, name: t('mission:waypointTable.list.polygonName', { from: located[0]!.seq + 1, to: located[located.length - 1]!.seq + 1 }) },
  );
  if (!res.ok) return;
  // Corridor and panorama would read the boundary as a line.
  const survey = useSurveyStore.getState();
  if (survey.config.pattern === 'corridor' || survey.config.pattern === 'panorama') survey.setPattern('grid');
  const added = useGuideStore.getState().guides.at(-1);
  if (added) useGuideStore.getState().startSurveyFromGuide(added.id);
}
