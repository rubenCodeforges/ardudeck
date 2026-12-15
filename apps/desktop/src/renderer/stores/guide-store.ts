/**
 * Guides: reference shapes and markers on the mission and telemetry maps. Importing one generates
 * nothing; project guides are saved with the plan, the rest are kept for every plan.
 */
import { create } from 'zustand';
import { t } from '../../shared/i18n/index.js';
import type { LatLng } from '../components/survey/survey-types';
import { pointsToLines } from '../../shared/gis-area-import';
import { exportGuides, guideImportFormatFor, parseGuideFile, type GuideExportFormat, type ParsedShape, type ShapeProps } from '../../shared/guide-files';
import { GUIDE_ROLE_COLORS, isMarker, sanitizeGuides, type GuideGeometry, type GuideRole, type MapGuide } from '../../shared/guide-types';
import { simplifyPolygon } from '../components/survey/geo-math';
import { GROUP_COLOR_PALETTE } from '../../shared/mission-group-types';
import { useSettingsStore } from './settings-store';
import { useSurveyStore } from './survey-store';

export { GUIDE_ROLES, GUIDE_ROLE_COLORS, MARKER_ICONS, isMarker } from '../../shared/guide-types';
export type { GuideRole, GuideGeometry, MapGuide, MarkerIcon } from '../../shared/guide-types';

/** Roles written before the generic names; read once on load. */
const LEGACY_ROLES: Record<string, GuideRole> = { anomaly: 'interest', sample: 'poi' };

export const GUIDE_PALETTE = ['#f97316', '#facc15', '#22c55e', '#14b8a6', '#e2e8f0', '#c084fc', '#ec4899', '#ef4444'];

export function minGuidePoints(kind: GuideGeometry): number {
  return kind === 'polygon' ? 3 : kind === 'line' ? 2 : 1;
}

export type GuideInput = Omit<MapGuide, 'id' | 'visible' | 'holes' | 'color'> & {
  id?: string;
  visible?: boolean;
  holes?: LatLng[][];
  color?: string;
};

export interface MarkerInput {
  lat: number;
  lng: number;
  altRelM?: number;
  altAmslM?: number;
  vehicle?: string;
  name?: string;
  role?: GuideRole;
}

/** A file with several loose points is ambiguous: markers, one point set, or pylons along a line. */
export interface PendingPointImport {
  fileName: string;
  points: Array<{ point: LatLng; props: ShapeProps }>;
  /** Shapes already added from the same file. */
  added: number;
}

export interface GuideImportResult {
  ok: boolean;
  count?: number;
  /** Loose points wait in `pendingPointImport` for the pilot's choice. */
  pending?: boolean;
  error?: string;
}

const LABELS_KEY = 'ardudeck:guide-labels';
function readShowLabels(): boolean {
  try { return localStorage.getItem(LABELS_KEY) !== '0'; } catch { return true; }
}

interface GuideStore {
  guides: MapGuide[];
  /** Name chips on the map. Per viewer. */
  showLabels: boolean;
  setShowLabels: (show: boolean) => void;
  /** Add (no id, or an unknown id) or replace a guide. Points are kept as given. */
  upsertGuide: (input: GuideInput) => MapGuide;
  patchGuide: (id: string, patch: Partial<Pick<MapGuide, 'name' | 'color' | 'role' | 'notes' | 'polygon' | 'holes' | 'icon' | 'showInVision' | 'hideCenterline' | 'landingReverse' | 'glidePathDeg' | 'runwayIdents' | 'runwayWidthM' | 'approachProfile'>>) => void;
  /** Monotonic trigger + bounds for "focus the map on this guide" requests. */
  focusSeq: number;
  focusBounds: [[number, number], [number, number]] | null;
  /** The marker whose card should open, bumped with `openSeq` so the same marker can reopen. */
  openMarkerId: string | null;
  openSeq: number;
  openMarker: (id: string) => void;
  /** Make this guide the one the HUD navigates to; null clears it. One at a time. */
  setActiveGuide: (id: string | null) => void;

