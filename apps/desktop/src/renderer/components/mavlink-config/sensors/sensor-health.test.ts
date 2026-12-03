import { describe, it, expect } from 'vitest';
import { SENSOR_BITS } from '../../../../shared/telemetry-types';
import {
  SENSOR_INDICATOR_BITS,
  didSensorSourceChange,
  resolveSensorHealthStatus,
  sensorSourceFromState,
  type SensorSourceContext,
} from './sensor-health';

function makeSource(overrides: Partial<SensorSourceContext> = {}): SensorSourceContext {
  return {
    isConnected: true,
    isReconnecting: false,
    activeVehicleKey: null,
    focusedVehicleKey: null,
    focusedViaFleet: false,
    boardUid: null,
    systemId: 1,
    vehicleType: 'Rover',
    fcVariant: 'ArduPilot',
    ...overrides,
  };
}

describe('resolveSensorHealthStatus', () => {
  it('returns no-data when SYS_STATUS is null', () => {
    for (const bit of Object.values(SENSOR_INDICATOR_BITS)) {
      expect(resolveSensorHealthStatus(null, bit)).toBe('no-data');
    }
  });

  it('gives precedence to present -> enabled -> health', () => {
    const bit = SENSOR_BITS.BATTERY;
    // Even if enabled and health bits are set, present=0 means not-present.
    expect(resolveSensorHealthStatus({ present: 0, enabled: bit, health: bit }, bit)).toBe('not-present');
    // Present=1, enabled=0 means disabled even if health=1.
    expect(resolveSensorHealthStatus({ present: bit, enabled: 0, health: bit }, bit)).toBe('disabled');
    // Present=1, enabled=1, health=0 means unhealthy.
    expect(resolveSensorHealthStatus({ present: bit, enabled: bit, health: 0 }, bit)).toBe('unhealthy');
    // All three set means healthy.
    expect(resolveSensorHealthStatus({ present: bit, enabled: bit, health: bit }, bit)).toBe('healthy');
  });

  it('maps battery to MAV_SYS_STATUS_SENSOR_BATTERY (0x2000000), not 0x80', () => {
    expect(SENSOR_INDICATOR_BITS.battery).toBe(0x2000000);
    expect(resolveSensorHealthStatus({ present: 0x80, enabled: 0x80, health: 0x80 }, SENSOR_INDICATOR_BITS.battery))
      .toBe('not-present');
    expect(resolveSensorHealthStatus({ present: 0x2000000, enabled: 0x2000000, health: 0x2000000 }, SENSOR_INDICATOR_BITS.battery))
      .toBe('healthy');
  });
});

describe('didSensorSourceChange', () => {
  it('flags disconnect even when activeVehicleKey has not cleared yet', () => {
    const prev = makeSource({ isConnected: true, activeVehicleKey: 't1:1.1' });
    const next = makeSource({ isConnected: false, activeVehicleKey: 't1:1.1' });
    expect(didSensorSourceChange(prev, next)).toBe(true);
  });

  it('flags connect transitions so pre-connect stale snapshots cannot carry over', () => {
    const prev = makeSource({ isConnected: false });
    const next = makeSource({ isConnected: true });
    expect(didSensorSourceChange(prev, next)).toBe(true);
  });

  it('flags planned reboot reconnect transitions even when isConnected stays true', () => {
    const connected = makeSource({ isConnected: true, isReconnecting: false });
    const rebooting = makeSource({ isConnected: true, isReconnecting: true });
    expect(didSensorSourceChange(connected, rebooting)).toBe(true);
    expect(didSensorSourceChange(rebooting, connected)).toBe(true);
  });

  it('distinguishes primary:1 -> t1:1.1 key upgrade from switching to a fleet vehicle with sysid=1', () => {
    const primary = sensorSourceFromState(
      { isConnected: true, systemId: 1, focus: { vehicleKey: 'primary:1', viaFleet: false, primaryLink: true } },
      null,
    );
    const samePrimaryScoped = sensorSourceFromState(
      { isConnected: true, systemId: 1, focus: { vehicleKey: 't1:1.1', viaFleet: false, primaryLink: true } },
      null,
    );
    const otherFleetSameSysid = sensorSourceFromState(
      { isConnected: true, systemId: 1, focus: { vehicleKey: 't2:1.1', viaFleet: true, primaryLink: true } },
      null,
    );

    expect(didSensorSourceChange(primary, samePrimaryScoped)).toBe(false);
    expect(didSensorSourceChange(primary, otherFleetSameSysid)).toBe(true);
  });

  it('ignores progressive boardUid arrival on the same link, but flags boardUid swaps or loss', () => {
    const beforeUid = makeSource({ boardUid: null, systemId: 1 });
    const withUidA = makeSource({ boardUid: 'rover-a', systemId: 1 });
    const withUidB = makeSource({ boardUid: 'rover-b', systemId: 1 });
    const swappedWithoutUid = makeSource({ boardUid: null, systemId: 2 });

    expect(didSensorSourceChange(beforeUid, withUidA)).toBe(false);
    expect(didSensorSourceChange(withUidA, withUidB)).toBe(true);
    expect(didSensorSourceChange(withUidA, swappedWithoutUid)).toBe(true);
  });
});
