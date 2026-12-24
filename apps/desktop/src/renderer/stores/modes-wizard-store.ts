/**
 * Modes Wizard Store
 *
 * Manages state for the Betaflight/iNav modes configuration wizard.
 * Includes RC polling for live transmitter feedback.
 */

import { create } from 'zustand';
import { t } from '../../shared/i18n/index.js';
import type { MSPModeRange } from '@ardudeck/msp-ts';
import { PRESETS, type ModePreset } from '../components/modes/presets/mode-presets';
import { useSettingsStore } from './settings-store';
import { preferredRcChannels } from './pseudo-tx-store';
import { useConnectionStore } from './connection-store';
import { modeSlotCount } from '../components/modes/mode-slots';

// Wizard steps
export type WizardStep =
  | 'welcome'
  | 'transmitter'
  | 'mode-config'
  | 'review';

// View mode
export type ViewMode = 'wizard' | 'advanced';

/**
 * Dynamic box name mapping from FC
 * Maps permanent box ID to name
 */
export interface BoxNameMapping {
  [boxId: number]: string;
}

interface ModesWizardState {
  // View mode
  viewMode: ViewMode;
  isWizardOpen: boolean;

  // Wizard state
  currentStep: WizardStep;
  selectedPreset: ModePreset | null;
  isCustomSetup: boolean;

  // Mode being configured in wizard (index into preset's wizardModes)
  currentModeIndex: number;

  // Pending mode configurations (working copy)
  pendingModes: MSPModeRange[];

  // Original modes from FC (for comparison/reset)
  originalModes: MSPModeRange[];

  // Dynamic box names from FC (maps boxId to name)
  boxNameMapping: BoxNameMapping;

  // Live RC channel values (polled from FC)
  rcChannels: number[];
  isPollingRc: boolean;
  rcPollInterval: ReturnType<typeof setInterval> | null;

  // Loading/saving state
  isLoading: boolean;
  isSaving: boolean;
  saveError: string | null;
  loadError: string | null;
  lastSaveSuccess: boolean; // True after successful save, reset on wizard open

  // Transmitter check state
  transmitterConfirmed: boolean;
  channelsDetected: boolean[];
  rcChannelBaseline: number[] | null;

  // Actions - View
  setViewMode: (mode: ViewMode) => void;
  openWizard: () => void;
  closeWizard: () => void;

  // Actions - Wizard Navigation
  setStep: (step: WizardStep) => void;
  nextStep: () => void;
  prevStep: () => void;
  setCurrentModeIndex: (index: number) => void;

  // Actions - Preset
  selectPreset: (presetId: string) => void;
  startCustomSetup: () => void;

  // Actions - Mode Configuration
  updateModeConfig: (index: number, updates: Partial<MSPModeRange>) => void;
  addMode: (boxId: number, auxChannel?: number) => void;
  removeMode: (index: number) => void;
  resetToOriginal: () => void;

  // Actions - RC Polling
  startRcPolling: () => void;
  stopRcPolling: () => void;
  updateRcChannels: (channels: number[]) => void;

  // Actions - FC Communication
  loadFromFC: () => Promise<void>;
  saveToFC: () => Promise<boolean>;

  // Computed - Check if modes have unsaved changes
  hasChanges: () => boolean;

  // Actions - Transmitter Check
  setTransmitterConfirmed: (confirmed: boolean) => void;
  updateChannelDetected: (channelIndex: number, detected: boolean) => void;

  // Actions - Reset
  reset: () => void;

  // Helper - Get mode name by boxId (uses dynamic mapping, falls back to boxId)
  getModeName: (boxId: number) => string;
}

// Step order for navigation
const STEP_ORDER: WizardStep[] = ['welcome', 'transmitter', 'mode-config', 'review'];

