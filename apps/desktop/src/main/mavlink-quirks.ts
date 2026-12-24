// Corrections for firmware that fills MAVLink fields wrongly (iNav 9.x; iNav 10 fixes them).

/** Climb and vz come in separate messages, so only samples this close are compared. */
const SAME_MOMENT_MS = 300;
/** Agreeing comparisons needed before the verdict changes; one stale pair proves nothing. */
const AGREE = 5;

const climbByVehicle = new Map<string, { climb: number; at: number }>();
const vzVerdict = new Map<string, { up: boolean; against: number }>();

export function noteClimb(vehicle: string, climb: number, now = Date.now()): void {
  climbByVehicle.set(vehicle, { climb, at: now });
}

/**
 * iNav only. vz is positive down, VFR_HUD climb positive up: matching signs mean vz was sent
 * upside down, which iNav 10 no longer does.
 */
export function fixVz(vehicle: string, vz: number, now = Date.now()): number {
  const state = vzVerdict.get(vehicle) ?? { up: false, against: 0 };
  const last = climbByVehicle.get(vehicle);
  if (last && now - last.at <= SAME_MOMENT_MS && Math.abs(last.climb) > 0.5 && Math.abs(vz) > 0.5) {
    const looksUp = Math.sign(vz) === Math.sign(last.climb);
    state.against = looksUp === state.up ? 0 : state.against + 1;
    if (state.against >= AGREE) {
      state.up = looksUp;
      state.against = 0;
    }
    vzVerdict.set(vehicle, state);
  }
  return state.up ? -vz : vz;
}

/** Another board may answer to the same system id next time. */
export function forgetQuirks(): void {
  climbByVehicle.clear();
  vzVerdict.clear();
}

/** iNav reports 65525 and similar when there is no throttle input. */
export function fixThrottle(throttle: number): number {
  return throttle > 100 ? 0 : throttle;
}
