/** What a guide stands for. Drives its default colour and how it is drawn; absent = a plain area. */
export type GuideRole = 'area' | 'interest' | 'nofly' | 'takeoff' | 'poi' | 'note';
export const GUIDE_ROLES: GuideRole[] = ['area', 'interest', 'nofly', 'takeoff', 'poi', 'note'];

// Kept clear of the mission's blues so a guide never reads as part of the flight path.
export const GUIDE_ROLE_COLORS: Record<GuideRole, string> = {
  area: '#e2e8f0',
  interest: '#f97316',
  nofly: '#ef4444',
  takeoff: '#22c55e',
  poi: '#facc15',
  note: '#c084fc',
};

export type GuideGeometry = 'polygon' | 'points' | 'line';

/** The quick set shown in the marker card; the catalogue below holds every icon a marker can carry. */
export const MARKER_ICONS = ['pin', 'person', 'group', 'vehicle', 'boat', 'building', 'flag', 'hazard', 'fire', 'medical', 'camera', 'tree', 'water', 'star', 'unknown'] as const;
export const MARKER_ICON_GROUPS = {
  people: ['person', 'group', 'baby', 'person-standing', 'accessibility', 'hand-helping', 'shield-user', 'user-search', 'user-x', 'footprints'],
  vehicles: ['vehicle', 'truck', 'bus', 'bike', 'motorbike', 'tractor', 'ship', 'sailboat', 'train-front', 'tram-front', 'forklift', 'caravan', 'ambulance'],
  aviation: ['plane', 'plane-takeoff', 'plane-landing', 'drone', 'helicopter', 'rocket', 'wind', 'radar', 'tower-control'],
  buildings: ['building', 'building-2', 'factory', 'warehouse', 'church', 'school', 'hospital', 'hotel', 'store', 'castle', 'tent', 'landmark', 'fence', 'construction', 'radio-tower', 'antenna', 'fuel', 'zap'],
  nature: ['tree', 'trees', 'tree-deciduous', 'mountain', 'mountain-snow', 'leaf', 'sprout', 'flower', 'wheat', 'sun', 'cloud', 'cloud-rain', 'snowflake', 'tornado'],
  water: ['water', 'droplet', 'waves', 'boat', 'fish', 'ship-wheel', 'life-buoy'],
  hazards: ['hazard', 'octagon-alert', 'siren', 'fire', 'fire-extinguisher', 'bomb', 'skull', 'radiation', 'biohazard', 'ban', 'shield-alert'],
  medical: ['medical', 'heart-pulse', 'stethoscope', 'syringe', 'pill', 'bandage'],
  equipment: ['camera', 'video', 'binoculars', 'scan', 'battery', 'plug', 'wrench', 'hammer', 'package', 'box', 'toolbox', 'satellite', 'satellite-dish', 'radio', 'wifi', 'cctv'],
  navigation: ['pin', 'flag', 'flag-triangle-right', 'target', 'crosshair', 'locate', 'navigation', 'compass', 'milestone', 'signpost', 'route', 'map', 'circle-dot'],
  animals: ['dog', 'cat', 'bird', 'rabbit', 'squirrel', 'rat', 'bug', 'turtle', 'snail', 'paw-print', 'egg'],
  symbols: ['star', 'unknown', 'heart', 'info', 'check', 'x', 'circle', 'square', 'triangle', 'hexagon', 'diamond', 'plus', 'bookmark', 'tag', 'lightbulb', 'eye', 'lock'],
} as const;
export type MarkerIconGroup = keyof typeof MARKER_ICON_GROUPS;
export type MarkerIcon = (typeof MARKER_ICON_GROUPS)[MarkerIconGroup][number];
const ALL_MARKER_ICONS: ReadonlySet<string> = new Set(Object.values(MARKER_ICON_GROUPS).flat());
export function isMarkerIcon(v: unknown): v is MarkerIcon {
  return typeof v === 'string' && ALL_MARKER_ICONS.has(v);
}

export interface GuideLatLng {
  lat: number;
  lng: number;
}

/** A reference shape on the map; `scope: 'project'` ones are saved with the plan, the rest kept for every plan. */
export interface MapGuide {
  id: string;
  name: string;
  polygon: GuideLatLng[];
  holes: GuideLatLng[][];
  visible: boolean;
  color: string;
  /** For 'points' and 'line' guides `polygon` holds the ordered vertices. Absent = 'polygon'. */
  kind?: GuideGeometry;
  /** Per-point labels for 'points' guides (parallel to `polygon`). */
  pointLabels?: (string | null)[];
  role?: GuideRole;
  /** Where it came from or a remark, shown in the guides panel. */
  notes?: string;
  /** Who added it: an import, an agent, a cargo. */
  source?: string;
  /** Saved with the plan in the editor instead of kept for every plan. */
  scope?: 'project';
  /** A project guide changed since the plan was last saved. */
  unsaved?: boolean;
  /** A project guide that has never been saved in any project file. */
  draft?: boolean;
  /** When a marker was dropped, epoch ms. */
  markedAt?: number;
  /** Vehicle height above home when the marker was dropped, metres. */
  altRelM?: number;
  /** Vehicle altitude above mean sea level when the marker was dropped, metres. */
  altAmslM?: number;
  /** The vehicle a marker was dropped from. */
  vehicle?: string;
  /** Symbol drawn in a marker's pin; absent = a plain pin. */
  icon?: MarkerIcon;
  /** Pin this marker on terrain in Synthetic Vision and Live camera overlays. */
  showInVision?: boolean;
  /** Take-off / landing line: leave out the extended centreline in Vision. */
  hideCenterline?: boolean;
  /** The one guide the HUD navigates to (approach, cross-track or area edge). */
  activeGuide?: boolean;
  /** Take-off / landing line: land toward the first point instead of away from it. */
  landingReverse?: boolean;
  /** Take-off / landing line: glide path angle, degrees. Absent = 3. */
  glidePathDeg?: number;
  /** Take-off / landing line: published designators, [landing toward the last point, the reverse]. */
  runwayIdents?: [string, string];
  /** Take-off / landing line: approach shape. Absent = from the vehicle (plane glide, QuadPlane vtol, copter vertical). */
  approachProfile?: ApproachProfile;
  /** Take-off / landing line: strip width drawn in Vision, metres. Absent = 10. */
  runwayWidthM?: number;
}

