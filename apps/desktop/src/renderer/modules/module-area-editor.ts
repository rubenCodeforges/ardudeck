import type {
  AreaEditorObjectInfo,
  AreaEditorOverlayLine,
  AreaEditorPanelRegistration,
  AreaEditorState,
  SurveyCameraInfo,
  SurveyEstimate,
  SurveyEstimateRequest,
  SurveyVehicleInfo,
} from '@ardudeck/module-sdk';
import type { ComponentType } from 'react';
import { create } from 'zustand';
import { createSlugRegistry } from './slug-registry';
import { useObjectsStore } from '../area-editor/objects-store';
import { objectWorldRing, objectWorldHoles } from '../area-editor/area-object';
import { colorForIndex } from '../area-editor/objects-geo';
import { polygonArea } from '../components/survey/geo-math';
import { useSurveyStore } from '../stores/survey-store';
import { useSettingsStore, vehicleCruiseSpeed, vehicleEnduranceSec, vehiclePackWh } from '../stores/settings-store';
import { getSurveyGenerator, patternToGeneratorId } from '../components/survey/generator-registry';
import { CAMERA_PRESET_GROUPS, MAGNETOMETER_SENSOR } from '../components/survey/camera-presets';
import { calculateAltitudeForGSD } from '../components/survey/survey-stats';
import type { CameraPreset, SurveyConfig } from '../components/survey/survey-types';

export interface AreaEditorPanelEntry {
  title: string;
  component: ComponentType;
  width: number;
}

export const areaEditorPanelRegistry = createSlugRegistry<AreaEditorPanelEntry>();

export function registerAreaEditorPanel(slug: string, reg: AreaEditorPanelRegistration): void {
  if (!reg?.id || typeof reg.component !== 'function') {
    throw new Error(`[module:${slug}] area editor panel needs an id and a component`);
  }
  areaEditorPanelRegistry.register(slug, reg.id, {
    title: reg.title || reg.id,
    component: reg.component as ComponentType,
    width: Math.min(720, Math.max(320, Math.round(reg.width ?? 480))),
  });
}

const PANEL_MAX_WIDTH = 1200;

/** Lets an open panel grow for a wide step (a document preview) and shrink back. */
export function setAreaEditorPanelWidth(slug: string, id: string, width: number): void {
  const entry = areaEditorPanelRegistry.list().find((e) => e.slug === slug && e.id === id);
  if (!entry || !Number.isFinite(width)) return;
  areaEditorPanelRegistry.register(slug, id, { ...entry.value, width: Math.min(PANEL_MAX_WIDTH, Math.max(320, Math.round(width))) });
}

/** Guide lines a cargo panel draws on the editor map, by cargo slug. */
type PickResolver = (point: { lat: number; lng: number } | null) => void;

export const useAreaEditorOverlayStore = create<{
  bySlug: Record<string, AreaEditorOverlayLine[]>;
  set: (slug: string, lines: AreaEditorOverlayLine[]) => void;
  /** A cargo waiting for the pilot's next map click. */
  pick: PickResolver | null;
  requestPick: (resolve: PickResolver) => void;
  finishPick: (point: { lat: number; lng: number } | null) => void;
}>((set, get) => ({
  bySlug: {},
  pick: null,
  requestPick: (resolve) => {
    get().pick?.(null);
    set({ pick: resolve });
  },
  finishPick: (point) => {
    const resolve = get().pick;
    set({ pick: null });
    resolve?.(point);
  },
  set: (slug, lines) => set((s) => {
    const bySlug = { ...s.bySlug };
    if (lines.length === 0) delete bySlug[slug];
    else bySlug[slug] = lines;
    return { bySlug };
  }),
}));

export function unregisterAreaEditorForSlug(slug: string): void {
  areaEditorPanelRegistry.unregisterAll(slug);
  useAreaEditorOverlayStore.getState().set(slug, []);
}

export function areaEditorState(): AreaEditorState {
  const { objects, selectedId } = useObjectsStore.getState();
  return {
    selectedId,
    objects: objects.map((o, i): AreaEditorObjectInfo => {
      const ring = objectWorldRing(o);
      const corridor = o.type === 'corridor';
      return {
        id: o.id,
        name: o.name,
        type: o.type,
        role: o.fenceType ? 'fence' : o.role ?? 'area',
        visible: o.visible,
        selected: o.id === selectedId,
        color: o.color ?? colorForIndex(i),
        ring,
        holes: corridor ? [] : objectWorldHoles(o),
        ...(corridor ? { corridorWidthM: o.corridorWidthM ?? 60 } : {}),
        areaM2: corridor || ring.length < 3 ? 0 : polygonArea(ring),
      };
    }),
  };
}

