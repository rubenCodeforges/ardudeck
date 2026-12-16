/**
 * ArduPilot Custom Firmware Builder (custom.ardupilot.org) Types
 * Shared between Electron main process, preload, and renderer.
 */

export const CUSTOM_BUILD_BASE_URL = 'https://custom.ardupilot.org';

/**
 * Vehicle identifiers supported by custom.ardupilot.org /api/v1/vehicles
 */
export type CustomBuildVehicleId =
  | 'copter'
  | 'heli'
  | 'plane'
  | 'rover'
  | 'sub'
  | 'tracker'
  | 'blimp'
  | 'ap-periph';

export type CustomBuildVersionType = 'stable' | 'beta' | 'latest' | 'tag' | 'custom';

export interface CustomBuildVersion {
  id: string;
  name: string;
  type: CustomBuildVersionType;
  remoteName: string;
  remoteUrl: string;
  commitRef: string;
  vehicleId: string;
}

export interface CustomBuildBoard {
  id: string;
  name: string;
  vehicleId: string;
  versionId: string;
}

export interface CustomBuildFeature {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categoryDescription: string | null;
  description: string | null;
  defaultEnabled: boolean;
  defaultSource: 'firmware-server' | 'build-options-py' | string;
  dependencies: string[];
}

export type CustomBuildState =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILURE'
  | 'ERROR'
  | 'TIMED_OUT';

export interface CustomBuildFlashUsage {
  usedBytes: number;
  freeBytes: number;
  totalBytes: number;
  usedPercent: number;
}

export interface CustomBuildSubmitRequest {
  vehicleId: string;
  boardId: string;
  versionId: string;
  selectedFeatures: string[];
}

export interface CustomBuildSubmitResult {
  success: boolean;
  buildId?: string;
  statusUrl?: string;
  webUrl?: string;
  error?: string;
  rateLimited?: boolean;
}

export interface CustomBuildStatus {
  buildId: string;
  state: CustomBuildState;
  percent: number;
  artifactAvailable: boolean;
  vehicleId: string;
  vehicleName: string;
  boardId: string;
  boardName: string;
  versionId: string;
  versionName: string;
  timeCreated: number;
  selectedFeatures: string[];
}

export interface CustomBuildLogsResult {
  success: boolean;
  logs?: string;
  flashUsage?: CustomBuildFlashUsage | null;
  notReady?: boolean;
  error?: string;
}

export interface CustomBuildArtifactResult {
  success: boolean;
  buildId?: string;
  filePath?: string;
  hexFilePath?: string;
  fileName?: string;
  sizeBytes?: number;
  flashUsage?: CustomBuildFlashUsage | null;
  error?: string;
}

/**
 * Built-in or user-saved feature preset
 */
export interface CustomBuildPreset {
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  /** Optional vehicle filter; omitted means applies to all vehicles */
  vehicleIds?: CustomBuildVehicleId[];
  /** Feature IDs to force ON (dependencies are enabled automatically) */
  enable: string[];
  /** Feature IDs to force OFF (dependents are disabled automatically) */
  disable: string[];
  /** If true, resets everything to board defaults first before applying enable/disable */
  fromDefaults?: boolean;
  createdAt?: number;
}

/**
 * Persisted record of a user's recent custom firmware build
 */
export interface CustomBuildRecord {
  buildId: string;
  vehicleId: string;
  boardId: string;
  versionId: string;
  versionName: string;
  selectedFeatures: string[];
  enabledCount: number;
  state: CustomBuildState;
  createdAt: number;
  localApjPath?: string;
  localHexPath?: string;
  fileName?: string;
  flashUsage?: CustomBuildFlashUsage | null;
}

/**
 * Warning raised when a feature actively used by the connected vehicle would be disabled
 */
export interface DroppedFeatureWarning {
  featureId: string;
  featureName: string;
  paramName: string;
  paramValue: number;
  reasonKey: string;
}
