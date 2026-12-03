import fs from 'fs';
import net from 'net';
import type { MeshInfo, MeshNeighbour, MeshRoute } from '@ardudeck/companion-types';

// Must match os/mesh-node/files/ardudeck-mesh-setup.
const MESH_CONF = process.env.ARDUDECK_MESH_CONF || '/boot/firmware/mesh.txt';
const BABEL_PORT = 33123;
const UNDERLAY_PREFIX = '10.77.0.';
const DUMP_TIMEOUT_MS = 2000;

function readMeshConf(): Record<string, string> | null {
  let text: string;
  try {
    text = fs.readFileSync(MESH_CONF, 'utf-8');
  } catch {
    return null;
  }
  const conf: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) conf[m[1]!] = m[2]!;
  }
  return conf;
}

function babelDump(): Promise<string[]> {
  return new Promise((resolve) => {
    const lines: string[] = [];
    let buffer = '';
    let sent = false;
    const socket = net.connect(BABEL_PORT, '127.0.0.1');
    const done = () => { socket.destroy(); resolve(lines); };
    socket.setTimeout(DUMP_TIMEOUT_MS, done);
    socket.on('error', done);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line === 'ok') {
          if (!sent) {
            sent = true;
            socket.write('dump\n');
          } else {
            done();
          }
        } else if (sent && line.startsWith('add ')) {
          lines.push(line);
        }
      }
    });
  });
}

/** `add route 1a prefix 10.77.0.2/32 metric 96 via fe80::1` -> kind plus key/value pairs. */
function parseLine(line: string): { kind: string; fields: Record<string, string> } {
  const tokens = line.split(/\s+/);
  const fields: Record<string, string> = {};
  for (let i = 3; i + 1 < tokens.length; i += 2) fields[tokens[i]!] = tokens[i + 1]!;
  return { kind: tokens[1] ?? '', fields };
}

function nodeFromPrefix(prefix: string | undefined): number | null {
  if (!prefix?.startsWith(UNDERLAY_PREFIX) || !prefix.endsWith('/32')) return null;
  const n = Number(prefix.slice(UNDERLAY_PREFIX.length, -3));
  return Number.isInteger(n) && n >= 1 && n <= 254 ? n : null;
}

export async function getMeshInfo(): Promise<MeshInfo | null> {
  const conf = readMeshConf();
  if (!conf) return null;
  const node = Number(conf.node);
  const ground = Number(conf.ground ?? 254);

  const neighbours: MeshNeighbour[] = [];
  const routes: MeshRoute[] = [];
  for (const line of await babelDump()) {
    const { kind, fields } = parseLine(line);
    if (kind === 'neighbour') {
      neighbours.push({
        address: fields.address ?? '',
        rxcost: Number(fields.rxcost ?? 0xffff),
        txcost: Number(fields.txcost ?? 0xffff),
        cost: Number(fields.cost ?? 0xffff),
        node: null,
      });
    } else if (kind === 'route' && fields.installed === 'yes') {
      const to = nodeFromPrefix(fields.prefix);
      if (to === null || to === node) continue;
      routes.push({ node: to, metric: Number(fields.metric ?? 0xffff), via: fields.via ?? '', direct: fields.refmetric === '0' });
    }
  }
  for (const n of neighbours) {
    n.node = routes.find((r) => r.direct && r.via === n.address)?.node ?? null;
  }

  return {
    node,
    role: conf.role === 'ground' ? 'ground' : 'air',
    ground,
    meshId: conf.mesh_id ?? '',
    neighbours,
    routes,
  };
}
