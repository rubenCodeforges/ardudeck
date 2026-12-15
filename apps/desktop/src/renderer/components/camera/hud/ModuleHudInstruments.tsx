/**
 * Renders module-contributed HUD instruments (host.hud.registerInstrument) into
 * the HUD's own SVG, so a cargo's symbology (e.g. the Release Point CCRP/CCIP
 * reticle) draws alongside the built-in instruments - in the live camera
 * overlay AND the OSD Tool designer preview, with the same demo/live values.
 *
 * Mounted inside FighterHud's <svg>, so each instrument's returned <g> shares
 * the 1600x900 viewBox and lines up with the pitch ladder. Only the instruments
 * toggled on in config.moduleInstruments draw; a module that isn't loaded
 * contributes nothing.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { HudInstrumentContext, HudMissionWaypoint, HudGuideMarker, HudCommandTarget, HudRoiTarget } from '@ardudeck/module-sdk';
import { listModuleHudInstruments, subscribeModuleHudInstruments } from '../../../modules/module-hud-registry';
import { useVehicleMissionView } from '../../../stores/vehicle-mission-store';
import { useActiveVehicleTarget } from '../../../stores/command-target-store';
import { useRoiTargetStore } from '../../../stores/roi-target-store';
import { isMarker, useGuideStore } from '../../../stores/guide-store';
import { buildHudProjection } from './hud-projection';
import type { HudConfig } from './hud-config';
import type { FighterHudValues } from './FighterHud';
import type { FramePoseBus } from '../hud3d/frame-pose-bus';

interface Props {
  v: FighterHudValues;
  config: HudConfig;
  /** Conformal viewBox units per degree; defaults to the fixed HUD scale. */
  pxPerDeg?: number;
  /** Optional SVT render-frame pose source. */
  framePoses?: FramePoseBus;
}

const noFramePose = () => null;
const noFramePoseSubscription = () => () => {};

export function ModuleHudInstruments({ v, config, pxPerDeg, framePoses }: Props) {
  // Re-read when a module registers/unregisters an instrument (snapshot on count).
  useSyncExternalStore(subscribeModuleHudInstruments, () => listModuleHudInstruments().length);
  // Per-frame poses only while a cargo instrument draws. The store update lands in a microtask
  // before paint, so no flushSync inside the SVT frame.
  const anyEnabled = listModuleHudInstruments().some((i) => i.render && config.moduleInstruments[i.id]);
  const bus = anyEnabled ? framePoses : undefined;
  const subscribeFramePose = useCallback((notify: () => void) => bus
    ? bus.subscribe(notify)
    : noFramePoseSubscription(), [bus]);
  const getFramePose = useCallback(() => bus?.last() ?? null, [bus]);
  const framePose = useSyncExternalStore(subscribeFramePose, getFramePose, noFramePose);
  const { items: missionItems } = useVehicleMissionView();
  const commandTarget = useActiveVehicleTarget();
  const pointOfInterest = useRoiTargetStore((state) => state.target);
  const guides = useGuideStore((state) => state.guides);

  const instruments = listModuleHudInstruments();
  if (instruments.length === 0) return null;

  const enabled = instruments.filter((i) => i.render && config.moduleInstruments[i.id]);
  if (enabled.length === 0) return null;

  const ctx: HudInstrumentContext = {
    projection: buildHudProjection(config, pxPerDeg),
    framePose,
    pointOfInterest: pointOfInterest as HudRoiTarget | null,
    values: {
      roll: framePose?.rollDeg ?? v.roll,
      pitch: framePose?.pitchDeg ?? v.pitch,
      heading: framePose?.yawDeg ?? v.heading,
      airspeed: v.airspeed,
      groundspeed: v.groundspeed,
      altitude: framePose?.agl ?? v.altitude,
      vario: v.vario,
      throttle: v.throttle,
      vx: framePose?.vN ?? v.vx,
      vy: framePose?.vE ?? v.vy,
      vz: framePose?.vD ?? v.vz,
      lat: framePose?.lat ?? v.lat,
      lon: framePose?.lon ?? v.lon,
    },
    mission: missionItems as unknown as HudMissionWaypoint[],
    markers: guides
      .filter((guide) => guide.visible && isMarker(guide))
      .map((guide) => ({
        id: guide.id,
        name: guide.name,
        ...(guide.role && guide.role !== 'area' ? { role: guide.role } : {}),
        latitude: guide.polygon[0]!.lat,
        longitude: guide.polygon[0]!.lng,
      })) as HudGuideMarker[],
    commandTarget: (commandTarget as unknown as HudCommandTarget | null) ?? null,
  };

  return (
    <>
      {enabled.map((inst) => {
        let node: ReactNode = null;
        try {
          node = inst.render!(ctx) as ReactNode;
        } catch {
          node = null; // a misbehaving module must not break the HUD
        }
        return <g key={inst.id}>{node}</g>;
      })}
    </>
  );
}
