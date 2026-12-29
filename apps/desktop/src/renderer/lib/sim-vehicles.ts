import type { OrchestratorSource } from '../../shared/ipc-channels';
import { SWARM_SOURCE_PREFIX, useSwarmSitlStore } from '../stores/swarm-sitl-store';
import { useActiveVehicleStore } from '../stores/active-vehicle-store';
import { useArduPilotSitlStore } from '../stores/ardupilot-sitl-store';
import { useConnectionStore } from '../stores/connection-store';
import { useOrchestrationStore } from '../stores/orchestration-store';
import { useOrchestratorEngineStore } from '../stores/orchestrator-engine-store';
import { isPrimaryLinkUp } from './primary-link';

/** The source a fleet vehicle arrives on: the engine numbers its links in source order, peers excluded. */
function sourceOf(sources: readonly OrchestratorSource[], linkId: number): OrchestratorSource | undefined {
  return sources.filter((s) => s.kind !== 'peer')[linkId];
}

/**
 * True only for a vehicle that one of ArduDeck's own ArduPilot simulators flies. A real vehicle can share the
 * engine with a simulated swarm, so everything that arms or flies by itself asks this first; unknown means no.
 */
export function isSimVehicle(key: string | null): boolean {
  const vehicle = key ? useActiveVehicleStore.getState().knownVehicles[key] : undefined;
  if (!vehicle) return false;
  const server = useOrchestrationStore.getState().servers[vehicle.transportId];
  if (server) {
    if (!useSwarmSitlStore.getState().isRunning) return false;
    const entry = server.roster.find((r) => r.virtualSysid === vehicle.sysid);
    const source = entry && sourceOf(useOrchestratorEngineStore.getState().sources, entry.linkId);
    return source?.label?.startsWith(SWARM_SOURCE_PREFIX) === true;
  }
  const link = useConnectionStore.getState().connectionState;
  return useArduPilotSitlStore.getState().isRunning
    && isPrimaryLinkUp(link) && link.isSitl === true && link.connectionType === 'tcp' && link.systemId === vehicle.sysid;
}

/** The simulated vehicles, in the order they were launched. Re-renders with every store the answer depends on. */
export function useSimVehicleKeys(): string[] {
  const known = useActiveVehicleStore((s) => s.knownVehicles);
  useOrchestrationStore((s) => s.servers);
  useOrchestratorEngineStore((s) => s.sources);
  useConnectionStore((s) => s.connectionState);
  useArduPilotSitlStore((s) => s.isRunning);
  useSwarmSitlStore((s) => s.isRunning);
  return Object.values(known).filter((v) => isSimVehicle(v.key)).sort((a, b) => a.sysid - b.sysid).map((v) => v.key);
}
