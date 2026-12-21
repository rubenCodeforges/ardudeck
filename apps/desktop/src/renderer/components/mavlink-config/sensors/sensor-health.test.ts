import { describe, it, expect } from 'vitest';
import { SENSOR_BITS } from '../../../../shared/telemetry-types';
import { resolveSensorHealthStatus } from './sensor-health';

describe('resolveSensorHealthStatus', () => {
  it('returns no-data when SYS_STATUS is null', () => {
    for (const bit of Object.values(SENSOR_BITS)) {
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
    expect(SENSOR_BITS.BATTERY).toBe(0x2000000);
    expect(resolveSensorHealthStatus({ present: 0x80, enabled: 0x80, health: 0x80 }, SENSOR_BITS.BATTERY))
      .toBe('not-present');
    expect(resolveSensorHealthStatus({ present: 0x2000000, enabled: 0x2000000, health: 0x2000000 }, SENSOR_BITS.BATTERY))
      .toBe('healthy');
  });
});
