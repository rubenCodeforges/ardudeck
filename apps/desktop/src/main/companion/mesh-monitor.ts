import type { MeshInfo } from '@ardudeck/companion-types';
import type { MeshTopology } from '../../shared/ipc-channels.js';

const POLL_MS = 5000;
const UNREACHABLE = 0xffff;

export interface MeshEndpoint {
  node: number;
  host: string;
  port: number;
}

type Fetch = (endpoint: MeshEndpoint) => Promise<MeshInfo | null>;

/** Each node reports its own neighbours; the topology joins them and walks Babel's cheapest paths from the ground. */
export function buildTopology(infos: MeshInfo[]): MeshTopology {
  const ground = infos.find((i) => i.role === 'ground')?.node ?? infos[0]?.ground ?? null;
  const linkCost = new Map<string, number>();
  for (const info of infos) {
    for (const n of info.neighbours) {
      if (n.node === null || n.node === info.node) continue;
      const a = Math.min(info.node, n.node);
      const b = Math.max(info.node, n.node);
      const key = `${a}-${b}`;
      linkCost.set(key, Math.max(linkCost.get(key) ?? 0, n.cost));
    }
  }
  const links = [...linkCost].map(([key, cost]) => {
    const [a, b] = key.split('-').map(Number) as [number, number];
    return { a, b, cost };
  });

  const nodes: MeshTopology['nodes'] = {};
  if (ground !== null) {
    const adjacent = new Map<number, Array<{ to: number; cost: number }>>();
    for (const l of links) {
      if (l.cost >= UNREACHABLE) continue;
      adjacent.set(l.a, [...(adjacent.get(l.a) ?? []), { to: l.b, cost: l.cost }]);
      adjacent.set(l.b, [...(adjacent.get(l.b) ?? []), { to: l.a, cost: l.cost }]);
    }
    const best = new Map<number, { metric: number; hops: number; worstCost: number }>([[ground, { metric: 0, hops: 0, worstCost: 0 }]]);
    const open = new Set<number>([ground]);
    while (open.size > 0) {
      let current = -1;
      for (const n of open) if (current < 0 || best.get(n)!.metric < best.get(current)!.metric) current = n;
      open.delete(current);
      const here = best.get(current)!;
      for (const { to, cost } of adjacent.get(current) ?? []) {
        const metric = here.metric + cost;
        if (metric < (best.get(to)?.metric ?? Infinity)) {
          best.set(to, { metric, hops: here.hops + 1, worstCost: Math.max(here.worstCost, cost) });
          open.add(to);
        }
      }
    }
    for (const [node, path] of best) if (node !== ground) nodes[node] = path;
  }
  return { ground, links, nodes, updatedAt: Date.now() };
}

export class MeshMonitor {
  private timer: NodeJS.Timeout | null = null;
  private endpoints: MeshEndpoint[] = [];

  constructor(private readonly fetchInfo: Fetch, private readonly emit: (t: MeshTopology) => void) {}

  watch(endpoints: MeshEndpoint[]): void {
    this.endpoints = endpoints;
    if (this.timer) clearInterval(this.timer);
    if (endpoints.length === 0) {
      this.timer = null;
      return;
    }
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async poll(): Promise<void> {
    const infos = await Promise.all(this.endpoints.map((e) => this.fetchInfo(e)));
    this.emit(buildTopology(infos.filter((i): i is MeshInfo => i !== null)));
  }
}
