import { boardPort, type BoardPort } from '../../../shared/ap-board-uarts';
import type { ParamChangeProposal } from '../../lib/param-proposal';

export type FcFirmware = 'ardupilot' | 'px4';
/** `print` is what the board shows at the port; null when that is not known. */
export interface FcPort { id: string; label: string; print: string | null; tx: string; rx: string; socket: boolean }

/** PX4 names ports by a code; the baud parameter carries the short name. */
const PX4_PORTS: { id: string; label: string; code: number }[] = [
  { id: 'TEL1', label: 'TELEM1', code: 101 }, { id: 'TEL2', label: 'TELEM2', code: 102 }, { id: 'TEL3', label: 'TELEM3', code: 103 }, { id: 'TEL4', label: 'TELEM4', code: 104 }, // i18n-exempt: port names
];
const MAVLINK2 = 2;

/** Ports to offer: what the vehicle has, or the usual ones while none is connected. `board` is the connected ArduPilot board. */
export function fcPorts(firmware: FcFirmware, has: ((name: string) => boolean) | null, board?: string): FcPort[] {
  if (firmware === 'px4') return PX4_PORTS.filter((p) => !has || p.id !== 'TEL4' || has('SER_TEL4_BAUD')).map(({ id, label }) => ({ id, label, print: label, tx: 'TX', rx: 'RX', socket: true }));
  const all = [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => (has ? has(`SERIAL${n}_PROTOCOL`) : n <= 5));
  return all.map((n) => boardPort(board, n)).filter((p): p is BoardPort => !!p)
    .map((p) => ({ id: String(p.serial), label: p.name ? `${p.name} (SERIAL${p.serial})` : `SERIAL${p.serial}`, print: p.name, tx: p.tx, rx: p.rx, socket: p.socket }));
}

export const defaultPort = (firmware: FcFirmware): string => (firmware === 'px4' ? 'TEL2' : '2');

/** What the port needs for MAVLink. `baud` null: the board finds the rate, so the vehicle keeps its own. */
export function portWrites(firmware: FcFirmware, port: string, baud: number | null, get: (name: string) => number | undefined): ParamChangeProposal[] {
  if (firmware === 'ardupilot') {
    return [{ name: `SERIAL${port}_PROTOCOL`, value: MAVLINK2 }, ...(baud ? [{ name: `SERIAL${port}_BAUD`, value: Math.floor(baud / 1000) }] : [])];
  }
  const code = PX4_PORTS.find((p) => p.id === port)!.code;
  const slots = [0, 1, 2];
  // The MAVLink instance already on this port, else a free one. Instance 0 is the main telemetry radio on TELEM 1.
  const slot = slots.find((i) => get(`MAV_${i}_CONFIG`) === code) ?? (port === 'TEL1' ? 0 : [1, 2].find((i) => get(`MAV_${i}_CONFIG`) === 0) ?? 1);
  return [
    ...(get('UXRCE_DDS_CFG') === code ? [{ name: 'UXRCE_DDS_CFG', value: 0 }] : []),
    { name: `MAV_${slot}_CONFIG`, value: code },
    ...(baud ? [{ name: `SER_${port}_BAUD`, value: baud }] : []),
  ];
}