  /** Read a KML, KMZ, GeoJSON, Shapefile, GPX or CSV file into guides of the plan in the editor. */
  importGuides: () => Promise<GuideImportResult>;
  /** Several loose points in a file wait here until the pilot says what they are. */
  pendingPointImport: PendingPointImport | null;
  finishPointImport: (as: 'markers' | 'set' | 'line' | 'cancel') => number;
  /** Writes the given guides to a file the pilot picks. Resolves with the path, or null when cancelled. */
  exportGuides: (guides: MapGuide[], format: GuideExportFormat, title: string) => Promise<{ ok: boolean; path?: string; error?: string }>;

  /** Area Editor "Mark as guide" commit path. Same simplification and colouring as the file import. */
  addGuidesFromAreas: (areas: Array<{ polygon: LatLng[]; holes?: LatLng[][]; name?: string }>) => number;
  /**
   * Add surveyed points (RTK pole measurements) as a guide. `connect: true`
   * closes them into a polygon outline (needs >= 3); otherwise they render as
   * numbered markers. Points are deliberate measurements - no simplification.
   */
  addSurveyedPoints: (
    points: Array<{ lat: number; lng: number; label?: string | null }>,
    opts: { connect: boolean; name?: string },
  ) => { ok: boolean; error?: string };
  /** Drop a marker into the plan in the editor, for example where the vehicle is now. */
  addMarker: (input: MarkerInput) => MapGuide;
  toggleGuide: (id: string) => void;
  setAllVisible: (visible: boolean) => void;
  removeGuide: (id: string) => void;
  clearGuides: () => void;
  /** Deletes every marker, leaving areas and lines alone. */
  clearMarkers: () => void;
  /** Saved project guides deleted since the last save; not persisted, a restart forgets them like any unsaved edit. */
  projectDeletions: number;
  /** Saved with the plan (true) or kept for every plan (false). */
  setGuideInProject: (id: string, inProject: boolean) => void;
  /**
   * Another plan was opened or the plan was cleared. Its own guides replace the current
   * project's; ones never saved in any project are kept for every plan instead of lost,
   * unsaved edits to saved ones are dropped like any unsaved edit. Returns how many were kept.
   */
  replaceProjectGuides: (next: MapGuide[]) => number;
  /** The plan was saved with its guides. */
  markProjectSaved: () => void;
  /** Pan/zoom the mission map to a guide (and unhide it if hidden). */
  focusGuide: (id: string) => void;
  /**
   * Load a line guide as a corridor centerline and open the survey panel with
   * the corridor pattern selected. The guide itself stays on the map.
   */
  startCorridorFromGuide: (id: string) => void;
  /**
   * Load a guide into the survey draft (polygon + holes) and open the survey
   * panel. Generation then runs through the normal flow, so the currently
   * selected engine (grid, TOPAS, ...) applies and Insert commits as usual.
   * The guide itself stays untouched on the map.
   */
  startSurveyFromGuide: (id: string) => void;
}

