/**
 * Smart Presets, Dependency Resolution, Board Matching, and Dropped-Feature Warnings
 * for the ArduPilot Custom Firmware Builder (custom.ardupilot.org).
 */

import { t } from '../../../shared/i18n/index.js';
import type { FirmwareVehicleType } from '../../../shared/firmware-types';
import type {
  CustomBuildBoard,
  CustomBuildFeature,
  CustomBuildPreset,
  CustomBuildVehicleId,
  DroppedFeatureWarning,
} from '../../../shared/custom-build-types';

const USER_PRESETS_STORAGE_KEY = 'ardudeck:custom-build-presets:v1';

/**
 * Map ArduDeck's FirmwareVehicleType to custom.ardupilot.org vehicle_id.
 * QuadPlane/VTOL builds from Plane firmware (with QUADPLANE enabled); Boat builds from Rover.
 */
export function toCustomBuildVehicleId(vehicleType: FirmwareVehicleType): CustomBuildVehicleId {
  switch (vehicleType) {
    case 'copter':
      return 'copter';
    case 'heli':
      return 'heli';
    case 'plane':
    case 'vtol':
      return 'plane';
    case 'rover':
    case 'boat':
      return 'rover';
    case 'sub':
      return 'sub';
    default:
      return 'copter';
  }
}

function normalizeBoardKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Match an ArduDeck board ID (from Step 01 or USB auto-detect) against custom.ardupilot.org boards.
 */
export function matchCustomBuildBoard(
  boards: CustomBuildBoard[],
  candidates: Array<string | null | undefined>
): CustomBuildBoard | null {
  const validCandidates = candidates.filter((c): c is string => Boolean(c && c.trim()));
  if (boards.length === 0 || validCandidates.length === 0) return null;

  // 1. Exact ID match
  for (const cand of validCandidates) {
    const exact = boards.find((b) => b.id === cand || b.name === cand);
    if (exact) return exact;
  }

  // 2. Case-insensitive match
  for (const cand of validCandidates) {
    const lower = cand.toLowerCase();
    const ci = boards.find((b) => b.id.toLowerCase() === lower || b.name.toLowerCase() === lower);
    if (ci) return ci;
  }

  // 3. Normalized alphanumeric match (e.g. "Pixhawk 6X" -> "Pixhawk6X", "SpeedyBee-F405-Wing" -> "SpeedyBeeF405WING")
  for (const cand of validCandidates) {
    const norm = normalizeBoardKey(cand);
    if (!norm) continue;
    const hit = boards.find((b) => normalizeBoardKey(b.id) === norm || normalizeBoardKey(b.name) === norm);
    if (hit) return hit;
  }

  return null;
}

/**
 * Built-in presets verified against live custom.ardupilot.org feature IDs.
 * Unknown IDs on older branches/boards are skipped cleanly when applying.
 */
