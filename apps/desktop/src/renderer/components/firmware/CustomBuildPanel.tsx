/**
 * ArduPilot Custom Firmware Builder Panel
 * Core Firmware Flash integration (behind Advanced mode, labelled Experimental).
 * Powered by ArduPilot Custom Firmware Builder (https://custom.ardupilot.org).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ui } from '../ui/ui-hooks';
import {
  CUSTOM_BUILD_BASE_URL,
  type CustomBuildFeature,
  type CustomBuildPreset,
} from '../../../shared/custom-build-types';
import type { FirmwareVehicleType } from '../../../shared/firmware-types';
import { useCustomBuildStore } from '../../stores/custom-build-store';
import { useParameterStore } from '../../stores/parameter-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useToursStore, isTourEligible } from '../../stores/tours-store';
import {
  BUILT_IN_CUSTOM_PRESETS,
  computeFeatureDiff,
  detectDroppedFeatures,
  serializePresetsForExport,
} from './custom-build-presets';

interface CustomBuildPanelProps {
  selectedVehicleType: FirmwareVehicleType;
  selectedBoardId: string | null;
  detectedBoardId: string | null;
  disabled: boolean;
}

type FeatureFilterMode = 'all' | 'enabled' | 'modified';

export function CustomBuildPanel({
  selectedVehicleType,
  selectedBoardId,
  detectedBoardId,
  disabled,
}: CustomBuildPanelProps) {
  const { t } = useTranslation();

  const {
    vehicleId,
    versions,
    selectedVersionId,
    isLoadingVersions,
    versionsError,
    boards,
    selectedBoardId: builderBoardId,
    isLoadingBoards,
    boardsError,
    features,
    selectedFeatures,
    isLoadingFeatures,
    featuresError,
    lastDependencyNote,
    activePresetId,
    userPresets,
    syncWithVehicleAndBoard,
    selectVersion,
    selectBoard,
    toggleFeature,
    enableFeaturesBulk,
    resetFeaturesToDefaults,
    applyPreset,
    saveCurrentAsPreset,
    deleteUserPreset,
    importPresetsFromJson,
  } = useCustomBuildStore();

  const parameters = useParameterStore((s) => s.parameters);

  // Local UI state
  const [showCommunityBranches, setShowCommunityBranches] = useState(false);
  const [boardFilter, setBoardFilter] = useState('');
  const [featureSearch, setFeatureSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [filterMode, setFilterMode] = useState<FeatureFilterMode>('all');

  // Preset save / share UI state
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [importText, setImportText] = useState('');
  const [shareFeedback, setShareFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync catalog whenever vehicle or Step 01 board changes
  useEffect(() => {
    void syncWithVehicleAndBoard(selectedVehicleType, [selectedBoardId, detectedBoardId]);
  }, [selectedVehicleType, selectedBoardId, detectedBoardId, syncWithVehicleAndBoard]);

  // Offer the Custom Firmware Builder first-run tour the first time a user opens this panel
  useEffect(() => {
    if (!useSettingsStore.getState().tourPromptsEnabled) return;
    const timer = window.setTimeout(() => {
      const tours = useToursStore.getState();
      if (tours.activeTourId || tours.promptTourId || tours.gateTourId || tours.panelGateTourId) return;
      if (isTourEligible('custom-firmware-builder-v013', tours)) {
        tours.showPrompt('custom-firmware-builder-v013');
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, []);

  // Visible versions (official ArduPilot by default, optional community/fork branches)
  const visibleVersions = useMemo(() => {
    if (showCommunityBranches) return versions;
    const official = versions.filter((v) => v.remoteName.toLowerCase() === 'ardupilot');
    return official.length > 0 ? official : versions;
  }, [versions, showCommunityBranches]);

  const hasCommunityBranches = useMemo(
    () => versions.some((v) => v.remoteName.toLowerCase() !== 'ardupilot'),
    [versions]
  );

  // Filtered boards for quick search when user wants a different builder target
  const filteredBoards = useMemo(() => {
    const q = boardFilter.trim().toLowerCase();
    if (!q) return boards;
    return boards.filter(
      (b) => b.name.toLowerCase().includes(q) || b.id.toLowerCase().includes(q)
    );
  }, [boards, boardFilter]);

  // Applicable built-in presets for this vehicle
  const applicableBuiltInPresets = useMemo(
    () => BUILT_IN_CUSTOM_PRESETS.filter((p) => !p.vehicleIds || p.vehicleIds.includes(vehicleId)),
    [vehicleId]
  );

  // Diff vs board defaults
  const diff = useMemo(
    () => computeFeatureDiff(selectedFeatures, features),
    [selectedFeatures, features]
  );
  const modifiedCount = diff.added.length + diff.removed.length;

  // Dropped-feature warnings against live connected/loaded vehicle parameters
  const droppedWarnings = useMemo(
    () => detectDroppedFeatures(features, selectedFeatures, parameters),
    [features, selectedFeatures, parameters]
  );

  // Category list with enabled/total counts
  const categories = useMemo(() => {
    const map = new Map<string, { name: string; total: number; enabled: number }>();
    for (const f of features) {
      const existing = map.get(f.categoryName) || { name: f.categoryName, total: 0, enabled: 0 };
      existing.total += 1;
      if (selectedFeatures.has(f.id)) existing.enabled += 1;
      map.set(f.categoryName, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [features, selectedFeatures]);

  // Filtered features grouped by category
  const groupedFeatures = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    const groups = new Map<string, CustomBuildFeature[]>();

    for (const f of features) {
      if (selectedCategory !== 'ALL' && f.categoryName !== selectedCategory) continue;

      const isEnabled = selectedFeatures.has(f.id);
      const isModified = isEnabled !== f.defaultEnabled;
      if (filterMode === 'enabled' && !isEnabled) continue;
      if (filterMode === 'modified' && !isModified) continue;

      if (q) {
        const hay = `${f.name} ${f.id} ${f.categoryName} ${f.description || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const list = groups.get(f.categoryName) || [];
      list.push(f);
      groups.set(f.categoryName, list);
    }

    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [features, selectedFeatures, selectedCategory, filterMode, featureSearch]);

  const totalShownFeatures = useMemo(
    () => groupedFeatures.reduce((sum, [, list]) => sum + list.length, 0),
    [groupedFeatures]
  );

  const openExternalBuilder = () => {
    void window.electronAPI?.openExternal?.(CUSTOM_BUILD_BASE_URL);
  };

  const handleSavePreset = () => {
    const saved = saveCurrentAsPreset(presetName, presetDesc);
    if (saved) {
      setPresetName('');
      setPresetDesc('');
      setShowSavePreset(false);
    }
  };

  const handleExportCurrentAsJson = async (presetsToExport: CustomBuildPreset[], label: string) => {
    const json = serializePresetsForExport(presetsToExport);
    try {
      await navigator.clipboard.writeText(json);
      setShareFeedback({
        tone: 'success',
        text: t('firmware:customBuild.copiedJson', { label }),
      });
    } catch {
      // Fallback: trigger file download
      downloadJsonFile(json, 'ardudeck-custom-build-presets.json');
      setShareFeedback({
        tone: 'success',
        text: t('firmware:customBuild.downloadedJson'),
      });
    }
  };

  const downloadJsonFile = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCurrentSelectionDownload = () => {
    const synthetic: CustomBuildPreset = {
      id: 'export:current',
      name: `${builderBoardId || 'custom'}-${vehicleId}`,
      description: t('firmware:customBuild.exportedSelectionDesc', { count: selectedFeatures.size }),
      vehicleIds: [vehicleId],
      fromDefaults: true,
      enable: diff.added,
      disable: diff.removed,
    };
    const json = serializePresetsForExport([synthetic]);
    downloadJsonFile(json, `ardudeck-preset-${(builderBoardId || 'custom').toLowerCase()}.json`);
    setShareFeedback({ tone: 'success', text: t('firmware:customBuild.downloadedJson') });
  };

  const handleImportText = () => {
    if (!importText.trim()) return;
    const res = importPresetsFromJson(importText);
    if (res.error) {
      setShareFeedback({ tone: 'error', text: res.error });
    } else {
      setImportText('');
      setShareFeedback({
        tone: 'success',
        text: t('firmware:customBuild.importedCount', { count: res.imported }),
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importPresetsFromJson(text);
    if (res.error) {
      setShareFeedback({ tone: 'error', text: res.error });
    } else {
      setShareFeedback({
        tone: 'success',
        text: t('firmware:customBuild.importedCount', { count: res.imported }),
      });
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-4">
      {/* Experimental Notice + Official ArduPilot Attribution */}
      <div
        data-tour="custom-build-banner"
        className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2.5 text-xs"
        style={{
          backgroundColor: 'var(--status-warn-bg)',
          borderColor: 'color-mix(in srgb, var(--status-warn) 35%, transparent)',
        }}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span
            className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 mt-0.5"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--status-warn) 22%, transparent)',
              color: 'var(--status-warn-fg)',
            }}
          >
            {t('firmware:customBuild.experimentalBadge')}
          </span>
          <div className="min-w-0">
            <p className="font-medium text-content leading-snug">
              {t('firmware:customBuild.attributionTitle')}
            </p>
            <p className="text-[11px] text-content-secondary mt-0.5 leading-snug">
              {t('firmware:customBuild.attributionDesc')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openExternalBuilder}
          className="px-2.5 py-1.5 rounded-lg border border-subtle bg-surface text-xs font-medium text-content hover:border-strong transition-colors flex items-center gap-1.5 shrink-0"
        >
          <span>custom.ardupilot.org</span>
          <svg className="w-3.5 h-3.5 opacity-75" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
            />
          </svg>
        </button>
      </div>

      {/* Vehicle mapping note for VTOL / Boat */}
      {(selectedVehicleType === 'vtol' || selectedVehicleType === 'boat') && (
        <div
          className="px-3 py-2 rounded-xl border text-[11px] flex items-center gap-2"
          style={{
            backgroundColor: 'var(--status-info-bg)',
            borderColor: 'color-mix(in srgb, var(--status-info) 30%, transparent)',
            color: 'var(--status-info-fg)',
          }}
        >
          <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>
            {selectedVehicleType === 'vtol'
              ? t('firmware:customBuild.vtolPlaneNote')
              : t('firmware:customBuild.boatRoverNote')}
          </span>
        </div>
      )}

      {/* Version & Builder Target Board Selectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary">
              {t('firmware:customBuild.branchLabel')}
            </label>
            {hasCommunityBranches && (
              <label className="flex items-center gap-1 text-[11px] text-content-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCommunityBranches}
                  onChange={(e) => setShowCommunityBranches(e.target.checked)}
                  disabled={disabled}
                  className="rounded border bg-surface-input text-blue-500"
                />
                {t('firmware:customBuild.includeForks')}
              </label>
            )}
          </div>
          {isLoadingVersions ? (
            <div className="px-3 py-2 rounded-xl bg-surface-input border border-subtle text-xs text-content-secondary flex items-center gap-2">
              <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
              {t('firmware:customBuild.loadingBranches')}
            </div>
          ) : versionsError ? (
            <div className="px-3 py-2 rounded-xl border text-xs" style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}>
              {versionsError}
            </div>
          ) : (
            <select
              value={selectedVersionId || ''}
              onChange={(e) => void selectVersion(e.target.value, [selectedBoardId, detectedBoardId])}
              disabled={disabled || visibleVersions.length === 0}
              className="w-full px-3 py-2 bg-surface-input border border-subtle hover:border-strong rounded-xl text-xs font-mono text-content focus:outline-none focus:border-blue-500"
            >
              {visibleVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.type}
                  {v.remoteName.toLowerCase() !== 'ardupilot' ? `, ${v.remoteName}` : ''})
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary">
              {t('firmware:customBuild.boardTargetLabel')}
            </label>
            {boards.length > 0 && (
              <span className="text-[11px] font-mono text-content-tertiary">
                {boards.length} {t('firmware:customBuild.targetsCount')}
              </span>
            )}
          </div>
          {isLoadingBoards ? (
            <div className="px-3 py-2 rounded-xl bg-surface-input border border-subtle text-xs text-content-secondary flex items-center gap-2">
              <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
              {t('firmware:customBuild.loadingBoards')}
            </div>
          ) : boardsError ? (
            <div className="px-3 py-2 rounded-xl border text-xs" style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}>
              {boardsError}
            </div>
          ) : (
            <div className="flex gap-1.5">
              <input
                type="text"
                value={boardFilter}
                onChange={(e) => setBoardFilter(e.target.value)}
                placeholder={t('firmware:customBuild.filterBoardPlaceholder')}
                disabled={disabled}
                className="w-28 px-2.5 py-2 bg-surface-input border border-subtle rounded-xl text-xs text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500"
              />
              <select
                value={builderBoardId || ''}
                onChange={(e) => void selectBoard(e.target.value)}
                disabled={disabled || filteredBoards.length === 0}
                className="flex-1 min-w-0 px-2.5 py-2 bg-surface-input border border-subtle hover:border-strong rounded-xl text-xs font-mono text-content focus:outline-none focus:border-blue-500"
              >
                {filteredBoards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Dropped-Feature Vehicle Warning Banner */}
      {droppedWarnings.length > 0 && (
        <div
          className="p-3.5 rounded-xl border space-y-2.5"
          style={{
            backgroundColor: 'var(--status-warn-bg)',
            borderColor: 'color-mix(in srgb, var(--status-warn) 45%, transparent)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-xs" style={{ color: 'var(--status-warn-fg)' }}>
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              <span>{t('firmware:customBuild.droppedWarningTitle', { count: droppedWarnings.length })}</span>
            </div>
            <button
              type="button"
              onClick={() => enableFeaturesBulk(droppedWarnings.map((w) => w.featureId))}
              disabled={disabled}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-subtle text-content hover:border-strong transition-colors"
            >
              {t('firmware:customBuild.reEnableAll')}
            </button>
          </div>
          <div className="space-y-1.5">
            {droppedWarnings.map((w) => (
              <div
                key={w.featureId}
                className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-surface/80 border border-subtle"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-content">{w.featureName}</span>
                  <span className="mx-1.5 font-mono text-[11px] text-content-tertiary">
                    {w.paramName}={w.paramValue}
                  </span>
                  <span className="text-content-secondary text-[11px]">
                    {t(`firmware:customBuild.${w.reasonKey}`)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => enableFeaturesBulk([w.featureId])}
                  disabled={disabled}
                  className="px-2 py-0.5 rounded-md text-[11px] font-medium border border-subtle bg-surface-input text-content hover:border-strong shrink-0"
                >
                  {t('firmware:customBuild.keepFeature')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Smart Presets Strip (Built-in + Saved + Share JSON) */}
      <div data-tour="custom-build-presets" className="p-3 rounded-xl bg-surface-input/70 border border-subtle space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary">
              {t('firmware:customBuild.presetsTitle')}
            </span>
            {parameters.size > 0 && droppedWarnings.length === 0 && features.length > 0 && (
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                style={{
                  backgroundColor: 'var(--status-success-bg)',
                  color: 'var(--status-success-fg)',
                }}
              >
                {t('firmware:customBuild.vehicleParamsSafe')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowSavePreset((v) => !v);
                setShowSharePanel(false);
              }}
              disabled={disabled || features.length === 0}
              className="px-2.5 py-1 rounded-lg border border-subtle bg-surface text-[11px] font-medium text-content-secondary hover:text-content hover:border-strong transition-colors disabled:opacity-50"
            >
              + {t('firmware:customBuild.savePreset')}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSharePanel((v) => !v);
                setShowSavePreset(false);
                setShareFeedback(null);
              }}
              disabled={disabled || features.length === 0}
              className="px-2.5 py-1 rounded-lg border border-subtle bg-surface text-[11px] font-medium text-content-secondary hover:text-content hover:border-strong transition-colors disabled:opacity-50"
            >
              {t('firmware:customBuild.shareImport')}
            </button>
          </div>
        </div>

        {/* Preset Chips */}
        <div className="flex flex-wrap gap-1.5">
          {applicableBuiltInPresets.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                {...ui('chip', { active })}
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                disabled={disabled || features.length === 0}
                title={t(`firmware:customBuild.${preset.description}`)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all ${
                  active
                    ? 'shadow-sm'
                    : 'bg-surface border-subtle text-content-secondary hover:text-content hover:border-strong'
                } disabled:opacity-50`}
                style={
                  active
                    ? {
                        backgroundColor: 'var(--status-info-bg)',
                        borderColor: 'var(--status-info)',
                        color: 'var(--status-info-fg)',
                      }
                    : undefined
                }
              >
                {t(`firmware:customBuild.${preset.name}`)}
              </button>
            );
          })}

          {userPresets.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <div
                key={preset.id}
                className="inline-flex items-center rounded-lg border overflow-hidden transition-all"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--status-info-bg)',
                        borderColor: 'var(--status-info)',
                        color: 'var(--status-info-fg)',
                      }
                    : {
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
              >
                <button
                  type="button"
                  onClick={() => applyPreset(preset)}
                  disabled={disabled || features.length === 0}
                  title={preset.description || `+${preset.enable.length} / -${preset.disable.length}`}
                  className="px-2.5 py-1.5 text-xs font-medium hover:opacity-90 flex items-center gap-1.5"
                >
                  <span>{preset.name}</span>
                  <span className="font-mono text-[10px] opacity-70">
                    +{preset.enable.length}/-{preset.disable.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportCurrentAsJson([preset], preset.name)}
                  title={t('firmware:customBuild.copyPresetJson')}
                  className="px-1.5 py-1.5 border-l border-subtle text-content-tertiary hover:text-content transition-colors"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => deleteUserPreset(preset.id)}
                  title={t('common:remove')}
                  className="px-1.5 py-1.5 border-l border-subtle text-content-tertiary hover:text-red-400 transition-colors"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>

        {/* Save Preset Inline Form */}
        {showSavePreset && (
          <div className="p-2.5 rounded-lg bg-surface border border-subtle flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder={t('firmware:customBuild.presetNamePlaceholder')}
              className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-surface-input border border-subtle rounded-lg text-xs text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500"
            />
            <input
              type="text"
              value={presetDesc}
              onChange={(e) => setPresetDesc(e.target.value)}
              placeholder={t('firmware:customBuild.presetDescPlaceholder')}
              className="flex-1 min-w-[160px] px-2.5 py-1.5 bg-surface-input border border-subtle rounded-lg text-xs text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              disabled={!presetName.trim()}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {t('common:save')}
            </button>
          </div>
        )}

        {/* Share / Import Presets Inline Panel */}
        {showSharePanel && (
          <div className="p-3 rounded-lg bg-surface border border-subtle space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleExportCurrentAsJson(
                    [
                      {
                        id: 'export:current',
                        name: `${builderBoardId || 'custom'}-${vehicleId}`,
                        description: t('firmware:customBuild.exportedSelectionDesc', { count: selectedFeatures.size }),
                        vehicleIds: [vehicleId],
                        fromDefaults: true,
                        enable: diff.added,
                        disable: diff.removed,
                      },
                    ],
                    t('firmware:customBuild.currentSelection')
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border border-subtle bg-surface-input hover:border-strong text-content font-medium"
              >
                {t('firmware:customBuild.copyCurrentJson')}
              </button>
              <button
                type="button"
                onClick={handleExportCurrentSelectionDownload}
                className="px-2.5 py-1.5 rounded-lg border border-subtle bg-surface-input hover:border-strong text-content font-medium"
              >
                {t('firmware:customBuild.downloadJson')}
              </button>
              {userPresets.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void handleExportCurrentAsJson(
                      userPresets,
                      t('firmware:customBuild.allSavedPresets', { count: userPresets.length })
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-subtle bg-surface-input hover:border-strong text-content font-medium"
                >
                  {t('firmware:customBuild.copyAllPresets', { count: userPresets.length })}
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-subtle bg-surface-input hover:border-strong text-content font-medium ml-auto"
              >
                {t('firmware:customBuild.importFile')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
            </div>

            <div className="flex gap-2">
              <textarea
                rows={2}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={t('firmware:customBuild.pasteJsonPlaceholder')}
                className="flex-1 px-2.5 py-1.5 bg-surface-input border border-subtle rounded-lg font-mono text-[11px] text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500 resize-none"
              />
              <button
                type="button"
                onClick={handleImportText}
                disabled={!importText.trim()}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold self-end"
              >
                {t('firmware:customBuild.importAction')}
              </button>
            </div>

            {shareFeedback && (
              <div
                className="text-[11px] font-medium"
                style={{
                  color:
                    shareFeedback.tone === 'success'
                      ? 'var(--status-success-fg)'
                      : 'var(--status-danger-fg)',
                }}
              >
                {shareFeedback.text}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Feature Checklist */}
      {isLoadingFeatures ? (
        <div className="flex items-center gap-2.5 text-content-secondary text-sm py-6 justify-center">
          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
          {t('firmware:customBuild.loadingFeatures')}
        </div>
      ) : featuresError ? (
        <div
          className="p-3 rounded-xl border text-xs"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'color-mix(in srgb, var(--status-danger) 35%, transparent)',
            color: 'var(--status-danger-fg)',
          }}
        >
          {featuresError}
        </div>
      ) : features.length > 0 ? (
        <div data-tour="custom-build-features" className="space-y-2.5">
          {/* Search + Filter Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <svg
                className="w-3.5 h-3.5 text-content-tertiary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                value={featureSearch}
                onChange={(e) => setFeatureSearch(e.target.value)}
                placeholder={t('firmware:customBuild.searchFeaturesPlaceholder', { count: features.length })}
                disabled={disabled}
                className="w-full pl-8 pr-3 py-1.5 bg-surface-input border border-subtle rounded-xl text-xs text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-surface-input border border-subtle text-[11px]">
              {(['all', 'enabled', 'modified'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                    filterMode === mode
                      ? 'bg-surface text-content shadow-sm'
                      : 'text-content-secondary hover:text-content'
                  }`}
                >
                  {mode === 'all'
                    ? t('firmware:customBuild.filterAll')
                    : mode === 'enabled'
                      ? `${t('firmware:customBuild.filterEnabled')} (${selectedFeatures.size})`
                      : `${t('firmware:customBuild.filterModified')} (${modifiedCount})`}
                </button>
              ))}
            </div>

            {modifiedCount > 0 && (
              <button
                type="button"
                onClick={resetFeaturesToDefaults}
                disabled={disabled}
                className="px-2.5 py-1.5 rounded-xl border border-subtle bg-surface-input text-[11px] font-medium text-content-secondary hover:text-content hover:border-strong transition-colors"
              >
                {t('firmware:customBuild.resetDefaults')}
              </button>
            )}
          </div>

          {/* Summary Diff Line + Dependency Toast */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-content-secondary">
            <div className="flex items-center gap-2 font-mono">
              <span>
                {t('firmware:customBuild.enabledSummary', {
                  enabled: selectedFeatures.size,
                  total: features.length,
                })}
              </span>
              {modifiedCount > 0 && (
                <span className="font-sans text-content-secondary">
                  ({t('firmware:customBuild.changedFromDefaults', { count: modifiedCount })})
                </span>
              )}
            </div>
            {lastDependencyNote && (
              <span
                className="text-[11px] px-2 py-0.5 rounded-md"
                style={{
                  backgroundColor: 'var(--status-info-bg)',
                  color: 'var(--status-info-fg)',
                }}
              >
                {lastDependencyNote.type === 'enabled'
                  ? t('firmware:customBuild.depsAutoEnabled', {
                      feature: lastDependencyNote.featureId,
                      deps: lastDependencyNote.relatedIds.slice(0, 4).join(', '),
                    })
                  : t('firmware:customBuild.depsAutoDisabled', {
                      feature: lastDependencyNote.featureId,
                      deps: lastDependencyNote.relatedIds.slice(0, 4).join(', '),
                    })}
              </span>
            )}
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                selectedCategory === 'ALL'
                  ? 'shadow-sm'
                  : 'bg-surface-input border-subtle text-content-secondary hover:text-content'
              }`}
              style={
                selectedCategory === 'ALL'
                  ? {
                      backgroundColor: 'var(--status-info-bg)',
                      borderColor: 'var(--status-info)',
                      color: 'var(--status-info-fg)',
                    }
                  : undefined
              }
            >
              {t('firmware:customBuild.allCategories')} ({features.length})
            </button>
            {categories.map((cat) => {
              const active = selectedCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'shadow-sm'
                      : 'bg-surface-input border-subtle text-content-secondary hover:text-content'
                  }`}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--status-info-bg)',
                          borderColor: 'var(--status-info)',
                          color: 'var(--status-info-fg)',
                        }
                      : undefined
                  }
                >
                  {cat.name}{' '}
                  <span className="font-mono opacity-70">
                    {cat.enabled}/{cat.total}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Grouped Feature Rows */}
          <div className="rounded-xl border border-subtle bg-surface-input/40 max-h-[340px] overflow-y-auto divide-y divide-subtle">
            {totalShownFeatures === 0 ? (
              <div className="p-6 text-center text-xs text-content-tertiary">
                {t('firmware:customBuild.noMatchingFeatures')}
              </div>
            ) : (
              groupedFeatures.map(([catName, catFeatures]) => (
                <div key={catName}>
                  <div className="sticky top-0 z-10 px-3 py-1.5 bg-surface-raised/95 backdrop-blur-sm border-b border-subtle flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-content-secondary">
                      {catName}
                    </span>
                    <span className="text-[10px] font-mono text-content-tertiary">
                      {catFeatures.filter((f) => selectedFeatures.has(f.id)).length}/{catFeatures.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-subtle/40">
                    {catFeatures.map((feat) => {
                      const checked = selectedFeatures.has(feat.id);
                      const isAdded = checked && !feat.defaultEnabled;
                      const isRemoved = !checked && feat.defaultEnabled;
                      return (
                        <label
                          key={feat.id}
                          className="flex items-start gap-2.5 px-3 py-2 bg-surface hover:bg-surface-input/70 cursor-pointer transition-colors"
                          title={feat.description || feat.name}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFeature(feat.id)}
                            disabled={disabled}
                            className="mt-0.5 rounded border bg-surface-input text-blue-500 focus:ring-blue-500 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-medium text-content leading-tight break-words">
                                {feat.name}
                              </span>
                              {isAdded && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase"
                                  style={{
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-fg)',
                                  }}
                                >
                                  +{t('firmware:customBuild.addedTag')}
                                </span>
                              )}
                              {isRemoved && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase"
                                  style={{
                                    backgroundColor: 'var(--status-warn-bg)',
                                    color: 'var(--status-warn-fg)',
                                  }}
                                >
                                  -{t('firmware:customBuild.removedTag')}
                                </span>
                              )}
                            </div>
                            {(feat.description || feat.dependencies.length > 0) && (
                              <div className="text-[10px] text-content-tertiary leading-snug mt-0.5 line-clamp-2">
                                {feat.description}
                                {feat.dependencies.length > 0 && (
                                  <span className="font-mono opacity-80">
                                    {feat.description ? ' | ' : ''}
                                    {t('firmware:customBuild.requiresPrefix')} {feat.dependencies.join(', ')}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
