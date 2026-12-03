import { create } from 'zustand';
import type { MeshTopology } from '../../shared/ipc-channels';

// A topology older than this is from nodes that stopped answering.
const STALE_MS = 15_000;

interface MeshTopologyState {
  topology: MeshTopology | null;
}

export const useMeshTopologyStore = create<MeshTopologyState>(() => ({ topology: null }));

window.electronAPI?.onCompanionMeshTopology?.((topology) => {
  useMeshTopologyStore.setState({ topology });
});

export function freshTopology(topology: MeshTopology | null, now = Date.now()): MeshTopology | null {
  return topology && now - topology.updatedAt <= STALE_MS ? topology : null;
}

// Babel's cost for a clean link is 96; 0xffff is unreachable.
export type MeshLinkTone = 'green' | 'amber' | 'red';
export function meshLinkTone(cost: number): MeshLinkTone {
  if (cost <= 256) return 'green';
  if (cost <= 1024) return 'amber';
  return 'red';
}
