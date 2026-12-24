import type { MSPPid } from '@ardudeck/msp-ts';

/** Position of each editable controller in MSP2_INAV_PID; every controller is 4 bytes: P, I, D, FF. */
const CONTROLLER = { roll: 0, pitch: 1, yaw: 2, level: 7 } as const;

/**
 * The board's own PID message with only the edited values changed. Its length is kept:
 * iNav 10 sends 12 controllers where 9 sends 11, and refuses a shorter message.
 */
export function patchInavPid(current: Uint8Array, pid: MSPPid): Uint8Array {
  const out = current.slice();
  for (const axis of ['roll', 'pitch', 'yaw', 'level'] as const) {
    const edit = pid[axis];
    const at = CONTROLLER[axis] * 4;
    if (!edit) continue;
    if (at + 4 > out.length) throw new Error(`PID message too short: ${out.length} bytes`); // i18n-exempt
    out[at] = edit.p;
    out[at + 1] = edit.i;
    out[at + 2] = edit.d;
    // ff is absent from the built msp-ts typings until the package is rebuilt
    const { ff } = edit as { ff?: number };
    if (ff !== undefined) out[at + 3] = ff;
  }
  return out;
}
