import { useMemo } from 'react';
import { ORIENTATION_DOWN, type DistanceSensorData } from '../../shared/telemetry-types';
import { useVehicleClass } from '../components/camera/hud3d/use-approach-context';
import { readRangefinders } from '../components/mavlink-config/sensors/rangefinders';
import { useParameterStore } from '../stores/parameter-store';
import { useTelemetryStore } from '../stores/telemetry-store';

/**
 * How far above the ground the downward rangefinder sits with the vehicle
 * landed, in metres. Boats and subs measure depth from the sensor: 0 there.
 */
export function useLandedSensorHeight(): number {
  const parameters = useParameterStore((s) => s.parameters);
  const cls = useVehicleClass();
  return useMemo(() => {
    if (cls === 'rover' || cls === 'sub') return 0;
    const sensor = readRangefinders(parameters.keys(), (n) => parameters.get(n))
      .find((s) => s.type !== 0 && s.orientation === ORIENTATION_DOWN);
    return sensor?.landed ? (parameters.get(sensor.landed.name)?.value ?? 0) / sensor.landed.perMetre : 0;
  }, [parameters, cls]);
}

/** A reading turned into height above ground, so a landed vehicle shows 0. */
export function aboveGround(reading: DistanceSensorData, landedM: number): DistanceSensorData {
  const lower = (m: number) => Math.max(0, m - landedM);
  return { ...reading, distance: lower(reading.distance), min: lower(reading.min), max: lower(reading.max) };
}

/** The downward rangefinder as height above ground; null until one reports. */
export function useRangefinderHeight(): DistanceSensorData | null {
  const raw = useTelemetryStore((s) => s.rangefinder);
  const landedM = useLandedSensorHeight();
  return useMemo(() => (raw ? aboveGround(raw, landedM) : null), [raw, landedM]);
}