export const useModesWizardStore = create<ModesWizardState>((set, get) => ({
  // Initial state
  viewMode: useSettingsStore.getState().uiVisibility.defaultAdvancedViews ? 'advanced' : 'wizard',
  isWizardOpen: false,

  currentStep: 'welcome',
  selectedPreset: null,
  isCustomSetup: false,

  currentModeIndex: 0,

  pendingModes: [],
  originalModes: [],
  boxNameMapping: {},

  rcChannels: Array(16).fill(1500),
  isPollingRc: false,
  rcPollInterval: null,

  isLoading: false,
  isSaving: false,
  saveError: null,
  loadError: null,
  lastSaveSuccess: false,

  transmitterConfirmed: false,
  channelsDetected: Array(8).fill(false),
  rcChannelBaseline: null,

  // View actions
  setViewMode: (mode) => set({ viewMode: mode }),

  openWizard: () => {
    set({
      isWizardOpen: true,
      currentStep: 'welcome',
      selectedPreset: null,
      isCustomSetup: false,
      currentModeIndex: 0,
      transmitterConfirmed: false,
      channelsDetected: Array(8).fill(false),
      rcChannelBaseline: null,
      saveError: null,
      lastSaveSuccess: false,
    });
    // Load current modes from FC
    get().loadFromFC();
  },

  closeWizard: () => {
    get().stopRcPolling();
    set({ isWizardOpen: false });
  },

  // Wizard navigation
  setStep: (step) => set({ currentStep: step }),

  nextStep: () => {
    const { currentStep, selectedPreset, currentModeIndex, isCustomSetup } = get();
    const currentIndex = STEP_ORDER.indexOf(currentStep);

    if (currentStep === 'mode-config' && selectedPreset && !isCustomSetup) {
      // Check if there are more modes to configure
      if (currentModeIndex < selectedPreset.wizardModes.length - 1) {
        set({ currentModeIndex: currentModeIndex + 1 });
        return;
      }
    }

    if (currentIndex < STEP_ORDER.length - 1) {
      set({
        currentStep: STEP_ORDER[currentIndex + 1],
        currentModeIndex: 0,
      });
    }
  },

  prevStep: () => {
    const { currentStep, currentModeIndex } = get();
    const currentIndex = STEP_ORDER.indexOf(currentStep);

    if (currentStep === 'mode-config' && currentModeIndex > 0) {
      set({ currentModeIndex: currentModeIndex - 1 });
      return;
    }

    if (currentIndex > 0) {
      set({ currentStep: STEP_ORDER[currentIndex - 1] });
    }
  },

  setCurrentModeIndex: (index) => set({ currentModeIndex: index }),

  // Preset actions
  selectPreset: (presetId) => {
    const preset = PRESETS[presetId];
    if (preset) {
      set({
        selectedPreset: preset,
        isCustomSetup: false,
        pendingModes: [...preset.modes],
        currentModeIndex: 0,
      });
    }
  },

  startCustomSetup: () => {
    set({
      selectedPreset: null,
      isCustomSetup: true,
      pendingModes: [],
      currentModeIndex: 0,
    });
  },

  // Mode configuration
  updateModeConfig: (index, updates) => {
    const { pendingModes } = get();
    const updated = [...pendingModes];
    if (updated[index]) {
      updated[index] = { ...updated[index], ...updates };
      set({ pendingModes: updated });
    }
  },

  addMode: (boxId, auxChannel = 0) => {
    const { pendingModes } = get();
    const newMode: MSPModeRange = {
      boxId,
      auxChannel,
      rangeStart: 1800,
      rangeEnd: 2100,
    };
    set({ pendingModes: [...pendingModes, newMode] });
  },

  removeMode: (index) => {
    const { pendingModes } = get();
    set({ pendingModes: pendingModes.filter((_, i) => i !== index) });
  },

  resetToOriginal: () => {
    const { originalModes } = get();
    set({ pendingModes: [...originalModes] });
  },

  // RC Polling
  startRcPolling: () => {
    const { isPollingRc, rcPollInterval } = get();
    if (isPollingRc || rcPollInterval) return;

    // BSOD FIX: Track if a request is in progress to prevent stacking
    let rcPollPending = false;

    const interval = setInterval(async () => {
      // BSOD FIX: Skip if previous request still pending (FC slow to respond)
      if (rcPollPending) return;

      rcPollPending = true;
      try {
        // The handset switch is checked FIRST, not as a fallback. Under SITL (and with any
        // responding FC) `mspGetRc` returns channels, so a fallback-only path would never fire
        // and the switch would silently do nothing.
        const pseudo = preferredRcChannels(undefined);
        if (pseudo.source === 'pseudo') {
          get().updateRcChannels(pseudo.channels);
        } else {
          const result = await window.electronAPI?.mspGetRc();
          if (result?.channels) get().updateRcChannels(result.channels);
        }
      } catch {
        // Silently ignore polling errors
      } finally {
        rcPollPending = false;
      }
    }, 100); // 10Hz polling

    set({ isPollingRc: true, rcPollInterval: interval });
  },

  stopRcPolling: () => {
    const { rcPollInterval } = get();
    if (rcPollInterval) {
      clearInterval(rcPollInterval);
      set({ isPollingRc: false, rcPollInterval: null });
    }
  },

  updateRcChannels: (channels) => {
    const { channelsDetected, rcChannelBaseline } = get();

    // Capture baseline from first reading
    if (!rcChannelBaseline) {
      set({ rcChannels: channels, rcChannelBaseline: [...channels] });
      return;
    }

    const newDetected = [...channelsDetected];

    // Detect significant movement from baseline (not fixed 1500)
    for (let i = 0; i < Math.min(channels.length, 8); i++) {
      const baseline = rcChannelBaseline[i] ?? 1500;
      const delta = Math.abs(channels[i]! - baseline);
      if (delta > 50) {
        newDetected[i] = true;
      }
    }

    set({ rcChannels: channels, channelsDetected: newDetected });
  },

  // FC Communication
  loadFromFC: async () => {
    set({ isLoading: true, loadError: null });
    try {
      // Fetch modes, box names, and box IDs
      // These go through the MSP mutex so they serialize properly
      let modes = await window.electronAPI?.mspGetModeRanges();
      let boxNames = await window.electronAPI?.mspGetBoxNames();
      let boxIds = await window.electronAPI?.mspGetBoxIds();

      // Retry once if any failed - FC may need settling time after connection
      if (!modes || !boxNames || !boxIds) {
        await new Promise(r => setTimeout(r, 1000));
        if (!modes) modes = await window.electronAPI?.mspGetModeRanges();
        if (!boxNames) boxNames = await window.electronAPI?.mspGetBoxNames();
        if (!boxIds) boxIds = await window.electronAPI?.mspGetBoxIds();
      }

      // Build box name mapping from boxIds -> boxNames
      const boxNameMapping: BoxNameMapping = {};
      if (boxNames && boxIds) {
        const count = Math.min(boxNames.length, boxIds.length);
        for (let i = 0; i < count; i++) {
          boxNameMapping[boxIds[i]!] = boxNames[i]!;
        }
      }

      if (modes) {
        // Filter out empty modes (rangeStart === rangeEnd)
        const validModes = (modes as MSPModeRange[]).filter(
          (m) => m.rangeStart !== m.rangeEnd
        );
        // Don't overwrite pendingModes if user already selected a preset
        // (loadFromFC runs async and can complete after preset selection)
        const { selectedPreset } = get();
        set({
          originalModes: validModes,
          ...(selectedPreset ? {} : { pendingModes: [...validModes] }),
          boxNameMapping,
          isLoading: false,
        });
      } else {
        set({ isLoading: false, loadError: t('stores:modesWizardStore.loadFromFcFailed'), boxNameMapping });
      }
    } catch (error) {
      set({
        isLoading: false,
        loadError: error instanceof Error ? error.message : t('stores:modesWizardStore.loadFailed'),
      });
    }
  },

  // Check if modes have unsaved changes (compare pending vs original)
  hasChanges: () => {
    const { pendingModes, originalModes } = get();
    if (pendingModes.length !== originalModes.length) return true;
    return pendingModes.some((pending, i) => {
      const original = originalModes[i]!;
      return (
        pending.boxId !== original.boxId ||
        pending.auxChannel !== original.auxChannel ||
        pending.rangeStart !== original.rangeStart ||
        pending.rangeEnd !== original.rangeEnd
      );
    });
  },

  saveToFC: async () => {
    const { pendingModes } = get();
    set({ isSaving: true, saveError: null });

    // Stop RC polling during save to prevent MSP/CLI interleaving
    get().stopRcPolling();

    try {

      // First, clear every mode slot by setting empty ranges
      const slots = modeSlotCount(useConnectionStore.getState().connectionState.fcVariant);
      for (let i = 0; i < slots; i++) {
        const success = await window.electronAPI?.mspSetModeRange(i, {
          boxId: 0,
          auxChannel: 0,
          rangeStart: 900,
          rangeEnd: 900, // Same start/end = disabled
        });
        if (!success) {
          throw new Error(t('stores:modesWizardStore.clearSlotFailed', { i }));
        }
      }

      // Set new modes
      for (let i = 0; i < pendingModes.length; i++) {
        const mode = pendingModes[i]!;
        const success = await window.electronAPI?.mspSetModeRange(i, mode);
        if (!success) {
          throw new Error(t('stores:modesWizardStore.setModeFailed', { i }));
        }
      }

      // Save to EEPROM
      const eepromSuccess = await window.electronAPI?.mspSaveEeprom();
      if (!eepromSuccess) {
        throw new Error(t('stores:modesWizardStore.eepromSaveFailed'));
      }

      set({
        isSaving: false,
        originalModes: [...pendingModes],
        lastSaveSuccess: true,
      });

      // Resume RC polling if wizard is still open
      if (get().isWizardOpen) {
        get().startRcPolling();
      }

      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('stores:modesWizardStore.saveFailed');
      console.error('[ModesWizard] Save failed:', msg);
      set({
        isSaving: false,
        saveError: msg,
      });

      // Resume RC polling if wizard is still open
      if (get().isWizardOpen) {
        get().startRcPolling();
      }

      return false;
    }
  },

  // Transmitter check
  setTransmitterConfirmed: (confirmed) => set({ transmitterConfirmed: confirmed }),

  updateChannelDetected: (channelIndex, detected) => {
    const { channelsDetected } = get();
    const updated = [...channelsDetected];
    updated[channelIndex] = detected;
    set({ channelsDetected: updated });
  },

  // Reset
  reset: () => {
    get().stopRcPolling();
    set({
      viewMode: useSettingsStore.getState().uiVisibility.defaultAdvancedViews ? 'advanced' : 'wizard',
      isWizardOpen: false,
      currentStep: 'welcome',
      selectedPreset: null,
      isCustomSetup: false,
      currentModeIndex: 0,
      pendingModes: [],
      originalModes: [],
      boxNameMapping: {},
      rcChannels: Array(16).fill(1500),
      isPollingRc: false,
      rcPollInterval: null,
      isLoading: false,
      isSaving: false,
      saveError: null,
      loadError: null,
      lastSaveSuccess: false,
      transmitterConfirmed: false,
      channelsDetected: Array(8).fill(false),
      rcChannelBaseline: null,
    });
  },

  // Helper - Get mode name by boxId (uses dynamic mapping from FC)
  getModeName: (boxId: number) => {
    const { boxNameMapping } = get();
    return boxNameMapping[boxId] || `Mode ${boxId}`;
  },
}));

// Selector hooks for common state slices
export const useCurrentPreset = () => useModesWizardStore((s) => s.selectedPreset);
export const useRcChannels = () => useModesWizardStore((s) => s.rcChannels);
export const usePendingModes = () => useModesWizardStore((s) => s.pendingModes);
export const useIsWizardOpen = () => useModesWizardStore((s) => s.isWizardOpen);
export const useBoxNameMapping = () => useModesWizardStore((s) => s.boxNameMapping);
export const useGetModeName = () => useModesWizardStore((s) => s.getModeName);
