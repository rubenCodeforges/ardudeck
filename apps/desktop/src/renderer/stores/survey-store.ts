import { create } from 'zustand';
import { t } from '../../shared/i18n/index.js';
import { subscribeWithSelector } from 'zustand/middleware';
import type { LatLng, SurveyConfig, SurveyResult, SurveyPattern, AltitudeReference, GroundPattern, CorridorMode, StripOrderMode, SurveyFleetVehicle } from '../components/survey/survey-types';
import { DEFAULT_SURVEY_CONFIG, asOwnFlight, FLEET_SLOTS_MAX, fleetSlotKey, WAYPOINT_NAV_MAX_M } from '../components/survey/survey-types';
import type { CameraPreset } from '../components/survey/survey-types';
// Importing the generators barrel triggers self-registration of every
// built-in generator against the registry. Survey-store then dispatches
// via `getSurveyGenerator(id)` instead of a hardcoded switch.
import '../components/survey/generators';
import { getSurveyGenerator, patternToGeneratorId, resolveGeneratorId } from '../components/survey/generator-registry';
import { surveyToMissionItems } from '../components/survey/mission-builder';
import { computeTerrainFollowAltitudes, densifyTerrainFollow } from '../components/survey/survey-terrain-follow';
import { calculateAltitudeForGSD } from '../components/survey/survey-stats';
import { simplifyPolygon, bufferPolygonLatLng, latLngBboxOverlap } from '../components/survey/geo-math';
import { runWithActivity } from './activity-store';
import { parseGisArea, parseGisLines } from '../../shared/gis-area-import';
import { computeSurveyGroupSignature } from '../components/survey/survey-group-signature';
import { snapToNearestCenterline } from '../components/survey/generators/corridor-route';
import type { SurveyStart, SurveyFinish } from '../components/survey/survey-vehicle';
import { useSettingsStore } from './settings-store';
import { useMissionStore } from './mission-store';
import { useConnectionStore } from './connection-store';
import { MAV_CMD } from '../../shared/mission-types';
import { isSurveyGroup, createSurveyGroup, GROUP_COLOR_PALETTE, type SurveyGroup } from '../../shared/mission-group-types';
import type { SurveyDocument } from '../../shared/survey-document-types';

type DrawMode = 'none' | 'polygon' | 'branch';

// A recompute is "heavy" (worth a progress indicator + a yielded frame so it
// paints) when the polygon is dense or the last result was large. Cheap edits
// recompute inline so there's no spinner flash.
function recomputeIsHeavy(polygon: LatLng[] | null, result: SurveyResult | null): boolean {
  return (polygon?.length ?? 0) > 500 || (result?.waypoints?.length ?? 0) > 2000;
}

// Debounce so dragging a slider regenerates once when you stop, not on every
// pixel - the "recompute on release" behavior without per-slider handlers.
let recomputeTimer: ReturnType<typeof setTimeout> | null = null;
const RECOMPUTE_DEBOUNCE_MS = 350;

interface SurveyStore {
  // Drawing state
  drawMode: DrawMode;
  drawingVertices: LatLng[];

  // Survey state
  polygon: LatLng[] | null;
  config: Omit<SurveyConfig, 'polygon'>;
  result: SurveyResult | null;
  showFootprints: boolean;
  isActive: boolean;
  /** True while an async (remote) generator is computing. */
  generating: boolean;
  /** Last generator failure, user-facing. Cleared on the next successful run. */
  generatorError: string | null;

  /**
   * When non-null, the survey panel is editing a previously-inserted
   * SurveyGroup. Vertex / config edits no longer just update the draft —
   * they also mutate the SurveyGroup's polygon + config and regenerate
   * its WPs in place, so the mission stays in sync with what the user is
   * seeing on the map.
   *
   * Set automatically after a successful Insert, and when the user picks
   * an existing SurveyGroup via the "Edit" affordance on the table.
   * Cleared by clearSurvey() and when the panel exits.
   */
  editingGroupId: string | null;

  // Drawing actions
  startDrawing: () => void;
  addVertex: (lat: number, lng: number) => void;
  /** Move an already-placed vertex while still drawing (drag its handle). */
  updateDrawingVertex: (index: number, lat: number, lng: number) => void;
  /** Remove a placed vertex while still drawing (right-click its handle). */
  removeDrawingVertex: (index: number) => void;
  completePolygon: () => void;
  cancelDrawing: () => void;
  /** Begin drawing a branch centerline on the current corridor (map clicks). */
  startBranchDraw: () => void;
  /** Finish the in-progress branch and add it to the corridor's config. */
  completeBranch: () => void;
  /** Remove all branches from the current corridor config. */
  clearCorridorBranches: () => void;

  /**
   * Load a boundary (e.g. a map guide) into the survey draft and open the
   * panel, without committing anything. Generation runs with the current
   * config/engine; the user reviews and Inserts as usual.
   */
  loadDraftFromPolygon: (polygon: LatLng[], holes?: LatLng[][]) => void;
  /**
   * Load an open path as a corridor centerline and switch the panel to the
   * corridor pattern. Two points are enough: a corridor has no area.
   */
  loadDraftFromCenterline: (path: LatLng[]) => void;
  /**
   * Link the survey panel to a previously-committed SurveyGroup so further
   * edits write through to it.
   */
  setEditingGroupId: (id: string | null) => void;
  /**
   * Load an existing SurveyGroup back into the survey draft for editing.
   * Sets polygon/config/result from the group, marks the panel active, and
   * sets editingGroupId so future edits mutate the group in place.
   */
  loadFromGroup: (group: {
    id: string;
    polygon: Array<{ lat: number; lng: number }>;
    config: Record<string, unknown>;
    locked?: boolean;
  }) => void;

  // Config actions
  setPattern: (pattern: SurveyPattern) => void;
  /**
   * Select a module-supplied generator (registry id), or null to return to
   * the built-in pattern generators. Seeds engineParams with the generator's
   * declared field defaults for any key not already set.
   */
  setGeneratorId: (id: string | null) => void;
  /** Set one engine parameter (declared via the generator's configFields). */
  setEngineParam: (id: string, value: unknown) => void;
  /** Number of vehicles a fleet-capable engine plans for; 1 clears the fleet. */
  setFleetCount: (count: number) => void;
  updateFleetVehicle: (key: string, patch: Partial<Omit<SurveyFleetVehicle, 'key'>>) => void;
  setAltitude: (altitude: number) => void;
  setSpeed: (speed: number) => void;
  setFrontOverlap: (overlap: number) => void;
  setSideOverlap: (overlap: number) => void;
  setCamera: (camera: CameraPreset) => void;
  setGridAngle: (angle: number) => void;
  setOvershoot: (overshoot: number) => void;
  setTurnLoopDistance: (meters: number) => void;
  setTurnLoopUseParams: (on: boolean) => void;
  setExitExtension: (meters: number) => void;
  /** Straight run onto the first line, metres. */
  setLeadIn: (meters: number) => void;
  setMargin: (margin: number) => void;
  setCameraOffOutside: (v: boolean) => void;
  setGridMode: (mode: 'plane' | 'copter') => void;
  setAltitudeReference: (ref: AltitudeReference) => void;
  /** Toggle continuous DEM terrain-follow (bakes ground+AGL per waypoint). */
  setTerrainFollow: (on: boolean) => void;
  setShowFootprints: (show: boolean) => void;
  setGroundPattern: (pattern: GroundPattern) => void;
  setSpiralDirection: (direction: 'inward' | 'outward') => void;
  setPerimeterPasses: (passes: number) => void;
  setPlanBy: (mode: 'altitude' | 'gsd') => void;
  /** Set a target GSD (cm/px); back-solves altitude from the current camera. */
  setGsd: (gsd: number) => void;
  setEnduranceMinutes: (minutes: number) => void;
  /** Crosshatch second-pass altitude offset, % of relative altitude. */
  setCrossGridAltitudeOffset: (percent: number) => void;
  /** Grid only: one perpendicular tie line every N survey lines; 0 = off. */
  setTieLineEvery: (every: number) => void;
  // Corridor pattern tuning
  setCorridorWidth: (meters: number) => void;
  /** Length of one flight's stretch along the centreline, or null for auto. */
  setCorridorSectionLength: (meters: number | null) => void;
  // Panorama pattern tuning
  setPanoramaSide: (side: 'left' | 'right') => void;
  setPanoramaStandoff: (meters: number) => void;
  /** Set (or clear with null) the dragged tangent handles of one anchor. */
  setPanoramaTangent: (index: number, tangent: { inX: number; inY: number; outX: number; outY: number } | null) => void;
  setCorridorStrips: (count: number) => void;
  setCorridorBranchStrips: (count: number) => void;
  setCorridorMode: (mode: CorridorMode) => void;
  setCorridorSideOffset: (meters: number) => void;
  setCorridorMargin: (meters: number) => void;
  setMaxTurnAngle: (degrees: number) => void;
  /** Whether the mission opens with a takeoff item. */
  setStart: (start: SurveyStart) => void;
  /** What follows the last survey line: RTL, Land, or nothing. */
  setFinish: (finish: SurveyFinish) => void;
  /** Order the corridor strips are flown in: skip for the turn, or 1,2,3. */
  setStripOrder: (mode: StripOrderMode) => void;
  setFlipLegs: (flip: boolean) => void;
  setInvertPath: (invert: boolean) => void;