export const BUILT_IN_CUSTOM_PRESETS: CustomBuildPreset[] = [
  {
    id: 'builtin:board-defaults',
    name: 'presetBoardDefaults',
    description: 'presetBoardDefaultsDesc',
    builtIn: true,
    fromDefaults: true,
    enable: [],
    disable: [],
  },
  {
    id: 'builtin:minimal-1mb',
    name: 'presetMinimal1mb',
    description: 'presetMinimal1mbDesc',
    builtIn: true,
    fromDefaults: true,
    enable: ['EKF3', 'UBLOX', 'RC_Protocol', 'Logging', 'FENCE', 'RALLY', 'OSD'],
    disable: [
      'ADSB',
      'AIS',
      'OpenDroneID',
      'Camera',
      'MOUNT',
      'PROXIMITY',
      'OPTICALFLOW',
      'VISUALODOM',
      'EFI',
      'GENERATOR',
      'PrecLand',
      'SPRAYER',
      'GRIPPER',
      'WINCH',
      'PARACHUTE',
      'LANDING_GEAR',
      'RANGEFINDER',
      'BEACON',
      'AHRS_EXT',
      'DDS',
      'ERB',
      'GSOF',
      'NOVA',
      'SBF',
      'SBP',
      'SBP2',
      'SIRF',
      'NMEA_GPS',
    ],
  },
  {
    id: 'builtin:fpv-long-range',
    name: 'presetFpvLongRange',
    description: 'presetFpvLongRangeDesc',
    builtIn: true,
    fromDefaults: true,
    enable: [
      'OSD',
      'OSD_PARAM',
      'OSD_SIDEBARS',
      'MSP',
      'MSP_DISPLAYPORT',
      'DISPLAYPORT_INAV_FONTS',
      'RC_CRSF',
      'CRSF',
      'CRSFText',
      'VIDEO_TX',
      'SMARTAUDIO',
      'TRAMP',
      'SCRIPTING',
      'CRSF Scripting',
      'FENCE',
      'RALLY',
      'UBLOX',
      'RSSI',
      'HarmonicNotches',
    ],
    disable: [
      'EFI',
      'GENERATOR',
      'ADSB',
      'AIS',
      'SPRAYER',
      'WINCH',
      'GRIPPER',
      'AHRS_EXT',
      'DDS',
    ],
  },
  {
    id: 'builtin:survey-camera',
    name: 'presetSurveyCamera',
    description: 'presetSurveyCameraDesc',
    builtIn: true,
    fromDefaults: true,
    enable: [
      'Camera',
      'Camera_MAVLink',
      'Camera_MAVLinkCamV2',
      'Camera_Relay',
      'Camera_Servo',
      'Camera_Mount',
      'MOUNT',
      'Logging',
      'FENCE',
      'RALLY',
      'GPS_MOVING_BASELINE',
      'UBLOX',
      'NMEA_GPS',
      'NMEA_UNICORE',
      'SBF',
      'DroneCAN',
      'RANGEFINDER',
      'PrecLand',
      'SCRIPTING',
    ],
    disable: ['VIDEO_TX', 'SMARTAUDIO', 'TRAMP', 'SPRAYER', 'WINCH'],
  },
  {
    id: 'builtin:vtol-quadplane',
    name: 'presetVtolQuadplane',
    description: 'presetVtolQuadplaneDesc',
    builtIn: true,
    vehicleIds: ['plane'],
    fromDefaults: true,
    enable: [
      'QUADPLANE',
      'QAUTOTUNE',
      'AIRSPEED',
      'FENCE',
      'RALLY',
      'Logging',
      'SCRIPTING',
      'OSD',
      'RANGEFINDER',
    ],
    disable: [],
  },
];

/**
 * Enable a feature and all of its transitive dependencies present in `features`.
 * Returns the new set and the list of extra auto-enabled dependency IDs.
 */
export function enableFeatureWithDeps(
  featureId: string,
  current: Set<string>,
  features: CustomBuildFeature[]
): { next: Set<string>; autoEnabled: string[] } {
  const byId = new Map(features.map((f) => [f.id, f]));
  const next = new Set(current);
  const autoEnabled: string[] = [];

  const visit = (id: string, isRoot: boolean) => {
    const feat = byId.get(id);
    if (!feat) return;
    if (!next.has(id)) {
      next.add(id);
      if (!isRoot) autoEnabled.push(id);
    }
    for (const dep of feat.dependencies) {
      if (byId.has(dep) && !next.has(dep)) {
        visit(dep, false);
      }
    }
  };

  visit(featureId, true);
  return { next, autoEnabled };
}

/**
 * Disable a feature and any currently-enabled features that transitively depend on it.
 * Returns the new set and the list of auto-disabled dependent IDs.
 */
export function disableFeatureWithDependents(
  featureId: string,
  current: Set<string>,
  features: CustomBuildFeature[]
): { next: Set<string>; autoDisabled: string[] } {
  const dependentsMap = new Map<string, string[]>();
  for (const f of features) {
    for (const dep of f.dependencies) {
      const list = dependentsMap.get(dep) || [];
      list.push(f.id);
      dependentsMap.set(dep, list);
    }
  }

  const next = new Set(current);
  const autoDisabled: string[] = [];

  const queue: string[] = [featureId];
  const visited = new Set<string>([featureId]);
  next.delete(featureId);

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const deps = dependentsMap.get(curr) || [];
    for (const dependentId of deps) {
      if (!visited.has(dependentId)) {
        visited.add(dependentId);
        if (next.has(dependentId)) {
          next.delete(dependentId);
          autoDisabled.push(dependentId);
        }
        queue.push(dependentId);
      }
    }
  }

  return { next, autoDisabled };
}

