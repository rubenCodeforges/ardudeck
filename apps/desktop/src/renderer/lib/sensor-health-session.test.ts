import { afterEach, expect, it, vi } from 'vitest';
import type { ConnectionState } from '../../shared/ipc-channels';
import { useFleetTelemetryStore } from '../stores/fleet-telemetry-store';
import { useTelemetryStore, type TelemetryBatch } from '../stores/telemetry-store';
import { mirrorSensorBatch, sensorHealthAfterConnectionChange } from './sensor-health-session';

const key = 't1:1.1';
const connected: ConnectionState = {
  isConnected: true, systemId: 1, packetsReceived: 1, packetsSent: 0,
  focus: { vehicleKey: key, viaFleet: false, primaryLink: true },
};
const healthy = { present: 1, enabled: 1, health: 1 };
const unhealthy = { ...healthy, health: 0 };
const battery = { voltage: 12.4, current: 1, remaining: 86 };

afterEach(() => {
  useFleetTelemetryStore.getState().clear();
  useTelemetryStore.getState().reset();
  vi.useRealTimers();
});

it('applies sparse health immediately and cannot replay it from a queued redraw after a reset', () => {
  const pending: TelemetryBatch[] = [];
  mirrorSensorBatch({ __vehicleKey: key, sensorHealth: healthy, battery }, (batch) => pending.push(batch));
  expect(useTelemetryStore.getState().sensorHealth).toEqual(healthy);
  expect(pending).toEqual([{ __vehicleKey: key, battery }]);
  useTelemetryStore.getState().reset();
  for (const batch of pending) useTelemetryStore.getState().updateBatch(batch);
  expect(useTelemetryStore.getState().sensorHealth).toBeNull();
  expect(useTelemetryStore.getState().battery.voltage).toBe(battery.voltage);
});

it('expires published and buffered health on a board swap while preserving other fields and vehicles', () => {
  vi.useFakeTimers();
  const fleet = useFleetTelemetryStore.getState();
  fleet.applyBatch(key, { sensorHealth: healthy, battery });
  vi.advanceTimersByTime(200);
  fleet.applyBatch(key, { sensorHealth: unhealthy });
  fleet.applyBatch('t2:1.1', { sensorHealth: healthy });
  expect(sensorHealthAfterConnectionChange(
    { ...connected, boardUid: 'a' }, { ...connected, boardUid: 'b' }, key, healthy,
  )).toBeNull();
  expect(useFleetTelemetryStore.getState().byVehicle[key]?.sensorHealth).toBeUndefined();
  vi.advanceTimersByTime(200);
  const snapshots = useFleetTelemetryStore.getState().byVehicle;
  expect(snapshots[key]?.sensorHealth).toBeUndefined();
  expect(snapshots[key]?.battery).toEqual(battery);
  expect(snapshots['t2:1.1']?.sensorHealth).toEqual(healthy);
});

it('retains health on metadata enrichment and reads the selected vehicle on a fleet switch', () => {
  vi.useFakeTimers();
  const to = 't2:1.1';
  const fleet = useFleetTelemetryStore.getState();
  fleet.applyBatch(to, { sensorHealth: unhealthy });
  vi.advanceTimersByTime(200);
  expect(sensorHealthAfterConnectionChange(connected, { ...connected, boardUid: 'a' }, key, healthy)).toBe(healthy);
  const next = { ...connected, focus: { vehicleKey: to, viaFleet: true, primaryLink: false } };
  expect(sensorHealthAfterConnectionChange(connected, next, to, healthy)).toEqual(unhealthy);
});