/** A single dropped point, as opposed to a set of surveyed points or a shape. */
export function isMarker(g: Pick<MapGuide, 'kind' | 'markedAt' | 'polygon'>): boolean {
  return g.kind === 'points' && g.polygon.length === 1;
}

export const GUIDE_LIMITS = {
  guides: 5000,
  pointsPerGuide: 50000,
  name: 200,
  notes: 4000,
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function point(v: unknown): GuideLatLng | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as { lat?: unknown; lng?: unknown };
  if (!finite(p.lat) || !finite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return null;
  return { lat: p.lat, lng: p.lng };
}

function ring(v: unknown): GuideLatLng[] {
  if (!Array.isArray(v)) return [];
  const out: GuideLatLng[] = [];
  for (const p of v.slice(0, GUIDE_LIMITS.pointsPerGuide)) {
    const q = point(p);
    if (q) out.push(q);
  }
  return out;
}

function text(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined;
}

function newId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type ApproachProfile = 'glide' | 'vtol' | 'vertical';
export const APPROACH_PROFILES: ApproachProfile[] = ['glide', 'vtol', 'vertical'];

export const RUNWAY_IDENT = /^(0?[1-9]|[12]\d|3[0-6])[LRC]?$/;

/** Guides read from a project file or a shared package are untrusted: keep only well-formed fields. */
export function sanitizeGuides(raw: unknown): MapGuide[] {
  if (!Array.isArray(raw)) return [];
  const out: MapGuide[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, GUIDE_LIMITS.guides)) {
    if (!item || typeof item !== 'object') continue;
    const g = item as Record<string, unknown>;
    const kind = g.kind === 'points' || g.kind === 'line' ? g.kind : 'polygon';
    const polygon = ring(g.polygon);
    const min = kind === 'polygon' ? 3 : kind === 'line' ? 2 : 1;
    if (polygon.length < min) continue;
    let id = typeof g.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(g.id) ? g.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const role = GUIDE_ROLES.includes(g.role as GuideRole) ? (g.role as GuideRole) : undefined;
    const guide: MapGuide = {
      id,
      name: text(g.name, GUIDE_LIMITS.name) ?? '',
      polygon,
      holes: kind === 'polygon' && Array.isArray(g.holes) ? g.holes.map(ring).filter((h) => h.length >= 3) : [],
      visible: g.visible !== false,
      color: typeof g.color === 'string' && HEX_COLOR.test(g.color) ? g.color : GUIDE_ROLE_COLORS[role ?? 'area'],
    };
    if (kind !== 'polygon') guide.kind = kind;
    if (kind === 'points' && Array.isArray(g.pointLabels)) {
      guide.pointLabels = polygon.map((_, i) => text((g.pointLabels as unknown[])[i], GUIDE_LIMITS.name) ?? null);
    }
    if (role) guide.role = role;
    const notes = text(g.notes, GUIDE_LIMITS.notes);
    if (notes) guide.notes = notes;
    const source = text(g.source, GUIDE_LIMITS.name);
    if (source) guide.source = source;
    if (g.scope === 'project') guide.scope = 'project';
    if (finite(g.markedAt) && g.markedAt > 0) guide.markedAt = g.markedAt;
    if (finite(g.altRelM)) guide.altRelM = g.altRelM;
    if (finite(g.altAmslM)) guide.altAmslM = g.altAmslM;
    const vehicle = text(g.vehicle, GUIDE_LIMITS.name);
    if (vehicle) guide.vehicle = vehicle;
    if (isMarkerIcon(g.icon) && g.icon !== 'pin') guide.icon = g.icon;
    if (g.showInVision === true) guide.showInVision = true;
    if (g.hideCenterline === true) guide.hideCenterline = true;
    if (g.activeGuide === true) guide.activeGuide = true;
    if (g.landingReverse === true) guide.landingReverse = true;
    if (finite(g.glidePathDeg) && g.glidePathDeg >= 1 && g.glidePathDeg <= 15) guide.glidePathDeg = g.glidePathDeg;
    if (APPROACH_PROFILES.includes(g.approachProfile as ApproachProfile)) guide.approachProfile = g.approachProfile as ApproachProfile;
    if (finite(g.runwayWidthM) && g.runwayWidthM >= 2 && g.runwayWidthM <= 100) guide.runwayWidthM = g.runwayWidthM;
    if (Array.isArray(g.runwayIdents) && g.runwayIdents.length === 2 && g.runwayIdents.every((x) => typeof x === 'string' && RUNWAY_IDENT.test(x))) {
      guide.runwayIdents = [g.runwayIdents[0] as string, g.runwayIdents[1] as string];
    }
    out.push(guide);
  }
  return out;
}

/** What a saved project stores: its own guides, without the editor's bookkeeping. */
export function guidesForProjectFile(guides: readonly MapGuide[]): MapGuide[] {
  return guides
    .filter((g) => g.scope === 'project')
    .map(({ unsaved: _unsaved, draft: _draft, ...rest }) => rest);
}
