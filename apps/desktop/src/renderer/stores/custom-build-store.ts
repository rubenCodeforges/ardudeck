/**
 * ArduPilot Custom Firmware Builder Store
 * Dedicated Zustand store for custom.ardupilot.org workflow:
 * versions, boards, features, presets, remote build polling, live log streaming,
 * artifact download/extraction, and recent builds persistence.
 */

import { create } from 'zustand';
import { t } from '../../shared/i18n/index.js';
import type { FirmwareVehicleType } from '../../shared/firmware-types';
import type {
  CustomBuildBoard,
  CustomBuildFeature,
  CustomBuildFlashUsage,
  CustomBuildPreset,
  CustomBuildRecord,
  CustomBuildState,
  CustomBuildVehicleId,
  CustomBuildVersion,
} from '../../shared/custom-build-types';
import {
  applyPresetToFeatureSet,
  computeFeatureDiff,
  disableFeatureWithDependents,
  enableFeatureWithDeps,
  loadUserCustomPresets,
  matchCustomBuildBoard,
  parseImportedPresetsJson,
  saveUserCustomPresets,
  toCustomBuildVehicleId,
} from '../components/firmware/custom-build-presets';

const RECENT_BUILDS_STORAGE_KEY = 'ardudeck:custom-build-recent:v1';
const MAX_RECENT_BUILDS = 12;
const POLL_INTERVAL_MS = 2500;

let versionsSeq = 0;
let boardsSeq = 0;
let featuresSeq = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollInFlight = false;
let lastEmittedLogCount = 0;
let logSink: ((level: 'info' | 'warn' | 'error' | 'success', text: string) => void) | null = null;

function loadRecentBuilds(): CustomBuildRecord[] {
  try {
    const raw = localStorage.getItem(RECENT_BUILDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_RECENT_BUILDS);
  } catch {
    return [];
  }
}

function saveRecentBuilds(records: CustomBuildRecord[]): void {
  try {
    localStorage.setItem(RECENT_BUILDS_STORAGE_KEY, JSON.stringify(records.slice(0, MAX_RECENT_BUILDS)));
  } catch {
    // Ignore storage quota errors
  }
}

function stopPollTimer(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollInFlight = false;
}

export interface ReadyCustomArtifact {
  buildId: string;
  filePath: string;
  hexFilePath?: string;
  fileName: string;
  sizeBytes?: number;
  boardId: string;
  vehicleId: string;
  versionName: string;
  flashUsage?: CustomBuildFlashUsage | null;
}

interface CustomBuildStore {
  // Catalog state
  vehicleId: CustomBuildVehicleId;
  versions: CustomBuildVersion[];
  selectedVersionId: string | null;
  isLoadingVersions: boolean;
  versionsError: string | null;

  boards: CustomBuildBoard[];
  selectedBoardId: string | null;
  isLoadingBoards: boolean;
  boardsError: string | null;

  features: CustomBuildFeature[];
  selectedFeatures: Set<string>;
  isLoadingFeatures: boolean;
  featuresError: string | null;

  // Last auto-dependency note (subtle UI feedback)
  lastDependencyNote: { type: 'enabled' | 'disabled'; featureId: string; relatedIds: string[] } | null;

  // Active preset highlight
  activePresetId: string | null;
  userPresets: CustomBuildPreset[];

  // Remote build job state
  buildPhase: 'idle' | 'submitting' | 'queued' | 'building' | 'downloading' | 'ready' | 'failed';
  activeBuildId: string | null;
  activeBuildState: CustomBuildState | null;
  buildPercent: number;
  buildError: string | null;
  buildRateLimited: boolean;
  buildFlashUsage: CustomBuildFlashUsage | null;
  readyArtifact: ReadyCustomArtifact | null;

  // Panel open state (shared so feature tours can open Custom Build on replay)
  customBuilderActive: boolean;
  setCustomBuilderActive: (active: boolean) => void;

  // Recent builds history
  recentBuilds: CustomBuildRecord[];

