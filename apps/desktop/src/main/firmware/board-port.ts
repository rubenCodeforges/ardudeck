// Every serial port ArduDeck opens to an ESP32 board, so a flash can be sure none of them is left open.

import { SerialPort } from 'serialport';

const CLOSE_TIMEOUT_MS = 3000;
const OPENING_CHECK_MS = 25;
const tracked = new Set<SerialPort>();
/** macOS has two names for one port. */
const same = (a: string, b: string) => a.replace('/dev/cu.', '/dev/tty.') === b.replace('/dev/cu.', '/dev/tty.');

/** Call right after `new SerialPort`, before opening it. */
export function trackPort<T extends SerialPort>(port: T): T {
  for (const p of tracked) if (!p.isOpen && !p.opening) tracked.delete(p);
  tracked.add(port);
  return port;
}

/** Resolves once the port is closed, also when it is still opening. A driver that never calls back must not hold up a flash: its port check reports a port that is still open. */
export async function closePort(port: SerialPort): Promise<void> {
  for (let waited = 0; port.opening && waited < CLOSE_TIMEOUT_MS; waited += OPENING_CHECK_MS) await new Promise((r) => setTimeout(r, OPENING_CHECK_MS));
  if (!port.isOpen) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, CLOSE_TIMEOUT_MS);
    const done = () => { clearTimeout(timer); resolve(); };
    try { port.close(done); } catch { done(); }
  });
}

/** Closes whatever ArduDeck has open on this port, whoever opened it. */
export async function releasePort(path: string): Promise<void> {
  await Promise.all([...tracked].filter((p) => same(p.path, path) && (p.isOpen || p.opening)).map(closePort));
}

const NATIVE_USB = '303a';
const RESET_MS = 100;
const native = new Map<string, boolean>();
/** The chip's own USB: a reset there takes the port away. */
async function hasNativeUsb(path: string): Promise<boolean> {
  if (!native.has(path)) { const all = await SerialPort.list().catch(() => []); const found = all.find((p) => same(p.path, path)); if (!found) return false; native.set(path, found.vendorId?.toLowerCase() === NATIVE_USB); }
  return native.get(path)!;
}
const setLines = (port: SerialPort, rts: boolean) => new Promise<void>((resolve) => { try { port.set({ dtr: false, rts }, () => resolve()); } catch { resolve(); } });

/**
 * Call right after opening. Opening a port moves both reset lines, and releasing them together can leave the board
 * halted with its last picture on the screen. One pulse of reset alone always starts it. On the chip's own USB that only
 * happens with `restart`.
 */
export async function startBoard(port: SerialPort, restart = false): Promise<void> {
  if (restart || !(await hasNativeUsb(port.path))) { await setLines(port, true); await new Promise((r) => setTimeout(r, RESET_MS)); }
  await setLines(port, false);
}
