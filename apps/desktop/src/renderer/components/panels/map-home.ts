import { useMapHomeStore } from '../map/instruments/registry';
import { useTelemetryStore } from '../../stores/telemetry-store';

type Home = [number, number] | null;

/** Write the shared map home, as a value or an updater. Never the planned home: that can be kilometres away. */
export function setMapHome(next: Home | ((prev: Home) => Home)): void {
  const { home, setHome } = useMapHomeStore.getState();
  const value = typeof next === 'function' ? next(home) : next;
  if (value !== home) setHome(value);
}

/** Seed home from a fix only on the ground: once armed, the aircraft's position is not home. */
export function seedHome(prev: [number, number] | null, fix: [number, number]): [number, number] | null {
  if (prev) return prev;
  return useTelemetryStore.getState().flight.armed ? null : fix;
}

