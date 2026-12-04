import type { ConnectionState } from '../../shared/ipc-channels';
import type { SensorHealth } from '../../shared/telemetry-types';
import { useActiveVehicleStore } from '../stores/active-vehicle-store';
import { useConnectionStore } from '../stores/connection-store';
import { useFleetTelemetryStore } from '../stores/fleet-telemetry-store';
import { useTelemetryStore, type TelemetryBatch } from '../stores/telemetry-store';
import { PRIMARY_VEHICLE_KEY } from './telemetry-routing';

export function isSensorLinkReconnecting(state: ConnectionState): boolean {
  // The reconnect flag describes the primary link, even while viewing a live secondary.
  return Boolean(state.isReconnecting && !state.focus?.viaFleet);
}

function focusChanged(previous: ConnectionState, next: ConnectionState): boolean {
  const from = previous.focus?.vehicleKey;
  const to = next.focus?.vehicleKey;
  if (!from || from === to) return false;
  // Registration gives the same primary controller a transport-scoped key.
  const registeredPrimary = from.startsWith('primary:') && to !== undefined &&
    !previous.focus?.viaFleet && !next.focus?.viaFleet &&
    previous.systemId !== undefined && previous.systemId === next.systemId;
  return !registeredPrimary;
}

export function didSensorSourceChange(previous: ConnectionState, next: ConnectionState): boolean {
  if (previous.isConnected !== next.isConnected || focusChanged(previous, next)) return true;
  if (isSensorLinkReconnecting(previous) !== isSensorLinkReconnecting(next)) return true;
  if (previous.boardUid) return previous.boardUid !== next.boardUid;
  if (previous.systemId === undefined || next.systemId === undefined) return false;
  if (previous.systemId !== next.systemId) return true;
  if (next.boardUid) return false;
  const typeChanged = previous.vehicleType && next.vehicleType && previous.vehicleType !== next.vehicleType;
  const variantChanged = previous.fcVariant && next.fcVariant && previous.fcVariant !== next.fcVariant;
  return Boolean(typeChanged || variantChanged);
}

/** The governor keeps only the last pending batch. Apply sparse SYS_STATUS as it arrives. */
export function mirrorSensorBatch(batch: TelemetryBatch, flush: (batch: TelemetryBatch) => void): void {
  if (!batch.sensorHealth) {
    flush(batch);
    return;
  }
  const { sensorHealth, ...rest } = batch;
  const { connectionState } = useConnectionStore.getState();
  const { activeVehicleKey } = useActiveVehicleStore.getState();
  const { focus } = connectionState;
  const unscoped = (batch.__vehicleKey ?? PRIMARY_VEHICLE_KEY) === PRIMARY_VEHICLE_KEY;
  const isSelectedPrimary = !focus?.viaFleet && (!activeVehicleKey || activeVehicleKey === focus?.vehicleKey);
  if ((connectionState.isConnected || activeVehicleKey) && !isSensorLinkReconnecting(connectionState) &&
      (!unscoped || isSelectedPrimary)) {
    useTelemetryStore.getState().updateBatch({ sensorHealth });
  }
  flush(rest);
}

/** Choose the sensor reading that may survive the normal connection-store reset/reseed. */
export function sensorHealthAfterConnectionChange(
  previous: ConnectionState,
  next: ConnectionState,
  activeKey: string | null,
  current: SensorHealth | null,
): SensorHealth | null {
  if (!didSensorSourceChange(previous, next)) return current;

  const fleet = useFleetTelemetryStore.getState();
  const from = previous.focus?.vehicleKey;
  const to = next.focus?.vehicleKey;
  if (to && focusChanged(previous, next) && next.isConnected && !isSensorLinkReconnecting(next)) {
    return fleet.getSelectionSnapshot(to)?.sensorHealth ?? null;
  }
  // The same transport key can now identify a different controller. Expire both
  // the last published reading and any SYS_STATUS waiting for the fleet flush.
  if (from) fleet.clearSensorHealth(from);
  if (!from || from.startsWith('primary:')) {
    fleet.clearSensorHealth(activeKey ?? PRIMARY_VEHICLE_KEY);
    if (to && to !== activeKey) fleet.clearSensorHealth(to);
  }
  return null;
}

/** Invalidate health at the source, including while the Sensors tab is unmounted. */
export function subscribeSensorHealthSources(getFallbackKey: () => string | null): () => void {
  const setHealth = (sensorHealth: SensorHealth | null) => {
    if (useTelemetryStore.getState().sensorHealth !== sensorHealth) useTelemetryStore.setState({ sensorHealth });
  };
  const offConnection = useConnectionStore.subscribe((next, previous) => {
    if (next.connectionState === previous.connectionState) return;
    setHealth(sensorHealthAfterConnectionChange(
      previous.connectionState, next.connectionState,
      useActiveVehicleStore.getState().activeVehicleKey ?? getFallbackKey(),
      useTelemetryStore.getState().sensorHealth,
    ));
  });
  const offSelection = useActiveVehicleStore.subscribe((next, previous) => {
    const key = next.activeVehicleKey;
    if (key !== previous.activeVehicleKey) {
      setHealth(key ? useFleetTelemetryStore.getState().getSelectionSnapshot(key)?.sensorHealth ?? null : null);
    } else if (key === null) {
      const fallback = useConnectionStore.getState().connectionState.focus?.vehicleKey ?? getFallbackKey();
      if (fallback && previous.knownVehicles[fallback] && !next.knownVehicles[fallback]) setHealth(null);
    }
  });
  return () => {
    offConnection();
    offSelection();
  };
}
