import { FLIGHT_MODES, PX4_FLIGHT_MODES, type FlightModeMeta } from '../../shared/flight-mode-meta';
import { getVehicleClass } from '../../shared/telemetry-types';
import { useConnectionStore } from '../stores/connection-store';
import { useParameterStore } from '../stores/parameter-store';
import { useArduPilotSitlStore } from '../stores/ardupilot-sitl-store';

export function vehicleModes(): FlightModeMeta[] {
  const cs = useConnectionStore.getState().connectionState;
  if (cs.firmware === 'px4') return PX4_FLIGHT_MODES;
  const q = useParameterStore.getState().parameters.get('Q_ENABLE')?.value;
  const sitl = useArduPilotSitlStore.getState();
  const cls = getVehicleClass(cs.mavType, {
    qEnable: typeof q === 'number' ? q : undefined,
    sitlFrame: sitl.isRunning ? sitl.model : undefined,
  });
  return FLIGHT_MODES[cls];
}

/** Modes to offer for a controller: the connected vehicle's, or the likely ones while nothing is connected. */
export function modesToOffer(rover: boolean): FlightModeMeta[] {
  return useConnectionStore.getState().connectionState.isConnected ? vehicleModes() : FLIGHT_MODES[rover ? 'rover' : 'copter'];
}

// The same job under another name on other vehicles and on PX4, so one setup works on all of them.
const SAME_JOB = [
  ['RTL', 'Return', 'QRTL'],
  ['Land', 'QLand'],
  ['Loiter', 'Position', 'QLoiter'],
  ['AltHold', 'Altitude', 'QHover', 'FBWB'],
  ['Stabilize', 'Stabilized', 'QStabilize'],
  ['Auto', 'Mission'],
  ['SmartRTL', 'Smart RTL'], // i18n-exempt
];

/** The vehicle's own mode for a saved mode name, or null when it has nothing like it. */
export function resolveMode(name: string, modes: readonly FlightModeMeta[]): FlightModeMeta | null {
  const at = (n: string) => modes.find((m) => m.name.toLowerCase() === n.toLowerCase());
  return at(name) ?? SAME_JOB.find((g) => g.some((n) => n.toLowerCase() === name.toLowerCase()))?.map(at).find((m) => m !== undefined) ?? null;
}

export type InputCommand = 'arm' | 'disarm' | 'mode' | 'rtl' | 'land';

/** Send a command from a controller button. False when there is no vehicle or it has no such mode. */
export async function runInputCommand(kind: InputCommand, mode?: string): Promise<boolean> {
  const api = window.electronAPI;
  if (!api || !useConnectionStore.getState().connectionState.isConnected) return false;
  if (kind === 'arm' || kind === 'disarm') return api.mavlinkArmDisarm(kind === 'arm');
  const wanted = kind === 'rtl' ? 'RTL' : kind === 'land' ? 'Land' : mode;
  const meta = wanted ? resolveMode(wanted, vehicleModes()) : null;
  return meta ? api.mavlinkSetMode(meta.modeNum) : false;
}