  // Actions - Log sink hook from FirmwareFlashView
  setLogSink: (sink: ((level: 'info' | 'warn' | 'error' | 'success', text: string) => void) | null) => void;

  // Actions - Catalog
  syncWithVehicleAndBoard: (
    vehicleType: FirmwareVehicleType,
    preferredBoardIds: Array<string | null | undefined>
  ) => Promise<void>;
  selectVersion: (
    versionId: string,
    preferredBoardIds?: Array<string | null | undefined>
  ) => Promise<void>;
  selectBoard: (boardId: string) => Promise<void>;

  // Actions - Features & Presets
  toggleFeature: (featureId: string) => void;
  enableFeaturesBulk: (featureIds: string[]) => void;
  resetFeaturesToDefaults: () => void;
  applyPreset: (preset: CustomBuildPreset) => void;
  saveCurrentAsPreset: (name: string, description: string) => CustomBuildPreset | null;
  deleteUserPreset: (presetId: string) => void;
  importPresetsFromJson: (jsonText: string) => { imported: number; error?: string };

  // Actions - Build & Download
  startBuild: () => Promise<void>;
  cancelBuildMonitoring: () => void;
  loadRecentBuildArtifact: (record: CustomBuildRecord) => Promise<ReadyCustomArtifact | null>;
  removeRecentBuild: (buildId: string) => void;
  clearReadyArtifact: () => void;
}

