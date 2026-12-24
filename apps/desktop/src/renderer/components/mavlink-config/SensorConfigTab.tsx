/**
 * How the hardware is mounted and wired: board orientation, the compasses it
 * found, which socket the GPS is on, and the rangefinders. Kept apart from the Health page,
 * which is live telemetry and answers a different question.
 */
import { BoardOrientationCard } from './BoardOrientationCard';
import { CompassCard } from './CompassCard';
import { GpsSetupCard } from './GpsSetupCard';
import { RangefinderCard } from './sensors/RangefinderCard';
import { ModuleConfigCards } from '../../modules/ModuleConfigCards';

export default function SensorConfigTab(): JSX.Element {
  return (
    <div className="p-6 space-y-4">
      <BoardOrientationCard />
      <CompassCard />
      <GpsSetupCard />
      <ModuleConfigCards slot="gps" />
      <RangefinderCard />
    </div>
  );
}
