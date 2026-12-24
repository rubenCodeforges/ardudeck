/** Mode range slots on the board: all of them must be cleared, or old switches stay live. */
export function modeSlotCount(fcVariant: string | undefined): number {
  return fcVariant === 'INAV' ? 40 : 20;
}
