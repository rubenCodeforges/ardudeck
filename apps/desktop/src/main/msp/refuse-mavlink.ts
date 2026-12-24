import type { Transport } from '@ardudeck/comms';

const MAVLINK_STX = new Set([0xfd, 0xfe]);
const guarded = new WeakSet<Transport>();

/**
 * Once a link speaks MSP, no MAVLink frame may reach it, whichever caller built it.
 * MSP frames start with '$' and CLI traffic is ASCII, so the first byte is enough.
 */
export function refuseMavlink(transport: Transport): void {
  if (guarded.has(transport)) return;
  guarded.add(transport);
  const write = transport.write.bind(transport);
  transport.write = async (data) => {
    if (MAVLINK_STX.has(data[0]!)) throw new Error('MAVLink frame refused on an MSP link'); // i18n-exempt
    return write(data);
  };
}
