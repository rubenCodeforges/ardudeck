import { useCallback } from 'react';
import { getVehicleClass, type ArduPilotVehicleClass } from '../../../../shared/telemetry-types';
import type { MapGuide } from '../../../../shared/guide-types';
import { useConnectionStore } from '../../../stores/connection-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { useArduPilotSitlStore } from '../../../stores/ardupilot-sitl-store';
import { approachContext, type ApproachContext } from './guide-nav';

export function useVehicleClass(): ArduPilotVehicleClass {
  const mavType = useConnectionStore((s) => s.connectionState.mavType);
  const q = useParameterStore((s) => s.parameters.get('Q_ENABLE')?.value);
  const sitlFrame = useArduPilotSitlStore((s) => (s.isRunning ? s.model : undefined));
  return getVehicleClass(mavType, { qEnable: typeof q === 'number' ? q : undefined, sitlFrame });
}

/** Resolves each runway's approach shape against the connected vehicle and its Q_RTL_ALT. */
export function useApproachContext(): (g: Pick<MapGuide, 'approachProfile'>) => ApproachContext {
  const cls = useVehicleClass();
  const qRtl = useParameterStore((s) => s.parameters.get('Q_RTL_ALT')?.value);
  const hover = typeof qRtl === 'number' ? qRtl : undefined;
  return useCallback((g) => approachContext(g, cls, hover), [cls, hover]);
}