/**
 * Apply a built-in or user preset onto the board's feature list, keeping dependencies consistent.
 */
export function applyPresetToFeatureSet(
  preset: CustomBuildPreset,
  current: Set<string>,
  features: CustomBuildFeature[]
): Set<string> {
  const validIds = new Set(features.map((f) => f.id));
  let next = preset.fromDefaults
    ? new Set(features.filter((f) => f.defaultEnabled).map((f) => f.id))
    : new Set(current);

  for (const id of preset.disable) {
    if (validIds.has(id) && next.has(id)) {
      next = disableFeatureWithDependents(id, next, features).next;
    }
  }

  for (const id of preset.enable) {
    if (validIds.has(id) && !next.has(id)) {
      next = enableFeatureWithDeps(id, next, features).next;
    }
  }

  return next;
}

/**
 * Compute diff of current feature selection relative to board defaults.
 */
export function computeFeatureDiff(
  selected: Set<string>,
  features: CustomBuildFeature[]
): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const f of features) {
    const isSelected = selected.has(f.id);
    if (isSelected && !f.defaultEnabled) added.push(f.id);
    else if (!isSelected && f.defaultEnabled) removed.push(f.id);
  }
  return { added, removed };
}

/**
 * Load user-saved presets from localStorage.
 */
export function loadUserCustomPresets(): CustomBuildPreset[] {
  try {
    const raw = localStorage.getItem(USER_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidPresetShape).map((p) => ({ ...p, builtIn: false }));
  } catch {
    return [];
  }
}

