/**
 * ParameterTable
 *
 * Full parameter table for expert users.
 * Provides search, filter, edit, and file operations.
 */

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { History, AlertTriangle, RotateCw, RotateCcw, Undo2, Loader2, Star, CheckCircle, XCircle, Info, ExternalLink, Cpu, Pencil, Check } from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';
import { useParameterStore, type SortColumn } from '../../stores/parameter-store';
import { useFleetRepoStore } from '../../stores/fleet-repo-store';
import { VaultAutoSyncToggle } from '../vault/VaultAutoSyncToggle';
import { emitParamsFlashed } from '../../modules/module-host-renderer';
import { isCargoEnabled, VAULT_CARGO_SLUG } from '../../modules/capabilities';
import { useSettingsStore } from '../../stores/settings-store';
import { PARAMETER_GROUPS, parameterGroupName, parameterGroupDescription } from '../../../shared/parameter-groups';
import { useConnectionStore } from '../../stores/connection-store';
import { getParameterDocsUrl, getPx4ParameterDocsUrl, mavTypeToVehicleType } from '../../../shared/parameter-metadata';
import { formatParamValue } from '../../../shared/parameter-types';
import { classifySitlUnsafeParam } from '../../../shared/sitl-unsafe-params';
import BitmaskEditor from './BitmaskEditor';
import ParamHistoryModal from './ParamHistoryModal';
import { Tooltip } from '../ui/Tooltip';
import { ui } from '../ui/ui-hooks';
import { NON_DEFAULT_COLORS, getNonDefaultColor } from '../parameters/non-default-palette';
import { DefaultValueCell } from '../parameters/DefaultValueCell';
import { describeParamValue } from '../../../shared/param-value-label';
import { wiringStepFor } from '../../lib/wiring-checks';
import { detectSetupVehicle } from '../../../shared/vehicle-setup/plans';
import { useOwnsCompareModal } from '../parameters/compare-modal-host';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { ResetChangedDialog } from './ResetChangedDialog';
import { ResetParamsDialog } from './ResetParamsDialog';

// Toast notification state
type ToastType = 'success' | 'error' | 'info';
interface Toast {
  message: string;
  type: ToastType;
}

// Column widths kept in one place so header and rows stay aligned. Options and description share the free space
// and description keeps a floor: with a fixed-width Options column and a 0px floor, the Default column (Beta 1.3)
// squeezed the description to nothing on a 1366px-class window (#173).
const PARAM_GRID_COLUMNS = 'minmax(200px, 240px) minmax(130px, 180px) 88px minmax(160px, 1fr) minmax(240px, 2fr) 140px';

