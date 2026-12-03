import { createSocket, type Socket } from 'node:dgram';
import type { UdpVehicleSighting } from '../shared/udp-vehicle-types.js';

const MAV_TYPE_GCS = 6;
const TICK_MS = 1000;
const STALE_MS = 4000;
const HOLD_AFTER_PAUSE_MS = 5000;

/** The first vehicle heartbeat in a datagram, read without answering it. */
export function heartbeatIn(data: Uint8Array): { sysid: number; vehicleType: number; autopilot: number } | null {
  for (let i = 0; i < data.length; i++) {
    const magic = data[i];
    const v2 = magic === 0xfd;
    if (!v2 && magic !== 0xfe) continue;
    const header = v2 ? 10 : 6;
    if (i + header > data.length) return null;
    const len = data[i + 1]!;
    const sysid = data[i + (v2 ? 5 : 3)]!;
    const msgid = v2 ? data[i + 7]! | (data[i + 8]! << 8) | (data[i + 9]! << 16) : data[i + 5]!;
    if (msgid !== 0 || len > 9 || sysid === 0 || i + header + len > data.length) continue;
    // MAVLink 2 drops trailing zero bytes, so a short heartbeat still has type and autopilot of 0.
    const vehicleType = len > 4 ? data[i + header + 4]! : 0;
    const autopilot = len > 5 ? data[i + header + 5]! : 0;
    if (vehicleType === MAV_TYPE_GCS) continue;
    return { sysid, vehicleType, autopilot };
  }
  return null;
}

/**
 * Listens on the usual MAVLink UDP port while nothing is connected, so a WiFi telemetry adapter
 * that broadcasts there is noticed without the pilot choosing UDP first. It never sends.
 */
export function startUdpVehicleWatch(opts: { port: number; isBusy: () => boolean }): {
  current: () => UdpVehicleSighting | null;
  /** Free the port now, for a connect that is about to bind it. */
  pause: () => void;
  stop: () => void;
} {
  let socket: Socket | null = null;
  let sighting: UdpVehicleSighting | null = null;
  let seenAt = 0;
  let holdUntil = 0;

  const close = (): void => {
    const s = socket;
    socket = null;
    sighting = null;
    if (s) {
      try { s.close(); } catch { /* already closed */ }
    }
  };

  const open = (): void => {
    const s = createSocket({ type: 'udp4', reuseAddr: true });
    socket = s;
    s.on('error', () => { if (socket === s) close(); });
    s.on('message', (msg, rinfo) => {
      const hb = heartbeatIn(msg);
      if (!hb) return;
      seenAt = Date.now();
      sighting = {
        address: rinfo.address,
        port: opts.port,
        sysid: hb.sysid,
        vehicleType: hb.vehicleType,
        autopilot: hb.autopilot,
        local: rinfo.address === '127.0.0.1',
      };
    });
    s.bind(opts.port);
  };

  const timer = setInterval(() => {
    if (opts.isBusy() || Date.now() < holdUntil) {
      close();
      return;
    }
    if (sighting && Date.now() - seenAt > STALE_MS) sighting = null;
    if (!socket) open();
  }, TICK_MS);
  timer.unref();

  return {
    current: () => sighting,
    pause: () => {
      holdUntil = Date.now() + HOLD_AFTER_PAUSE_MS;
      close();
    },
    stop: () => {
      clearInterval(timer);
      close();
    },
  };
}
