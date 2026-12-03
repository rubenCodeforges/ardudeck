import { createHmac } from 'node:crypto';
import { safeStorage } from 'electron';
import Store from 'electron-store';
import { AGENT_DEFAULT_PORT } from '@ardudeck/companion-types';
import type { MeshInfo } from '@ardudeck/companion-types';
import type { CompanionDiscoveryResult, MeshNodeFound, MeshScanOptions, MeshSettings, MeshTopology } from '../../shared/ipc-channels.js';
import { startDiscovery, stopDiscovery } from './companion-discovery.js';
import { companionConnection } from './companion-connection.js';
import { MeshMonitor, type MeshEndpoint } from './mesh-monitor.js';

// Must match os/mesh-node/files/ardudeck-mesh-setup.
const MESH_OVERLAY = '10.78.0';
const PROBE_TIMEOUT_MS = 2500;
const MDNS_WINDOW_MS = 3000;

interface MeshStore {
  fleetKey: string; // base64(safeStorage(key))
  address: string;
  nodes: MeshEndpoint[];
}

const store = new Store<MeshStore>({
  name: 'companion-mesh',
  defaults: { fleetKey: '', address: '', nodes: [] },
});

export function meshAgentToken(fleetKey: string): string {
  return createHmac('sha256', fleetKey).update('ardudeck-agent-token').digest('hex');
}

function loadFleetKey(): string | null {
  const encoded = store.get('fleetKey');
  if (!encoded) return null;
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
  } catch {
    return null;
  }
}

export function meshSettings(): MeshSettings {
  return { address: store.get('address'), hasFleetKey: loadFleetKey() !== null };
}

async function agentGet<T>(host: string, port: number, path: string, token: string): Promise<{ status: number; body: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`http://${host}:${port}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    return { status: res.status, body: res.ok ? await res.json() as T : null };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

function discoverAgents(): Promise<CompanionDiscoveryResult[]> {
  return new Promise((resolve) => {
    const found = new Map<string, CompanionDiscoveryResult>();
    startDiscovery((r) => found.set(`${r.host}:${r.port}`, r));
    setTimeout(() => {
      stopDiscovery();
      resolve([...found.values()]);
    }, MDNS_WINDOW_MS);
  });
}

/** One agent that knows the mesh: the ground node, or any node when this computer is on the mesh. */
async function findEntry(token: string, address: string): Promise<{ host: string; port: number; mesh: MeshInfo } | null> {
  const candidates = address
    ? [{ host: address, port: AGENT_DEFAULT_PORT }]
    : (await discoverAgents()).map((r) => ({ host: r.host, port: r.port }));
  const answers = await Promise.all(candidates.map(async (c) => ({
    ...c,
    mesh: (await agentGet<MeshInfo>(c.host, c.port, '/api/v1/mesh', token)).body,
  })));
  const meshes = answers.filter((a): a is { host: string; port: number; mesh: MeshInfo } => a.mesh !== null);
  return meshes.find((a) => a.mesh.role === 'ground') ?? meshes[0] ?? null;
}

async function describeNode(node: number, host: string, port: number, metric: number | null, token: string): Promise<MeshNodeFound | null> {
  const { status, body } = await agentGet<{ hostname?: string }>(host, port, '/api/v1/info', token);
  if (status === 403) return { node, host, port, hostname: `node-${node}`, paired: false, metric };
  if (!body) return null;
  return { node, host, port, hostname: body.hostname ?? `node-${node}`, paired: true, metric };
}

export async function scanMesh(options: MeshScanOptions): Promise<MeshNodeFound[]> {
  if (options.fleetKey) {
    store.set('fleetKey', safeStorage.encryptString(options.fleetKey).toString('base64'));
  }
  const address = options.address.trim();
  store.set('address', address);

  const fleetKey = loadFleetKey();
  if (!fleetKey) return [];
  const token = meshAgentToken(fleetKey);

  const entry = await findEntry(token, address);
  if (!entry) return [];
  const { mesh } = entry;
  const viaGround = mesh.role === 'ground';
  const endpoint = (node: number) => viaGround
    ? { host: entry.host, port: AGENT_DEFAULT_PORT + node }
    : { host: `${MESH_OVERLAY}.${node}`, port: AGENT_DEFAULT_PORT };

  const others = mesh.routes.filter((r) => r.node !== mesh.ground || !viaGround);
  const found = await Promise.all([
    describeNode(mesh.node, entry.host, entry.port, null, token),
    ...others.map((r) => {
      const { host, port } = endpoint(r.node);
      return describeNode(r.node, host, port, r.metric, token);
    }),
  ]);
  const result = found.filter((n): n is MeshNodeFound => n !== null).sort((a, b) => a.node - b.node);
  const paired = result.filter((n) => n.paired).map(({ node, host, port }) => ({ node, host, port }));
  store.set('nodes', paired);
  monitor?.watch(paired);
  return result;
}

let monitor: MeshMonitor | null = null;

/** Polls every paired node's /api/v1/mesh and reports the joined topology. */
export function startMeshMonitor(emit: (t: MeshTopology) => void): void {
  monitor?.stop();
  monitor = new MeshMonitor(async (e) => {
    const token = meshTokenForConnect();
    if (!token) return null;
    return (await agentGet<MeshInfo>(e.host, e.port, '/api/v1/mesh', token)).body;
  }, emit);
  monitor.watch(store.get('nodes'));
}

/** The pairing token for a mesh node, from the stored fleet key. */
export function meshTokenForConnect(): string | null {
  const fleetKey = loadFleetKey();
  return fleetKey ? meshAgentToken(fleetKey) : null;
}

/** The MAVLink signing passphrase every aircraft of this fleet shares. */
export function meshSigningPassphrase(): string | null {
  const fleetKey = loadFleetKey();
  return fleetKey ? createHmac('sha256', fleetKey).update('ardudeck-mavlink-signing').digest('hex') : null;
}

export function meshNodeInfo(): Promise<MeshInfo> {
  return companionConnection.restGet<MeshInfo>('/mesh');
}

// The node copies this file over its SD card's mesh.txt and re-applies it (ardudeck-mesh-reload.path).
const AGENT_MESH_TXT = '.ardudeck-agent/mesh.txt';

/** Gives the connected node a new node number. */
export async function setMeshNodeNumber(node: number): Promise<void> {
  if (!Number.isInteger(node) || node < 1 || node > 253) throw new Error(`invalid node number ${node}`); // i18n-exempt
  const text = await companionConnection.restGetText(`/files/read?path=${encodeURIComponent(AGENT_MESH_TXT)}`);
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*node\s*=/.test(l));
  if (at >= 0) lines[at] = `node=${node}`;
  else lines.unshift(`node=${node}`);
  await companionConnection.restPost('/files/write', {
    path: AGENT_MESH_TXT,
    data: Buffer.from(lines.join('\n'), 'utf-8').toString('base64'),
  });
}
