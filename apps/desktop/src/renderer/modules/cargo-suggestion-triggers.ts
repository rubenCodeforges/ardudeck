/**
 * Declarative table of contextual public Hangar Cargo suggestions (Desktop only).
 *
 * Adding a new suggestion is a single entry here plus an `offerCargoSuggestion(id)`
 * call where the user takes the matching action. Runtime gates ensure a card only
 * appears for verified public, uninstalled Hangar Cargos, never while armed or
 * flying, and at most once ever per Cargo.
 */

export type CargoSuggestionTriggerId =
  | 'boat-frame-connect'
  | 'china-map-region'
  | 'weather-view-opened'
  | 'grid-coords-used'
  | 'lua-view-empty'
  | 'second-mission-created'
  | 'second-vehicle-connected'
  | 'geofence-drawn'
  | 'log-analyzer-opened'
  | 'uavdev-can-node';

export type CargoSuggestionIcon =
  | 'waves'
  | 'map'
  | 'cloud'
  | 'compass'
  | 'code'
  | 'folder'
  | 'layers'
  | 'shield'
  | 'sparkles'
  | 'cpu';

export interface CargoSuggestionTrigger {
  id: CargoSuggestionTriggerId;
  /** Public Hangar Cargo slug (must appear in GET /public/cargos). */
  slug: string;
  icon: CargoSuggestionIcon;
  titleKey: string;
  blurbKey: string;
}

export const CARGO_SUGGESTION_TRIGGERS: readonly CargoSuggestionTrigger[] = [
  {
    id: 'boat-frame-connect',
    slug: 'com.ardudeck.sonar',
    icon: 'waves',
    titleKey: 'modules:cargoSuggestion.triggers.boatFrame.title',
    blurbKey: 'modules:cargoSuggestion.triggers.boatFrame.blurb',
  },
  {
    id: 'china-map-region',
    slug: 'com.ardudeck.tianditu',
    icon: 'map',
    titleKey: 'modules:cargoSuggestion.triggers.chinaMap.title',
    blurbKey: 'modules:cargoSuggestion.triggers.chinaMap.blurb',
  },
  {
    id: 'weather-view-opened',
    slug: 'com.ardudeck.weather',
    icon: 'cloud',
    titleKey: 'modules:cargoSuggestion.triggers.weatherBriefing.title',
    blurbKey: 'modules:cargoSuggestion.triggers.weatherBriefing.blurb',
  },
  {
    id: 'grid-coords-used',
    slug: 'com.ardudeck.mgrs',
    icon: 'compass',
    titleKey: 'modules:cargoSuggestion.triggers.gridCoords.title',
    blurbKey: 'modules:cargoSuggestion.triggers.gridCoords.blurb',
  },
  {
    id: 'lua-view-empty',
    slug: 'com.ardudeck.lua-graph',
    icon: 'code',
    titleKey: 'modules:cargoSuggestion.triggers.luaScripts.title',
    blurbKey: 'modules:cargoSuggestion.triggers.luaScripts.blurb',
  },
  {
    id: 'second-mission-created',
    slug: 'com.ardudeck.mission-library',
    icon: 'folder',
    titleKey: 'modules:cargoSuggestion.triggers.secondMission.title',
    blurbKey: 'modules:cargoSuggestion.triggers.secondMission.blurb',
  },
  {
    id: 'second-vehicle-connected',
    slug: 'com.ardudeck.vault',
    icon: 'layers',
    titleKey: 'modules:cargoSuggestion.triggers.secondVehicle.title',
    blurbKey: 'modules:cargoSuggestion.triggers.secondVehicle.blurb',
  },
  {
    id: 'geofence-drawn',
    slug: 'com.ardudeck.operational-volumes',
    icon: 'shield',
    titleKey: 'modules:cargoSuggestion.triggers.geofenceDrawn.title',
    blurbKey: 'modules:cargoSuggestion.triggers.geofenceDrawn.blurb',
  },
  {
    id: 'log-analyzer-opened',
    slug: 'ardudeck.advisor',
    icon: 'sparkles',
    titleKey: 'modules:cargoSuggestion.triggers.logAnalyzer.title',
    blurbKey: 'modules:cargoSuggestion.triggers.logAnalyzer.blurb',
  },
  {
    id: 'uavdev-can-node',
    slug: 'com.uav-dev',
    icon: 'cpu',
    titleKey: 'modules:cargoSuggestion.triggers.uavDevCan.title',
    blurbKey: 'modules:cargoSuggestion.triggers.uavDevCan.blurb',
  },
] as const;

