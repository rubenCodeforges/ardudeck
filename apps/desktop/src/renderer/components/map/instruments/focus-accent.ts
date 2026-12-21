import { useActiveVehicleStore } from '../../../stores/active-vehicle-store';
import { useVehicleColor } from '../../../stores/vehicle-appearance-store';

export interface FocusAccent {
  color: string;
  sysid: number;
}

/** In a fleet, the colour and system id of the vehicle the cockpit instruments follow. */
export function useFocusAccent(): FocusAccent | null {
  const fleetCount = useActiveVehicleStore((s) => Object.keys(s.knownVehicles).length);
  const focusKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const sysid = useActiveVehicleStore((s) => (s.activeVehicleKey ? s.knownVehicles[s.activeVehicleKey]?.sysid ?? null : null));
  const color = useVehicleColor(focusKey ?? '', sysid ?? 0);
  if (fleetCount < 2 || sysid === null) return null;
  return { color, sysid };
}

/** Fleet-wide instruments show every vehicle, so they never take the focus colour. */
export function followsFocus(instrumentId: string): boolean {
  return !instrumentId.startsWith('fleet-');
}