export function subscribeAreaEditorState(listener: (state: AreaEditorState) => void): () => void {
  return useObjectsStore.subscribe((s, prev) => {
    if (s.objects !== prev.objects || s.selectedId !== prev.selectedId) listener(areaEditorState());
  });
}

function allCameras(): { group: string; preset: CameraPreset }[] {
  const out = CAMERA_PRESET_GROUPS.flatMap((g) => g.presets.map((preset) => ({ group: g.group, preset })));
  for (const preset of useSettingsStore.getState().userCameraPresets ?? []) out.push({ group: 'Custom', preset });
  return out.filter((c) => c.preset.sensorWidth > 0 && c.preset.focalLength > 0 && c.preset.imageWidth > 0);
}

export function surveyCameras(): SurveyCameraInfo[] {
  return allCameras().map(({ group, preset }) => ({
    name: preset.name,
    group,
    sensorWidthMm: preset.sensorWidth,
    sensorHeightMm: preset.sensorHeight,
    imageWidthPx: preset.imageWidth,
    imageHeightPx: preset.imageHeight,
    focalLengthMm: preset.focalLength,
  }));
}

export function surveyVehicles(): SurveyVehicleInfo[] {
  const { vehicles, activeVehicleId } = useSettingsStore.getState();
  return vehicles.map((v) => ({
    id: v.id,
    name: v.name,
    type: v.type,
    active: v.id === activeVehicleId,
    cruiseSpeedMps: vehicleCruiseSpeed(v),
    enduranceSec: vehicleEnduranceSec(v),
    packWh: vehiclePackWh(v),
  }));
}

/** Plans the area with the planner's own generator and settings; nothing is written to a mission. */
export async function estimateSurvey(req: SurveyEstimateRequest): Promise<SurveyEstimate | null> {
  const corridor = !!req.corridor;
  if (!Array.isArray(req.polygon) || req.polygon.length < (corridor ? 2 : 3)) return null;
  if (!(req.speedMps > 0)) return null;
  const base = useSurveyStore.getState().config;

  const named = req.cameraName ? allCameras().find((c) => c.preset.name === req.cameraName)?.preset : undefined;
  let camera: CameraPreset;
  if (req.lineSpacingM && req.lineSpacingM > 0) {
    camera = { ...(named ?? MAGNETOMETER_SENSOR), name: named?.name ?? 'Sensor', lineSpacing: req.lineSpacingM };
  } else if (named) {
    camera = named;
  } else {
    camera = base.camera;
  }

  let altitude = req.altitudeM && req.altitudeM > 0 ? req.altitudeM : base.altitude;
  if (!(req.altitudeM && req.altitudeM > 0) && req.gsdCm && req.gsdCm > 0 && camera.sensorWidth > 0) {
    altitude = calculateAltitudeForGSD(camera.sensorWidth, camera.focalLength, camera.imageWidth, req.gsdCm);
  }

  const pattern = corridor ? 'corridor' : req.pattern === 'crosshatch' ? 'crosshatch' : 'grid';
  const config: SurveyConfig = {
    ...base,
    pattern,
    generatorId: undefined,
    polygon: req.polygon,
    ...(req.holes && req.holes.length > 0 && !corridor ? { holes: req.holes } : { holes: undefined }),
    ...(corridor ? { corridorWidth: req.corridor!.widthM } : {}),
    camera,
    altitude,
    speed: req.speedMps,
    planBy: 'altitude',
    frontOverlap: req.frontOverlapPct ?? base.frontOverlap,
    sideOverlap: req.sideOverlapPct ?? base.sideOverlap,
    ...(req.airframe ? { gridMode: req.airframe === 'copter' ? 'copter' : 'plane' } : {}),
  };

  const reg = getSurveyGenerator(patternToGeneratorId(pattern)) ?? getSurveyGenerator('builtin.grid');
  if (!reg) return null;
  try {
    const result = await reg.generate(config);
    if (!result || result.waypoints.length < 2) return null;
    const st = result.stats;
    return {
      areaM2: corridor ? st.areaCovered : polygonArea(req.polygon),
      altitudeM: altitude,
      gsdCm: st.gsd,
      lineCount: st.lineCount,
      lineSpacingM: st.lineSpacing,
      flightDistanceM: st.flightDistance,
      flightTimeSec: st.flightTime,
      photoCount: camera.sensorWidth > 0 ? st.photoCount : 0,
      path: result.waypoints.map((w) => ({ lat: w.lat, lng: w.lng })),
      lineStarts: result.legStarts ?? [],
      warnings: result.warnings ?? [],
    };
  } catch (err) {
    console.warn('[survey.estimate] generator failed', err);
    return null;
  }
}
