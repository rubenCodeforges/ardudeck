import type { FlightState } from '../../shared/telemetry-types';

/** The last armed state each vehicle reported, and when; null when it reports without knowing. Kept when a vehicle goes silent: one lost in flight still counts as armed. */
const lastSaid = new Map<string, { armed: boolean | null; at: number }>();

/** Vehicle keys are `transport:sysid.compid`; a batch from before the vehicle was identified has one without. */
const identified = (key: string): boolean => key.includes(':');
/** The same aircraft under another key: another transport, or from before it was identified. */
const sameVehicle = (old: string, now: string): boolean => (identified(old) ? old.slice(old.lastIndexOf(':')) === now.slice(now.lastIndexOf(':')) : identified(now));

export function noteFlight(vehicleKey: string, flight: Pick<FlightState, 'armed' | 'mode'> | undefined): void {
  if (!flight) return;
  if (!lastSaid.has(vehicleKey)) for (const key of [...lastSaid.keys()]) if (sameVehicle(key, vehicleKey)) lastSaid.delete(key);
  lastSaid.set(vehicleKey, { armed: flight.armed ? true : flight.mode === 'Unknown' ? null : false, at: performance.now() });
}

/** The link to a vehicle ended: one that was disarmed is forgotten, so the next one has to report first. */
export function noteDisconnected(): void {
  for (const [key, said] of [...lastSaid]) if (said.armed !== true) lastSaid.delete(key);
}

const SETTLE_MS = 5000;
const SILENT_MS = 3000;
/** The pilot pressed Disconnect, removed this link or stopped the simulator: what then falls silent is no lost aircraft. Waits for the last packets, and keeps vehicles that still report on other links. */
export function pilotEndedFlight(transportId?: string): void {
  setTimeout(() => {
    for (const [key, said] of [...lastSaid]) {
      if (performance.now() - said.at > SILENT_MS && (!transportId || key.startsWith(`${transportId}:`))) lastSaid.delete(key);
    }
  }, SETTLE_MS);
}

/** A link from outside may only take the pilot to another page when no vehicle is armed, or might be. */
export function externalLinkAllowed(connected: boolean): boolean {
  const states = [...lastSaid.values()].map((s) => s.armed);
  if (states.includes(true)) return false;
  return !connected || (states.length > 0 && !states.includes(null));
}
