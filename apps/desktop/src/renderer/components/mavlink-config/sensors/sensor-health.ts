import { SENSOR_BITS, type SensorHealth } from '../../../../shared/telemetry-types';
import type { ConnectionState } from '../../../../shared/ipc-channels';

export type SensorHealthStatus = 'no-data' | 'not-present' | 'disabled' | 'unhealthy' | 'healthy';

export type SensorIndicatorKey = 'gyro' | 'accel' | 'mag' | 'baro' | 'gps' | 'battery';

export const SENSOR_INDICATOR_BITS: Record<SensorIndicatorKey, number> = {
  gyro: SENSOR_BITS.GYRO,
  accel: SENSOR_BITS.ACCEL,
  mag: SENSOR_BITS.MAG,
  baro: SENSOR_BITS.BARO,
  gps: SENSOR_BITS.GPS,
  battery: SENSOR_BITS.BATTERY,
};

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

export interface SensorSourceContext {
  isConnected: boolean;
  isReconnecting: boolean;
  activeVehicleKey: string | null;
  focusedVehicleKey: string | null;
  focusedViaFleet: boolean;
  boardUid: string | null;
  systemId: number | null;
  vehicleType: string | null;
  fcVariant: string | null;
}

export function sensorSourceFromState(
  connectionState: Pick<
    ConnectionState,
    'isConnected' | 'isReconnecting' | 'systemId' | 'vehicleType' | 'fcVariant' | 'boardUid' | 'focus'
  >,
  activeVehicleKey: string | null,
): SensorSourceContext {
  return {
    isConnected: connectionState.isConnected,
    isReconnecting: Boolean(connectionState.isReconnecting),
    activeVehicleKey,
    focusedVehicleKey: connectionState.focus?.vehicleKey ?? null,
    focusedViaFleet: Boolean(connectionState.focus?.viaFleet),
    boardUid: connectionState.boardUid ?? null,
    systemId: connectionState.systemId ?? null,
    vehicleType: connectionState.vehicleType ?? null,
    fcVariant: connectionState.fcVariant ?? null,
  };
}

export function sameSensorSourceContext(a: SensorSourceContext, b: SensorSourceContext): boolean {
  return (
    a.isConnected === b.isConnected &&
    a.isReconnecting === b.isReconnecting &&
    a.activeVehicleKey === b.activeVehicleKey &&
    a.focusedVehicleKey === b.focusedVehicleKey &&
    a.focusedViaFleet === b.focusedViaFleet &&
    a.boardUid === b.boardUid &&
    a.systemId === b.systemId &&
    a.vehicleType === b.vehicleType &&
    a.fcVariant === b.fcVariant
  );
}

/**
 * True when the link dropped/reconnected or the selected vehicle/controller changed.
 * Ignores progressive metadata enrichment on an unbroken connection (e.g. boardUid
 * arriving from AUTOPILOT_VERSION or primary:1 upgrading to a transport-scoped key).
 */
export function didSensorSourceChange(prev: SensorSourceContext, next: SensorSourceContext): boolean {
  if (prev.isConnected !== next.isConnected) return true;
  if (prev.isReconnecting !== next.isReconnecting) return true;
  if (prev.activeVehicleKey !== null && prev.activeVehicleKey !== next.activeVehicleKey) return true;
  if (prev.focusedVehicleKey !== null && prev.focusedVehicleKey !== next.focusedVehicleKey) {
    const primaryKeyUpgrade =
      prev.isConnected &&
      next.isConnected &&
      !prev.focusedViaFleet &&
      !next.focusedViaFleet &&
      prev.focusedVehicleKey.startsWith('primary:') &&
      next.focusedVehicleKey !== null &&
      prev.systemId !== null &&
      prev.systemId === next.systemId;
    if (!primaryKeyUpgrade) return true;
  }
  if (prev.boardUid !== null && prev.boardUid !== next.boardUid) return true;
  if (
    prev.systemId !== null &&
    next.systemId !== null &&
    prev.systemId !== next.systemId &&
    !(prev.boardUid !== null && prev.boardUid === next.boardUid)
  ) {
    return true;
  }
  if (
    prev.boardUid === null &&
    next.boardUid === null &&
    prev.systemId !== null &&
    next.systemId !== null &&
    ((prev.vehicleType !== null && next.vehicleType !== null && prev.vehicleType !== next.vehicleType) ||
      (prev.fcVariant !== null && next.fcVariant !== null && prev.fcVariant !== next.fcVariant))
  ) {
    return true;
  }
  return false;
}