  // Polygon editing
  updateVertex: (index: number, lat: number, lng: number) => void;
  /** Insert a vertex after `index` (click the line to add a control point). */
  insertVertexAfter: (index: number, lat: number, lng: number) => void;
  removeVertex: (index: number) => void;
  /** Move a vertex of a corridor branch centerline (live edit). */
  updateBranchVertex: (branchIndex: number, vertexIndex: number, lat: number, lng: number) => void;
  /** Add a point to a branch, after `vertexIndex` (click the branch line). */
  insertBranchVertexAfter: (branchIndex: number, vertexIndex: number, lat: number, lng: number) => void;
  /** Delete a vertex of a corridor branch (drops the branch if it would fall below 2 points). */
  removeBranchVertex: (branchIndex: number, vertexIndex: number) => void;

  /**
   * Explicit polygon-edit mode. While active, vertex edits mutate only the
   * polygon (cheap) and mark the waypoints stale (`pendingRecompute`) instead of
   * regenerating on every drag - essential for large imported boundaries. Done
   * (commit=true) regenerates once; Cancel (commit=false) reverts to the
   * snapshot taken on enter.
   */
  polygonEditMode: boolean;
  pendingRecompute: boolean;
  /** Polygon snapshot captured on enterPolygonEdit, used to revert on Cancel. */
  editSnapshot: LatLng[] | null;
  enterPolygonEdit: () => void;
  exitPolygonEdit: (commit: boolean) => void;

  /**
   * Shape is pinned while the numbers are tuned: handles stop dragging and
   * every geometry mutator refuses, so a stray drag over the map cannot move
   * an area or corridor. Mirrors the editing group's `locked` flag.
   */
  geometryLocked: boolean;
  setGeometryLocked: (locked: boolean) => void;

  /**
   * True once the pilot picks the plane/copter mode by hand. Until then the
   * planner follows whatever aircraft is connected, so a survey drawn for a
   * quad does not arrive full of fixed-wing racetrack turns.
   */
  flightModeChosen: boolean;
  /** Apply the mode the connected aircraft implies, unless it was chosen by hand. */
  applyVehicleFlightMode: (mode: CorridorMode) => void;
  /** Size the planned turns around the connected aircraft's AIRSPEED_CRUISE. */
  applyVehicleCruise: (airspeedMs: number) => void;

  /**
   * Regenerate the preview/mission. `immediate` runs now (used by discrete
   * actions and Done); otherwise it debounces so a dragged slider regenerates
   * once on release. Heavy recomputes show a progress indicator.
   */
  requestRecompute: (opts?: { immediate?: boolean }) => void;

  // Survey actions
  /**
   * Regenerate the preview from the current polygon/config. When editing a
   * committed group it also syncs the regenerated WPs back into the mission,
   * UNLESS `sync: false` — used when merely opening a group for edit, so that
   * just entering edit mode doesn't overwrite committed altitudes (e.g. terrain
   * auto-adjust) before the user has changed anything.
   */
  generateSurvey: (opts?: { sync?: boolean }) => Promise<void>;
  /**
   * Import a survey boundary from a GIS file (KML/KMZ/GeoJSON) via the main
   * process, load the first area's outer ring into the draft, and generate.
   * Returns a small result so the UI can report success/empty/error.
   */
  importArea: () => Promise<{ ok: boolean; areaCount: number; error?: string; importedAsCorridor?: boolean }>;
  clearSurvey: () => void;
  activateSurvey: () => void;
  deactivateSurvey: () => void;

  // Preset application — overlays a preset's config slice + (optional) camera
  // onto the current config in a single store update. Only the fields the
  // preset specifies are overwritten; gridAngle and polygon are preserved.
  applyPresetConfig: (
    partial: Partial<Omit<SurveyConfig, 'polygon' | 'gridAngle'>>,
    camera?: CameraPreset,
  ) => void;

  /**
   * Turn one polygon (plus optional holes) into a persistent SurveyGroup added
   * to the mission, using the same pipeline as importArea. The polygon is
   * simplified, waypoints are generated with the current config, and the group
   * is committed via addGroupsWithItems. The new group is then opened in the
   * survey panel (loadFromGroup) so the user can tune it immediately.
   * Returns the new group id, or null if generation produced no waypoints.
   */
  addSurveyAreaFromPolygon: (
    polygon: LatLng[],
    opts?: { holes?: LatLng[][]; name?: string },
  ) => Promise<string | null>;

  /**
   * Add a saved survey area to the mission: its own polygon and its own
   * generator settings, not the panel's current ones, and a link back to the
   * document it came from. Returns the new group id.
   */
  addSavedArea: (doc: SurveyDocument) => Promise<string | null>;

  /**
   * Pull the newest revision of the saved area this survey came from over the
   * top of it: shape and settings, then a regeneration. Returns false when the
   * group has no source or the area is gone.
   */
  reloadSavedArea: () => Promise<boolean>;

  /**
   * Turn multiple polygons (each with optional holes) into persistent SurveyGroups
   * added to the mission in a single atomic addGroupsWithItems call (one undo step).
   * Polygons with fewer than 3 points are silently skipped. The first created group
   * is opened in the survey panel for immediate tuning. Returns the array of created
   * group ids (may be shorter than input if some areas produced no waypoints).
   */
  addSurveyAreasFromPolygons: (
    areas: Array<{
      polygon: LatLng[];
      holes?: LatLng[][];
      name?: string;
      /** Per-area config overrides (e.g. corridor pattern + width) merged over the current config. */
      configOverride?: Partial<Omit<SurveyConfig, 'polygon' | 'holes'>>;
    }>,
  ) => Promise<string[]>;
}

/**
 * Dispatch config through the registered generator. Async generators (remote
 * engines like TOPAS) are awaited; their errors propagate to the caller,
 * which owns the `generating` / `generatorError` store state.
 */
