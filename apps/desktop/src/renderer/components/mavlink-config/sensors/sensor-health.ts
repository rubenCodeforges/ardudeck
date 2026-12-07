import type { SensorHealth } from '../../../../shared/telemetry-types';

export type SensorHealthStatus = 'no-data' | 'not-present' | 'disabled' | 'unhealthy' | 'healthy';

/**
 * Decode a single MAV_SYS_STATUS_SENSOR bit into one of the five diagnostic states.
 * Order follows the MAVLink SYS_STATUS hierarchy: missing message -> not present ->
 * disabled -> unhealthy -> healthy.
 */
export function resolveSensorHealthStatus(
  sensorHealth: SensorHealth | null,
  bit: number,
): SensorHealthStatus {
  if (!sensorHealth) return 'no-data';
  if ((sensorHealth.present & bit) === 0) return 'not-present';
  if ((sensorHealth.enabled & bit) === 0) return 'disabled';
  if ((sensorHealth.health & bit) === 0) return 'unhealthy';
  return 'healthy';
}
