import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { ConnectionState } from '../../shared/ipc-channels';
import { useFleetTelemetryStore } from '../stores/fleet-telemetry-store';
import { useActiveVehicleStore } from '../stores/active-vehicle-store';
import { useConnectionStore } from '../stores/connection-store';
import { applyActiveSelectionFromBroadcast } from '../hooks/useFleet';
import { useTelemetryStore, type TelemetryBatch } from '../stores/telemetry-store';
import { didSensorSourceChange, mirrorSensorBatch, sensorHealthAfterConnectionChange } from './sensor-health-session';

const key = 't1:1.1';
const connected: ConnectionState = {
  isConnected: true, systemId: 1, packetsReceived: 1, packetsSent: 0,
  focus: { vehicleKey: key, viaFleet: false, primaryLink: true },
};
const healthy = { present: 1, enabled: 1, health: 1 };
const unhealthy = { ...healthy, health: 0 };
const battery = { voltage: 12.4, current: 1, remaining: 86 };

beforeEach(() => useConnectionStore.getState().setConnectionState(connected));

afterEach(() => {
  useFleetTelemetryStore.getState().clear();
  useActiveVehicleStore.getState().clearAll();
  useConnectionStore.getState().setConnectionState({ isConnected: false, packetsReceived: 0, packetsSent: 0 });
  useTelemetryStore.getState().reset();
  vi.useRealTimers();
});

it('uses a fresh fault received before a fleet switch even while the dashboard redraw is buffered', () => {
  vi.useFakeTimers();
  const fleet = useFleetTelemetryStore.getState();
  const to = 't2:1.1';
  const next = { ...connected, focus: { vehicleKey: to, viaFleet: true, primaryLink: true } };
  fleet.applyBatch(to, { sensorHealth: healthy, battery });
  vi.advanceTimersByTime(200);
  fleet.applyBatch(to, { sensorHealth: healthy, battery });
  fleet.applyBatch(to, { sensorHealth: unhealthy, battery: { ...battery, voltage: 11 } });
  expect(useFleetTelemetryStore.getState().byVehicle[to]?.sensorHealth).toEqual(healthy);
  applyActiveSelectionFromBroadcast('t2', to);
  expect(useTelemetryStore.getState().sensorHealth).toEqual(unhealthy);
  expect(useTelemetryStore.getState().battery.voltage).toBe(battery.voltage);
  expect(sensorHealthAfterConnectionChange(connected, next, to, healthy)).toEqual(unhealthy);
});

it('never applies an untagged primary sensor report to the selected secondary controller', () => {
  const to = 't2:1.1';
  useActiveVehicleStore.getState().setActive('t2', to);
  useConnectionStore.getState().setConnectionState({ ...connected, focus: { vehicleKey: to, viaFleet: true, primaryLink: true } });
  useTelemetryStore.getState().updateBatch({ sensorHealth: unhealthy });
  const flush = vi.fn();
  mirrorSensorBatch({ sensorHealth: healthy, battery }, flush);
  expect(useTelemetryStore.getState().sensorHealth).toEqual(unhealthy);
  expect(flush).toHaveBeenCalledWith({ battery });
});

it('keeps the selected secondary controller’s health when only the primary link is reconnecting', () => {
  const to = 't2:1.1';
  const secondary = { ...connected, focus: { vehicleKey: to, viaFleet: true, primaryLink: false } };
  expect(sensorHealthAfterConnectionChange(secondary, { ...secondary, isReconnecting: true }, to, unhealthy)).toEqual(unhealthy);
});

it.each([
  ['disconnect', connected, { ...connected, isConnected: false }],
  ['new session', { ...connected, isConnected: false }, connected],
  ['planned primary reboot', connected, { ...connected, isReconnecting: true }],
  ['primary reboot complete', { ...connected, isReconnecting: true }, connected],
  ['replacement controller', { ...connected, boardUid: 'a' }, { ...connected, boardUid: 'b' }],
  ['loss of a known board ID', { ...connected, boardUid: 'a' }, connected],
] as const)('invalidates the previous sensor source on %s', (_case, previous, next) => {
  expect(didSensorSourceChange(previous, next)).toBe(true);
});

it('distinguishes a primary receiving its registry key from switching to a secondary with the same sysid', () => {
  const early = { ...connected, focus: { vehicleKey: 'primary:1', viaFleet: false, primaryLink: true } };
  expect(didSensorSourceChange(early, connected)).toBe(false);
  const secondary = { ...connected, focus: { vehicleKey: 't2:1.1', viaFleet: true, primaryLink: true } };
  expect(didSensorSourceChange(early, secondary)).toBe(true);
});

it('expires the scoped cache when the board is replaced as the primary key is registered', () => {
  vi.useFakeTimers();
  useFleetTelemetryStore.getState().applyBatch(key, { sensorHealth: healthy });
  vi.advanceTimersByTime(200);
  const old = { ...connected, boardUid: 'old', focus: { vehicleKey: 'primary:1', viaFleet: false, primaryLink: true } };
  const replacement = { ...connected, boardUid: 'replacement' };
  expect(sensorHealthAfterConnectionChange(old, replacement, key, healthy)).toBeNull();
  expect(useFleetTelemetryStore.getState().getSelectionSnapshot(key)?.sensorHealth).toBeUndefined();
});

it('still accepts an untagged SYS_STATUS on a single primary link', () => {
  useConnectionStore.getState().setConnectionState({ ...connected, focus: undefined });
  mirrorSensorBatch({ sensorHealth: healthy }, vi.fn());
  expect(useTelemetryStore.getState().sensorHealth).toEqual(healthy);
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
