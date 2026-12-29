import { useEffect, useState } from 'react';
import { usePseudoTxStore, rcFunctionsFromParams } from '../stores/pseudo-tx-store';
import { useParameterStore } from '../stores/parameter-store';
import { useConnectionStore } from '../stores/connection-store';
import { useActiveVehicleStore } from '../stores/active-vehicle-store';
import { isSimVehicle } from '../lib/sim-vehicles';
import { useTelemetryStore } from '../stores/telemetry-store';
import { useVehicleClass } from './useVehicleClass';
import { checkHandover, type ControlCheck } from '../utils/joystick-safety';

/** Higher than this above home while armed counts as flying. */
const AIRBORNE_M = 2;

/**
 * The vehicle's own radio, or null. A simulator has none: it repeats the last sticks it was sent, often our own from before a
 * release or a reload, and asking the pilot to match those would lock them out.
 */
export function liveRadio(now = Date.now()): readonly number[] | null {
  const { rcChannels, lastRcChannels } = useTelemetryStore.getState();
  if (useConnectionStore.getState().connectionState.isSitl || isSimVehicle(useActiveVehicleStore.getState().activeVehicleKey)) return null;
  return lastRcChannels > 0 && now - lastRcChannels < RADIO_FRESH_MS && rcChannels.channels.length >= 4 ? rcChannels.channels : null;
}

export function isAirborne(): boolean {
  const { flight, position } = useTelemetryStore.getState();
  return flight.armed && position.relativeAlt > AIRBORNE_M;
}

/** A radio reading older than this is not a radio that is flying the vehicle. */
const RADIO_FRESH_MS = 1500;

/** The handover check against what the joystick would put on the wire right now. */
export function useHandoverCheck(): ControlCheck {
  const drives = usePseudoTxStore((s) => s.drives);
  const virtual = usePseudoTxStore((s) => s.virtualAxes !== null);
  const safeAt = usePseudoTxStore((s) => s.settings.safeAt);
  const channels = usePseudoTxStore((s) => s.channels);
  const params = useParameterStore((s) => s.parameters);
  useTelemetryStore((s) => s.rcChannels);
  const airborne = useTelemetryStore(isAirborne);
  const vehicleClass = useVehicleClass();
  // re-evaluate radio freshness even when no new RC frame arrives
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  const liveRc = liveRadio(now);
  return checkHandover(
    {
      roles: rcFunctionsFromParams(),
      vehicleClass,
      param: (name) => {
        const v = params.get(name)?.value;
        return typeof v === 'number' ? v : undefined;
      },
      liveRc,
      airborne,
      safeAt: drives.map((_, i) => safeAt[String(i)]),
    },
    (ch) => (virtual || drives[ch - 1] ? channels[ch - 1] ?? null : null),
  );
}