const TRIGGER_BY_ID = new Map<CargoSuggestionTriggerId, CargoSuggestionTrigger>(
  CARGO_SUGGESTION_TRIGGERS.map((entry) => [entry.id, entry]),
);

export function getCargoSuggestionTrigger(
  id: CargoSuggestionTriggerId,
): CargoSuggestionTrigger | undefined {
  return TRIGGER_BY_ID.get(id);
}

/** MAVLink vehicle types for Rover, Boat/USV, and Submarine frames. */
export const MAV_TYPE_GROUND_ROVER = 10;
export const MAV_TYPE_SURFACE_BOAT = 11;
export const MAV_TYPE_SUBMARINE = 12;

/** ArduRover FRAME_CLASS = 2 (Boat). Only valid on Rover MAV_TYPE, never Copter Hexa. */
export const ROVER_FRAME_CLASS_BOAT = 2;

export function isBoatFrame(
  mavType: number | undefined,
  frameClass: number | undefined,
): boolean {
  if (mavType === MAV_TYPE_SURFACE_BOAT || mavType === MAV_TYPE_SUBMARINE) return true;
  if (mavType === MAV_TYPE_GROUND_ROVER && frameClass === ROVER_FRAME_CLASS_BOAT) return true;
  return false;
}

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/**
 * True when a zoomed-in map viewport is centred in mainland China (excluding
 * Taiwan, Hong Kong, Macau, and the Korean/Japanese sea east of the coast).
 */
export function isInMainlandChinaBounds(bounds: GeoBounds | null | undefined): boolean {
  if (!bounds) return false;
  const { north, south, east, west } = bounds;
  if (![north, south, east, west].every(Number.isFinite)) return false;
  const spanLat = Math.abs(north - south);
  const spanLon = Math.abs(east - west);
  // Ignore zoomed-out continental/world views.
  if (spanLat > 22 || spanLon > 30) return false;

  const lat = (north + south) / 2;
  const lon = (east + west) / 2;
  if (lat < 18.2 || lat > 53.6 || lon < 73.5 || lon > 135.1) return false;
  // Exclude Taiwan.
  if (lat >= 21.8 && lat <= 25.4 && lon >= 119.3 && lon <= 122.2) return false;
  // Exclude Hong Kong / Macau.
  if (lat >= 22.1 && lat <= 22.6 && lon >= 113.4 && lon <= 114.5) return false;
  // Exclude Korea / Japan / East China Sea east of mainland coast.
  if (lon > 123.5 && lat < 38.8) return false;
  return true;
}

/** Matches MGRS (e.g. "32T MT 1234 5678") or UTM (e.g. "32U 548321 5256789") strings. */
const MGRS_RE = /^\s*(?:0?[1-9]|[1-5]\d|60)\s*[C-HJ-NP-X]\s*[A-HJ-NP-Z]{2}(?:\s*\d{2,10}(?:\s+\d{1,5})?)?\s*$/i;
const UTM_RE = /^\s*(?:0?[1-9]|[1-5]\d|60)\s*[C-HJ-NP-XNS]\s+\d{5,7}(?:\.\d+)?\s*[E]?\s*[,;\s]\s*\d{6,7}(?:\.\d+)?\s*[N]?\s*$/i;

export function looksLikeGridOrUtmInput(text: string): boolean {
  return MGRS_RE.test(text) || UTM_RE.test(text);
}

/**
 * True when a user switches to a non-decimal coordinate format (e.g. DMS, UTM, grid)
 * without the MGRS Cargo already providing it. Formats prefixed with
 * `com.ardudeck.mgrs:` mean the MGRS Cargo is already installed and must return false.
 */
export function isGridOrUtmCoordinateFormat(formatId: string | undefined): boolean {
  if (!formatId) return false;
  const id = formatId.trim().toLowerCase();
  if (id === '' || id === 'decimal') return false;
  if (id.startsWith('com.ardudeck.mgrs:')) return false;
  return id === 'dms' || id.includes('mgrs') || id.includes('utm') || id.includes('grid');
}

/** True when a DroneCAN node name belongs to UAV-DEV hardware (e.g. com.uav-dev.led). */
export function isUavDevCanNodeName(name: string | undefined): boolean {
  if (!name) return false;
  return /(?:^|[._-])uav-dev(?:[._-]|$)/i.test(name.trim());
}