export const useCustomBuildStore = create<CustomBuildStore>((set, get) => ({
  vehicleId: 'copter',
  versions: [],
  selectedVersionId: null,
  isLoadingVersions: false,
  versionsError: null,

  boards: [],
  selectedBoardId: null,
  isLoadingBoards: false,
  boardsError: null,

  features: [],
  selectedFeatures: new Set<string>(),
  isLoadingFeatures: false,
  featuresError: null,

  lastDependencyNote: null,
  activePresetId: 'builtin:board-defaults',
  userPresets: loadUserCustomPresets(),

  buildPhase: 'idle',
  activeBuildId: null,
  activeBuildState: null,
  buildPercent: 0,
  buildError: null,
  buildRateLimited: false,
  buildFlashUsage: null,
  readyArtifact: null,

  customBuilderActive: false,
  setCustomBuilderActive: (customBuilderActive) => set({ customBuilderActive }),

  recentBuilds: loadRecentBuilds(),

  setLogSink: (sink) => {
    logSink = sink;
  },

  syncWithVehicleAndBoard: async (vehicleType, preferredBoardIds) => {
    const nextVehicleId = toCustomBuildVehicleId(vehicleType);
    const state = get();

    // If same vehicle and versions already loaded, only reconcile board match if needed
    if (state.vehicleId === nextVehicleId && state.versions.length > 0 && state.selectedVersionId) {
      if (state.boards.length > 0) {
        const matched = matchCustomBuildBoard(state.boards, preferredBoardIds);
        if (matched && matched.id !== state.selectedBoardId) {
          await get().selectBoard(matched.id);
        }
      }
      return;
    }

    const seq = ++versionsSeq;
    set({
      vehicleId: nextVehicleId,
      isLoadingVersions: true,
      versionsError: null,
      versions: [],
      selectedVersionId: null,
      boards: [],
      selectedBoardId: null,
      features: [],
      selectedFeatures: new Set(),
      lastDependencyNote: null,
    });

    try {
      const res = await window.electronAPI?.fetchCustomBuildVersions?.(nextVehicleId);
      if (seq !== versionsSeq) return;

      if (!res?.success || !res.versions) {
        set({
          isLoadingVersions: false,
          versionsError: res?.error || t('firmware:customBuild.errLoadVersions'),
        });
        return;
      }

      const versions = res.versions;
      const defaultVersion =
        versions.find((v) => v.type === 'stable' && v.remoteName.toLowerCase() === 'ardupilot') ||
        versions[0] ||
        null;

      set({
        versions,
        isLoadingVersions: false,
        versionsError: null,
      });

      if (defaultVersion) {
        await get().selectVersion(defaultVersion.id, preferredBoardIds);
      }
    } catch (err) {
      if (seq !== versionsSeq) return;
      set({
        isLoadingVersions: false,
        versionsError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectVersion: async (versionId, preferredBoardIds = []) => {
    const { vehicleId, selectedBoardId } = get();
    const seq = ++boardsSeq;

    set({
      selectedVersionId: versionId,
      isLoadingBoards: true,
      boardsError: null,
      boards: [],
      features: [],
      selectedFeatures: new Set(),
      lastDependencyNote: null,
    });

    try {
      const res = await window.electronAPI?.fetchCustomBuildBoards?.(vehicleId, versionId);
      if (seq !== boardsSeq) return;

      if (!res?.success || !res.boards) {
        set({
          isLoadingBoards: false,
          boardsError: res?.error || t('firmware:customBuild.errLoadBoards'),
        });
        return;
      }

      const boards = res.boards;
      const matched =
        matchCustomBuildBoard(boards, [...preferredBoardIds, selectedBoardId]) ||
        boards.find((b) => b.id.toLowerCase() === 'pixhawk6x') ||
        boards.find((b) => b.id.toLowerCase() === 'cubeorange') ||
        boards[0] ||
        null;

      set({
        boards,
        isLoadingBoards: false,
        boardsError: null,
      });

      if (matched) {
        await get().selectBoard(matched.id);
      } else {
        set({ selectedBoardId: null });
      }
    } catch (err) {
      if (seq !== boardsSeq) return;
      set({
        isLoadingBoards: false,
        boardsError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectBoard: async (boardId) => {
    const { vehicleId, selectedVersionId } = get();
    if (!selectedVersionId) return;

    const seq = ++featuresSeq;
    set({
      selectedBoardId: boardId,
      isLoadingFeatures: true,
      featuresError: null,
      features: [],
      selectedFeatures: new Set(),
      lastDependencyNote: null,
      activePresetId: 'builtin:board-defaults',
    });

    try {
      const res = await window.electronAPI?.fetchCustomBuildFeatures?.(vehicleId, selectedVersionId, boardId);
      if (seq !== featuresSeq) return;

      if (!res?.success || !res.features) {
        set({
          isLoadingFeatures: false,
          featuresError: res?.error || t('firmware:customBuild.errLoadFeatures'),
        });
        return;
      }

      const defaults = new Set(res.features.filter((f) => f.defaultEnabled).map((f) => f.id));
      set({
        features: res.features,
        selectedFeatures: defaults,
        isLoadingFeatures: false,
        featuresError: null,
      });
    } catch (err) {
      if (seq !== featuresSeq) return;
      set({
        isLoadingFeatures: false,
        featuresError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  toggleFeature: (featureId) => {
    const { selectedFeatures, features } = get();
    if (selectedFeatures.has(featureId)) {
      const { next, autoDisabled } = disableFeatureWithDependents(featureId, selectedFeatures, features);
      set({
        selectedFeatures: next,
        activePresetId: null,
        lastDependencyNote:
          autoDisabled.length > 0 ? { type: 'disabled', featureId, relatedIds: autoDisabled } : null,
      });
    } else {
      const { next, autoEnabled } = enableFeatureWithDeps(featureId, selectedFeatures, features);
      set({
        selectedFeatures: next,
        activePresetId: null,
        lastDependencyNote:
          autoEnabled.length > 0 ? { type: 'enabled', featureId, relatedIds: autoEnabled } : null,
      });
    }
  },

  enableFeaturesBulk: (featureIds) => {
    const { selectedFeatures, features } = get();
    let next = new Set(selectedFeatures);
    for (const id of featureIds) {
      next = enableFeatureWithDeps(id, next, features).next;
    }
    set({ selectedFeatures: next, activePresetId: null, lastDependencyNote: null });
  },

  resetFeaturesToDefaults: () => {
    const { features } = get();
    const defaults = new Set(features.filter((f) => f.defaultEnabled).map((f) => f.id));
    set({
      selectedFeatures: defaults,
      activePresetId: 'builtin:board-defaults',
      lastDependencyNote: null,
    });
  },

  applyPreset: (preset) => {
    const { selectedFeatures, features } = get();
    const next = applyPresetToFeatureSet(preset, selectedFeatures, features);
    set({
      selectedFeatures: next,
      activePresetId: preset.id,
      lastDependencyNote: null,
    });
  },

  saveCurrentAsPreset: (name, description) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const { selectedFeatures, features, vehicleId, userPresets } = get();
    const { added, removed } = computeFeatureDiff(selectedFeatures, features);
    const preset: CustomBuildPreset = {
      id: `user:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed.slice(0, 60),
      description: description.trim().slice(0, 160),
      builtIn: false,
      vehicleIds: [vehicleId],
      fromDefaults: true,
      enable: added,
      disable: removed,
      createdAt: Date.now(),
    };
    const nextPresets = [preset, ...userPresets];
    saveUserCustomPresets(nextPresets);
    set({ userPresets: nextPresets, activePresetId: preset.id });
    return preset;
  },

  deleteUserPreset: (presetId) => {
    const { userPresets, activePresetId } = get();
    const nextPresets = userPresets.filter((p) => p.id !== presetId);
    saveUserCustomPresets(nextPresets);
    set({
      userPresets: nextPresets,
      activePresetId: activePresetId === presetId ? null : activePresetId,
    });
  },

  importPresetsFromJson: (jsonText) => {
    const { presets, error } = parseImportedPresetsJson(jsonText);
    if (error || presets.length === 0) {
      return { imported: 0, error: error || t('firmware:customBuild.errNoValidPresets') };
    }
    const nextPresets = [...presets, ...get().userPresets];
    saveUserCustomPresets(nextPresets);
    set({ userPresets: nextPresets });
    return { imported: presets.length };
  },

  startBuild: async () => {
    const { vehicleId, selectedVersionId, selectedBoardId, selectedFeatures, versions } = get();
    if (!selectedVersionId || !selectedBoardId) return;

    stopPollTimer();
    lastEmittedLogCount = 0;

    const versionObj = versions.find((v) => v.id === selectedVersionId);
    const versionName = versionObj?.name || selectedVersionId;
    const featureList = Array.from(selectedFeatures);

    set({
      buildPhase: 'submitting',
      activeBuildId: null,
      activeBuildState: null,
      buildPercent: 2,
      buildError: null,
      buildRateLimited: false,
      buildFlashUsage: null,
      readyArtifact: null,
    });

    logSink?.(
      'info',
      `Submitting custom build to custom.ardupilot.org (${vehicleId} ${versionName} for ${selectedBoardId}, ${featureList.length} features)...`
    );

    const submitRes = await window.electronAPI?.submitCustomBuild?.({
      vehicleId,
      boardId: selectedBoardId,
      versionId: selectedVersionId,
      selectedFeatures: featureList,
    });

    if (!submitRes?.success || !submitRes.buildId) {
      const errMsg = submitRes?.error || t('firmware:customBuild.errSubmitFailed');
      set({
        buildPhase: 'failed',
        buildError: errMsg,
        buildRateLimited: Boolean(submitRes?.rateLimited),
      });
      logSink?.('error', `Custom build failed: ${errMsg}`);
      return;
    }

    const buildId = submitRes.buildId;
    const record: CustomBuildRecord = {
      buildId,
      vehicleId,
      boardId: selectedBoardId,
      versionId: selectedVersionId,
      versionName,
      selectedFeatures: featureList,
      enabledCount: featureList.length,
      state: 'PENDING',
      createdAt: Date.now(),
    };

    const nextRecent = [record, ...get().recentBuilds.filter((r) => r.buildId !== buildId)].slice(
      0,
      MAX_RECENT_BUILDS
    );
    saveRecentBuilds(nextRecent);

    set({
      buildPhase: 'queued',
      activeBuildId: buildId,
      activeBuildState: 'PENDING',
      buildPercent: 5,
      recentBuilds: nextRecent,
    });

    logSink?.('info', `Build #${buildId} queued on custom.ardupilot.org`);

    const updateRecentRecord = (patch: Partial<CustomBuildRecord>) => {
      const updated = get().recentBuilds.map((r) => (r.buildId === buildId ? { ...r, ...patch } : r));
      saveRecentBuilds(updated);
      set({ recentBuilds: updated });
    };

    const pollOnce = async () => {
      if (pollInFlight) return;
      if (get().activeBuildId !== buildId) {
        stopPollTimer();
        return;
      }

      pollInFlight = true;
      try {
        const [statusRes, logsRes] = await Promise.all([
          window.electronAPI?.getCustomBuildStatus?.(buildId),
          window.electronAPI?.getCustomBuildLogs?.(buildId),
        ]);

        // Stream new compiler log lines into the Flash Log
        if (logsRes?.success && logsRes.logs) {
          const lines = logsRes.logs
            .split(/\r?\n/)
            .map((l) => l.trimEnd())
            .filter((l) => l.length > 0);
          if (lines.length > lastEmittedLogCount) {
            const newLines = lines.slice(lastEmittedLogCount);
            // Avoid flooding UI if initial dump is huge: keep the last 25 lines of the new batch
            const emitLines = newLines.length > 25 ? newLines.slice(-25) : newLines;
            for (const line of emitLines) {
              const lower = line.toLowerCase();
              const level =
                lower.includes('error:') || lower.includes('failed') || lower.includes('overflowed')
                  ? 'error'
                  : lower.includes('warning:')
                    ? 'warn'
                    : 'info';
              logSink?.(level, `[build] ${line}`);
            }
            lastEmittedLogCount = lines.length;
          }
          if (logsRes.flashUsage) {
            set({ buildFlashUsage: logsRes.flashUsage });
          }
        }

        if (!statusRes?.success || !statusRes.status) return;
        const st = statusRes.status;

        if (st.state === 'PENDING') {
          set({ buildPhase: 'queued', activeBuildState: 'PENDING', buildPercent: Math.max(5, st.percent) });
          return;
        }

        if (st.state === 'RUNNING') {
          set({
            buildPhase: 'building',
            activeBuildState: 'RUNNING',
            buildPercent: Math.max(10, Math.min(94, st.percent)),
          });
          updateRecentRecord({ state: 'RUNNING' });
          return;
        }

        if (st.state === 'SUCCESS') {
          // Wait until the server finishes packaging the .tar.gz archive before downloading
          if (!st.artifactAvailable) {
            set({
              buildPhase: 'downloading',
              activeBuildState: 'SUCCESS',
              buildPercent: 95,
            });
            return;
          }

          stopPollTimer();
          set({
            buildPhase: 'downloading',
            activeBuildState: 'SUCCESS',
            buildPercent: 96,
          });
          logSink?.('success', `Build #${buildId} compiled on custom.ardupilot.org. Downloading firmware archive...`);

          const dl = await window.electronAPI?.downloadCustomBuildArtifact?.(buildId, selectedBoardId, vehicleId);
          if (!dl?.success || !dl.filePath) {
            const errMsg = dl?.error || t('firmware:customBuild.errDownloadFailed');
            set({ buildPhase: 'failed', buildError: errMsg });
            updateRecentRecord({ state: 'ERROR' });
            logSink?.('error', errMsg);
            return;
          }

          const flashUsage = dl.flashUsage || get().buildFlashUsage || null;
          const artifact: ReadyCustomArtifact = {
            buildId,
            filePath: dl.filePath,
            hexFilePath: dl.hexFilePath,
            fileName: dl.fileName || `${vehicleId}_${selectedBoardId}_${buildId}.apj`,
            sizeBytes: dl.sizeBytes,
            boardId: selectedBoardId,
            vehicleId,
            versionName,
            flashUsage,
          };

          updateRecentRecord({
            state: 'SUCCESS',
            localApjPath: dl.filePath,
            localHexPath: dl.hexFilePath,
            fileName: artifact.fileName,
            flashUsage,
          });

          set({
            buildPhase: 'ready',
            buildPercent: 100,
            buildFlashUsage: flashUsage,
            readyArtifact: artifact,
          });

          logSink?.(
            'success',
            `Custom firmware ready to flash: ${artifact.fileName}${
              flashUsage
                ? ` (${Math.round(flashUsage.usedBytes / 1024)} KB used, ${Math.round(flashUsage.freeBytes / 1024)} KB free)`
                : ''
            }`
          );
          return;
        }

        // Failure / error / timed_out
        stopPollTimer();
        const failMsg = `Remote build #${buildId} ended with state: ${st.state}. Check Flash Log for compiler details.`;
        updateRecentRecord({ state: st.state });
        set({
          buildPhase: 'failed',
          activeBuildState: st.state,
          buildError: failMsg,
        });
        logSink?.('error', failMsg);
      } finally {
        pollInFlight = false;
      }
    };

    // Kick off polling loop
    void pollOnce();
    pollTimer = setInterval(() => {
      void pollOnce();
    }, POLL_INTERVAL_MS);
  },

  cancelBuildMonitoring: () => {
    stopPollTimer();
    const { activeBuildId } = get();
    if (activeBuildId) {
      logSink?.('warn', `Stopped monitoring build #${activeBuildId} (remote server build may continue).`);
    }
    set({
      buildPhase: 'idle',
      activeBuildId: null,
      activeBuildState: null,
      buildPercent: 0,
    });
  },

  loadRecentBuildArtifact: async (record) => {
    set({
      buildPhase: 'downloading',
      buildError: null,
      buildPercent: 50,
    });
    logSink?.('info', `Loading custom build #${record.buildId} (${record.boardId} ${record.versionName})...`);

    const dl = await window.electronAPI?.downloadCustomBuildArtifact?.(
      record.buildId,
      record.boardId,
      record.vehicleId
    );

    if (!dl?.success || !dl.filePath) {
      const errMsg = dl?.error || t('firmware:customBuild.errDownloadArchivedFailed');
      set({ buildPhase: 'failed', buildError: errMsg });
      logSink?.('error', errMsg);
      return null;
    }

    const flashUsage = dl.flashUsage || record.flashUsage || null;
    const artifact: ReadyCustomArtifact = {
      buildId: record.buildId,
      filePath: dl.filePath,
      hexFilePath: dl.hexFilePath,
      fileName: dl.fileName || record.fileName || `${record.vehicleId}_${record.boardId}_${record.buildId}.apj`,
      sizeBytes: dl.sizeBytes,
      boardId: record.boardId,
      vehicleId: record.vehicleId,
      versionName: record.versionName,
      flashUsage,
    };

    const updated = get().recentBuilds.map((r) =>
      r.buildId === record.buildId
        ? {
            ...r,
            state: 'SUCCESS' as CustomBuildState,
            localApjPath: dl.filePath,
            localHexPath: dl.hexFilePath,
            fileName: artifact.fileName,
            flashUsage,
          }
        : r
    );
    saveRecentBuilds(updated);

    set({
      buildPhase: 'ready',
      buildPercent: 100,
      buildFlashUsage: flashUsage,
      readyArtifact: artifact,
      recentBuilds: updated,
    });
    logSink?.('success', `Loaded custom build #${record.buildId}: ${artifact.fileName}`);
    return artifact;
  },

  removeRecentBuild: (buildId) => {
    const updated = get().recentBuilds.filter((r) => r.buildId !== buildId);
    saveRecentBuilds(updated);
    set({ recentBuilds: updated });
  },

  clearReadyArtifact: () => {
    set({ readyArtifact: null, buildPhase: 'idle', buildPercent: 0, buildError: null });
  },
}));
