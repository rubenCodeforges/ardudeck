/** MSP2_INAV_ANALOG (0x2002), layout as in INAV Configurator's MSPHelper.js. */
export interface InavAnalog {
  cellCount: number;
  voltage: number;
  current: number;
  mAhDrawn: number;
  percentage: number;
}

export function parseInavAnalog(payload: Uint8Array): InavAnalog {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return {
    cellCount: view.getUint8(0) >> 4,
    voltage: view.getUint16(1, true) / 100,
    current: view.getInt16(3, true) / 100,
    mAhDrawn: view.getInt32(9, true),
    percentage: view.getUint8(21),
  };
}