export function saveUserCustomPresets(presets: CustomBuildPreset[]): void {
  try {
    const clean = presets.filter((p) => !p.builtIn);
    localStorage.setItem(USER_PRESETS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

function isValidPresetShape(value: unknown): value is CustomBuildPreset {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === 'string' &&
    v.name.trim().length > 0 &&
    Array.isArray(v.enable) &&
    v.enable.every((x) => typeof x === 'string') &&
    Array.isArray(v.disable) &&
    v.disable.every((x) => typeof x === 'string')
  );
}

/**
 * Export one or more presets as a clean, versioned JSON envelope for sharing across machines/teams.
 */
export function serializePresetsForExport(presets: CustomBuildPreset[]): string {
  return JSON.stringify(
    {
      format: 'ardudeck-custom-build-presets',
      version: 1,
      exportedAt: new Date().toISOString(),
      presets: presets.map((p) => ({
        name: p.name,
        description: p.description || '',
        vehicleIds: p.vehicleIds,
        fromDefaults: p.fromDefaults ?? true,
        enable: p.enable,
        disable: p.disable,
      })),
    },
    null,
    2
  );
}

/**
 * Parse imported JSON (accepts either a single preset object, an array of presets,
 * or the versioned `{ format, presets: [...] }` envelope).
 */
export function parseImportedPresetsJson(jsonText: string): {
  presets: CustomBuildPreset[];
  error?: string;
} {
  try {
    const parsed: unknown = JSON.parse(jsonText.trim());
    let rawList: unknown[] = [];

    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.presets)) {
        rawList = obj.presets;
      } else {
        rawList = [obj];
      }
    }

    const valid = rawList.filter(isValidPresetShape);
    if (valid.length === 0) {
      return { presets: [], error: t('firmware:customBuild.errNoValidPresets') };
    }

    const now = Date.now();
    const presets: CustomBuildPreset[] = valid.map((p, idx) => ({
      id: `user:${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      name: p.name.trim().slice(0, 60),
      description: typeof p.description === 'string' ? p.description.trim().slice(0, 160) : '',
      builtIn: false,
      vehicleIds: Array.isArray(p.vehicleIds) ? p.vehicleIds : undefined,
      fromDefaults: p.fromDefaults ?? true,
      enable: Array.from(new Set(p.enable)),
      disable: Array.from(new Set(p.disable)),
      createdAt: now,
    }));

    return { presets };
  } catch (err) {
    return {
      presets: [],
      error: err instanceof Error ? err.message : t('firmware:customBuild.errInvalidJson'),
    };
  }
}

interface VehicleFeatureRule {
  featureId: string;
  params: string[];
  reasonKey: string;
  isActive?: (value: number) => boolean;
}

/**
 * Maps live ArduPilot parameters on the connected/loaded vehicle to custom.ardupilot.org feature IDs.
 * If a parameter indicates the vehicle actively uses a feature, unchecking that feature triggers a warning.
 */
const VEHICLE_FEATURE_RULES: VehicleFeatureRule[] = [
  { featureId: 'SCRIPTING', params: ['SCR_ENABLE'], reasonKey: 'warnScripting' },
  { featureId: 'OSD', params: ['OSD_TYPE'], reasonKey: 'warnOsd' },
  { featureId: 'MOUNT', params: ['MNT1_TYPE', 'MNT2_TYPE'], reasonKey: 'warnMount' },
  { featureId: 'Camera', params: ['CAM1_TYPE', 'CAM2_TYPE'], reasonKey: 'warnCamera' },
  { featureId: 'RANGEFINDER', params: ['RNGFND1_TYPE', 'RNGFND2_TYPE'], reasonKey: 'warnRangefinder' },
  { featureId: 'FENCE', params: ['FENCE_ENABLE'], reasonKey: 'warnFence' },
  { featureId: 'DroneCAN', params: ['CAN_P1_DRIVER', 'CAN_P2_DRIVER', 'CAN_D1_PROTOCOL', 'CAN_D2_PROTOCOL'], reasonKey: 'warnDronecan' },
  { featureId: 'ADSB', params: ['ADSB_ENABLE', 'ADSB_TYPE'], reasonKey: 'warnAdsb' },
  { featureId: 'OPTICALFLOW', params: ['FLOW_TYPE'], reasonKey: 'warnOpticalFlow' },
  { featureId: 'PROXIMITY', params: ['PRX1_TYPE', 'PRX2_TYPE'], reasonKey: 'warnProximity' },
  { featureId: 'AIRSPEED', params: ['ARSPD_TYPE', 'ARSPD2_TYPE'], reasonKey: 'warnAirspeed' },
  { featureId: 'PrecLand', params: ['PLND_ENABLED'], reasonKey: 'warnPrecLand' },
  { featureId: 'GRIPPER', params: ['GRIP_ENABLE'], reasonKey: 'warnGripper' },
  { featureId: 'PARACHUTE', params: ['CHUTE_ENABLED'], reasonKey: 'warnParachute' },
  { featureId: 'QUADPLANE', params: ['Q_ENABLE'], reasonKey: 'warnQuadplane' },
  { featureId: 'VISUALODOM', params: ['VISO_TYPE'], reasonKey: 'warnVisualOdom' },
  { featureId: 'EFI', params: ['EFI_TYPE'], reasonKey: 'warnEfi' },
  { featureId: 'GENERATOR', params: ['GEN_TYPE'], reasonKey: 'warnGenerator' },
  { featureId: 'RPM', params: ['RPM1_TYPE', 'RPM2_TYPE'], reasonKey: 'warnRpm' },
  { featureId: 'VIDEO_TX', params: ['VTX_ENABLE'], reasonKey: 'warnVideoTx' },
];

/**
 * Inspect loaded vehicle parameters and return warnings for any active vehicle feature
 * that is currently unchecked in the custom build selection.
 */
export function detectDroppedFeatures(
  features: CustomBuildFeature[],
  selected: Set<string>,
  parameters: Map<string, { value: number }>
): DroppedFeatureWarning[] {
  if (features.length === 0 || parameters.size === 0) return [];

  const featureById = new Map(features.map((f) => [f.id, f]));
  const warnings: DroppedFeatureWarning[] = [];

  for (const rule of VEHICLE_FEATURE_RULES) {
    const feature = featureById.get(rule.featureId);
    if (!feature) continue;
    // Only warn if this feature is currently turned OFF
    if (selected.has(rule.featureId)) continue;

    for (const paramName of rule.params) {
      const param = parameters.get(paramName);
      if (!param) continue;
      const active = rule.isActive ? rule.isActive(param.value) : param.value > 0;
      if (active) {
        warnings.push({
          featureId: feature.id,
          featureName: feature.name,
          paramName,
          paramValue: param.value,
          reasonKey: rule.reasonKey,
        });
        break;
      }
    }
  }

  return warnings;
}
