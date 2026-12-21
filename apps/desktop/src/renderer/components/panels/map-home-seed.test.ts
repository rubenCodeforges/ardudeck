import { describe, it, expect, beforeEach } from 'vitest';
import { seedHome, setMapHome } from './map-home';
import { useMapHomeStore } from '../map/instruments/registry';
import { useMissionStore } from '../../stores/mission-store';
import { useTelemetryStore } from '../../stores/telemetry-store';

const armed = (on: boolean) => useTelemetryStore.setState((s) => ({ flight: { ...s.flight, armed: on } }));

beforeEach(() => {
  useTelemetryStore.getState().reset();
  useMapHomeStore.getState().setHome(null);
  useMissionStore.setState({ homePosition: null });
  armed(false);
});

describe('telemetry map home across a view switch', () => {
  it('seeding keeps the home the map already had', () => {
    setMapHome([46.1, 7.2]);
    setMapHome((prev) => seedHome(prev, [46.5, 7.5]));
    expect(useMapHomeStore.getState().home).toEqual([46.1, 7.2]);
  });

  it('the autopilot home replaces a guessed one, even in flight', () => {
    setMapHome([46.1, 7.2]);
    armed(true);
    useTelemetryStore.getState().updateBatch({ fcHome: { lat: 42.4455, lon: 19.2571, altMsl: 48 } });
    expect(useMapHomeStore.getState().home).toEqual([42.4455, 19.2571]);
  });

  it('a vehicle switch drops the previous autopilot home', () => {
    useTelemetryStore.getState().updateBatch({ fcHome: { lat: 42.4455, lon: 19.2571, altMsl: 48 } });
    useTelemetryStore.getState().reset();
    expect(useMapHomeStore.getState().home).toBeNull();
  });

  it('never takes a planned home from elsewhere', () => {
    useMissionStore.setState({ homePosition: { lat: 46.1, lon: 7.2, alt: 0 } });
    expect(useMapHomeStore.getState().home).toBeNull();
  });

  it('in flight, the aircraft position never becomes home', () => {
    armed(true);
    expect(seedHome(null, [46.5, 7.5])).toBeNull();
  });

  it('on the ground, the first fix still sets home', () => {
    expect(seedHome(null, [46.5, 7.5])).toEqual([46.5, 7.5]);
    expect(seedHome([46.1, 7.2], [46.5, 7.5])).toEqual([46.1, 7.2]);
  });
});
