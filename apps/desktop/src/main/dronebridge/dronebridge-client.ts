/**
 * Stateless HTTP client for the DroneBridge ESP32 REST API.
 * No auth required — DroneBridge uses open HTTP endpoints.
 */

import { isIPv4 } from 'net';
import { networkInterfaces } from 'os';
import type {
  DroneBridgeInfo,
  DroneBridgeProblem,
  DroneBridgeStats,
  DroneBridgeSettings,
  DroneBridgeClients,
} from '../../shared/dronebridge-types.js';

const DEFAULT_TIMEOUT = 5000;

/** Fetch with AbortController timeout */
async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function baseUrl(ip: string): string {
  return `http://${ip}`;
}

/**
 * Probe a DroneBridge device — returns info if reachable, null otherwise.
 */
export async function probe(ip: string): Promise<DroneBridgeInfo | null> {
  try {
    const res = await fetchWithTimeout(`${baseUrl(ip)}/api/system/info`);
    if (!res.ok) return null;
    const info = (await res.json()) as DroneBridgeInfo;
    return typeof info?.major_version === 'number' ? info : null;
  } catch {
    return null;
  }
}

function toNumber(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

/** Whether this computer is on the network the address belongs to. Names count as reachable. */
export function onSameNetwork(ip: string, interfaces = networkInterfaces()): boolean {
  if (!isIPv4(ip)) return true;
  return Object.values(interfaces).some((list) => list?.some((a) => {
    if (a.family !== 'IPv4') return false;
    const size = 2 ** 32 - toNumber(a.netmask);
    return Math.floor(toNumber(a.address) / size) === Math.floor(toNumber(ip) / size);
  }));
}

/** Finds out why an address does not answer as a bridge. */
export async function diagnose(ip: string): Promise<DroneBridgeProblem> {
  try {
    await fetchWithTimeout(baseUrl(ip), undefined, 3000);
  } catch {
    return onSameNetwork(ip) ? 'noAnswer' : 'wrongNetwork';
  }
  try {
    // ArduDeck MAVLink Bridge 1.0 had a settings page but not this API.
    const res = await fetchWithTimeout(`${baseUrl(ip)}/api/state`, undefined, 3000);
    const state = res.ok ? ((await res.json()) as { baudFound?: boolean }) : null;
    if (typeof state?.baudFound === 'boolean') return 'oldBridge';
  } catch {
    // Not ours
  }
  return 'otherFirmware';
}

/**
 * Get system info. Throws on failure.
 */
export async function getInfo(ip: string): Promise<DroneBridgeInfo> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/system/info`);
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
  return (await res.json()) as DroneBridgeInfo;
}

/**
 * Get system stats (connected clients, throughput, RSSI).
 */
export async function getStats(ip: string): Promise<DroneBridgeStats> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/system/stats`);
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
  const stats = (await res.json()) as Partial<DroneBridgeStats>;
  // Firmware builds differ in which fields they report; fill in the gaps so the UI can rely on the type.
  return {
    read_bytes: stats.read_bytes ?? 0,
    serial_dec_mav_msgs: stats.serial_dec_mav_msgs ?? 0,
    tcp_connected: stats.tcp_connected ?? 0,
    udp_connected: stats.udp_connected ?? 0,
    udp_clients: stats.udp_clients ?? [],
    current_client_ip: stats.current_client_ip ?? '',
    esp_rssi: stats.esp_rssi ?? 0,
    connected_sta: stats.connected_sta ?? [],
    vehicle: stats.vehicle,
  };
}

/**
 * Get all configurable settings.
 */
export async function getSettings(ip: string): Promise<DroneBridgeSettings> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/settings`);
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
  return (await res.json()) as DroneBridgeSettings;
}

/**
 * Update settings. Accepts partial settings object.
 */
export async function updateSettings(
  ip: string,
  settings: Partial<DroneBridgeSettings>,
): Promise<{ status: string; msg: string }> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!res.ok) {
    const answer = (await res.json().catch(() => null)) as { msg?: string } | null;
    return { status: 'error', msg: answer?.msg ?? `${res.status} ${res.statusText}` };
  }
  return (await res.json()) as { status: string; msg: string };
}

/**
 * Get connected UDP clients.
 */
export async function getClients(ip: string): Promise<DroneBridgeClients> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/system/clients`);
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
  return (await res.json()) as DroneBridgeClients;
}

/**
 * Add a UDP client endpoint.
 */
export async function addUdpClient(
  ip: string,
  clientIp: string,
  clientPort: number,
): Promise<void> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/settings/clients/udp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      udp_client_ip: clientIp,
      udp_client_port: clientPort,
      save: true,
    }),
  });
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
}

/**
 * Clear all UDP client endpoints.
 */
export async function clearUdpClients(ip: string): Promise<void> {
  const res = await fetchWithTimeout(`${baseUrl(ip)}/api/settings/clients/clear_udp`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`DroneBridge API error: ${res.status} ${res.statusText}`);
}