async function runGenerator(config: SurveyConfig): Promise<SurveyResult | null> {
  // Corridors are an open centerline (>= 2 points); every other pattern is a
  // closed area (>= 3 points).
  const minPoints = minSurveyPoints(config.pattern);
  if (config.polygon.length < minPoints) return null;

  // Panorama is line-based; module coverage engines (TOPAS) are polygon-only
  // and would 422 or produce garbage on an open line, so the pattern always
  // wins over a lingering generatorId here.
  const id = config.pattern === 'panorama' ? 'builtin.panorama' : resolveGeneratorId(config);
  const reg = getSurveyGenerator(id) ?? getSurveyGenerator('builtin.grid');
  if (!reg) return null;
  // External engines (TOPAS etc.) have no margin field in their request API;
  // honor the Margin setting host-side by buffering the boundary before
  // dispatch. Built-ins apply margin themselves, so don't double-apply.
  let effective = config;
  // A workspace planned at another site (stale Area Editor object that rode
  // along on a commit) can never contain this boundary; remote engines then
  // reject the start point ("Startpoint is not included in workspace", 422).
  // Groups saved before the commit-side overlap guard still carry one, so
  // strip it here too.
  if (
    effective.workspace &&
    effective.workspace.length >= 3 &&
    !latLngBboxOverlap(effective.workspace, effective.polygon)
  ) {
    effective = { ...effective, workspace: undefined };
  }
  const margin = config.margin ?? 0;
  if (margin !== 0 && !id.startsWith('builtin.') && config.pattern !== 'corridor' && config.pattern !== 'panorama') {
    const buffered = bufferPolygonLatLng(effective.polygon, margin);
    if (buffered) effective = { ...effective, polygon: buffered };
  }
  return await reg.generate(effective);
}

/** Whether the config's resolved generator is async (shows a busy state). */
function generatorIsAsync(config: Pick<SurveyConfig, 'pattern' | 'generatorId'>): boolean {
  return getSurveyGenerator(resolveGeneratorId(config))?.capabilities.isAsync ?? false;
}

/**
 * Shared helper: given a raw polygon + holes, simplify them, run the survey
 * generator with the provided config, and return a {group, items} entry ready
 * for addGroupsWithItems. Returns null when the generator produces no waypoints.
 *
 * Both importArea (batches N entries) and addSurveyAreaFromPolygon (single
 * entry) call this so the polygon simplification, generator dispatch, group
 * construction, and signature logic live in exactly one place.
 */
async function buildSurveyGroupEntry(
  rawPolygon: LatLng[],
  rawHoles: LatLng[][],
  config: Omit<SurveyConfig, 'polygon'>,
  name: string,
  colorIndex: number,
  simplifyToleranceM: number,
): Promise<{ group: SurveyGroup; items: ReturnType<typeof surveyToMissionItems> } | null> {
  const polygon = simplifyPolygon(rawPolygon, simplifyToleranceM);
  const holes = rawHoles.map((ring) => simplifyPolygon(ring, simplifyToleranceM));
  // Holes flow through config so the generator can carve them out, and onto
  // the group so the map draws them as cutouts.
  const fullConfig: SurveyConfig = { ...config, polygon, holes };
  const result = await runGenerator(fullConfig);
  if (!result || result.waypoints.length === 0) return null;
  const firmware = useConnectionStore.getState().connectionState.firmware;
  const items = surveyToMissionItems(result, asOwnFlight(fullConfig), firmware);
  const generatorId = resolveGeneratorId(fullConfig);
  const reg = getSurveyGenerator(generatorId);
  const group = createSurveyGroup({
    name,
    generatorId,
    generatorVersion: reg?.version ?? '1.0.0',
    polygon,
    holes: holes.length > 0 ? holes : undefined,
    workspace: fullConfig.workspace,
    config: asOwnFlight(fullConfig) as unknown as Record<string, unknown>,
    color: GROUP_COLOR_PALETTE[colorIndex % GROUP_COLOR_PALETTE.length]!,
  });
  group.generatorResult = result.generatorResult ?? null;
  group.lastGeneratedSignature = computeSurveyGroupSignature(group);
  group.lastGeneratedAt = Date.now();
  return { group, items };
}

/**
 * Push a freshly-generated result through to the live-linked SurveyGroup so the
 * committed mission tracks the on-screen draft. Extracted so both the synchronous
 * generate path and the async terrain-follow pass re-sync identically.
 */
function syncResultToEditingGroup(
  editingGroupId: string,
  polygon: LatLng[],
  fullConfig: SurveyConfig,
  result: SurveyResult,
): void {
  const firmware = useConnectionStore.getState().connectionState.firmware;
  let items = surveyToMissionItems(result, fullConfig, firmware);
  const missionStore = useMissionStore.getState();
  const isTakeoff = (cmd: number) => cmd === MAV_CMD.NAV_TAKEOFF || cmd === MAV_CMD.NAV_VTOL_TAKEOFF;
  const externalTakeoff = missionStore.missionItems.some(
    (it) => isTakeoff(it.command) && it.groupId !== editingGroupId,
  );
  if (externalTakeoff && items[0] && isTakeoff(items[0].command)) {
    items = items.slice(1);
  }
  const currentGroup = missionStore.groups.find((g) => g.id === editingGroupId);
  if (currentGroup && isSurveyGroup(currentGroup)) {
    const probe: SurveyGroup = {
      ...currentGroup,
      polygon: polygon.map((p) => ({ lat: p.lat, lng: p.lng })),
      config: asOwnFlight(fullConfig) as unknown as Record<string, unknown>,
    };
    const signature = computeSurveyGroupSignature(probe);
    missionStore.syncSurveyGroupFromDraft(
      editingGroupId,
      probe.polygon,
      probe.config,
      items,
      signature,
      result.generatorResult,
    );
  }
}

// Monotonic token so a slow async generator or terrain fetch from an earlier
// config can't clobber a newer generate (the classic async-race guard).
let generationSeq = 0;

// Module-level flag — true after the initial hydration from settings, used to
// suppress the persistence subscriber during the very first applyPresetConfig
// call (otherwise we'd save the hydrated config back to itself before any
// user change, which is harmless but noisy).
let isHydratingFromSettings = false;

/** Points a survey shape needs: a corridor or panorama is a line, an area needs a triangle. */
export function minSurveyPoints(pattern: string | undefined): number {
  return pattern === 'corridor' || pattern === 'panorama' ? 2 : 3;
}

/** Drop a point that repeats the one before it (within 0.3 m). */
export function dedupeConsecutive<T extends { lat: number; lng: number }>(pts: T[]): T[] {
  const out: T[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.hypot((p.lat - q.lat) * 111_320, (p.lng - q.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)) < 0.3) continue;
    out.push(p);
  }
  return out;
}