// Group tab colors keyed by PARAMETER_GROUPS[].color. Literal class strings so
// Tailwind's content scan keeps them; runtime-built `bg-${c}-500/20` strings get purged.
const GROUP_TAB_COLORS: Record<string, { active: string; icon: string; badge: string }> = {
  blue: { active: 'bg-blue-500/20 text-blue-400 border-blue-500/30', icon: 'text-blue-400', badge: 'bg-blue-500/30 text-blue-300' },
  green: { active: 'bg-green-500/20 text-green-400 border-green-500/30', icon: 'text-green-400', badge: 'bg-green-500/30 text-green-300' },
  orange: { active: 'bg-orange-500/20 text-orange-400 border-orange-500/30', icon: 'text-orange-400', badge: 'bg-orange-500/30 text-orange-300' },
  red: { active: 'bg-red-500/20 text-red-400 border-red-500/30', icon: 'text-red-400', badge: 'bg-red-500/30 text-red-300' },
  purple: { active: 'bg-purple-500/20 text-purple-400 border-purple-500/30', icon: 'text-purple-400', badge: 'bg-purple-500/30 text-purple-300' },
  cyan: { active: 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30', icon: 'text-cyan-400', badge: 'bg-cyan-500/30 text-cyan-300' },
  emerald: { active: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30', icon: 'text-emerald-400', badge: 'bg-emerald-500/30 text-emerald-300' },
  indigo: { active: 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30', icon: 'text-indigo-400', badge: 'bg-indigo-500/30 text-indigo-300' },
  teal: { active: 'bg-teal-500/20 text-teal-400 border-teal-500/30', icon: 'text-teal-400', badge: 'bg-teal-500/30 text-teal-300' },
  yellow: { active: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30', icon: 'text-yellow-400', badge: 'bg-yellow-500/30 text-yellow-300' },
  sky: { active: 'bg-sky-500/20 text-sky-400 border-sky-500/30', icon: 'text-sky-400', badge: 'bg-sky-500/30 text-sky-300' },
  amber: { active: 'bg-amber-500/20 text-amber-400 border-amber-500/30', icon: 'text-amber-400', badge: 'bg-amber-500/30 text-amber-300' },
};
const DEFAULT_TAB_COLOR = GROUP_TAB_COLORS.blue!;

// Sort indicator component
function SortIndicator({ column, currentColumn, direction }: {
  column: SortColumn;
  currentColumn: SortColumn;
  direction: 'asc' | 'desc';
}) {
  const isActive = column === currentColumn;
  return (
    <span className={`ml-1 inline-block transition-transform ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-50'}`}>
      {direction === 'asc' || !isActive ? (
        <svg className="w-3 h-3 inline" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
        </svg>
      ) : (
        <svg className="w-3 h-3 inline" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      )}
    </span>
  );
}

const ParameterTable: React.FC = () => {
  const { t } = useTranslation();
  useOwnsCompareModal();
  const connectionState = useConnectionStore((s) => s.connectionState);
  const {
    parameters,
    isLoading,
    progress,
    error,
    lastRefresh,
    searchQuery,
    selectedGroup,
    showOnlyModified,
    sortColumn,
    sortDirection,
    filteredParameters,
    fetchParameters,
    setParameter,
    setSearchQuery,
    setSelectedGroup,
    toggleShowOnlyModified,
    toggleSort,
    revertParameter,
    modifiedCount,
    modifiedParameters,
    markAllAsSaved,
    commitStagedParams,
    groupCounts,
    getDescription,
    hasOfficialDescription,
    validateParameter,
    getParameterMetadata,
    isRebootRequired,
    isFavourite,
    toggleFavourite,
    showOnlyFavourites,
    toggleShowOnlyFavourites,
    favouriteCount,
    showOnlyNonDefault,
    toggleShowOnlyNonDefault,
    nonDefaultCount: nonDefaultCountFn,
    hasDefaults: hasDefaultsFn,
    // File compare
    showCompareModal,
    fileParamDiffs,
    fileSkippedCount,
    fileTotalCount,
    fileVehicleType,
    isApplyingFileParams,
    applyProgress,
    loadFileForCompare,
    closeCompareModal,
    toggleDiffSelection,
    selectAllDiffs,
    deselectAllDiffs,
    applySelectedFileParams,
    // Post-apply / reboot cycle
    fileApplyResult,
    clearFileApplyResult,
    setPendingRetryParams,
    retryPendingParams,
    clearPendingRetryParams,
  } = useParameterStore();

  const nonDefaultColorKey = useSettingsStore((s) => s.nonDefaultHighlightColor);
  const setNonDefaultHighlightColor = useSettingsStore((s) => s.setNonDefaultHighlightColor);
  const nonDefaultColor = getNonDefaultColor(nonDefaultColorKey);

  const [editingParam, setEditingParam] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editWarning, setEditWarning] = useState<string | null>(null);

  const [bitmaskParam, setBitmaskParam] = useState<string | null>(null);

  const [isWritingFlash, setIsWritingFlash] = useState(false);
  const [isSavingFile, setIsSavingFile] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [showWriteConfirm, setShowWriteConfirm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [rebootRequiredParams, setRebootRequiredParams] = useState<string[]>([]);
  const [rebooting, setRebooting] = useState(false);
  const pendingParamRefresh = useRef(false);
  const [saveDropdownOpen, setSaveDropdownOpen] = useState(false);
  const saveDropdownRef = useRef<HTMLDivElement>(null);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement>(null);
  const [resetMenuOpen, setResetMenuOpen] = useState(false);
  const resetMenuRef = useRef<HTMLDivElement>(null);
  const [showResetChanged, setShowResetChanged] = useState(false);
  const [showFactoryReset, setShowFactoryReset] = useState(false);
  const armed = useTelemetryStore((s) => s.flight.armed);

  // Reboot cycle state
  const rebootCycleRef = useRef<{
    active: boolean;
    phase: 'idle' | 'flashing' | 'rebooting' | 'waiting-params' | 'retrying' | 'done';
    count: number;
    totalApplied: number;
    totalFailed: number;
  }>({ active: false, phase: 'idle', count: 0, totalApplied: 0, totalFailed: 0 });
  const [cycleStatus, setCycleStatus] = useState<string | null>(null);
  const [cycleResult, setCycleResult] = useState<{
    totalApplied: number;
    totalReboots: number;
    stillPending: Array<{ id: string; value: number }>;
  } | null>(null);

  // SITL-safe mode for the compare modal: hides hardware-identity / hardware-
  // bus params that would crash a simulated FC on reboot. Defaults ON when
  // the active connection targets SITL.
  const [sitlSafeMode, setSitlSafeMode] = useState(!!connectionState.isSitl);
  useEffect(() => { setSitlSafeMode(!!connectionState.isSitl); }, [connectionState.isSitl]);

  const setupVehicle = useMemo(
    () => detectSetupVehicle(connectionState.mavType, (n) => parameters.get(n)?.value),
    [connectionState.mavType, parameters],
  );
  const sitlUnsafeMap = useMemo(() => {
    const m = new Map<string, string>();
    if (!connectionState.isSitl) return m;
    for (const d of fileParamDiffs) {
      const verdict = classifySitlUnsafeParam(d.paramId, d.fileValue);
      if (verdict) m.set(d.paramId, verdict.reason);
    }
    return m;
  }, [fileParamDiffs, connectionState.isSitl]);

  // When SITL-safe mode is on, force any selected unsafe diffs back to
  // deselected. Runs whenever the diff set, the unsafe map, or the safeMode
  // flips. Without this the user could click "Select all" and accidentally
  // queue hardware-identity params for apply, crashing SITL on reboot.
  useEffect(() => {
    if (!sitlSafeMode) return;
    for (const d of fileParamDiffs) {
      if (d.selected && sitlUnsafeMap.has(d.paramId)) {
        toggleDiffSelection(d.paramId);
      }
    }
  }, [sitlSafeMode, fileParamDiffs, sitlUnsafeMap, toggleDiffSelection]);

  // Close save dropdown on outside click
  useEffect(() => {
    if (!saveDropdownOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (saveDropdownRef.current && !saveDropdownRef.current.contains(e.target as Node)) {
        setSaveDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [saveDropdownOpen]);

  useEffect(() => {
    if (!resetMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (resetMenuRef.current && !resetMenuRef.current.contains(e.target as Node)) setResetMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [resetMenuOpen]);

  // Close color picker on outside click
  useEffect(() => {
    if (!colorPickerOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (colorPickerRef.current && !colorPickerRef.current.contains(e.target as Node)) {
        setColorPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [colorPickerOpen]);

  // Auto-hide toast: errors linger longer so they can be read
  const showToast = useCallback((message: string, type: ToastType) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), type === 'error' ? 8000 : 3000);
  }, []);

  const handleRefresh = useCallback(() => {
    fetchParameters();
  }, [fetchParameters]);

  const handleWriteToFlashClick = useCallback(() => {
    setShowWriteConfirm(true);
  }, []);

  const handleWriteToFlashConfirm = useCallback(async () => {
    setShowWriteConfirm(false);
    setIsWritingFlash(true);
    try {
      // Auto-checkpoint before writing to flash
      const modified = modifiedParameters();
      if (modified.length > 0) {
        const boardUid = connectionState.boardUid || `mavlink-${connectionState.systemId ?? 0}`;
        const boardName = connectionState.vehicleType || 'Unknown';
        const vehicleType = connectionState.vehicleType || connectionState.fcVariant;
        await window.electronAPI?.saveParamCheckpoint(boardUid, boardName,
          modified.map(p => ({ paramId: p.id, oldValue: p.originalValue ?? p.value, newValue: p.value })),
          vehicleType
        );
      }

      // PX4 persists each PARAM_SET on receipt; ArduPilot needs a flash flush.
      const staged = await commitStagedParams();
      const result = staged.failed.length > 0
        ? { success: false as const, error: t('mavlink-config:parameterTable.failedToWriteParams', { params: staged.failed.join(', ') }) }
        : connectionState.firmware === 'px4'
          ? { success: true as const }
          : await window.electronAPI?.writeParamsToFlash();
      if (result?.success) {
        // Vault backup: full param snapshot after a successful flash write.
        // Auto-sync (if enabled) pushes it to the remote from the main side.
        if (isCargoEnabled(VAULT_CARGO_SLUG) && useFleetRepoStore.getState().status?.autoSync) {
          void useFleetRepoStore.getState().snapshotParams('after flash write');
        }
        emitParamsFlashed({ paramCount: modified.length });
        // Check if any written params require a reboot
        const rebootParams = modified.filter(p => isRebootRequired(p.id)).map(p => p.id);
        if (rebootParams.length > 0) {
          setRebootRequiredParams(rebootParams);
        }

        markAllAsSaved();
        if (result && 'unconfirmed' in result && result.unconfirmed) showToast(t('mavlink-config:parameterTable.savedUnconfirmed'), 'info');
        else showToast(t('mavlink-config:parameterTable.savedToFlash'), 'success');
      } else {
        showToast(result?.error ?? t('mavlink-config:parameterTable.failedToWriteFlash'), 'error');
      }
    } catch {
      showToast(t('mavlink-config:parameterTable.failedToWriteFlash'), 'error');
    } finally {
      setIsWritingFlash(false);
    }
  }, [markAllAsSaved, showToast, modifiedParameters, connectionState, isRebootRequired, commitStagedParams, t]);

  const handleReboot = useCallback(async () => {
    setRebooting(true);
    try {
      const success = await window.electronAPI?.mavlinkReboot();
      if (success) {
        // ALWAYS arm the completion watch: without it nothing ever clears
        // `rebooting` when no banner param was pending.
        pendingParamRefresh.current = true;
        if (rebootRequiredParams.length === 0) {
          showToast(t('common:rebootingFlightController'), 'info');
        }
      } else {
        setRebooting(false);
        showToast(t('mavlink-config:parameterTable.rebootSendFailed'), 'error');
      }
    } catch {
      setRebooting(false);
      showToast(t('mavlink-config:parameterTable.rebootFailed'), 'error');
    }
  }, [showToast, rebootRequiredParams, t]);

  const handleFactoryReset = useCallback(async (): Promise<boolean> => {
    const result = await window.electronAPI?.mavlinkResetParams();
    if (!result?.success) {
      showToast(result?.error ?? t('mavlink-config:resetParams.failed'), 'error');
      return false;
    }
    showToast(t('mavlink-config:resetParams.erased'), 'success');
    setShowFactoryReset(false);
    await handleReboot();
    return true;
  }, [showToast, handleReboot, t]);

  const handleResetChangedDone = useCallback((count: number) => {
    setShowResetChanged(false);
    if (count === 0) return;
    if (!useParameterStore.getState().showOnlyModified) toggleShowOnlyModified();
    showToast(t('mavlink-config:resetChanged.staged', { count }), 'info');
  }, [showToast, toggleShowOnlyModified, t]);

  // Watch for reconnection completion after a reboot we initiated
  useEffect(() => {
    if (!pendingParamRefresh.current) return;
    if (connectionState.isConnected && !connectionState.isReconnecting) {
      pendingParamRefresh.current = false;
      setRebooting(false);
      setRebootRequiredParams([]);
      showToast(t('mavlink-config:parameterTable.rebootComplete'), 'success');
    } else if (!connectionState.isConnected && !connectionState.isReconnecting) {
      // Auto-reconnect gave up (timed out or was cancelled): stop the spinner
      // so the operator can act; the banner reverts to its Reboot Now state.
      pendingParamRefresh.current = false;
      setRebooting(false);
      showToast(t('mavlink-config:parameterTable.reconnectFailed'), 'error');
    }
  }, [connectionState.isConnected, connectionState.isReconnecting, showToast, t]);

  // Reboot cycle: watch for reconnection after cycle-initiated reboot
  useEffect(() => {
    const cycle = rebootCycleRef.current;
    if (!cycle.active || cycle.phase !== 'rebooting') return;
    if (connectionState.isConnected && !connectionState.isReconnecting) {
      cycle.phase = 'waiting-params';
      setCycleStatus(t('mavlink-config:parameterTable.cycleRefreshing'));
      fetchParameters();
    }
  }, [connectionState.isConnected, connectionState.isReconnecting, fetchParameters]);

  // Reboot cycle: watch for param refresh completion, then retry pending params
  useEffect(() => {
    const cycle = rebootCycleRef.current;
    if (!cycle.active || cycle.phase !== 'waiting-params') return;
    if (lastRefresh === 0) return;

    const runRetry = async () => {
      cycle.phase = 'retrying';
      const pending = useParameterStore.getState().pendingRetryParams;
      setCycleStatus(t('mavlink-config:parameterTable.cycleApplyingPending', { count: pending.length }));

      const result = await retryPendingParams();
      cycle.totalApplied += result.applied;
      cycle.totalFailed += result.failed;

      // If params were applied, flash write again (PX4 already persisted them)
      if (result.applied > 0) {
        if (connectionState.firmware !== 'px4') {
          setCycleStatus(t('mavlink-config:parameterTable.cycleWritingNew'));
          await window.electronAPI?.writeParamsToFlash();
        }
        markAllAsSaved();
      }

      // If newly applied params need reboot AND we haven't hit max cycles
      if (result.rebootRequired.length > 0 && cycle.count < 3) {
        cycle.count++;
        setPendingRetryParams(result.stillPending);
        cycle.phase = 'rebooting';
        setCycleStatus(t('mavlink-config:parameterTable.cycleRebooting', { count: cycle.count }));
        await window.electronAPI?.mavlinkReboot();
        return;
      }

      // Cycle done
      cycle.active = false;
      cycle.phase = 'done';
      setCycleStatus(null);
      setCycleResult({
        totalApplied: cycle.totalApplied,
        totalReboots: cycle.count,
        stillPending: result.stillPending,
      });
      clearPendingRetryParams();
    };

    runRetry();
  }, [lastRefresh]); // Intentionally only depends on lastRefresh to detect param refresh completion

  // Start the auto reboot cycle
  const startRebootCycle = useCallback(async () => {
    if (!fileApplyResult) return;

    const cycle = rebootCycleRef.current;
    cycle.active = true;
    cycle.phase = 'flashing';
    cycle.count = 1;
    cycle.totalApplied = fileApplyResult.applied;
    cycle.totalFailed = fileApplyResult.failed;

    // Store skipped params for retry after reboot
    setPendingRetryParams(fileApplyResult.skippedParams);
    clearFileApplyResult();

    // Close compare modal
    closeCompareModal();

    // Flash write (PX4 already persisted the batch-applied params)
    if (connectionState.firmware !== 'px4') {
      setCycleStatus(t('mavlink-config:parameterTable.cycleWriting'));
      try {
        const flashResult = await window.electronAPI?.writeParamsToFlash();
        if (!flashResult?.success) {
          cycle.active = false;
          cycle.phase = 'idle';
          setCycleStatus(null);
          showToast(flashResult?.error ?? t('mavlink-config:parameterTable.failedToWriteFlash'), 'error');
          return;
        }
      } catch {
        cycle.active = false;
        cycle.phase = 'idle';
        setCycleStatus(null);
        showToast(t('mavlink-config:parameterTable.failedToWriteFlash'), 'error');
        return;
      }
    }
    markAllAsSaved();

    // Reboot
    cycle.phase = 'rebooting';
    setCycleStatus(t('common:rebootingFlightController'));
    try {
      const success = await window.electronAPI?.mavlinkReboot();
      if (!success) {
        cycle.active = false;
        cycle.phase = 'idle';
        setCycleStatus(null);
        showToast(t('mavlink-config:parameterTable.rebootSendFailed'), 'error');
      }
    } catch {
      cycle.active = false;
      cycle.phase = 'idle';
      setCycleStatus(null);
      showToast(t('mavlink-config:parameterTable.rebootFailed'), 'error');
    }
  }, [fileApplyResult, setPendingRetryParams, clearFileApplyResult, closeCompareModal, markAllAsSaved, showToast, connectionState.firmware, t]);

  // Handle "Close" on summary dialog: dismiss and show reboot banner if needed
  const handleSummaryClose = useCallback(() => {
    if (fileApplyResult?.rebootRequired && fileApplyResult.rebootRequired.length > 0) {
      setRebootRequiredParams(fileApplyResult.rebootRequired);
    }
    clearFileApplyResult();
    closeCompareModal();
  }, [fileApplyResult, clearFileApplyResult, closeCompareModal]);

  const handleSaveToFile = useCallback(async (changedOnly?: boolean) => {
    setIsSavingFile(true);
    setSaveDropdownOpen(false);
    try {
      let params = Array.from(parameters.values())
        .filter(p => !p.isReadOnly)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(p => ({ id: p.id, value: p.value, type: p.type }));

      if (changedOnly) {
        params = Array.from(parameters.values())
          .filter(p => !p.isReadOnly && p.isModified)
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(p => ({ id: p.id, value: p.value, type: p.type }));
      }

      if (params.length === 0) {
        showToast(changedOnly ? t('mavlink-config:parameterTable.noChangedToSave') : t('mavlink-config:parameterTable.noneToSave'), 'info');
        return;
      }

      const vehicleType = connectionState.vehicleType || connectionState.fcVariant;
      const result = await window.electronAPI?.saveParamsToFile(params, vehicleType);
      if (result?.success) {
        showToast(t('mavlink-config:parameterTable.savedToFile', { count: params.length }), 'success');
      } else if (result?.error && result.error !== 'Cancelled') {
        showToast(result.error, 'error');
      }
    } finally {
      setIsSavingFile(false);
    }
  }, [parameters, connectionState.vehicleType, connectionState.fcVariant, showToast, t]);

  const handleLoadFromFile = useCallback(async () => {
    setIsLoadingFile(true);
    try {
      const result = await window.electronAPI?.loadParamsFromFile();
      if (result?.success && result.params) {
        loadFileForCompare(result.params, result.vehicleType);
      } else if (result?.error && result.error !== 'Cancelled') {
        showToast(result.error, 'error');
      }
    } finally {
      setIsLoadingFile(false);
    }
  }, [loadFileForCompare, showToast]);

  const handleApplySelectedParams = useCallback(async () => {
    const result = await applySelectedFileParams();
    if (result.applied > 0) {
      showToast(t('mavlink-config:parameterTable.appliedToVehicle', { count: result.applied, failed: result.failed > 0 ? t('mavlink-config:parameterTable.appliedFailedSuffix', { n: result.failed }) : '' }), result.failed > 0 ? 'info' : 'success');
    } else if (result.failed > 0) {
      showToast(t('mavlink-config:parameterTable.applyFailed', { count: result.failed }), 'error');
    }
  }, [applySelectedFileParams, showToast, t]);

  const handleSearch = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
  }, [setSearchQuery]);

  const startEdit = useCallback((paramId: string, currentValue: number) => {
    setEditingParam(paramId);
    setEditValue(String(currentValue));
    setEditError(null);
    setEditWarning(null);
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingParam(null);
    setEditValue('');
    setEditError(null);
    setEditWarning(null);
  }, []);

  const isValidNumberString = useCallback((str: string): boolean => {
    const trimmed = str.trim();
    if (trimmed === '') return false;
    return !isNaN(Number(trimmed)) && isFinite(Number(trimmed));
  }, []);

  const handleEditChange = useCallback((paramId: string, value: string) => {
    setEditValue(value);
    if (!isValidNumberString(value)) {
      setEditError(t('mavlink-config:parameterTable.invalidNumber'));
      setEditWarning(null);
    } else {
      const numValue = Number(value.trim());
      const result = validateParameter(paramId, numValue);
      setEditError(result.error ?? null);
      setEditWarning(result.warning ?? null);
    }
  }, [validateParameter, isValidNumberString, t]);

  const saveEdit = useCallback(async (paramId: string) => {
    if (!isValidNumberString(editValue)) {
      setEditError(t('mavlink-config:parameterTable.invalidNumber'));
      return;
    }
    const newValue = Number(editValue.trim());
    const result = validateParameter(paramId, newValue);
    if (!result.valid) {
      setEditError(result.error ?? t('mavlink-config:parameterTable.invalidValue'));
      return;
    }
    await setParameter(paramId, newValue);
    cancelEdit();
  }, [editValue, setParameter, cancelEdit, validateParameter, isValidNumberString, t]);

  const handleBitmaskSave = useCallback(async (paramId: string, value: number) => {
    await setParameter(paramId, value);
    setBitmaskParam(null);
  }, [setParameter]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent, paramId: string) => {
    if (e.key === 'Enter') {
      saveEdit(paramId);
    } else if (e.key === 'Escape') {
      cancelEdit();
    }
  }, [saveEdit, cancelEdit]);

  const displayParams = filteredParameters();
  // Zero until a full download lands, so "Save to file" cannot write a
  // backup containing only the handful of connect-time reads.
  const paramsComplete = useParameterStore((s) => s.downloadState === 'complete');
  const paramCount = paramsComplete ? parameters.size : 0;
  const modified = modifiedCount();
  const nonDefaultCount = nonDefaultCountFn();
  const hasDefaults = hasDefaultsFn();

  // Per-param docs link. PX4 has a single generated reference page; ArduPilot
  // resolves a per-vehicle page (null when vehicle is unknown).
  const isPx4 = connectionState.firmware === 'px4';
  const docsVehicle = !isPx4 && connectionState.mavType != null ? mavTypeToVehicleType(connectionState.mavType) : null;
  const showDocsLink = isPx4 || docsVehicle != null;

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: displayParams.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 44,
    overscan: 20,
  });

  return (
    <div className="h-full flex flex-col">
      {/* Search & filter bar */}
      <div className="shrink-0 px-4 py-3 border-b border-subtle bg-surface">
        <div className="flex items-center gap-3">
          <div className="flex-1 relative">
            <input
              {...ui('input')}
              type="text"
              value={searchQuery}
              onChange={handleSearch}
              placeholder={t('mavlink-config:parameterTable.searchPlaceholder')}
              className="w-full px-4 py-2 pl-10 bg-surface-input border border-subtle rounded-lg text-sm text-content placeholder-content-tertiary focus:outline-none focus:border-blue-500/50"
            />
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-content-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>

          {/* File operations: split Save button with dropdown */}
          <div className="relative" ref={saveDropdownRef}>
            <div className="flex">
              <button
                {...ui('button', { variant: 'secondary' })}
                onClick={() => handleSaveToFile(false)}
                disabled={isSavingFile || paramCount === 0}
                className="px-3 py-2 bg-surface-raised hover:bg-surface disabled:bg-surface text-content disabled:text-content-tertiary rounded-l-lg text-sm font-medium transition-colors flex items-center gap-2"
                title={t('mavlink-config:parameterTable.saveToFileTip')}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                {isSavingFile ? t('common:saving') : t('common:save')}
              </button>
              <button
                {...ui('icon-button', { active: saveDropdownOpen })}
                onClick={() => setSaveDropdownOpen(prev => !prev)}
                disabled={isSavingFile || paramCount === 0}
                className="px-1.5 py-2 bg-surface-raised hover:bg-surface disabled:bg-surface text-content disabled:text-content-tertiary rounded-r-lg border-l border/30 text-sm transition-colors"
                title={t('mavlink-config:parameterTable.saveOptions')}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            </div>
            {saveDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 w-52 bg-surface-solid border-subtle rounded-lg shadow-xl z-50 py-1">
                <button
                  {...ui('button', { variant: 'secondary' })}
                  onClick={() => handleSaveToFile(false)}
                  className="w-full px-3 py-2 text-left text-sm text-content hover:bg-surface-raised transition-colors"
                >
                  {t('mavlink-config:parameterTable.saveAllParams')}
                </button>
                <button
                  {...ui('button', { variant: 'secondary' })}
                  onClick={() => handleSaveToFile(true)}
                  disabled={modified === 0}
                  className="w-full px-3 py-2 text-left text-sm text-content hover:bg-surface-raised disabled:text-content-tertiary disabled:hover:bg-transparent transition-colors"
                >
                  {t('mavlink-config:parameterTable.saveChangedOnly')}
                  {modified > 0 && <span className="ml-1 text-xs text-yellow-400">({modified})</span>}
                </button>
              </div>
            )}
          </div>

          <button
            {...ui('button', { variant: 'secondary' })}
            onClick={handleLoadFromFile}
            disabled={isLoadingFile}
            className="px-3 py-2 bg-surface-raised hover:bg-surface disabled:bg-surface text-content disabled:text-content-tertiary rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
            title={t('mavlink-config:parameterTable.loadFromFileTip')}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            {isLoadingFile ? t('common:loading') : t('common:load')}
          </button>

          <button
            {...ui('button', { variant: 'secondary' })}
            onClick={() => setShowHistory(true)}
            className="px-3 py-2 bg-surface-raised hover:bg-surface text-content rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
            title={t('mavlink-config:parameterTable.historyTip')}
          >
            <History className="w-4 h-4" />
            {t('mavlink-config:parameterTable.history')}
          </button>

          <div className="relative" ref={resetMenuRef}>
            <button
              {...ui('button', { variant: 'secondary' })}
              onClick={() => setResetMenuOpen((o) => !o)}
              disabled={paramCount === 0}
              aria-haspopup="menu"
              aria-expanded={resetMenuOpen}
              className="px-3 py-2 bg-surface-raised hover:bg-surface disabled:bg-surface text-content disabled:text-content-tertiary rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
              data-tip={t('mavlink-config:parameterTable.resetTip')}
            >
              <RotateCcw className="w-4 h-4" />
              {t('mavlink-config:parameterTable.reset')}
            </button>
            {resetMenuOpen && (
              <div role="menu" className="absolute top-full left-0 mt-1 w-72 bg-surface-solid border border-subtle rounded-lg shadow-xl z-50 py-1">
                <button
                  role="menuitem"
                  onClick={() => { setResetMenuOpen(false); setShowResetChanged(true); }}
                  disabled={!hasDefaults}
                  className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-surface-raised disabled:opacity-50 disabled:hover:bg-transparent transition-colors"
                >
                  <Undo2 className="w-4 h-4 mt-0.5 shrink-0 text-blue-400" />
                  <span className="min-w-0">
                    <span className="block text-sm text-content">{t('mavlink-config:resetChanged.menu')}</span>
                    <span className="block text-xs text-content-tertiary">
                      {hasDefaults ? t('mavlink-config:resetChanged.menuDesc') : t('mavlink-config:resetChanged.noDefaults')}
                    </span>
                  </span>
                </button>
                {(connectionState.firmware === 'ardupilot' || connectionState.firmware === 'px4') && (
                  <button
                    role="menuitem"
                    onClick={() => { setResetMenuOpen(false); setShowFactoryReset(true); }}
                    disabled={armed || rebooting}
                    className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-surface-raised disabled:opacity-50 disabled:hover:bg-transparent transition-colors"
                  >
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
                    <span className="min-w-0">
                      <span className="block text-sm text-red-400">{t('mavlink-config:resetParams.menu')}</span>
                      <span className="block text-xs text-content-tertiary">
                        {armed ? t('mavlink-config:resetParams.disarmFirst') : t('mavlink-config:resetParams.menuDesc')}
                      </span>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {favouriteCount() > 0 && (
            <button
              {...ui('chip', { active: showOnlyFavourites })}
              onClick={toggleShowOnlyFavourites}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors flex items-center gap-1.5 ${
                showOnlyFavourites
                  ? 'bg-yellow-500/30 text-yellow-300 ring-1 ring-yellow-500/50'
                  : 'bg-yellow-500/20 text-yellow-400 hover:bg-yellow-500/30'
              }`}
              title={showOnlyFavourites ? t('mavlink-config:parameterTable.showAll') : t('mavlink-config:parameterTable.showOnlyFavourites')}
            >
              <Star className={`w-3 h-3 ${showOnlyFavourites ? 'fill-yellow-300' : ''}`} />
              {t('mavlink-config:parameterTable.favouritesCount', { count: favouriteCount() })}
            </button>
          )}

          {modified > 0 && (
            <button
              {...ui('chip', { active: showOnlyModified })}
              onClick={toggleShowOnlyModified}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors flex items-center gap-1.5 ${
                showOnlyModified
                  ? 'bg-amber-500/30 text-amber-300 ring-1 ring-amber-500/50'
                  : 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
              }`}
              title={showOnlyModified ? t('mavlink-config:parameterTable.showAll') : t('mavlink-config:parameterTable.showOnlyModified')}
            >
              {showOnlyModified && (
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                </svg>
              )}
              {t('mavlink-config:parameterTable.modifiedCount', { count: modified })}
            </button>
          )}

          {paramCount > 0 && (
            <div className="relative" ref={colorPickerRef}>
              <div className="flex">
                <button
                  {...ui('chip', { active: showOnlyNonDefault })}
                  onClick={toggleShowOnlyNonDefault}
                  className={`px-3 py-2 rounded-l-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                    showOnlyNonDefault
                      ? 'bg-surface-raised text-content ring-1 ring-inset ring-blue-500/40'
                      : 'bg-surface-raised hover:bg-surface text-content'
                  }`}
                  title={showOnlyNonDefault
                    ? t('mavlink-config:parameterTable.showAll')
                    : (hasDefaults
                        ? t('mavlink-config:parameterTable.showOnlyNonDefault')
                        : t('mavlink-config:parameterTable.showOnlyChangedSession'))}
                >
                  <span className={`inline-block w-3 h-3 rounded-full ring-1 ring-black/10 ${nonDefaultColor.swatchClass}`} />
                  {t('mavlink-config:parameterTable.nonDefault')}
                  <span className="text-xs text-content-secondary">({nonDefaultCount})</span>
                </button>
                <button
                  {...ui('icon-button', { active: colorPickerOpen })}
                  onClick={() => setColorPickerOpen((o) => !o)}
                  className="px-1.5 py-2 bg-surface-raised hover:bg-surface text-content rounded-r-lg border-l border-subtle/40 text-sm transition-colors"
                  title={t('mavlink-config:parameterTable.pickHighlightColor')}
                  aria-haspopup="menu"
                  aria-expanded={colorPickerOpen}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              </div>

              {colorPickerOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1 z-50 w-48 rounded-lg bg-surface-solid border border-subtle shadow-xl p-2"
                >
                  <div className="px-1.5 pb-1.5 text-[10px] uppercase tracking-wider text-content-tertiary">{t('mavlink-config:parameterTable.highlightColor')}</div>
                  <div className="grid grid-cols-4 gap-1">
                    {NON_DEFAULT_COLORS.map((c) => {
                      const active = c.key === nonDefaultColorKey;
                      return (
                        <button
                          key={c.key}
                          onClick={() => { setNonDefaultHighlightColor(c.key); setColorPickerOpen(false); }}
                          className={`relative h-8 rounded-md ${c.swatchClass} transition-transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-offset-surface-solid focus:ring-white/40 ${active ? 'ring-2 ring-white/90 ring-offset-1 ring-offset-surface-solid' : ''}`}
                          title={t(c.labelKey)}
                          aria-label={t(c.labelKey)}
                        >
                          {active && <Check className="w-4 h-4 text-white absolute inset-0 m-auto drop-shadow" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Progress bar */}
        {isLoading && progress && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs text-content-secondary mb-1">
              <span>{t('common:downloadingParameters')}</span>
              <span>{progress.received} / {progress.total} ({progress.percentage}%)</span>
            </div>
            <div className="h-1.5 bg-surface-inset rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-150"
                style={{ width: `${progress.percentage}%` }}
              />
            </div>
          </div>
        )}

        {/* Error message - hide while actively loading */}
        {error && !isLoading && (
          <div className="mt-3 px-3 py-2 bg-red-500/10 border-red-500/20 rounded-lg text-sm text-red-400">
            {error}
          </div>
        )}
      </div>

      {/* Group tabs */}
      {paramCount > 0 && (
        <div className="shrink-0 px-4 py-2 border-b border-subtle bg-surface-overlay-subtle overflow-x-auto">
          <div className="flex gap-1">
            {PARAMETER_GROUPS.map((group) => {
              const count = groupCounts().get(group.id) ?? 0;
              const isActive = selectedGroup === group.id;
              if (group.id !== 'all' && count === 0) return null;
              const tabColor = GROUP_TAB_COLORS[group.color] ?? DEFAULT_TAB_COLOR;

              return (
                <button
                  key={group.id}
                  {...ui('chip', { active: isActive })}
                  onClick={() => setSelectedGroup(group.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                    isActive
                      ? tabColor.active
                      : 'text-content-secondary hover:text-content hover:bg-surface'
                  }`}
                  title={parameterGroupDescription(group)}
                >
                  <svg className={`w-3.5 h-3.5 ${tabColor.icon} ${isActive ? '' : 'opacity-50'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={group.icon} />
                  </svg>
                  {parameterGroupName(group)}
                  {count > 0 && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                      isActive ? tabColor.badge : 'bg-surface-raised text-content-secondary'
                    }`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Reboot Required Banner */}
      {rebootRequiredParams.length > 0 && (
        <div className={`shrink-0 px-4 py-2.5 border-b flex items-start justify-between gap-3 ${
          rebooting
            ? 'bg-blue-500/10 border-blue-500/30'
            : 'bg-amber-500/10 border-amber-500/30'
        }`}>
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {rebooting ? (
              <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            )}
            {rebooting ? (
              <span className="text-sm text-blue-300">
                {connectionState.isReconnecting
                  ? t('mavlink-config:parameterTable.reconnecting')
                  : t('common:rebootingFlightController')}
                {connectionState.isReconnecting && connectionState.reconnectAttempt != null && (
                  <span className="text-blue-400/70 ml-2">
                    {t('mavlink-config:parameterTable.attempt', { n: connectionState.reconnectAttempt })}{connectionState.reconnectMaxAttempts ? ` / ${connectionState.reconnectMaxAttempts}` : ''}
                  </span>
                )}
              </span>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="text-sm text-amber-300">
                  {t('mavlink-config:parameterTable.rebootRequiredFor', { count: rebootRequiredParams.length })}
                </div>
                <div className="mt-1 max-h-16 overflow-y-auto pr-1">
                  <span className="font-mono text-xs text-amber-400/70 break-words">
                    {rebootRequiredParams.join(', ')}
                  </span>
                </div>
              </div>
            )}
          </div>
          {!rebooting && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setRebootRequiredParams([])}
                className="px-2.5 py-1 text-xs text-content-secondary hover:text-content transition-colors"
              >
                {t('common:dismiss')}
              </button>
              <button
                onClick={handleReboot}
                className="px-2.5 py-1 text-xs font-medium rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/30 transition-colors flex items-center gap-1.5"
              >
                <RotateCw className="w-3 h-3" />
                {t('common:rebootNow')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Reboot Cycle Progress Banner */}
      {cycleStatus && (
        <div className="shrink-0 px-4 py-2.5 border-b bg-blue-500/10 border-blue-500/30">
          <div className="flex items-center gap-2.5">
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
            <span className="text-sm text-blue-300">
              {cycleStatus}
            </span>
            {rebootCycleRef.current.active && rebootCycleRef.current.phase === 'rebooting' && connectionState.isReconnecting && connectionState.reconnectAttempt != null && (
              <span className="text-blue-400/70 text-sm ml-2">
                {t('mavlink-config:parameterTable.attempt', { n: connectionState.reconnectAttempt })}{connectionState.reconnectMaxAttempts ? ` / ${connectionState.reconnectMaxAttempts}` : ''}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Parameter table */}
      <div className="flex-1 overflow-auto" ref={scrollContainerRef}>
        {paramCount === 0 && !isLoading ? (
          <div className="h-full flex items-center justify-center text-content-secondary">
            <div className="text-center">
              <svg className="w-16 h-16 mx-auto mb-4 text-content-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
              </svg>
              {connectionState.isConnected ? (
                <>
                  <p className="text-lg mb-2">{t('mavlink-config:parameterTable.loadingParams')}</p>
                  <p className="text-sm text-content-tertiary">{t('mavlink-config:parameterTable.autoDownload')}</p>
                </>
              ) : (
                <>
                  <p className="text-lg mb-2">{t('mavlink-config:parameterTable.notConnected')}</p>
                  <p className="text-sm text-content-tertiary">{t('mavlink-config:parameterTable.connectToLoad')}</p>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="w-full">
            {/* Header */}
            <div
              className="sticky top-0 bg-surface backdrop-blur border-b border-subtle z-10 grid text-left text-xs text-content-secondary uppercase tracking-wider"
              style={{ gridTemplateColumns: PARAM_GRID_COLUMNS }}
            >
              <div className="px-4 py-3 font-medium">
                <button
                  onClick={() => toggleSort('name')}
                  className="group flex items-center hover:text-content transition-colors uppercase"
                >
                  {t('common:name')}
                  <SortIndicator column="name" currentColumn={sortColumn} direction={sortDirection} />
                </button>
              </div>
              <div className="px-4 py-3 font-medium">{t('common:value')}</div>
              <div className="px-2 py-3 font-medium">{t('parameters:defaultColumn.header')}</div>
              <div className="px-4 py-3 font-medium">{t('mavlink-config:parameterTable.options')}</div>
              <div className="px-4 py-3 font-medium">{t('common:description')}</div>
              <div className="px-4 py-3 font-medium text-right">
                <button
                  onClick={() => toggleSort('status')}
                  className="group inline-flex items-center hover:text-content transition-colors uppercase"
                >
                  {t('common:status')}
                  <SortIndicator column="status" currentColumn={sortColumn} direction={sortDirection} />
                </button>
              </div>
            </div>

            {/* Virtualized rows */}
            <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const param = displayParams[virtualRow.index]!;
                const idx = virtualRow.index;
                const isNonDefault = !param.isReadOnly && (
                  param.defaultValue !== undefined
                    ? Math.fround(param.value) !== Math.fround(param.defaultValue)
                    : param.isModified
                );
                return (
                <div
                  key={param.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                    gridTemplateColumns: PARAM_GRID_COLUMNS,
                    zIndex: bitmaskParam === param.id ? 40 : undefined,
                  }}
                  className={`group/row grid items-center hover:bg-surface transition-colors ${idx % 2 === 0 ? 'bg-surface-overlay-subtle' : ''}`}
                >
                  <div className="px-4 py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleFavourite(param.id); }}
                        className="shrink-0 p-0.5 rounded transition-colors hover:bg-surface-raised"
                        title={isFavourite(param.id) ? t('mavlink-config:parameterTable.removeFavourite') : t('mavlink-config:parameterTable.addFavourite')}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFavourite(param.id) ? 'fill-yellow-400 text-yellow-400' : 'text-content-tertiary hover:text-content-secondary'}`} />
                      </button>
                      <span className="font-mono text-sm text-content truncate">{param.id}</span>
                      {isRebootRequired(param.id) && (
                        <span className="shrink-0 px-1 py-0.5 text-[9px] leading-none bg-amber-500/15 text-amber-500/70 rounded border-amber-500/20" title={t('mavlink-config:parameterTable.requiresReboot')}>
                          {t('common:reboot')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="px-4 py-2.5 min-w-0">
                    {param.isReadOnly ? (
                      <span className="font-mono text-sm text-content-secondary tabular-nums" title={t('mavlink-config:parameterTable.readOnlyParam')}>
                        {formatParamValue(param.value)}
                      </span>
                    ) : editingParam === param.id ? (
                      <div className="relative">
                        <input
                          type="text"
                          value={editValue}
                          onChange={(e) => handleEditChange(param.id, e.target.value)}
                          onKeyDown={(e) => handleKeyDown(e, param.id)}
                          onBlur={() => !editError && saveEdit(param.id)}
                          autoFocus
                          className={`w-full px-2 py-1 bg-surface-raised border rounded text-sm font-mono text-content focus:outline-none ${
                            editError ? 'border-red-500/50' : editWarning ? 'border-amber-500/50' : 'border-blue-500/50'
                          }`}
                        />
                        {(editError || editWarning) && (
                          <div className={`absolute left-0 top-full mt-1 px-2 py-1 text-xs rounded shadow-lg z-10 max-w-xs ${
                            editError ? 'bg-red-900/90 on-dark text-red-300' : 'bg-amber-900/90 on-dark text-amber-300'
                          }`}>
                            {editError || editWarning}
                          </div>
                        )}
                      </div>
                    ) : (() => {
                      const meta = getParameterMetadata(param.id);
                      const hasBitmask = meta?.bitmask && Object.keys(meta.bitmask).length > 0;
                      // Only show enum dropdown for integer-valued params (not float suggestions like expo)
                      const isIntegerParam = Number.isInteger(param.value);
                      const hasEnumValues = !hasBitmask && isIntegerParam && meta?.values && Object.keys(meta.values).length > 0;
                      return (
                        <div className="relative flex items-center gap-1.5 min-w-0">
                          {hasEnumValues ? (
                            <div className="flex items-center gap-1 w-full">
                              <select
                                value={Math.round(param.value)}
                                onChange={(e) => setParameter(param.id, Number(e.target.value))}
                                className={`flex-1 min-w-0 h-7 px-2 bg-surface-input border rounded-md text-sm leading-none focus:outline-none focus:border-blue-500 truncate ${isNonDefault ? nonDefaultColor.textClass : 'text-content'}`}
                              >
                                {Object.entries(meta!.values!).map(([code, label]) => (
                                  <option key={code} value={code}>{code}: {label}</option>
                                ))}
                                {!(String(Math.round(param.value)) in meta!.values!) && (
                                  <option value={Math.round(param.value)}>{t('mavlink-config:parameterTable.customOption', { value: Math.round(param.value) })}</option>
                                )}
                              </select>
                              <button
                                onClick={() => startEdit(param.id, param.value)}
                                className="shrink-0 p-1 rounded hover:bg-surface-input text-content-secondary hover:text-blue-400 transition-colors"
                                title={t('mavlink-config:parameterTable.typeCustomValue')}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                onClick={() => startEdit(param.id, param.value)}
                                className={`font-mono text-sm hover:text-blue-400 transition-colors tabular-nums ${isNonDefault ? nonDefaultColor.textClass : 'text-content'}`}
                                title={(() => {
                                  const hints: string[] = [];
                                  if (isNonDefault && param.defaultValue !== undefined) {
                                    hints.push(t('mavlink-config:parameterTable.defaultHint', { value: formatParamValue(param.defaultValue) }));
                                  }
                                  if (meta?.range) hints.push(t('mavlink-config:parameterTable.rangeHint', { min: meta.range.min, max: meta.range.max }));
                                  if (meta?.volatile) hints.push(t('mavlink-config:parameterTable.volatileHint'));
                                  return hints.join('\n') || t('mavlink-config:parameterTable.clickToEdit');
                                })()}
                              >
                                {formatParamValue(param.value)}
                              </button>
                              {meta?.units && (
                                <span className="text-[11px] text-content-tertiary ml-1 truncate">{meta.units}</span>
                              )}
                              {hasBitmask && (() => {
                                const d = describeParamValue(param.value, meta);
                                const text = d?.text || t('mavlink-config:parameterTable.noBitsSet');
                                return <span className="text-[11px] text-content-secondary ml-1.5 truncate min-w-0" data-tip={text}>{text}</span>;
                              })()}
                            </>
                          )}
                          {hasBitmask && (
                            <button
                              onClick={() => setBitmaskParam(bitmaskParam === param.id ? null : param.id)}
                              className="shrink-0 px-2 py-0.5 bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 rounded text-xs font-medium transition-colors"
                              title={t('mavlink-config:parameterTable.openBitmaskEditor')}
                            >
                              {t('mavlink-config:parameterTable.bitmask')}
                            </button>
                          )}
                          {bitmaskParam === param.id && hasBitmask && (
                            <BitmaskEditor
                              paramId={param.id}
                              value={param.value}
                              bitmask={meta!.bitmask!}
                              onSave={(v) => handleBitmaskSave(param.id, v)}
                              onCancel={() => setBitmaskParam(null)}
                            />
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="px-2 py-2.5 min-w-0 flex items-center">
                    <DefaultValueCell value={param.value} defaultValue={param.defaultValue} readOnly={param.isReadOnly} onReset={(v) => setParameter(param.id, v)} />
                  </div>
                  {/* Options column: discrete value labels for params with meta.values */}
                  <div className="px-4 py-2.5 min-w-0 overflow-hidden">
                    {(() => {
                      const meta = getParameterMetadata(param.id);
                      const hasVals = !meta?.bitmask && meta?.values && Object.keys(meta.values).length > 0;
                      if (!hasVals) return null;
                      const isInt = Number.isInteger(param.value);
                      const currentCode = String(isInt ? Math.round(param.value) : param.value);
                      return (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] leading-snug max-h-[34px] overflow-hidden">
                          {Object.entries(meta!.values!).map(([code, label]) => {
                            const selected = code === currentCode;
                            return (
                              <button
                                key={code}
                                onClick={() => setParameter(param.id, Number(code))}
                                className={`shrink-0 transition-colors ${
                                  selected
                                    ? 'text-blue-400 font-medium'
                                    : 'text-content-tertiary hover:text-content-secondary'
                                }`}
                                title={t('mavlink-config:parameterTable.setValueTip', { id: param.id, code, label })}
                              >
                                <span className="font-mono">{code}</span>
                                <span className="ml-1">{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="px-4 py-2.5 min-w-0 flex items-center gap-2">
                    <Tooltip
                      content={getDescription(param.id)}
                      placement="top"
                      nowrap={false}
                      className="max-w-md text-left"
                    >
                      <span
                        className={`text-sm line-clamp-1 ${
                          hasOfficialDescription(param.id)
                            ? 'text-content-secondary'
                            : 'text-content-secondary italic'
                        }`}
                      >
                        {getDescription(param.id)}
                      </span>
                    </Tooltip>
                    {showDocsLink && (
                      <Tooltip content={t('mavlink-config:parameterTable.openDocs', { firmware: isPx4 ? 'PX4' : 'ArduPilot' })} placement="top">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const url = isPx4
                              ? getPx4ParameterDocsUrl(param.id)
                              : getParameterDocsUrl(docsVehicle!, param.id);
                            window.electronAPI?.openExternal(url);
                          }}
                          className="shrink-0 p-1 rounded text-content-tertiary hover:text-blue-400 hover:bg-surface-raised transition-colors"
                          aria-label={t('mavlink-config:parameterTable.openDocsFor', { firmware: isPx4 ? 'PX4' : 'ArduPilot', id: param.id })}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-end gap-2">
                    {param.isReadOnly ? (
                      <span className="px-2 py-0.5 bg-surface-raised text-content-secondary rounded text-xs">
                        {t('mavlink-config:parameterTable.readOnly')}
                      </span>
                    ) : param.isModified ? (
                      <>
                        <button
                          onClick={() => revertParameter(param.id)}
                          className="text-xs text-content-secondary hover:text-content"
                          title={t('mavlink-config:parameterTable.revertTo', { value: formatParamValue(param.originalValue as number) })}
                        >
                          {t('mavlink-config:parameterTable.revert')}
                        </button>
                        <span className="px-2 py-0.5 bg-amber-500/20 text-amber-400 rounded text-xs">
                          {t('common:modified')}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Status bar */}
      <div className="shrink-0 px-4 py-2 border-t border-subtle bg-surface text-xs text-content-secondary flex items-center gap-4">
        <span>{t('mavlink-config:parameterTable.paramCount', { count: paramCount })}</span>
        {(searchQuery || selectedGroup !== 'all' || showOnlyModified || showOnlyNonDefault || showOnlyFavourites) && displayParams.length !== paramCount && (
          <>
            <span className="text-content-tertiary">|</span>
            <span>{t('mavlink-config:parameterTable.shownCount', { count: displayParams.length })}</span>
          </>
        )}
        {showOnlyFavourites && (
          <>
            <span className="text-content-tertiary">|</span>
            <span className="text-yellow-400">{t('mavlink-config:parameterTable.favouritesOnly')}</span>
          </>
        )}
        {showOnlyModified && (
          <>
            <span className="text-content-tertiary">|</span>
            <span className="text-amber-400">{t('mavlink-config:parameterTable.modifiedOnly')}</span>
          </>
        )}
        {showOnlyNonDefault && (
          <>
            <span className="text-content-tertiary">|</span>
            <span className={nonDefaultColor.textClass}>{t('mavlink-config:parameterTable.nonDefaultOnly')}</span>
          </>
        )}
        {selectedGroup !== 'all' && (
          <>
            <span className="text-content-tertiary">|</span>
            <span>{t('mavlink-config:parameterTable.groupLabel', { name: parameterGroupName({ id: selectedGroup }) })}</span>
          </>
        )}
        <span className="text-content-tertiary">|</span>
        <span>{t('mavlink-config:parameterTable.systemIdLabel', { id: connectionState.systemId ?? '-' })}</span>
        {lastRefresh > 0 && (
          <>
            <span className="text-content-tertiary">|</span>
            <span>{t('mavlink-config:parameterTable.lastRefresh', { time: new Date(lastRefresh).toLocaleTimeString() })}</span>
          </>
        )}
      </div>

      {/* Write to Flash Confirmation Modal */}
      {showWriteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface-solid border rounded-xl shadow-2xl max-w-lg w-full mx-4 max-h-[80vh] flex flex-col">
            <div className="px-6 py-4 border-b border-subtle">
              <h3 className="text-lg font-semibold text-content">{t('mavlink-config:parameterTable.writeTitle')}</h3>
              <p className="text-sm text-content-secondary mt-1">
                {t('mavlink-config:parameterTable.writeBody', { count: modifiedParameters().length })}
              </p>
              {modifiedParameters().some(p => isRebootRequired(p.id)) && (
                <p className="text-sm text-amber-400 mt-1.5 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {t('mavlink-config:parameterTable.writeRebootWarning')}
                </p>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-auto px-6 py-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-content-secondary uppercase">
                    <th className="pb-2">{t('common:parameter')}</th>
                    <th className="pb-2 text-right">{t('mavlink-config:parameterTable.original')}</th>
                    <th className="pb-2 text-center px-2">→</th>
                    <th className="pb-2">{t('common:new')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {modifiedParameters().map(param => (
                    <tr key={param.id}>
                      <td className="py-2 font-mono text-content">
                        {param.id}
                        {isRebootRequired(param.id) && (
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-amber-500/20 text-amber-400 rounded">
                            {t('common:reboot')}
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right font-mono text-content-secondary">{formatParamValue(param.originalValue as number)}</td>
                      <td className="py-2 text-center text-content-tertiary">→</td>
                      <td className="py-2 font-mono text-amber-400">{formatParamValue(param.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-4 border-t border-subtle flex items-center gap-3">
              <VaultAutoSyncToggle />
              <div className="flex-1" />
              <button
                onClick={() => setShowWriteConfirm(false)}
                className="px-4 py-2 text-sm text-content-secondary hover:text-content transition-colors"
              >
                {t('common:cancel')}
              </button>
              <button
                onClick={handleWriteToFlashConfirm}
                className="px-4 py-2 bg-green-500/20 hover:bg-green-500/30 text-green-400 rounded-lg text-sm font-medium transition-colors"
              >
                {t('mavlink-config:parameterTable.writeToFlash')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showResetChanged && (
        <ResetChangedDialog onCancel={() => setShowResetChanged(false)} onDone={handleResetChangedDone} />
      )}

      {showFactoryReset && (
        <ResetParamsDialog
          armed={armed}
          firmware={connectionState.firmware}
          vehicleType={connectionState.vehicleType || connectionState.fcVariant}
          onCancel={() => setShowFactoryReset(false)}
          onReset={handleFactoryReset}
        />
      )}

      {/* Parameter History Modal */}
      {showHistory && (
        <ParamHistoryModal
          boardUid={connectionState.boardUid || `mavlink-${connectionState.systemId ?? 0}`}
          boardName={connectionState.vehicleType || 'Unknown'}
          onClose={() => setShowHistory(false)}
          showToast={showToast}
        />
      )}

      {/* File Compare Modal: shows compare view OR post-apply summary */}
      {showCompareModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface-solid border rounded-xl shadow-2xl max-w-2xl w-full mx-4 max-h-[640px] h-[640px] flex flex-col overflow-hidden">

            {fileApplyResult ? (
              /* Post-apply summary view */
              <>
                <div className="px-6 py-4 border-b border-subtle">
                  <h3 className="text-lg font-semibold text-content">{t('mavlink-config:parameterTable.applyResults')}</h3>
                </div>

                <div className="flex-1 min-h-0 overflow-auto px-6 py-5 space-y-4">
                  {/* Applied count */}
                  <div className="flex items-center gap-3">
                    <CheckCircle className="w-5 h-5 text-green-400 shrink-0" />
                    <span className="text-sm text-green-300">
                      {t('mavlink-config:parameterTable.appliedCount', { count: fileApplyResult.applied })}
                    </span>
                  </div>

                  {/* Failed count */}
                  {fileApplyResult.failed > 0 && (
                    <div className="flex items-center gap-3">
                      <XCircle className="w-5 h-5 text-red-400 shrink-0" />
                      <span className="text-sm text-red-300">
                        {t('mavlink-config:parameterTable.failedCount', { count: fileApplyResult.failed })}
                      </span>
                    </div>
                  )}

                  {/* Reboot required */}
                  {fileApplyResult.rebootRequired.length > 0 && (
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="text-sm text-amber-300">
                          {t('mavlink-config:parameterTable.requireRebootCount', { count: fileApplyResult.rebootRequired.length })}
                        </span>
                        <p className="font-mono text-xs text-amber-400/70 mt-1 break-words">
                          {fileApplyResult.rebootRequired.join(', ')}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Skipped / not found */}
                  {fileApplyResult.skippedParams.length > 0 && (
                    <div className="flex items-start gap-3">
                      <Info className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="text-sm text-blue-300">
                          {t('mavlink-config:parameterTable.notFoundCount', { count: fileApplyResult.skippedParams.length })}
                        </span>
                        <p className="font-mono text-xs text-blue-400/70 mt-1 break-words">
                          {fileApplyResult.skippedParams.map(p => p.id).join(', ')}
                        </p>
                        <p className="text-xs text-content-secondary mt-1">
                          {t('mavlink-config:parameterTable.mayBecomeAvailable')}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-6 py-4 border-t border-subtle flex justify-end gap-3">
                  <button
                    onClick={handleSummaryClose}
                    className="px-4 py-2 text-sm text-content-secondary hover:text-content transition-colors"
                  >
                    {t('common:close')}
                  </button>
                  {(fileApplyResult.rebootRequired.length > 0 || fileApplyResult.skippedParams.length > 0) && (
                    <button
                      onClick={startRebootCycle}
                      className="px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 border-amber-500/30"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      {t('mavlink-config:parameterTable.writeAndReboot')}
                    </button>
                  )}
                </div>
              </>
            ) : (
              /* Normal compare view */
              <>
                <div className="px-6 py-4 border-b border-subtle">
                  <h3 className="text-lg font-semibold text-content">{t('mavlink-config:parameterTable.compareTitle')}</h3>
                  <p className="text-sm text-content-secondary mt-1">
                    {fileParamDiffs.length === 0
                      ? t('mavlink-config:parameterTable.noDifferences')
                      : t('mavlink-config:parameterTable.diffCount', { count: fileParamDiffs.length })
                    }
                  </p>
                  {(() => {
                    const currentVehicle = connectionState.vehicleType || connectionState.fcVariant;
                    return fileVehicleType && currentVehicle && fileVehicleType !== currentVehicle ? (
                      <div className="mt-2 flex items-center gap-2 px-3 py-2 bg-amber-500/10 border-amber-500/30 rounded-lg">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="text-xs text-amber-300">
                          <Trans i18nKey="mavlink-config:parameterTable.vehicleMismatch" values={{ file: fileVehicleType, current: currentVehicle }} components={{ b: <span className="font-semibold" /> }} />
                        </span>
                      </div>
                    ) : null;
                  })()}
                  {fileSkippedCount > 0 && (
                    <p className="text-xs text-content-secondary mt-2">
                      {t('mavlink-config:parameterTable.fileCounts', { total: fileTotalCount, matched: fileTotalCount - fileSkippedCount, skipped: fileSkippedCount })}
                    </p>
                  )}
                  {connectionState.isSitl && sitlUnsafeMap.size > 0 && (
                    <div className="mt-3 flex items-start gap-2 px-3 py-2 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                      <Cpu className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                      <div className="flex-1 text-xs">
                        <div className="text-blue-300">
                          {sitlSafeMode
                            ? t('mavlink-config:parameterTable.sitlSafeHides', { count: sitlUnsafeMap.size })
                            : t('mavlink-config:parameterTable.sitlFlagged', { count: sitlUnsafeMap.size })}
                        </div>
                        <button
                          onClick={() => setSitlSafeMode(v => !v)}
                          className="mt-1 text-blue-400 hover:text-blue-300 underline transition-colors"
                        >
                          {sitlSafeMode ? t('mavlink-config:parameterTable.showAllOverride') : t('mavlink-config:parameterTable.reenableSitlSafe')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {fileParamDiffs.length > 0 && (() => {
                  const visibleDiffs = sitlSafeMode
                    ? fileParamDiffs.filter(d => !sitlUnsafeMap.has(d.paramId))
                    : fileParamDiffs;
                  const hiddenUnsafeCount = fileParamDiffs.length - visibleDiffs.length;
                  const visibleSelectedCount = visibleDiffs.filter(d => d.selected).length;
                  return (
                  <>
                    {/* Select all / Deselect all */}
                    <div className="px-6 py-2 border-b border-subtle flex items-center gap-3">
                      <button
                        onClick={selectAllDiffs}
                        className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                      >
                        {t('common:selectAll')}
                      </button>
                      <span className="text-content-tertiary">|</span>
                      <button
                        onClick={deselectAllDiffs}
                        className="text-xs text-content-secondary hover:text-content transition-colors"
                      >
                        {t('mavlink-config:parameterTable.deselectAll')}
                      </button>
                      <span className="ml-auto text-xs text-content-secondary">
                        {t('mavlink-config:parameterTable.selectedCount', { selected: visibleSelectedCount, total: visibleDiffs.length })}{hiddenUnsafeCount > 0 ? t('mavlink-config:parameterTable.hwOnlyHidden', { count: hiddenUnsafeCount }) : ''}
                      </span>
                    </div>

                    <div className="flex-1 min-h-0 overflow-auto px-6 py-2">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-xs text-content-secondary uppercase">
                            <th className="pb-2 w-8"></th>
                            <th className="pb-2">{t('common:parameter')}</th>
                            <th className="pb-2 text-right">{t('common:vehicle')}</th>
                            <th className="pb-2 text-center w-8"></th>
                            <th className="pb-2">{t('common:file')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-subtle">
                          {visibleDiffs.map(diff => {
                            const unsafeReason = sitlUnsafeMap.get(diff.paramId);
                            return (
                              <tr
                                key={diff.paramId}
                                className={`cursor-pointer transition-colors ${diff.selected ? 'hover:bg-surface' : 'opacity-50 hover:opacity-75'}`}
                                onClick={() => toggleDiffSelection(diff.paramId)}
                              >
                                <td className="py-2 pr-2">
                                  <div className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                                    diff.selected
                                      ? 'bg-blue-500/30 border-blue-500/50'
                                      : 'border bg-surface'
                                  }`}>
                                    {diff.selected && (
                                      <svg className="w-3 h-3 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                      </svg>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2 font-mono text-content">
                                  {diff.paramId}
                                  {unsafeReason && (
                                    <span
                                      className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wide font-medium bg-red-500/15 text-red-400 border border-red-500/30"
                                      title={t('mavlink-config:parameterTable.sitlUnsafeTip', { reason: unsafeReason })}
                                    >
                                      {t('mavlink-config:parameterTable.hwOnly')}
                                    </span>
                                  )}
                                  {setupVehicle && wiringStepFor(diff.paramId, diff.currentValue, diff.fileValue, setupVehicle, (n) => parameters.get(n)?.value) && (
                                    <span
                                      className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wide font-medium bg-amber-500/15 text-amber-400 border border-amber-500/30"
                                      title={t('parameters:parameterCompareModal.wiringTip')}
                                    >
                                      {t('parameters:parameterCompareModal.wiring')}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 text-right font-mono text-content-secondary">{formatParamValue(diff.currentValue)}</td>
                                <td className="py-2 text-center text-content-tertiary">
                                  <svg className="w-3 h-3 inline" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
                                  </svg>
                                </td>
                                <td className="py-2 font-mono text-amber-400">{formatParamValue(diff.fileValue)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                  );
                })()}

                {/* Progress bar while applying */}
                {isApplyingFileParams && applyProgress && (
                  <div className="px-6 py-2 border-t border-subtle">
                    <div className="flex items-center justify-between text-xs text-content-secondary mb-1">
                      <span>{t('mavlink-config:parameterTable.applyingParams')}</span>
                      <span>{applyProgress.applied} / {applyProgress.total}</span>
                    </div>
                    <div className="h-1.5 bg-surface-inset rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-all duration-150"
                        style={{ width: `${(applyProgress.applied / applyProgress.total) * 100}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="px-6 py-4 border-t border-subtle flex justify-end gap-3">
                  <button
                    onClick={closeCompareModal}
                    disabled={isApplyingFileParams}
                    className="px-4 py-2 text-sm text-content-secondary hover:text-content disabled:text-content-tertiary transition-colors"
                  >
                    {fileParamDiffs.length === 0 ? t('common:close') : t('common:cancel')}
                  </button>
                  {fileParamDiffs.length > 0 && (
                    <button
                      onClick={handleApplySelectedParams}
                      disabled={isApplyingFileParams || fileParamDiffs.filter(d => d.selected).length === 0}
                      className="px-4 py-2 bg-blue-500/20 hover:bg-blue-500/30 disabled:bg-surface-raised text-blue-400 disabled:text-content-tertiary rounded-lg text-sm font-medium transition-colors"
                    >
                      {isApplyingFileParams
                        ? t('common:applying')
                        : t('mavlink-config:parameterTable.applyN', { count: fileParamDiffs.filter(d => d.selected).length })
                      }
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Reboot Cycle Results Modal */}
      {cycleResult && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface-solid border rounded-xl shadow-2xl max-w-lg w-full mx-4 flex flex-col">
            <div className="px-6 py-4 border-b border-subtle">
              <h3 className="text-lg font-semibold text-content">{t('mavlink-config:parameterTable.cycleComplete')}</h3>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div className="flex items-center gap-3">
                <CheckCircle className="w-5 h-5 text-green-400 shrink-0" />
                <span className="text-sm text-green-300">
                  {t('mavlink-config:parameterTable.appliedCount', { count: cycleResult.totalApplied })}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <RotateCw className="w-5 h-5 text-blue-400 shrink-0" />
                <span className="text-sm text-blue-300">
                  {t('mavlink-config:parameterTable.rebootsPerformed', { count: cycleResult.totalReboots })}
                </span>
              </div>

              {cycleResult.stillPending.length > 0 && (
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="text-sm text-amber-300">
                      {t('mavlink-config:parameterTable.couldNotBeSet', { count: cycleResult.stillPending.length })}
                    </span>
                    <p className="font-mono text-xs text-amber-400/70 mt-1 break-words">
                      {cycleResult.stillPending.map(p => p.id).join(', ')}
                    </p>
                    <p className="text-xs text-content-secondary mt-1">
                      {t('mavlink-config:parameterTable.mayNotExist')}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-subtle flex justify-end">
              <button
                onClick={() => setCycleResult(null)}
                className="px-4 py-2 bg-surface-raised hover:bg-surface text-content rounded-lg text-sm font-medium transition-colors"
              >
                {t('common:close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast notification */}
      {toast && (
        <div className={`fixed bottom-4 right-4 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2 z-50 ${
          toast.type === 'success' ? 'bg-green-500/20 border-green-500/30 text-green-400' :
          toast.type === 'error' ? 'bg-red-500/20 border-red-500/30 text-red-400' :
          'bg-blue-500/20 border-blue-500/30 text-blue-400'
        }`}>
          {toast.type === 'success' && (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          )}
          {toast.type === 'error' && (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          )}
          <span className="text-sm">{toast.message}</span>
        </div>
      )}
    </div>
  );
};

export default ParameterTable;