function uuid(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function persist(guides: MapGuide[]): void {
  useSettingsStore.getState().setMapGuides(guides as unknown as Record<string, unknown>[]);
}

function edited(g: MapGuide): MapGuide {
  return g.scope === 'project' ? { ...g, unsaved: true } : g;
}

const PROJECT = { scope: 'project' as const, unsaved: true, draft: true };

function simplifyTolerance(): number {
  return useSettingsStore.getState().surveyPerformance.importSimplifyToleranceM;
}

function fileLabels() {
  return {
    markers: t('map:markers.fileMarkers'),
    guides: t('map:markers.fileGuides'),
    time: t('map:markers.fileTime'),
    altRel: t('map:markers.fileAltRel'),
    altAmsl: t('map:markers.fileAltAmsl'),
    vehicle: t('map:markers.fileVehicle'),
  };
}

function nextMarkerNumber(guides: MapGuide[]): number {
  return guides.filter((g) => isMarker(g)).length + 1;
}

/** Points written by ArduDeck carry their set; this puts each set back together in its original order. */
function rebuildPointSets(points: Array<{ point: LatLng; props: ShapeProps }>): { sets: MapGuide[]; loose: typeof points } {
  const bySet = new Map<string, typeof points>();
  const loose: typeof points = [];
  for (const p of points) {
    if (p.props.setId) {
      const list = bySet.get(p.props.setId) ?? [];
      list.push(p);
      bySet.set(p.props.setId, list);
    } else loose.push(p);
  }
  const sets: MapGuide[] = [];
  for (const list of bySet.values()) {
    list.sort((a, b) => (a.props.pointIndex ?? 0) - (b.props.pointIndex ?? 0));
    const first = list[0]!.props;
    const name = first.setName ?? first.name ?? t('mission:guidesPanel.defaultName.points', { n: 1 });
    const prefix = `${name} · `;
    sets.push({
      id: uuid(),
      name,
      kind: 'points',
      polygon: list.map((p) => p.point),
      pointLabels: list.map((p) => (p.props.name?.startsWith(prefix) ? p.props.name.slice(prefix.length) : p.props.name ?? null)),
      holes: [],
      visible: true,
      color: first.color ?? GUIDE_ROLE_COLORS[first.role ?? 'poi'],
      ...(first.role ? { role: first.role } : {}),
      ...(first.notes ? { notes: first.notes } : {}),
      ...PROJECT,
    });
  }
  return { sets, loose };
}

function markerFromShape(p: { point: LatLng; props: ShapeProps }, fallbackName: string): MapGuide {
  const role = p.props.role ?? 'interest';
  return {
    id: uuid(),
    name: p.props.name ?? fallbackName,
    kind: 'points',
    polygon: [p.point],
    holes: [],
    visible: true,
    color: p.props.color ?? GUIDE_ROLE_COLORS[role],
    role,
    ...(p.props.notes ? { notes: p.props.notes } : {}),
    ...(p.props.markedAt ? { markedAt: p.props.markedAt } : {}),
    ...(p.props.altRelM !== undefined ? { altRelM: p.props.altRelM } : {}),
    ...(p.props.altAmslM !== undefined ? { altAmslM: p.props.altAmslM } : {}),
    ...(p.props.vehicle ? { vehicle: p.props.vehicle } : {}),
    ...(p.props.icon ? { icon: p.props.icon } : {}),
    ...PROJECT,
  };
}

function boundsOf(points: LatLng[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of points) {
    s = Math.min(s, p.lat); n = Math.max(n, p.lat);
    w = Math.min(w, p.lng); e = Math.max(e, p.lng);
  }
  return [[s, w], [n, e]];
}

export const useGuideStore = create<GuideStore>((set, get) => {
  const commit = (guides: MapGuide[]) => {
    set({ guides });
    persist(guides);
  };
  const focusOn = (points: LatLng[]) => {
    const b = boundsOf(points);
    if (b) set((st) => ({ focusSeq: st.focusSeq + 1, focusBounds: b }));
  };

  return {
  guides: [],
  showLabels: readShowLabels(),
  setShowLabels: (showLabels) => {
    try { localStorage.setItem(LABELS_KEY, showLabels ? '1' : '0'); } catch { /* per-viewer convenience only */ }
    set({ showLabels });
  },

  upsertGuide: (input) => {
    const existing = input.id ? get().guides.find((g) => g.id === input.id) : undefined;
    const role = input.role ?? existing?.role;
    const guide: MapGuide = edited({
      ...existing,
      ...input,
      id: existing?.id ?? input.id ?? uuid(),
      holes: input.holes ?? existing?.holes ?? [],
      visible: input.visible ?? existing?.visible ?? true,
      color: input.color ?? existing?.color ?? (role ? GUIDE_ROLE_COLORS[role] : GROUP_COLOR_PALETTE[get().guides.length % GROUP_COLOR_PALETTE.length]!),
    });
    commit(existing ? get().guides.map((g) => (g.id === guide.id ? guide : g)) : [...get().guides, guide]);
    return guide;
  },

  patchGuide: (id, patch) => {
    commit(get().guides.map((g) => (g.id === id ? edited({ ...g, ...patch }) : g)));
  },
  setActiveGuide: (id) => {
    commit(get().guides.map((g) => {
      const on = g.id === id;
      if (Boolean(g.activeGuide) === on) return g;
      const { activeGuide: _was, ...rest } = g;
      return on ? { ...rest, activeGuide: true } : rest;
    }));
  },
  focusSeq: 0,
  focusBounds: null,
  openMarkerId: null,
  openSeq: 0,
  openMarker: (id) => set((st) => ({ openMarkerId: id, openSeq: st.openSeq + 1 })),

  pendingPointImport: null,

  importGuides: async () => {
    const api = window.electronAPI;
    if (!api?.guidesImportFile) return { ok: false, error: t('stores:guideStore.importUnavailable') };
    const res = await api.guidesImportFile();
    if (!res.success) return { ok: false, error: res.error === 'Cancelled' ? undefined : res.error };
    const format = res.format ?? guideImportFormatFor(res.fileName ?? '');
    if (!res.content || !format) return { ok: false, error: t('stores:guideStore.emptyFile') };

    let shapes: ParsedShape[];
    try {
      shapes = parseGuideFile(res.content, format);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      return { ok: false, error: code === 'csv-no-coordinates' ? t('map:markers.csvNoCoordinates') : t('map:markers.unreadable') };
    }
    if (shapes.length === 0) return { ok: false, error: t('stores:guideStore.noShapes') };

    const tolerance = simplifyTolerance();
    const base = get().guides.length;
    const added: MapGuide[] = [];
    let polygonN = 0;
    let lineN = 0;
    const points: Array<{ point: LatLng; props: ShapeProps }> = [];
    for (const sh of shapes) {
      if (sh.kind === 'point') {
        points.push({ point: sh.point, props: sh.props });
        continue;
      }
      const role = sh.props.role;
      const color = sh.props.color ?? (role ? GUIDE_ROLE_COLORS[role] : GROUP_COLOR_PALETTE[(base + added.length) % GROUP_COLOR_PALETTE.length]!);
      const extra = { ...(role ? { role } : {}), ...(sh.props.notes ? { notes: sh.props.notes } : {}), source: res.fileName, ...PROJECT };
      if (sh.kind === 'polygon') {
        polygonN += 1;
        added.push({
          id: uuid(),
          name: sh.props.name ?? t('mission:guidesPanel.defaultName.polygon', { n: polygonN }),
          polygon: simplifyPolygon(sh.polygon, tolerance),
          holes: sh.holes.map((h) => simplifyPolygon(h, tolerance)),
          visible: true,
          color,
          ...extra,
        });
      } else {
        lineN += 1;
        added.push({
          id: uuid(),
          name: sh.props.name ?? t('mission:guidesPanel.defaultName.line', { n: lineN }),
          polygon: simplifyPolygon(sh.path, tolerance),
          holes: [],
          visible: true,
          color,
          kind: 'line',
          ...extra,
        });
      }
    }

    const { sets, loose } = rebuildPointSets(points);
    added.push(...sets.map((g) => ({ ...g, source: res.fileName })));
    // Exported markers carry a role or a time, so they come back as markers without asking.
    const known = loose.filter((p) => p.props.role || p.props.markedAt);
    const unknown = loose.filter((p) => !p.props.role && !p.props.markedAt);
    let n = nextMarkerNumber(get().guides);
    for (const p of [...known, ...(unknown.length === 1 ? unknown : [])]) {
      added.push({ ...markerFromShape(p, t('map:markers.defaultName', { n })), source: res.fileName });
      n += 1;
    }

    if (added.length > 0) {
      commit([...get().guides, ...added]);
      focusOn(added.flatMap((g) => g.polygon));
    }
    if (unknown.length > 1) {
      set({ pendingPointImport: { fileName: res.fileName ?? '', points: unknown, added: added.length } });
      return { ok: true, pending: true };
    }
    return { ok: true, count: added.length };
  },

  finishPointImport: (as) => {
    const pending = get().pendingPointImport;
    set({ pendingPointImport: null });
    if (!pending || as === 'cancel') return 0;
    const source = pending.fileName || undefined;
    let added: MapGuide[] = [];
    if (as === 'markers') {
      let n = nextMarkerNumber(get().guides);
      added = pending.points.map((p) => ({ ...markerFromShape(p, t('map:markers.defaultName', { n: n++ })), ...(source ? { source } : {}) }));
    } else if (as === 'set') {
      added = [{
        id: uuid(),
        name: source?.replace(/\.[^.]+$/, '') || t('mission:guidesPanel.defaultName.points', { n: 1 }),
        kind: 'points',
        polygon: pending.points.map((p) => p.point),
        pointLabels: pending.points.map((p) => p.props.name ?? null),
        holes: [],
        visible: true,
        color: GUIDE_ROLE_COLORS.poi,
        role: 'poi',
        ...(source ? { source } : {}),
        ...PROJECT,
      }];
    } else {
      const lines = pointsToLines(pending.points.map((p) => ({ ...p.point, ...(p.props.name ? { name: p.props.name } : {}) })));
      const base = get().guides.length;
      const stem = source?.replace(/\.[^.]+$/, '');
      added = lines.map((l, i) => ({
        id: uuid(),
        name: stem ? (lines.length > 1 ? `${stem} ${i + 1}` : stem) : t('mission:guidesPanel.defaultName.line', { n: i + 1 }),
        polygon: l.path,
        holes: [],
        visible: true,
        color: GROUP_COLOR_PALETTE[(base + i) % GROUP_COLOR_PALETTE.length]!,
        kind: 'line' as const,
        ...(source ? { source } : {}),
        ...PROJECT,
      }));
    }
    if (added.length === 0) return 0;
    commit([...get().guides, ...added]);
    focusOn(added.flatMap((g) => g.polygon));
    return added.length;
  },

  exportGuides: async (guides, format, title) => {
    const api = window.electronAPI;
    if (!api?.guidesExportFile) return { ok: false, error: t('stores:guideStore.importUnavailable') };
    if (guides.length === 0) return { ok: false, error: t('map:markers.nothingToExport') };
    const name = title.trim() || t('map:markers.fileGuides');
    const content = exportGuides(guides, format, name, fileLabels());
    const res = await api.guidesExportFile({ defaultName: name, format, content });
    if (!res.success) return { ok: false, error: res.error === 'Cancelled' ? undefined : res.error };
    return { ok: true, path: res.filePath };
  },

  addGuidesFromAreas: (areas) => {
    const toleranceM = simplifyTolerance();
    const base = get().guides.length;
    const added: MapGuide[] = areas
      .filter((a) => a.polygon.length >= 3)
      .map((a, i) => ({
        id: uuid(),
        name: a.name || `Guide ${base + i + 1}`,
        polygon: simplifyPolygon(a.polygon.map((p) => ({ lat: p.lat, lng: p.lng })), toleranceM),
        holes: (a.holes ?? []).map((ring) =>
          simplifyPolygon(ring.map((p) => ({ lat: p.lat, lng: p.lng })), toleranceM),
        ),
        visible: true,
        color: GROUP_COLOR_PALETTE[(base + i) % GROUP_COLOR_PALETTE.length]!,
        ...PROJECT,
      }));
    if (added.length === 0) return 0;
    commit([...get().guides, ...added]);
    return added.length;
  },

  addSurveyedPoints: (points, opts) => {
    if (points.length === 0) return { ok: false, error: t('stores:guideStore.noValidPoints') };
    if (opts.connect && points.length < 3) {
      return { ok: false, error: 'A polygon needs at least 3 points - add as markers instead.' };
    }
    const base = get().guides.length;
    const guide: MapGuide = {
      id: uuid(),
      name: opts.name?.trim() || `RTK points ${base + 1}`,
      polygon: points.map((p) => ({ lat: p.lat, lng: p.lng })),
      holes: [],
      visible: true,
      color: GROUP_COLOR_PALETTE[base % GROUP_COLOR_PALETTE.length]!,
      kind: opts.connect ? 'polygon' : 'points',
      pointLabels: points.map((p) => p.label ?? null),
      ...PROJECT,
    };
    commit([...get().guides, guide]);
    get().focusGuide(guide.id);
    return { ok: true };
  },

  addMarker: (input) => {
    if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) throw new Error(`addMarker: invalid position ${input.lat}, ${input.lng}`);
    const role = input.role ?? 'interest';
    const guide: MapGuide = {
      id: uuid(),
      name: input.name?.trim() || t('map:markers.defaultName', { n: nextMarkerNumber(get().guides) }),
      kind: 'points',
      polygon: [{ lat: input.lat, lng: input.lng }],
      holes: [],
      visible: true,
      color: GUIDE_ROLE_COLORS[role],
      role,
      markedAt: Date.now(),
      ...(input.altRelM !== undefined && Number.isFinite(input.altRelM) ? { altRelM: input.altRelM } : {}),
      ...(input.altAmslM !== undefined && Number.isFinite(input.altAmslM) ? { altAmslM: input.altAmslM } : {}),
      ...(input.vehicle ? { vehicle: input.vehicle } : {}),
      ...PROJECT,
    };
    commit([...get().guides, guide]);
    return guide;
  },

  toggleGuide: (id) => {
    commit(get().guides.map((g) => (g.id === id ? { ...g, visible: !g.visible } : g)));
  },

  setAllVisible: (visible) => {
    commit(get().guides.map((g) => ({ ...g, visible })));
  },

  removeGuide: (id) => {
    const removed = get().guides.find((g) => g.id === id);
    if (removed?.scope === 'project' && !removed.unsaved) set((st) => ({ projectDeletions: st.projectDeletions + 1 }));
    commit(get().guides.filter((g) => g.id !== id));
  },

  projectDeletions: 0,

  clearGuides: () => {
    if (get().guides.some((g) => g.scope === 'project' && !g.unsaved)) set((st) => ({ projectDeletions: st.projectDeletions + 1 }));
    commit([]);
  },

  clearMarkers: () => {
    const markers = get().guides.filter((g) => isMarker(g));
    if (markers.length === 0) return;
    if (markers.some((g) => g.scope === 'project' && !g.unsaved)) set((st) => ({ projectDeletions: st.projectDeletions + 1 }));
    commit(get().guides.filter((g) => !isMarker(g)));
  },

  setGuideInProject: (id, inProject) => {
    commit(get().guides.map((g) => {
      if (g.id !== id) return g;
      if (inProject) return { ...g, scope: 'project', unsaved: true, draft: true };
      const { scope: _scope, unsaved: _unsaved, draft: _draft, ...rest } = g;
      return rest;
    }));
  },

  replaceProjectGuides: (next) => {
    let kept = 0;
    const current: MapGuide[] = [];
    for (const g of get().guides) {
      if (g.scope !== 'project') current.push(g);
      else if (g.draft) {
        const { scope: _scope, unsaved: _unsaved, draft: _draft, ...rest } = g;
        current.push(rest);
        kept += 1;
      }
    }
    const ids = new Set(current.map((g) => g.id));
    set({ projectDeletions: 0 });
    const incoming = next.map((g) => ({ ...g, id: ids.has(g.id) ? uuid() : g.id, scope: 'project' as const, unsaved: false, draft: false }));
    commit([...current, ...incoming]);
    return kept;
  },

  markProjectSaved: () => {
    set({ projectDeletions: 0 });
    commit(get().guides.map((g) => (g.scope === 'project' && (g.unsaved || g.draft) ? { ...g, unsaved: false, draft: false } : g)));
  },

  focusGuide: (id) => {
    const guide = get().guides.find((g) => g.id === id);
    if (!guide || guide.polygon.length === 0) return;
    // Focusing a hidden guide would pan to seemingly nothing - unhide it.
    if (!guide.visible) commit(get().guides.map((g) => (g.id === id ? { ...g, visible: true } : g)));
    focusOn(guide.polygon);
  },

  startSurveyFromGuide: (id) => {
    const guide = get().guides.find((g) => g.id === id);
    if (!guide) return;
    if (guide.kind === 'line') {
      useSurveyStore.getState().loadDraftFromCenterline(guide.polygon);
      return;
    }
    useSurveyStore.getState().loadDraftFromPolygon(guide.polygon, guide.holes);
  },

  startCorridorFromGuide: (id) => {
    const guide = get().guides.find((g) => g.id === id);
    if (!guide) return;
    useSurveyStore.getState().loadDraftFromCenterline(guide.polygon);
  },
  };
});

// Hydration mirrors survey-store: apply persisted guides once settings load,
// and immediately if they already have (late import / HMR).
function hydrate(): void {
  const raw = useSettingsStore.getState().mapGuides;
  if (Array.isArray(raw) && raw.length > 0) {
    const guides = (raw as unknown as MapGuide[]).map((g) => {
      const legacy = g.role ? LEGACY_ROLES[g.role as string] : undefined;
      return legacy ? { ...g, role: legacy } : g;
    });
    useGuideStore.setState({ guides });
  }
}

useSettingsStore.subscribe(
  (state) => state._isInitialized,
  (init, prev) => {
    if (init && !prev) hydrate();
  },
);

if (useSettingsStore.getState()._isInitialized) hydrate();

/** Another plan is now in the editor: its saved guides replace the current plan's. Returns how many unsaved ones were kept for every plan. */
export function loadPlanGuides(raw: unknown): number {
  return useGuideStore.getState().replaceProjectGuides(sanitizeGuides(raw));
}