export const useSurveyStore = create<SurveyStore>()(subscribeWithSelector((set, get) => ({
  drawMode: 'none',
  drawingVertices: [],
  polygon: null,
  config: { ...DEFAULT_SURVEY_CONFIG },
  result: null,
  showFootprints: false,
  isActive: false,
  generating: false,
  generatorError: null,
  editingGroupId: null,
  polygonEditMode: false,
  pendingRecompute: false,
  editSnapshot: null,
  geometryLocked: false,
  flightModeChosen: false,

  applyVehicleFlightMode: (mode) => {
    const { flightModeChosen, config } = get();
    if (flightModeChosen || config.corridorMode === mode) return;
    set({ config: { ...config, corridorMode: mode, gridMode: mode } });
    get().requestRecompute({ immediate: true });
  },

  applyVehicleCruise: (airspeedMs) => {
    const { config } = get();
    const cruise = airspeedMs > 0 ? airspeedMs : undefined;
    if (config.planAirspeed === cruise) return;
    set({ config: { ...config, planAirspeed: cruise } });
    get().requestRecompute({ immediate: true });
  },

  setGeometryLocked: (locked) => {
    // Leaving edit mode on lock: the Done/Cancel affordances make no sense
    // once nothing can be dragged.
    set({ geometryLocked: locked, ...(locked ? { polygonEditMode: false } : {}) });
    const id = get().editingGroupId;
    if (id) useMissionStore.getState().setGroupLocked(id, locked);
  },

  startDrawing: () => {
    set({ drawMode: 'polygon', drawingVertices: [], polygon: null, result: null });
  },

  addVertex: (lat, lng) => {
    set((s) => ({ drawingVertices: [...s.drawingVertices, { lat, lng }] }));
  },

  updateDrawingVertex: (index, lat, lng) => {
    set((s) => ({
      drawingVertices: s.drawingVertices.map((v, i) => (i === index ? { lat, lng } : v)),
    }));
  },

  removeDrawingVertex: (index) => {
    set((s) => ({ drawingVertices: s.drawingVertices.filter((_, i) => i !== index) }));
  },

  completePolygon: () => {
    const { drawingVertices, config } = get();
    // a point dropped twice (the two clicks of a double click) is one point
    const polygon = dedupeConsecutive(drawingVertices);
    if (polygon.length < minSurveyPoints(config.pattern)) return;

    // A freshly drawn boundary starts clean: holes belong to the polygon they
    // were cut into. Keeping them produced no-fly rings outside the new
    // boundary, which remote engines reject (TOPAS 422).
    set((s) => ({ drawMode: 'none', drawingVertices: [], polygon, config: { ...s.config, holes: [] } }));
    // Generation runs through the shared path so async (remote) generators
    // get the same busy/error handling as config edits.
    void get().generateSurvey();
  },

  cancelDrawing: () => {
    set({ drawMode: 'none', drawingVertices: [] });
  },

  startBranchDraw: () => {
    // Only meaningful for a corridor survey; a branch is another centerline.
    if (get().config.pattern !== 'corridor') return;
    set({ drawMode: 'branch', drawingVertices: [] });
  },

  completeBranch: () => {
    const { drawingVertices, config } = get();
    if (drawingVertices.length < 2) { set({ drawMode: 'none', drawingVertices: [] }); return; }
    const branches = [...(config.corridorBranches ?? []), [...drawingVertices]];
    set({ config: { ...config, corridorBranches: branches }, drawMode: 'none', drawingVertices: [] });
    get().requestRecompute({ immediate: true });
  },

  clearCorridorBranches: () => {
    const { config } = get();
    if (!config.corridorBranches || config.corridorBranches.length === 0) return;
    const { corridorBranches: _omit, ...rest } = config;
    set({ config: rest });
    get().requestRecompute({ immediate: true });
  },

  setPattern: (pattern) => {
    // Picking a built-in pattern always leaves module-generator mode; the two
    // are mutually exclusive engine choices in the UI.
    const { generatorId: _drop, ...rest } = get().config;
    set({ config: { ...rest, pattern } });
    get().requestRecompute({ immediate: true });
  },

  setGeneratorId: (id) => {
    const { generatorId: _drop, ...rest } = get().config;
    if (!id) {
      set({ config: rest });
    } else {
      // Seed declared engine-param defaults so the generator sees a complete
      // value set on first run; user-set values survive re-selection.
      const fields = getSurveyGenerator(id)?.configFields ?? [];
      const engineParams = { ...(rest.engineParams ?? {}) };
      for (const f of fields) {
        if (!(f.id in engineParams)) engineParams[f.id] = f.default;
      }
      set({ config: { ...rest, generatorId: id, engineParams } });
    }
    get().requestRecompute({ immediate: true });
  },

  setEngineParam: (id, value) => {
    const { config } = get();
    set({ config: { ...config, engineParams: { ...(config.engineParams ?? {}), [id]: value } } });
    get().requestRecompute();
  },

  setFleetCount: (count) => {
    const { fleet: _drop, ...rest } = get().config;
    const n = Math.max(1, Math.min(FLEET_SLOTS_MAX, Math.round(count)));
    if (n <= 1) {
      set({ config: rest });
    } else {
      const current = get().config.fleet ?? [];
      const fleet: SurveyFleetVehicle[] = [];
      for (let i = 1; i <= n; i++) fleet.push(current[i - 1] ?? { key: fleetSlotKey(i) });
      set({ config: { ...rest, fleet } });
    }
    get().requestRecompute();
  },

  updateFleetVehicle: (key, patch) => {
    const { config } = get();
    if (!config.fleet) return;
    const fleet = config.fleet.map((v) => {
      if (v.key !== key) return v;
      const next = { ...v, ...patch };
      if (!(next.enduranceMinutes && next.enduranceMinutes > 0)) delete next.enduranceMinutes;
      if (!(next.speed && next.speed > 0)) delete next.speed;
      return next;
    });
    set({ config: { ...config, fleet } });
    get().requestRecompute();
  },

  setAltitude: (altitude) => {
    set({ config: { ...get().config, altitude } });
    get().requestRecompute();
  },

  setSpeed: (speed) => {
    set({ config: { ...get().config, speed } });
    get().requestRecompute();
  },

  setFrontOverlap: (frontOverlap) => {
    set({ config: { ...get().config, frontOverlap } });
    get().requestRecompute();
  },

  setSideOverlap: (sideOverlap) => {
    set({ config: { ...get().config, sideOverlap } });
    get().requestRecompute();
  },

  setCamera: (camera) => {
    set({ config: { ...get().config, camera } });
    get().requestRecompute({ immediate: true });
  },

  setGridAngle: (gridAngle) => {
    set({ config: { ...get().config, gridAngle } });
    get().requestRecompute();
  },

  setLeadIn: (meters) => {
    set({ config: { ...get().config, leadIn: Math.max(0, Math.round(meters)) } });
    get().requestRecompute();
  },

  setOvershoot: (overshoot) => {
    set({ config: { ...get().config, overshoot } });
    get().requestRecompute();
  },

  setTurnLoopDistance: (meters) => {
    const c = get().config;
    const max = c.turnLoopUseParams ? WAYPOINT_NAV_MAX_M : Infinity;
    set({ config: { ...c, turnLoopDistance: Math.min(max, Math.max(10, Math.round(meters))) } });
    get().requestRecompute();
  },

  setTurnLoopUseParams: (on) => {
    const c = get().config;
    // P2 and P3 hold at most 255 m, so the slider value stays what is flown.
    const loop = c.turnLoopDistance ?? Math.max(c.overshoot, 10);
    // Stored outright when on, so a later overshoot change cannot move an unset fallback past the cap.
    set({ config: { ...c, turnLoopUseParams: on, ...(on ? { turnLoopDistance: Math.min(loop, WAYPOINT_NAV_MAX_M) } : {}) } });
    get().requestRecompute();
  },

  setExitExtension: (meters) => {
    set({ config: { ...get().config, exitExtension: Math.max(0, Math.round(meters)) } });
    get().requestRecompute();
  },

  setMargin: (margin) => {
    set({ config: { ...get().config, margin } });
    get().requestRecompute();
  },

  setCameraOffOutside: (cameraOffOutside) => {
    set({ config: { ...get().config, cameraOffOutside } });
    // Geometry is unchanged; recompute only so a live-linked committed group
    // re-emits its mission items with the new camera triggering.
    get().requestRecompute();
  },

  setGridMode: (gridMode) => {
    set({ config: { ...get().config, gridMode } });
    get().requestRecompute();
  },

  setAltitudeReference: (altitudeReference) => {
    set({ config: { ...get().config, altitudeReference } });
    // Geometry is unchanged, but the reference decides the MAVLink frame the
    // mission items are materialized with (relative/terrain/ASL), and the
    // altitude profile + collision check read that frame (#106). Regenerate so
    // the switch is reflected immediately instead of on the next unrelated edit.
    get().requestRecompute({ immediate: true });
  },

  setTerrainFollow: (terrainFollow) => {
    set({ config: { ...get().config, terrainFollow } });
    // Turning it on triggers the async DEM bake; turning it off must regenerate
    // so the baked altitudes are dropped back to the flat config value.
    get().requestRecompute({ immediate: true });
  },

  setShowFootprints: (showFootprints) => {
    set({ showFootprints });
  },

  setGroundPattern: (groundPattern) => {
    set({ config: { ...get().config, groundPattern } });
    // No regeneration needed — the waypoint geometry is identical between
    // boustrophedon and reverse-alternating. Only mission-builder reads this
    // when materializing the mission (to insert DO_SET_REVERSE between lines).
  },

  setSpiralDirection: (spiralDirection) => {
    set({ config: { ...get().config, spiralDirection } });
    get().requestRecompute({ immediate: true });
  },

  setPerimeterPasses: (perimeterPasses) => {
    // Clamp at the same range the generator enforces so the slider/UI can't
    // push past what's geometrically sensible.
    const clamped = Math.max(1, Math.min(5, Math.round(perimeterPasses)));
    set({ config: { ...get().config, perimeterPasses: clamped } });
    get().requestRecompute();
  },

  setPlanBy: (planBy) => {
    set({ config: { ...get().config, planBy } });
  },

  setGsd: (gsd) => {
    const { config } = get();
    const { camera } = config;
    const altitude = calculateAltitudeForGSD(
      camera.sensorWidth,
      camera.focalLength,
      camera.imageWidth,
      gsd,
    );
    // Clamp to the same range as the altitude slider so a wild GSD can't drive
    // the aircraft past sane limits.
    const clamped = Math.max(1, Math.min(500, Math.round(altitude)));
    set({ config: { ...config, altitude: clamped } });
    get().requestRecompute();
  },

  setEnduranceMinutes: (enduranceMinutes) => {
    set({ config: { ...get().config, enduranceMinutes: Math.max(1, Math.round(enduranceMinutes)) } });
  },

  setCrossGridAltitudeOffset: (percent) => {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    set({ config: { ...get().config, crossGridAltitudeOffset: clamped } });
    get().requestRecompute();
  },

  setTieLineEvery: (every) => {
    set({ config: { ...get().config, tieLineEvery: Math.max(0, Math.min(50, Math.round(every))) } });
    get().requestRecompute();
  },

  setCorridorWidth: (meters) => {
    const clamped = Math.max(1, Math.min(2000, Math.round(meters)));
    set({ config: { ...get().config, corridorWidth: clamped } });
    get().requestRecompute();
  },

  setCorridorSectionLength: (meters) => {
    // No recompute: this only changes how the finished plan is cut up.
    const next = { ...get().config };
    if (meters && meters > 0) next.corridorSectionLengthM = meters;
    else delete next.corridorSectionLengthM;
    set({ config: next });
  },

  setPanoramaSide: (side) => {
    set({ config: { ...get().config, panoramaSide: side } });
    get().requestRecompute();
  },

  setPanoramaStandoff: (meters) => {
    const clamped = Math.max(1, Math.min(1000, Math.round(meters)));
    set({ config: { ...get().config, panoramaStandoff: clamped } });
    get().requestRecompute();
  },

  setPanoramaTangent: (index, tangent) => {
    const { config, geometryLocked } = get();
    if (geometryLocked) return;
    const rec = { ...(config.panoramaTangents ?? {}) };
    if (tangent) rec[index] = tangent;
    else delete rec[index];
    set({ config: { ...config, panoramaTangents: rec } });
    // Fired on every drag frame: the subject curve redraws instantly from the
    // config change; the full plan (flight path, yaws, band) regenerates on
    // the debounce so a drag doesn't run the generator per mouse move.
    get().requestRecompute();
  },

  setCorridorStrips: (count) => {
    // 0 = auto (derive from width / line spacing). Cap so a typo can't spawn
    // tens of thousands of waypoints.
    const clamped = Math.max(0, Math.min(40, Math.round(count)));
    set({ config: { ...get().config, corridorStrips: clamped } });
    get().requestRecompute();
  },

  setCorridorBranchStrips: (count) => {
    // 0 = same as the main line.
    const clamped = Math.max(0, Math.min(40, Math.round(count)));
    set({ config: { ...get().config, corridorBranchStrips: clamped } });
    get().requestRecompute();
  },

  setCorridorMode: (corridorMode) => {
    set({ config: { ...get().config, corridorMode }, flightModeChosen: true });
    get().requestRecompute({ immediate: true });
  },

  setCorridorSideOffset: (meters) => {
    set({ config: { ...get().config, corridorSideOffset: Math.round(meters) } });
    get().requestRecompute();
  },

  setCorridorMargin: (meters) => {
    set({ config: { ...get().config, corridorMargin: Math.max(0, Math.min(200, Math.round(meters))) } });
    get().requestRecompute();
  },

  setMaxTurnAngle: (degrees) => {
    const clamped = Math.max(5, Math.min(180, Math.round(degrees / 5) * 5));
    set({ config: { ...get().config, maxTurnAngle: clamped } });
    get().requestRecompute();
  },

  setStart: (start) => {
    set({ config: { ...get().config, start } });
    get().requestRecompute({ immediate: true });
  },

  setFinish: (finish) => {
    set({ config: { ...get().config, finish } });
    get().requestRecompute({ immediate: true });
  },

  setStripOrder: (stripOrder) => {
    set({ config: { ...get().config, stripOrder } });
    get().requestRecompute({ immediate: true });
  },

  setFlipLegs: (flipLegs) => {
    set({ config: { ...get().config, flipLegs } });
    get().requestRecompute({ immediate: true });
  },

  setInvertPath: (invertPath) => {
    set({ config: { ...get().config, invertPath } });
    get().requestRecompute({ immediate: true });
  },

  updateVertex: (index, lat, lng) => {
    const { polygon, polygonEditMode, geometryLocked } = get();
    if (!polygon || geometryLocked) return;
    const newPolygon = [...polygon];
    newPolygon[index] = { lat, lng };
    set({ polygon: newPolygon });
    // In edit mode just move the point and mark waypoints stale; Done recomputes.
    if (polygonEditMode) set({ pendingRecompute: true });
    else get().requestRecompute({ immediate: true });
  },

  insertVertexAfter: (index, lat, lng) => {
    const { polygon, polygonEditMode, config, geometryLocked } = get();
    if (!polygon || geometryLocked || index < 0 || index >= polygon.length) return;
    const newPolygon = [...polygon.slice(0, index + 1), { lat, lng }, ...polygon.slice(index + 1)];
    // Dragged tangent handles are keyed by anchor index - shift the ones after
    // the insertion point so they stay attached to their anchors.
    if (config.panoramaTangents) {
      const shifted: NonNullable<typeof config.panoramaTangents> = {};
      for (const [k, t] of Object.entries(config.panoramaTangents)) {
        const i = Number(k);
        shifted[i > index ? i + 1 : i] = t;
      }
      set({ config: { ...config, panoramaTangents: shifted } });
    }
    set({ polygon: newPolygon });
    if (polygonEditMode) set({ pendingRecompute: true });
    else get().requestRecompute({ immediate: true });
  },

  removeVertex: (index) => {
    const { polygon, polygonEditMode, config, geometryLocked } = get();
    if (!polygon || geometryLocked || polygon.length <= minSurveyPoints(config.pattern)) return;
    const newPolygon = polygon.filter((_, i) => i !== index);
    if (config.panoramaTangents) {
      const shifted: NonNullable<typeof config.panoramaTangents> = {};
      for (const [k, t] of Object.entries(config.panoramaTangents)) {
        const i = Number(k);
        if (i === index) continue;
        shifted[i > index ? i - 1 : i] = t;
      }
      set({ config: { ...config, panoramaTangents: shifted } });
    }
    set({ polygon: newPolygon });
    if (polygonEditMode) set({ pendingRecompute: true });
    else get().requestRecompute({ immediate: true });
  },

  insertBranchVertexAfter: (branchIndex, vertexIndex, lat, lng) => {
    const { config, geometryLocked } = get();
    if (geometryLocked) return;
    const branches = config.corridorBranches ?? [];
    const branch = branches[branchIndex];
    if (!branch || vertexIndex < 0 || vertexIndex >= branch.length) return;
    const next = [...branch.slice(0, vertexIndex + 1), { lat, lng }, ...branch.slice(vertexIndex + 1)];
    const corridorBranches = branches.map((b, i) => (i === branchIndex ? next : b));
    set({ config: { ...config, corridorBranches } });
    get().requestRecompute({ immediate: true });
  },

  updateBranchVertex: (branchIndex, vertexIndex, lat, lng) => {
    const { config, polygon, polygonEditMode, geometryLocked } = get();
    const branches = config.corridorBranches;
    const line = branches?.[branchIndex];
    if (!branches || !line || geometryLocked) return;
    // Vertex 0 is the junction: keep it on a centreline so the spur stays
    // attached. It still slides freely ALONG the line; the far end is free.
    const dropped: LatLng = { lat, lng };
    const others = [
      ...(polygon && polygon.length >= 2 ? [polygon] : []),
      ...branches.filter((_, bi) => bi !== branchIndex).filter((b) => b.length >= 2),
    ];
    const placed = vertexIndex === 0 && others.length > 0
      ? snapToNearestCenterline(dropped, others)
      : dropped;
    const newLine = line.map((p, i) => (i === vertexIndex ? placed : p));
    const next = branches.map((b, bi) => (bi === branchIndex ? newLine : b));
    set({ config: { ...config, corridorBranches: next } });
    if (polygonEditMode) set({ pendingRecompute: true });
    else get().requestRecompute({ immediate: true });
  },

  removeBranchVertex: (branchIndex, vertexIndex) => {
    const { config, polygonEditMode, geometryLocked } = get();
    const branches = config.corridorBranches;
    const line = branches?.[branchIndex];
    if (!branches || !line || geometryLocked) return;
    let next: LatLng[][];
    if (line.length <= 2) {
      next = branches.filter((_, bi) => bi !== branchIndex); // would degenerate -> drop branch
    } else {
      const nl = line.filter((_, i) => i !== vertexIndex);
      next = branches.map((b, bi) => (bi === branchIndex ? nl : b));
    }
    if (next.length > 0) {
      set({ config: { ...config, corridorBranches: next } });
    } else {
      const { corridorBranches: _omit, ...rest } = config;
      set({ config: rest });
    }
    if (polygonEditMode) set({ pendingRecompute: true });
    else get().requestRecompute({ immediate: true });
  },

  enterPolygonEdit: () => {
    const { polygon } = get();
    set({
      polygonEditMode: true,
      pendingRecompute: false,
      editSnapshot: polygon ? polygon.map((p) => ({ ...p })) : null,
    });
  },

  exitPolygonEdit: (commit) => {
    if (recomputeTimer) { clearTimeout(recomputeTimer); recomputeTimer = null; }
    if (!commit) {
      // Cancel: restore the polygon captured on enter.
      const snap = get().editSnapshot;
      set({
        polygonEditMode: false,
        pendingRecompute: false,
        editSnapshot: null,
        ...(snap ? { polygon: snap } : {}),
      });
      return;
    }
    const dirty = get().pendingRecompute;
    set({ polygonEditMode: false, pendingRecompute: false, editSnapshot: null });
    if (dirty) get().requestRecompute({ immediate: true });
  },

  requestRecompute: (opts) => {
    if (recomputeTimer) { clearTimeout(recomputeTimer); recomputeTimer = null; }
    const run = () => {
      const { polygon, result } = get();
      if (recomputeIsHeavy(polygon, result)) {
        const count = result?.waypoints?.length ?? 0;
        const label = count > 0 ? t('stores:surveyStore.recomputing', { count: count.toLocaleString() }) : t('stores:surveyStore.generating');
        void runWithActivity(label, () => get().generateSurvey());
      } else {
        get().generateSurvey();
      }
    };
    if (opts?.immediate) run();
    else recomputeTimer = setTimeout(() => { recomputeTimer = null; run(); }, RECOMPUTE_DEBOUNCE_MS);
  },

  generateSurvey: async (opts) => {
    const sync = opts?.sync ?? true;
    const { polygon, config, editingGroupId } = get();
    // Corridors are an open centerline (2+ points); area patterns need a ring (3+).
    const minPoints = minSurveyPoints(config.pattern);
    if (!polygon || polygon.length < minPoints) return;

    const fullConfig: SurveyConfig = { ...config, polygon };
    // A new generation supersedes any in-flight async generate or terrain fetch.
    const seq = ++generationSeq;
    // Only async (remote) generators get the busy state; flipping it for the
    // instant built-ins would flash the indicator on every slider tick.
    const isAsync = generatorIsAsync(fullConfig);
    if (isAsync) set({ generating: true });

    let result: SurveyResult | null;
    try {
      result = await runGenerator(fullConfig);
    } catch (err) {
      // Stale failures stay silent - a newer generation owns the UI state.
      if (seq === generationSeq) {
        set({
          generating: false,
          generatorError: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    if (seq !== generationSeq) return;
    set({ result, generating: false, generatorError: null });
    if (!result) return;
    // Const alias so the narrowed type survives into the closures below.
    const generated = result;

    // Live-edit sync: when the survey panel is editing an existing
    // SurveyGroup, push the regenerated polygon/config/items through to
    // mission-store so the committed mission tracks the on-screen draft.
    // Without this, vertex edits update the preview but leave the
    // previously-inserted WPs stale. Skipped on initial open (sync: false) so
    // opening a group for edit doesn't clobber its committed altitudes.
    if (sync && editingGroupId) {
      syncResultToEditingGroup(editingGroupId, polygon, fullConfig, generated);
    }

    // Continuous terrain-follow: sample the DEM at every waypoint and bake
    // ground+AGL absolute altitudes. Runs after the synchronous path so the
    // preview appears instantly, then refines once elevations resolve. Cached +
    // batched, so a slider that doesn't move waypoints is a pure cache hit.
    if (config.terrainFollow && generated.waypoints.length > 0) {
      void (async () => {
        const outcome = await computeTerrainFollowAltitudes(generated, fullConfig);
        // Stale guard: a newer generate ran while we were fetching.
        if (seq !== generationSeq || !outcome) return;
        if (get().result !== generated) return;
        // Legs follow the ground too, not only their ends, so the photo scale holds across a slope.
        const followed = await densifyTerrainFollow(generated, fullConfig, outcome.altitudes);
        if (seq !== generationSeq) return;
        const current = get().result;
        if (current !== generated) return;
        const terrainResult: SurveyResult = followed;
        set({ result: terrainResult });
        if (get().editingGroupId === editingGroupId && editingGroupId) {
          syncResultToEditingGroup(editingGroupId, polygon, fullConfig, terrainResult);
        }
      })();
    }
  },

  importArea: async () => {
    const api = window.electronAPI;
    if (!api?.importSurveyArea) return { ok: false, areaCount: 0, error: t('stores:surveyStore.importUnavailable') };
    const res = await api.importSurveyArea();
    if (!res.success) {
      // A user cancel isn't an error worth shouting about.
      return { ok: false, areaCount: 0, error: res.error === 'Cancelled' ? undefined : res.error };
    }
    if (!res.content || !res.format) return { ok: false, areaCount: 0, error: t('stores:surveyStore.emptyFile') };
    const areas = parseGisArea(res.content, res.format);
    if (areas.length === 0) {
      // A file with only a line is a corridor centreline, which is exactly what
      // pipeline and powerline surveyors export. Refusing it and telling them
      // to find a different import is the wrong answer.
      const lines = parseGisLines(res.content, res.format);
      const longest = lines
        .filter((l) => l.path.length >= 2)
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (longest) {
        const toleranceM = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
        get().loadDraftFromCenterline(
          simplifyPolygon(longest.path.map((p) => ({ lat: p.lat, lng: p.lng })), toleranceM),
        );
        return { ok: true, areaCount: 1, importedAsCorridor: true };
      }
      return { ok: false, areaCount: 0, error: t('stores:surveyStore.noShapes') };
    }

    // The file defines the areas, so import creates one survey group per
    // polygon directly - no "draw a polygon first" step. Each is generated with
    // the current config; the first is opened in the panel for live tuning, the
    // rest sit on the map ready to edit. (Inner rings are parsed as holes but
    // the generators don't subtract them yet.)
    const { config } = get();
    const missionStore = useMissionStore.getState();
    const simplifyToleranceM = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
    const baseCount = missionStore.groups.filter(isSurveyGroup).length;

    const entries: Array<{ group: SurveyGroup; items: ReturnType<typeof surveyToMissionItems> }> = [];
    try {
      await runWithActivity(t('stores:surveyStore.importing'), async () => {
        for (const [i, area] of areas.entries()) {
          // GIS boundaries are often digitized at sub-meter resolution (thousands of
          // vertices). Survey line spacing is tens of meters, so that detail is
          // wasted - and every vertex becomes a draggable marker plus per-edge work
          // in scan-line clipping, which is what makes large-KML import lag. Reduce
          // to a ~1 m tolerance: visually identical, orders of magnitude fewer points.
          const rawPolygon = area.polygon.map((p) => ({ lat: p.lat, lng: p.lng }));
          const rawHoles = area.holes.map((ring) =>
            ring.map((p) => ({ lat: p.lat, lng: p.lng })),
          );
          const entry = await buildSurveyGroupEntry(
            rawPolygon,
            rawHoles,
            config,
            `Imported ${baseCount + i + 1}`,
            baseCount + i,
            simplifyToleranceM,
          );
          if (entry) entries.push(entry);
        }
      });
    } catch (err) {
      // A remote generator failing mid-import shouldn't look like "no polygons".
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, areaCount: 0, error: t('stores:surveyStore.generatorFailed', { message }) };
    }

    if (entries.length === 0) {
      return { ok: false, areaCount: 0, error: t('stores:surveyStore.generateFailed') };
    }

    const ids = missionStore.addGroupsWithItems(entries);
    // Open the first imported area in the panel for editing/tuning.
    const first = entries[0]!.group;
    get().loadFromGroup({ id: ids[0]!, polygon: first.polygon, config: first.config });
    // Fly the map to what we just imported instead of leaving it wherever it was.
    missionStore.fitMapToMission();
    return { ok: true, areaCount: entries.length };
  },

  clearSurvey: () => {
    // Invalidate any in-flight async generation so a late resolve can't
    // repopulate the cleared draft.
    generationSeq += 1;
    set({
      drawMode: 'none',
      drawingVertices: [],
      polygon: null,
      result: null,
      isActive: false,
      generating: false,
      generatorError: null,
      editingGroupId: null,
      geometryLocked: false,
      flightModeChosen: false,
    });
  },

  activateSurvey: () => {
    set({ isActive: true });
  },

  deactivateSurvey: () => {
    generationSeq += 1;
    set({
      isActive: false,
      drawMode: 'none',
      drawingVertices: [],
      polygon: null,
      result: null,
      generating: false,
      generatorError: null,
      editingGroupId: null,
      geometryLocked: false,
      flightModeChosen: false,
    });
  },

  loadDraftFromPolygon: (polygon, holes) => {
    if (polygon.length < 3) return;
    const { config } = get();
    generationSeq += 1;
    set({
      drawMode: 'none',
      drawingVertices: [],
      polygon: polygon.map((p) => ({ lat: p.lat, lng: p.lng })),
      config: { ...config, holes: (holes ?? []).filter((h) => h.length >= 3) },
      result: null,
      isActive: true,
      editingGroupId: null,
      geometryLocked: false,
      flightModeChosen: false,
      generating: false,
      generatorError: null,
    });
    get().requestRecompute({ immediate: true });
  },

  loadDraftFromCenterline: (path) => {
    if (path.length < 2) return;
    const { config } = get();
    generationSeq += 1;
    set({
      drawMode: 'none',
      drawingVertices: [],
      polygon: path.map((p) => ({ lat: p.lat, lng: p.lng })),
      config: { ...config, pattern: 'corridor', holes: [], corridorBranches: undefined },
      result: null,
      isActive: true,
      editingGroupId: null,
      geometryLocked: false,
      flightModeChosen: false,
      generating: false,
      generatorError: null,
    });
    get().requestRecompute({ immediate: true });
  },

  setEditingGroupId: (id) => {
    set({ editingGroupId: id });
  },

  loadFromGroup: (group) => {
    // Hydrate the draft from a previously-committed SurveyGroup so the user
    // can resume editing it. The polygon shape is normalized to LatLng,
    // and the generator-specific config is restored under the panel's
    // SurveyConfig shape (polygon stripped). isActive is set so the panel
    // surfaces; editingGroupId is set so future generateSurvey calls
    // write through.
    const rawConfig = group.config as Record<string, unknown>;
    const { polygon: _ignored, ...configWithoutPolygon } = rawConfig as {
      polygon?: unknown;
      [k: string]: unknown;
    };
    const config = {
      ...DEFAULT_SURVEY_CONFIG,
      ...(configWithoutPolygon as Partial<typeof DEFAULT_SURVEY_CONFIG>),
    };
    const polygon: LatLng[] = group.polygon.map((p) => ({
      lat: p.lat,
      lng: p.lng,
    }));
    set({
      drawMode: 'none',
      drawingVertices: [],
      polygon,
      config,
      isActive: true,
      editingGroupId: group.id,
      geometryLocked: group.locked === true,
      polygonEditMode: false,
    });
    // Build the preview only - do NOT sync, or merely opening a group would
    // overwrite its committed WPs (e.g. terrain-adjusted altitudes) before the
    // user edits anything. Subsequent vertex/config changes sync as normal.
    // Opening a large group regenerates a big preview; show progress.
    void runWithActivity(t('stores:surveyStore.loading'), () => get().generateSurvey({ sync: false }));
  },

  addSurveyAreaFromPolygon: async (polygon, opts) => {
    if (polygon.length < 3) return null;
    const { config } = get();
    const missionStore = useMissionStore.getState();
    const simplifyToleranceM = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
    const baseCount = missionStore.groups.filter(isSurveyGroup).length;
    const holes = opts?.holes ?? [];
    const name = opts?.name ?? `Survey ${baseCount + 1}`;
    let entry: Awaited<ReturnType<typeof buildSurveyGroupEntry>>;
    try {
      entry = await buildSurveyGroupEntry(
        polygon,
        holes,
        config,
        name,
        baseCount,
        simplifyToleranceM,
      );
    } catch (err) {
      set({ generatorError: err instanceof Error ? err.message : String(err) });
      return null;
    }
    if (!entry) return null;
    const ids = missionStore.addGroupsWithItems([entry]);
    const id = ids[0];
    if (!id) return null;
    get().loadFromGroup({ id, polygon: entry.group.polygon, config: entry.group.config });
    return id;
  },

  addSavedArea: async (doc) => {
    const missionStore = useMissionStore.getState();
    const simplifyToleranceM = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
    const baseCount = missionStore.groups.filter(isSurveyGroup).length;
    const polygon: LatLng[] = doc.area.polygon.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (polygon.length < 3) return null;
    const holes = (doc.area.holes ?? []).map((ring) => ring.map((p) => ({ lat: p.lat, lng: p.lng })));
    // The document's own settings, not whatever the panel currently holds.
    const { polygon: _polygon, holes: _holes, ...storedConfig } = doc.area.config as Record<string, unknown>;
    const config = {
      ...DEFAULT_SURVEY_CONFIG,
      ...(storedConfig as Partial<typeof DEFAULT_SURVEY_CONFIG>),
    };

    let entry: Awaited<ReturnType<typeof buildSurveyGroupEntry>>;
    try {
      entry = await buildSurveyGroupEntry(polygon, holes, config, doc.name, baseCount, simplifyToleranceM);
    } catch (err) {
      set({ generatorError: err instanceof Error ? err.message : String(err) });
      return null;
    }
    if (!entry) return null;
    entry.group.source = { docId: doc.id, revision: doc.revision, name: doc.name };

    const ids = missionStore.addGroupsWithItems([entry]);
    const id = ids[0];
    if (!id) return null;
    get().loadFromGroup({ id, polygon: entry.group.polygon, config: entry.group.config });
    return id;
  },

  reloadSavedArea: async () => {
    const groupId = get().editingGroupId;
    if (!groupId) return false;
    const group = useMissionStore.getState().groups.find((g) => g.id === groupId);
    if (!group || group.kind !== 'survey' || !group.source) return false;
    const doc = await window.electronAPI?.surveyAreaGet(group.source.docId);
    if (!doc) return false;

    const { polygon: _stored, ...configWithoutPolygon } = doc.area.config as Record<string, unknown>;
    set({
      polygon: doc.area.polygon.map((p) => ({ lat: p.lat, lng: p.lng })),
      config: {
        ...DEFAULT_SURVEY_CONFIG,
        ...(configWithoutPolygon as Partial<typeof DEFAULT_SURVEY_CONFIG>),
      },
      polygonEditMode: false,
    });
    await runWithActivity(t('stores:surveyStore.reloadingArea'), () => get().generateSurvey({ sync: true }));
    useMissionStore.getState().setSurveyGroupSource(groupId, {
      docId: doc.id,
      revision: doc.revision,
      name: doc.name,
    });
    return true;
  },

  addSurveyAreasFromPolygons: async (areas) => {
    if (areas.length === 0) return [];
    const { config } = get();
    const missionStore = useMissionStore.getState();
    const simplifyToleranceM = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
    const baseCount = missionStore.groups.filter(isSurveyGroup).length;

    const entries: Array<{ group: SurveyGroup; items: ReturnType<typeof surveyToMissionItems> }> = [];
    for (const [i, area] of areas.entries()) {
      const areaConfig = area.configOverride ? { ...config, ...area.configOverride } : config;
      // Corridors are open centerlines (>= 2 points); areas are closed (>= 3).
      const minPoints = areaConfig.pattern === 'corridor' || areaConfig.pattern === 'panorama' ? 2 : 3;
      if (area.polygon.length < minPoints) continue;
      const name = area.name ?? `Survey ${baseCount + entries.length + 1}`;
      try {
        const entry = await buildSurveyGroupEntry(
          area.polygon,
          area.holes ?? [],
          areaConfig,
          name,
          baseCount + i,
          simplifyToleranceM,
        );
        if (entry) entries.push(entry);
      } catch (err) {
        // One failing area (e.g. remote engine rejecting its polygon) doesn't
        // sink the batch; surface the failure and keep going.
        set({ generatorError: err instanceof Error ? err.message : String(err) });
      }
    }

    if (entries.length === 0) return [];

    const ids = missionStore.addGroupsWithItems(entries);
    const firstId = ids[0];
    const firstEntry = entries[0];
    if (firstId && firstEntry) {
      get().loadFromGroup({ id: firstId, polygon: firstEntry.group.polygon, config: firstEntry.group.config });
    }
    return ids;
  },

  applyPresetConfig: (partial, camera) => {
    const current = get().config;
    // Merge — preset wins on keys it sets, current stays for everything else.
    // Camera is only replaced when the preset explicitly provides one (e.g.
    // Mower template flips into Manual mode); otherwise the user's chosen
    // camera survives a template switch.
    const nextConfig = {
      ...current,
      ...partial,
      ...(camera ? { camera } : {}),
    };
    set({ config: nextConfig });
    // Regenerate so the map updates immediately.
    get().requestRecompute({ immediate: true });
  },

})));

// Persistence: any change to the survey config is serialized and pushed to
// settings-store, which auto-saves it via the existing electron-store flow.
// We strip the polygon (scene-specific, not worth carrying across sessions —
// loading a saved polygon on a different map location would be confusing).
useSurveyStore.subscribe(
  (state) => state.config,
  (config) => {
    if (isHydratingFromSettings) return;
    // corridorBranches are world-space centerlines tied to a specific corridor —
    // scene-specific like the polygon, so strip them too. Persisting them would
    // wrongly graft old branches onto a freshly drawn corridor next session.
    const { corridorBranches: _scene, ...persistable } = config as unknown as Record<string, unknown>;
    useSettingsStore.getState().setSurveySavedConfig(persistable);
  },
);

// Shared hydration helper — applies saved config over the defaults without
// triggering the persistence subscriber above.
function applySavedConfig(saved: Record<string, unknown>) {
  isHydratingFromSettings = true;
  try {
    const merged = { ...DEFAULT_SURVEY_CONFIG, ...(saved as Partial<typeof DEFAULT_SURVEY_CONFIG>) };
    useSurveyStore.setState({ config: merged });
  } finally {
    isHydratingFromSettings = false;
  }
}

// Hydration: when settings finishes loading (single false→true transition of
// _isInitialized) and a saved config exists, apply it.
useSettingsStore.subscribe(
  (state) => state._isInitialized,
  (init, prev) => {
    if (!init || prev) return;
    const saved = useSettingsStore.getState().surveySavedConfig;
    if (saved) applySavedConfig(saved);
  },
);

// HMR / late-import safety: if settings finished loading before this module
// attached its subscriber, hydrate immediately from the current snapshot.
if (useSettingsStore.getState()._isInitialized) {
  const saved = useSettingsStore.getState().surveySavedConfig;
  if (saved) applySavedConfig(saved);
}

/** Plan a survey without touching the mission: the flight path, its mission item count and stats. Throws on generator errors. */
export async function previewSurveyPlan(
  rawPolygon: LatLng[],
  override: Partial<SurveyConfig>,
): Promise<{ path: LatLng[]; items: number; stats: SurveyResult['stats'] } | null> {
  const config: SurveyConfig = { ...useSurveyStore.getState().config, ...override, polygon: [] };
  const tolerance = useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
  const fullConfig: SurveyConfig = { ...config, polygon: simplifyPolygon(rawPolygon, tolerance), holes: [] };
  const result = await runGenerator(fullConfig);
  if (!result || result.waypoints.length === 0) return null;
  const firmware = useConnectionStore.getState().connectionState.firmware;
  const items = surveyToMissionItems(result, asOwnFlight(fullConfig), firmware).length;
  return { path: result.waypoints, items, stats: result.stats };
}
