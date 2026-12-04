import type { ConnectionState } from '../../shared/ipc-channels';
import type { SensorHealth } from '../../shared/telemetry-types';
import { didSensorSourceChange, sensorSourceFromState } from '../components/mavlink-config/sensors/sensor-health';
import { useFleetTelemetryStore } from '../stores/fleet-telemetry-store';
import { useTelemetryStore, type TelemetryBatch } from '../stores/telemetry-store';
import { PRIMARY_VEHICLE_KEY } from './telemetry-routing';

/** The governor keeps only the last pending batch. Apply sparse SYS_STATUS as it arrives. */
export function mirrorSensorBatch(batch: TelemetryBatch, flush: (batch: TelemetryBatch) => void): void {
  if (batch.sensorHealth) {
    const { sensorHealth, ...rest } = batch;
    useTelemetryStore.getState().updateBatch({ sensorHealth });
    flush(rest);
  } else {
    flush(batch);
  }
}

/** Choose the sensor reading that may survive the normal connection-store reset/reseed. */
export function sensorHealthAfterConnectionChange(
  previous: ConnectionState,
  next: ConnectionState,
  activeKey: string | null,
  current: SensorHealth | null,
): SensorHealth | null {
  const before = sensorSourceFromState(previous, activeKey);
  const after = sensorSourceFromState(next, activeKey);
  if (!didSensorSourceChange(before, after)) return current;

  const fleet = useFleetTelemetryStore.getState();
  const from = before.focusedVehicleKey;
  const to = after.focusedVehicleKey;
  if (from && to && from !== to && before.isConnected && after.isConnected &&
      !before.isReconnecting && !after.isReconnecting) {
    return fleet.byVehicle[to]?.sensorHealth ?? null;
  }
  // The same transport key can now identify a different controller. Expire both
  // the last published reading and any SYS_STATUS waiting for the fleet flush.
  if (from) fleet.clearSensorHealth(from);
  if (!from || from.startsWith('primary:')) {
    fleet.clearSensorHealth(activeKey ?? PRIMARY_VEHICLE_KEY);
  }
  return null;
}
