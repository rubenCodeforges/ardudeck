import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { useFirmwareStore, type BoardInfo } from '../../stores/firmware-store';
import { useConnectionStore } from '../../stores/connection-store';
import type { FirmwareVehicleType, FirmwareSource, FlashState } from '../../../shared/firmware-types';
import { FIRMWARE_SOURCE_NAMES, KNOWN_BOARDS, firmwareSourceName } from '../../../shared/firmware-types';
import { flashRoute, fullEraseMode, hasBootloaderImage, type FullEraseMode } from '../../../shared/flash-route';
import { firmwareSourceRegistry } from '../../modules/module-extension-registries';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { BoardPicker } from './BoardPicker';
import { BootPadWizard } from './BootPadWizard';
import { RadioSdView } from './RadioSdView';
import { ElrsView } from './ElrsView';
import { CustomBuildPanel } from './CustomBuildPanel';
import { computeFeatureDiff } from './custom-build-presets';
import { useCustomBuildStore } from '../../stores/custom-build-store';
import { CUSTOM_BUILD_BASE_URL } from '../../../shared/custom-build-types';
import { formatPortDisplayName } from '../../utils/usb-device-names';
import { ui } from '../ui/ui-hooks';

interface FlashLogEntry {
  id: number;
  time: string;
  level: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

function formatClock(d: Date): string {
  return d.toTimeString().slice(0, 8);
}

/**
 * Get suggested boards based on detected MCU type
 */
function getSuggestedBoards(mcuType: string): BoardInfo[] {
  const suggested: BoardInfo[] = [];
  const mcuFamily = mcuType.replace('STM32', '').split('/')[0]!; // e.g., "F405" from "STM32F405/407"

  for (const [key, board] of Object.entries(KNOWN_BOARDS)) {
    if (board.mcuType?.includes(mcuFamily) && !board.inBootloader && board.boardId !== 'unknown') {
      suggested.push({
        id: board.boardId || key,
        name: board.name || 'Unknown', // i18n-exempt
        category: getCategoryFromBoard(board.name || ''),
        isPopular: isPopularBoard(board.name || ''),
      });
    }
  }

  return suggested;
}

function getCategoryFromBoard(name: string): string {
  if (name.includes('Cube')) return 'Cube';
  if (name.includes('Pixhawk')) return 'Pixhawk';
  if (name.includes('SpeedyBee')) return 'SpeedyBee';
  if (name.includes('Matek')) return 'Matek';
  if (name.includes('Kakute')) return 'Holybro';
  if (name.includes('APM')) return 'Legacy (AVR)'; // i18n-exempt
  return 'Other';
}

function isPopularBoard(name: string): boolean {
  const popular = ['CubeOrange', 'CubeBlack', 'Pixhawk 4', 'Pixhawk 6', 'Matek F405', 'Matek H743'];
  return popular.some((p) => name.includes(p));
}

function SectionBadge({ step, label }: { step: string; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-mono font-semibold shrink-0"
        style={{
          backgroundColor: 'var(--status-info-bg)',
          color: 'var(--status-info-fg)',
        }}
      >
        {step}
      </span>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary">
        {label}
      </span>
    </div>
  );
}

/**
 * Suggested boards component - shows when MCU is detected via bootloader
 */
function SuggestedBoards({
  mcuType,
  onSelectBoard,
  disabled,
}: {
  mcuType: string;
  onSelectBoard: (board: BoardInfo) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const suggested = useMemo(() => getSuggestedBoards(mcuType), [mcuType]);

  if (suggested.length === 0) {
    return (
      <div
        className="mt-3 p-3 rounded-xl border text-sm"
        style={{
          backgroundColor: 'var(--status-warn-bg)',
          borderColor: 'color-mix(in srgb, var(--status-warn) 35%, transparent)',
          color: 'var(--status-warn-fg)',
        }}
      >
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          <span>{t('firmware:firmwareFlashView.detectedNoBoards', { mcu: mcuType })}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="mt-3 p-3.5 rounded-xl border"
      style={{
        backgroundColor: 'var(--status-info-bg)',
        borderColor: 'color-mix(in srgb, var(--status-info) 35%, transparent)',
      }}
    >
      <div className="text-xs font-medium mb-2.5 flex items-center gap-2" style={{ color: 'var(--status-info-fg)' }}>
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
        <span>{t('firmware:firmwareFlashView.detectedSelectBoard', { mcu: mcuType })}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {suggested.map((board) => (
          <button
            key={board.id}
            onClick={() => onSelectBoard(board)}
            disabled={disabled}
            className="px-2.5 py-1.5 bg-surface-input hover:bg-surface-raised border border-subtle hover:border-strong rounded-lg text-xs font-medium text-content transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {board.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Serial port picker component - for manual port selection and STM32 probing
 */
function SerialPortPicker({
  ports,
  isLoading,
  isProbing,
  onRefresh,
  onProbe,
  disabled,
}: {
  ports: Array<{ path: string; manufacturer?: string; vendorId?: string; productId?: string; friendlyName?: string }>;
  isLoading: boolean;
  isProbing: boolean;
  onRefresh: () => void;
  onProbe: (port: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    onRefresh();
  }, []);

  return (
    <div className="mt-4 pt-4 border-t border-subtle">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-xs font-semibold uppercase tracking-wider text-content-tertiary">
          {t('common:serialPorts')}
        </span>
        <button
          {...ui('button', { variant: 'secondary' })}
          onClick={onRefresh}
          disabled={isLoading || disabled}
          className="px-2.5 py-1 text-xs text-content-secondary hover:text-content bg-surface-raised rounded-md border border-subtle transition-colors disabled:opacity-50"
        >
          {isLoading ? t('firmware:firmwareFlashView.scanning') : t('common:refresh')}
        </button>
      </div>

      {ports.length === 0 ? (
        <div className="text-content-tertiary text-xs py-2">
          {isLoading ? t('firmware:firmwareFlashView.scanningPorts') : t('firmware:firmwareFlashView.noPorts')}
        </div>
      ) : (
        <div className="space-y-1.5">
          {ports.map((port) => (
            <div
              key={port.path}
              className="flex items-center justify-between gap-2 px-3 py-2 bg-surface-input rounded-lg border border-subtle"
            >
              <div className="flex-1 min-w-0">
                <div className="text-content text-xs font-mono truncate">{formatPortDisplayName(port)}</div>
              </div>
              <button
                {...ui('button', { variant: 'primary' })}
                onClick={() => onProbe(port.path)}
                disabled={isProbing || disabled}
                className="px-2.5 py-1 text-xs bg-blue-600 hover:bg-blue-500 disabled:bg-surface-raised disabled:text-content-tertiary text-white rounded-md transition-colors flex items-center gap-1.5 shrink-0"
              >
                {isProbing ? (
                  <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                  </svg>
                )}
                {t('firmware:firmwareFlashView.probeStm32')}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2 text-content-tertiary text-[11px]">
        {t('firmware:firmwareFlashView.probeHint')}
      </div>
    </div>
  );
}

/**
 * Pre-flash checklist for bootloader mode
 */
function BootloaderChecklist({
  canFlash,
  isConnected,
  onReady,
}: {
  canFlash: boolean;
  isConnected: boolean;
  onReady: () => void;
}) {
  const { t } = useTranslation();
  const [jumperRemoved, setJumperRemoved] = useState(false);
  const [boardSelected, setBoardSelected] = useState(false);

  const allChecked = jumperRemoved && boardSelected;

  return (
    <div
      className="p-4 rounded-xl border space-y-3"
      style={{
        backgroundColor: 'var(--status-warn-bg)',
        borderColor: 'color-mix(in srgb, var(--status-warn) 40%, transparent)',
      }}
    >
      <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: 'var(--status-warn-fg)' }}>
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        {t('firmware:firmwareFlashView.bootloaderModeTitle')}
      </div>

      <p className="text-content-secondary text-xs leading-relaxed">
        {t('firmware:firmwareFlashView.bootloaderModeDesc')}
      </p>

      <div className="space-y-2.5">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={boardSelected}
            onChange={(e) => setBoardSelected(e.target.checked)}
            className="mt-0.5 rounded border bg-surface-input text-emerald-500 focus:ring-emerald-500"
          />
          <div>
            <span className="text-xs font-medium text-content">
              {t('firmware:firmwareFlashView.checkBoardSelected')}
            </span>
            <p className="text-content-secondary text-[11px] mt-0.5 leading-snug">
              {t('firmware:firmwareFlashView.checkBoardSelectedHint')}
            </p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={jumperRemoved}
            onChange={(e) => setJumperRemoved(e.target.checked)}
            className="mt-0.5 rounded border bg-surface-input text-emerald-500 focus:ring-emerald-500"
          />
          <div>
            <span className="text-xs font-medium text-content">
              {t('firmware:firmwareFlashView.checkJumperRemoved')}
            </span>
            <p className="text-content-secondary text-[11px] mt-0.5 leading-snug">
              {t('firmware:firmwareFlashView.checkJumperRemovedHint')}
            </p>
          </div>
        </label>
      </div>

      <div
        className="p-2.5 rounded-lg border text-[11px] leading-relaxed"
        style={{
          backgroundColor: 'var(--status-info-bg)',
          borderColor: 'color-mix(in srgb, var(--status-info) 30%, transparent)',
          color: 'var(--status-info-fg)',
        }}
      >
        <Trans i18nKey="firmware:firmwareFlashView.recoveryNote" components={{ b: <strong className="font-semibold" /> }} />
      </div>

      <button
        {...ui('button', { variant: 'primary' })}
        onClick={onReady}
        disabled={!canFlash || !allChecked}
        className={`w-full px-4 py-2.5 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
          canFlash && allChecked
            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
            : 'bg-surface-raised text-content-tertiary cursor-not-allowed'
        }`}
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
        {!allChecked
          ? t('firmware:firmwareFlashView.completeChecklist')
          : isConnected
            ? t('firmware:firmwareFlashView.disconnectFirst')
            : t('firmware:firmwareFlashView.startFlashing')}
      </button>

      {allChecked && isConnected && (
        <p className="text-[11px] text-center" style={{ color: 'var(--status-warn-fg)' }}>
          {t('firmware:firmwareFlashView.stillConnected')}
        </p>
      )}
    </div>
  );
}

/**
 * Stylized flight controller MCU schematic illustration for the target dock.
 */
function ControllerChipGraphic({
  tone,
  pulsing,
}: {
  tone: 'idle' | 'ready' | 'warn' | 'active' | 'success' | 'error';
  pulsing: boolean;
}) {
  const accent =
    tone === 'success'
      ? 'var(--status-success)'
      : tone === 'ready'
        ? 'var(--status-success)'
        : tone === 'active'
          ? 'var(--status-info)'
          : tone === 'warn'
            ? 'var(--status-warn)'
            : tone === 'error'
              ? 'var(--status-danger)'
              : 'var(--text-tertiary)';

  return (
    <div
      className="relative w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 transition-colors"
      style={{
        backgroundColor:
          tone === 'idle'
            ? 'var(--bg-surface-raised)'
            : `color-mix(in srgb, ${accent} 14%, var(--bg-input))`,
        borderColor:
          tone === 'idle'
            ? 'var(--border-default)'
            : `color-mix(in srgb, ${accent} 45%, transparent)`,
        color: accent,
      }}
    >
      <svg className={`w-7 h-7 ${pulsing ? 'animate-pulse' : ''}`} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth={1.6}>
        <rect x="8" y="8" width="16" height="16" rx="3" />
        <rect x="12" y="12" width="8" height="8" rx="1.5" fill="currentColor" fillOpacity={0.18} />
        <path strokeLinecap="round" d="M12 4v4M16 4v4M20 4v4M12 24v4M16 24v4M20 24v4M4 12h4M4 16h4M4 20h4M24 12h4M24 16h4M24 20h4" />
      </svg>
      <span
        className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ring-2 ring-[var(--bg-surface-solid)] ${pulsing ? 'animate-ping' : ''}`}
        style={{ backgroundColor: accent }}
      />
      <span
        className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ring-2 ring-[var(--bg-surface-solid)]"
        style={{ backgroundColor: accent }}
      />
    </div>
  );
}

const FLASH_STAGES: Array<{ id: string; labelKey: string; states: FlashState[] }> = [
  { id: 'download', labelKey: 'firmware:firmwareFlashView.stageDownload', states: ['fetching-manifest', 'downloading', 'preparing'] },
  { id: 'bootloader', labelKey: 'firmware:firmwareFlashView.stageBootloader', states: ['entering-bootloader'] },
  { id: 'erase', labelKey: 'firmware:firmwareFlashView.stageErase', states: ['erasing'] },
  { id: 'write', labelKey: 'firmware:firmwareFlashView.stageWrite', states: ['flashing'] },
  { id: 'verify', labelKey: 'firmware:firmwareFlashView.stageVerify', states: ['verifying', 'rebooting'] },
];

function stageIndexFor(state: FlashState): number {
  if (state === 'complete') return FLASH_STAGES.length;
  return FLASH_STAGES.findIndex((s) => s.states.includes(state));
}

// Vehicle icons: unified 24x24 optical grid and stroke weight across all 7 types
const VEHICLE_ICONS: Record<FirmwareVehicleType, React.ReactNode> = {
  copter: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5.5" cy="5.5" r="3.2" />
      <circle cx="18.5" cy="5.5" r="3.2" />
      <circle cx="5.5" cy="18.5" r="3.2" />
      <circle cx="18.5" cy="18.5" r="3.2" />
      <path d="M7.8 7.8 10 10m6.2-2.2L14 10m-6.2 6.2L10 14m6.2 2.2L14 14" />
      <rect x="9.5" y="9" width="5" height="6" rx="1.5" fill="currentColor" fillOpacity={0.2} />
    </svg>
  ),
  heli: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 5.5h18M12 5.5V9" />
      <path d="M8.5 9h6.5a4.5 4.5 0 0 1 4.5 4.5v.5a2 2 0 0 1-2 2h-7a3.5 3.5 0 0 1-3.5-3.5V10.5A1.5 1.5 0 0 1 8.5 9Z" fill="currentColor" fillOpacity={0.2} />
      <path d="M7 12.5H2.5M2.5 10.2v4.6M10 16l-1.5 3M16.5 16l1.5 3M6.5 19h13.5" />
    </svg>
  ),
  plane: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path
        d="M21 12c0 .9-1.2 1.6-2.8 1.6h-3.7l-3.8 6.4H8.6l1.9-6.4H6.4l-1.8 2.4H3l1-4-1-4h1.6l1.8 2.4h4.1L8.6 4h2.1l3.8 6.4h3.7C19.8 10.4 21 11.1 21 12Z"
        fill="currentColor"
        fillOpacity={0.2}
      />
    </svg>
  ),
  vtol: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12h18" />
      <path d="M12 4.5v15" />
      <path d="M10.2 18.5h3.6" />
      <path d="M6 7.5v9M18 7.5v9" />
      <circle cx="6" cy="6.5" r="2.1" fill="currentColor" fillOpacity={0.2} />
      <circle cx="18" cy="6.5" r="2.1" fill="currentColor" fillOpacity={0.2} />
      <circle cx="6" cy="17.5" r="2.1" fill="currentColor" fillOpacity={0.2} />
      <circle cx="18" cy="17.5" r="2.1" fill="currentColor" fillOpacity={0.2} />
    </svg>
  ),
  rover: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="8" width="16" height="7.5" rx="2" fill="currentColor" fillOpacity={0.2} />
      <circle cx="7.5" cy="17.2" r="2.6" fill="currentColor" fillOpacity={0.2} />
      <circle cx="16.5" cy="17.2" r="2.6" fill="currentColor" fillOpacity={0.2} />
      <path d="M15.5 8 17 4.2" />
      <circle cx="17.4" cy="3.8" r="1" fill="currentColor" />
    </svg>
  ),
  boat: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 12V7.5a1 1 0 0 1 1-1h5.2a1 1 0 0 1 .85.47L16.5 12" fill="currentColor" fillOpacity={0.18} />
      <path d="M2.5 12h19l-2.3 5.2a2.5 2.5 0 0 1-2.3 1.5H6.8a2.5 2.5 0 0 1-2.3-1.5L2.5 12Z" fill="currentColor" fillOpacity={0.2} />
      <path d="M3 21c1.8-.9 3.6-.9 5.4 0s3.6.9 5.4 0 3.6-.9 5.4 0" />
    </svg>
  ),
  sub: (
    <svg viewBox="0 0 24 24" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="10" width="15" height="8" rx="4" fill="currentColor" fillOpacity={0.2} />
      <path d="M9.5 10V7.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V10" fill="currentColor" fillOpacity={0.2} />
      <path d="M12 6V3.5h2" />
      <path d="M18.5 14h2.5m0-2.5v5" />
      <circle cx="8" cy="14" r="1" fill="currentColor" />
      <circle cx="12" cy="14" r="1" fill="currentColor" />
    </svg>
  ),
};

const VEHICLE_TYPE_KEYS: Record<FirmwareVehicleType, string> = {
  copter: 'common:copter',
  heli: 'firmware:firmwareFlashView.heli',
  plane: 'common:plane',
  vtol: 'firmware:firmwareFlashView.vtol',
  rover: 'common:rover',
  boat: 'common:boat',
  sub: 'common:sub',
};

const FIRMWARE_SUPPORTED_VEHICLES: Record<FirmwareSource, FirmwareVehicleType[]> = {
  ardupilot: ['copter', 'heli', 'plane', 'vtol', 'rover', 'boat', 'sub'],
  px4: ['copter', 'plane', 'vtol', 'rover', 'boat', 'sub'],
  betaflight: ['copter'],
  inav: ['copter', 'plane', 'rover', 'boat'],
  custom: ['copter', 'heli', 'plane', 'vtol', 'rover', 'boat', 'sub'],
};

function getAvailableVehicleTypes(source: FirmwareSource): FirmwareVehicleType[] {
  return FIRMWARE_SUPPORTED_VEHICLES[source] || ['copter'];
}

const ERASE_HINT_KEYS: Record<FullEraseMode, string> = {
  unavailable: 'firmware:firmwareFlashView.fullChipEraseUnavailable',
  always: 'firmware:firmwareFlashView.fullChipEraseAlways',
  optional: 'firmware:firmwareFlashView.fullChipEraseOptional',
  'needs-bl-image': 'firmware:firmwareFlashView.fullChipEraseNeedsBl',
};

export function FirmwareFlashView() {
  const moduleSources = firmwareSourceRegistry.useEntries();
  const [moduleSourceKey, setModuleSourceKey] = useState<string | null>(null);
  const activeModuleSource = moduleSources.find((e) => `${e.slug}:${e.id}` === moduleSourceKey) ?? null;
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<'fc' | 'radio' | 'elrs'>('fc');
  const [logEntries, setLogEntries] = useState<FlashLogEntry[]>([]);
  const [logOpen, setLogOpen] = useState(false);
  const logSeqRef = useRef(0);
  const logEndRef = useRef<HTMLDivElement>(null);
  const customBuild = useCustomBuildStore();
  const customBuilderActive = customBuild.customBuilderActive;
  const setCustomBuilderActive = customBuild.setCustomBuilderActive;
  const [recentBuildsOpen, setRecentBuildsOpen] = useState(false);

  const store = useFirmwareStore();
  const {
    advancedMode,
    setAdvancedMode,
    detectedBoard,
    isDetecting,
    detectionError,
    selectedVehicleType,
    selectedSource,
    availableBoards,
    selectedBoard,
    isFetchingBoards,
    boardsError,
    boardSearchQuery,
    versionGroups,
    selectedVersionGroup,
    selectedVersion,
    isFetchingVersions,
    versionsError,
    includeBeta,
    includeDev,
    customFirmwarePath,
    flashState,
    flashProgress,
    flashError,
    detectBoard,
    setSelectedVehicleType,
    setSelectedSource,
    autoSetSource,
    setSelectedBoard,
    setSelectedVersionGroup,
    setSelectedVersion,
    setIncludeBeta,
    setIncludeDev,
    noRebootSequence,
    setNoRebootSequence,
    fullChipErase,
    setFullChipErase,
    fetchBoards,
    selectCustomFirmware,
    startFlash,
    flashLocalFile,
    abortFlash,
    setFlashProgress,
    setFlashError,
    reset,
    availablePorts,
    isLoadingPorts,
    isProbing,
    loadSerialPorts,
    probePort,
    showBootPadWizard,
    wizardBoardName,
    wizardFirmwareVersion,
    wizardFirmwareSource,
    openBootPadWizard,
    closeBootPadWizard,
    clearDetection,
    sourceExplicitlySet,
    postFlashState,
    postFlashMessage,
    postFlashError,
    startPostFlashConfig,
    unmatchedBoardWarning,
    clearUnmatchedBoardWarning,
  } = store;

  const { connectionState, disconnect } = useConnectionStore();
  // Only block flashing / warn when linked to a physical USB/serial FC,
  // never for TCP/UDP SITL or network links.
  const isSerialConnected =
    connectionState.isConnected &&
    (connectionState.transport === 'serial' || !!connectionState.portPath);
  const connectedBoardId = connectionState.boardId;
  const connectedProtocol = connectionState.protocol;
  const connectedFcVariant = connectionState.fcVariant;
  const connectedFirmware = connectionState.firmware;

  const appendLog = (level: FlashLogEntry['level'], text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setLogEntries((prev) => {
      if (prev.length > 0 && prev[prev.length - 1]!.text === trimmed && prev[prev.length - 1]!.level === level) {
        return prev;
      }
      logSeqRef.current += 1;
      const next = [...prev, { id: logSeqRef.current, time: formatClock(new Date()), level, text: trimmed }];
      return next.length > 120 ? next.slice(-120) : next;
    });
    setLogOpen(true);
  };

  // Exit Custom Build mode cleanly if user turns Advanced off
  useEffect(() => {
    if (!advancedMode && customBuilderActive) {
      setCustomBuilderActive(false);
    }
  }, [advancedMode, customBuilderActive]);

  // Route live custom build compiler logs straight into the Flash Log
  useEffect(() => {
    customBuild.setLogSink(appendLog);
    return () => {
      customBuild.setLogSink(null);
    };
  }, []);

  useEffect(() => {
    if (flashProgress?.message) {
      const level =
        flashProgress.state === 'complete'
          ? 'success'
          : flashProgress.state === 'error'
            ? 'error'
            : 'info';
      const suffix =
        flashProgress.progress > 0 && flashProgress.progress < 100
          ? ` (${Math.round(flashProgress.progress)}%)`
          : '';
      appendLog(level, `${flashProgress.message}${suffix}`);
    }
  }, [flashProgress?.state, flashProgress?.message]);

  useEffect(() => {
    if (flashError) appendLog('error', flashError.split('\n')[0] || flashError);
  }, [flashError]);

  useEffect(() => {
    if (detectionError) appendLog('warn', detectionError);
  }, [detectionError]);

  useEffect(() => {
    if (detectedBoard) {
      const parts = [
        detectedBoard.name && detectedBoard.name !== 'unknown' ? detectedBoard.name : detectedBoard.mcuType,
        detectedBoard.port || 'USB',
        detectedBoard.currentFirmware,
      ].filter(Boolean);
      appendLog('success', `${t('firmware:firmwareFlashView.connectedLabel')} ${parts.join(' · ')}`);
    }
  }, [detectedBoard?.port, detectedBoard?.boardId, detectedBoard?.inBootloader]);

  useEffect(() => {
    if (postFlashError) appendLog('error', postFlashError);
    else if (postFlashMessage) appendLog(postFlashState === 'complete' ? 'success' : 'info', postFlashMessage);
  }, [postFlashState, postFlashMessage, postFlashError]);

  useEffect(() => {
    if (logOpen) logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [logEntries.length, logOpen]);

  // Auto-detect board from connection if already connected over USB/serial
  useEffect(() => {
    if (isSerialConnected && connectedBoardId && !detectedBoard) {
      const boardInfo: BoardInfo = {
        id: connectedBoardId,
        name: connectedBoardId,
        category:
          connectedProtocol === 'msp'
            ? 'Betaflight/iNav' // i18n-exempt
            : connectedFirmware === 'px4'
              ? 'PX4'
              : 'ArduPilot',
      };
      setSelectedBoard(boardInfo);

      if (!sourceExplicitlySet) {
        if (connectedProtocol === 'msp') {
          if (connectedFcVariant === 'BTFL') {
            autoSetSource('betaflight');
          } else if (connectedFcVariant === 'INAV') {
            autoSetSource('inav');
          }
        } else if (connectedProtocol === 'mavlink') {
          autoSetSource(connectedFirmware === 'px4' ? 'px4' : 'ardupilot');
        }
      }
    }
  }, [isSerialConnected, connectedBoardId, connectedProtocol, connectedFcVariant, connectedFirmware, detectedBoard, sourceExplicitlySet, setSelectedBoard, autoSetSource]);

  useEffect(() => {
    if (selectedSource !== 'custom') {
      fetchBoards();
    }
  }, [selectedSource]);

  useEffect(() => {
    const unsubProgress = window.electronAPI?.onFlashProgress?.(setFlashProgress);
    const unsubComplete = window.electronAPI?.onFlashComplete?.((result) => {
      if (result.success) {
        const message = result.verified === false ? t('firmware:firmwareFlashView.writtenNotVerified') : t('common:flashComplete');
        setFlashProgress({ state: 'complete', progress: 100, message });
        startPostFlashConfig();
      } else {
        setFlashError(result.error || t('common:flashFailed'));
      }
    });
    const unsubError = window.electronAPI?.onFlashError?.(setFlashError);

    return () => {
      unsubProgress?.();
      unsubComplete?.();
      unsubError?.();
    };
  }, [setFlashProgress, setFlashError, startPostFlashConfig]);

  useEffect(() => {
    const availableTypes = getAvailableVehicleTypes(selectedSource);
    if (!availableTypes.includes(selectedVehicleType)) {
      setSelectedVehicleType(availableTypes[0]!);
    }
  }, [selectedSource, selectedVehicleType, setSelectedVehicleType]);

  const prevPortPathsRef = useRef<string>('');
  const isFlashing = flashState !== 'idle' && flashState !== 'complete' && flashState !== 'error';

  useEffect(() => {
    if (isFlashing) return;
    loadSerialPorts();
    const pollInterval = setInterval(() => {
      loadSerialPorts();
    }, 2000);
    return () => clearInterval(pollInterval);
  }, [loadSerialPorts, isFlashing]);

  useEffect(() => {
    const currentPaths = availablePorts.map((p) => p.path).sort().join(',');
    const prevPaths = prevPortPathsRef.current;
    if (prevPaths && currentPaths !== prevPaths) {
      clearDetection();
    }
    prevPortPathsRef.current = currentPaths;
  }, [availablePorts, clearDetection]);

  const availableVehicleTypes = useMemo(() => getAvailableVehicleTypes(selectedSource), [selectedSource]);

  const filteredVersions = useMemo(() => {
    if (!selectedVersionGroup) return [];
    return selectedVersionGroup.versions.filter((v) => {
      if (v.releaseType === 'stable') return true;
      if (v.releaseType === 'beta' && includeBeta) return true;
      if (v.releaseType === 'dev' && includeDev) return true;
      return false;
    });
  }, [selectedVersionGroup, includeBeta, includeDev]);

  const visibleVersionGroups = useMemo(() => {
    return versionGroups.filter((group) =>
      group.versions.some((v) => {
        if (v.releaseType === 'stable') return true;
        if (v.releaseType === 'beta' && includeBeta) return true;
        if (v.releaseType === 'dev' && includeDev) return true;
        return false;
      })
    );
  }, [versionGroups, includeBeta, includeDev]);

  useEffect(() => {
    if (!selectedVersionGroup || !selectedVersion) return;
    const stillVisible = filteredVersions.some((v) => v.version === selectedVersion.version);
    if (!stillVisible) {
      setSelectedVersion(filteredVersions[0] || null);
    }
  }, [filteredVersions, selectedVersion, selectedVersionGroup, setSelectedVersion]);

  useEffect(() => {
    if (!selectedVersionGroup) return;
    const stillVisible = visibleVersionGroups.some((g) => g.major === selectedVersionGroup.major);
    if (!stillVisible) {
      setSelectedVersionGroup(visibleVersionGroups[0] || null);
    }
  }, [visibleVersionGroups, selectedVersionGroup, setSelectedVersionGroup]);

  const flashImage = (selectedSource === 'custom' ? customFirmwarePath : selectedVersion?.downloadUrl) ?? '';
  const eraseMode: FullEraseMode = detectedBoard ? fullEraseMode(flashRoute(detectedBoard, flashImage), flashImage) : 'unavailable';

  useEffect(() => {
    if (eraseMode !== 'optional' && fullChipErase) setFullChipErase(false);
  }, [eraseMode, fullChipErase, setFullChipErase]);

  const isCustomBuilding =
    customBuild.buildPhase === 'submitting' ||
    customBuild.buildPhase === 'queued' ||
    customBuild.buildPhase === 'building' ||
    customBuild.buildPhase === 'downloading';

  const customBuildDiff = useMemo(
    () => computeFeatureDiff(customBuild.selectedFeatures, customBuild.features),
    [customBuild.selectedFeatures, customBuild.features]
  );

  const customBuildVersionName = useMemo(() => {
    const v = customBuild.versions.find((ver) => ver.id === customBuild.selectedVersionId);
    return v?.name || customBuild.selectedVersionId || '';
  }, [customBuild.versions, customBuild.selectedVersionId]);

  const activeFlashUsage = customBuild.readyArtifact?.flashUsage || customBuild.buildFlashUsage;

  const canStartCustomBuild =
    Boolean(customBuild.selectedVersionId && customBuild.selectedBoardId && customBuild.features.length > 0) &&
    !isCustomBuilding &&
    !isFlashing;

  const canFlashCustomArtifact =
    Boolean(customBuild.readyArtifact?.filePath) &&
    !!detectedBoard &&
    !isFlashing &&
    !isCustomBuilding &&
    !isSerialConnected;

  const handleFlashCustomArtifact = () => {
    const artifact = customBuild.readyArtifact;
    if (!artifact) return;
    // Cross-flashing MSP boards (Betaflight/iNav) needs _with_bl.hex when available
    const useHex = detectedBoard?.detectionMethod === 'msp' && artifact.hexFilePath;
    void flashLocalFile(useHex ? artifact.hexFilePath! : artifact.filePath);
  };

  const hasFirmwareSelected = customBuilderActive
    ? Boolean(customBuild.readyArtifact?.filePath)
    : selectedSource === 'custom'
      ? !!customFirmwarePath
      : !!selectedVersion;
  const canFlash = hasFirmwareSelected && !!detectedBoard && !isFlashing && !isSerialConnected;

  const activeStageIdx = stageIndexFor(flashState);
  const progressPct =
    customBuilderActive && !isFlashing && flashState === 'idle'
      ? customBuild.buildPhase === 'failed'
        ? 100
        : customBuild.buildPercent
      : flashState === 'error' || flashState === 'complete'
        ? 100
        : Math.max(0, Math.min(100, flashProgress?.progress || 0));

  const chipTone: 'idle' | 'ready' | 'warn' | 'active' | 'success' | 'error' =
    flashState === 'error' || (customBuilderActive && customBuild.buildPhase === 'failed')
      ? 'error'
      : flashState === 'complete'
        ? 'success'
        : isFlashing || isDetecting || (customBuilderActive && isCustomBuilding)
          ? 'active'
          : isSerialConnected || detectedBoard?.inBootloader
            ? 'warn'
            : canFlash || (customBuilderActive && Boolean(customBuild.readyArtifact))
              ? 'ready'
              : 'idle';

  const customBuildStatusHeadline =
    customBuild.buildPhase === 'submitting'
      ? t('firmware:customBuild.statusSubmitting')
      : customBuild.buildPhase === 'queued'
        ? t('firmware:customBuild.statusQueued')
        : customBuild.buildPhase === 'building'
          ? t('firmware:customBuild.statusCompiling')
          : customBuild.buildPhase === 'downloading'
            ? t('firmware:customBuild.statusDownloading')
            : customBuild.buildPhase === 'failed'
              ? t('firmware:customBuild.statusFailed')
              : customBuild.readyArtifact
                ? !detectedBoard
                  ? t('firmware:customBuild.readyConnectBoard')
                  : isSerialConnected
                    ? t('firmware:firmwareFlashView.disconnectFirst')
                    : t('firmware:customBuild.readyToFlash')
                : t('firmware:customBuild.statusIdle');

  const statusHeadline =
    customBuilderActive && flashState === 'idle'
      ? customBuildStatusHeadline
      : flashState === 'error'
        ? t('common:flashFailed')
        : flashState === 'complete'
          ? flashProgress?.message || t('common:flashComplete')
          : isFlashing
            ? flashProgress?.message || t('firmware:bootPadWizard.flashing')
            : isSerialConnected
              ? t('firmware:firmwareFlashView.disconnectFirst')
              : !detectedBoard
                ? t('firmware:firmwareFlashView.connectBoardFirst')
                : !hasFirmwareSelected
                  ? t('firmware:firmwareFlashView.selectVersionFirst')
                  : t('firmware:firmwareFlashView.readyToFlash');

  const errorLower = flashError?.toLowerCase() ?? '';
  const isBootPadError = !!(
    flashError &&
    (errorLower.includes('boot') || errorLower.includes('bootloader')) &&
    detectedBoard?.flasher === 'serial'
  );
  const showFlashButton = (!detectedBoard?.inBootloader && !isBootPadError) || isFlashing || flashState === 'complete';

  const handleReset = () => {
    reset();
    setLogEntries([]);
    setLogOpen(false);
  };

  return (
    <div className="flex flex-col h-full bg-surface-base">
      {/* Header */}
      <div className="px-6 py-3.5 border-b border-subtle bg-surface-input shrink-0">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border"
              style={{
                backgroundColor: 'var(--status-info-bg)',
                borderColor: 'color-mix(in srgb, var(--status-info) 30%, transparent)',
                color: 'var(--status-info-fg)',
              }}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.75}
                  d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z"
                />
              </svg>
            </div>
            <h1 className="text-lg font-semibold text-content tracking-tight truncate">
              {t('common:firmwareFlash')}
            </h1>
            <div {...ui('tabs')} className="flex items-center bg-surface-raised border border-subtle rounded-lg p-0.5 ml-1">
              <button
                {...ui('tab', { active: activeTab === 'fc' })}
                onClick={() => setActiveTab('fc')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'fc'
                    ? 'bg-surface-input text-content shadow-sm'
                    : 'text-content-secondary hover:text-content'
                }`}
              >
                {t('firmware:firmwareFlashView.tabFlightController')}
              </button>
              <button
                {...ui('tab', { active: activeTab === 'radio' })}
                onClick={() => setActiveTab('radio')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'radio'
                    ? 'bg-surface-input text-content shadow-sm'
                    : 'text-content-secondary hover:text-content'
                }`}
              >
                {t('firmware:firmwareFlashView.tabRadio')}
              </button>
              <button
                {...ui('tab', { active: activeTab === 'elrs' })}
                onClick={() => setActiveTab('elrs')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'elrs'
                    ? 'bg-surface-input text-content shadow-sm'
                    : 'text-content-secondary hover:text-content'
                }`}
              >
                ExpressLRS
              </button>
            </div>
          </div>

          {activeTab === 'fc' && (
            <div className="flex items-center gap-2 shrink-0">
              <label
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  advancedMode
                    ? 'border-[var(--status-info)] bg-[var(--status-info-bg)] text-[var(--status-info-fg)]'
                    : 'border-subtle bg-surface-raised text-content-secondary hover:text-content'
                }`}
              >
                <input
                  type="checkbox"
                  checked={advancedMode}
                  onChange={(e) => setAdvancedMode(e.target.checked)}
                  className="rounded border bg-surface-input text-blue-500 focus:ring-blue-500"
                />
                {t('common:advanced')}
              </label>
              <button
                {...ui('button', { variant: 'ghost' })}
                onClick={handleReset}
                className="px-3 py-1.5 text-xs font-medium text-content-secondary hover:text-content hover:bg-surface-raised rounded-lg border border-transparent hover:border-subtle transition-colors"
              >
                {t('common:reset')}
              </button>
            </div>
          )}
        </div>
      </div>

      {activeTab === 'radio' ? (
        <RadioSdView />
      ) : activeTab === 'elrs' ? (
        <ElrsView onOpenEdgeTx={() => setActiveTab('radio')} />
      ) : (
        <>
          {/* Two-column Hardware Workbench (stacks cleanly below xl / ~1280px) */}
          <div className="flex-1 overflow-auto">
            <div className="px-5 py-4 space-y-4">
              {/* Connected-board warning banner (USB/serial FC only, not TCP/UDP SITL) */}
              {isSerialConnected && (
                <div
                  className="rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                  style={{
                    backgroundColor: 'var(--status-warn-bg)',
                    borderColor: 'color-mix(in srgb, var(--status-warn) 40%, transparent)',
                  }}
                >
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <svg
                      className="w-5 h-5 mt-0.5 shrink-0"
                      style={{ color: 'var(--status-warn-fg)' }}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                      />
                    </svg>
                    <div className="min-w-0">
                      <h4 className="font-semibold text-sm" style={{ color: 'var(--status-warn-fg)' }}>
                        {t('firmware:firmwareFlashView.connectedTo', {
                          board: connectedBoardId || t('firmware:firmwareFlashView.boardFallback'),
                        })}
                      </h4>
                      <p className="text-xs text-content-secondary mt-0.5">
                        {t('firmware:firmwareFlashView.connectedWarning')}
                      </p>
                      <p className="text-[11px] text-content-secondary mt-1">
                        {connectedProtocol === 'msp' && connectedFcVariant ? (
                          <Trans
                            i18nKey="firmware:firmwareFlashView.currentlyRunning"
                            values={{ firmware: connectedFcVariant }}
                            components={{ b: <strong className="font-semibold text-content" /> }}
                          />
                        ) : connectedProtocol === 'mavlink' ? (
                          <Trans
                            i18nKey="firmware:firmwareFlashView.currentlyRunning"
                            values={{ firmware: 'ArduPilot/MAVLink' }}
                            components={{ b: <strong className="font-semibold text-content" /> }}
                          />
                        ) : (
                          t('firmware:firmwareFlashView.autoDetectedFromConnection')
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    {...ui('button', { variant: 'secondary' })}
                    onClick={() => {
                      void disconnect();
                    }}
                    className="px-4 py-2 text-xs font-semibold rounded-xl border transition-colors shrink-0 self-start sm:self-center"
                    style={{
                      backgroundColor: 'var(--bg-surface-solid)',
                      borderColor: 'color-mix(in srgb, var(--status-warn) 50%, transparent)',
                      color: 'var(--status-warn-fg)',
                    }}
                  >
                    {t('firmware:firmwareFlashView.disconnectNow')}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_clamp(390px,27vw,520px)] gap-5 items-start">
                {/* LEFT COLUMN: Configuration Workbench */}
                <div className="space-y-4 min-w-0">
                  {/* Step 01: Hardware & Board */}
                  <section data-tour="fw-hardware" className="bg-surface rounded-2xl border border-subtle p-4 shadow-sm">
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <SectionBadge step="01" label={t('firmware:firmwareFlashView.stepBoard')} />
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border"
                        style={
                          detectedBoard
                            ? {
                                backgroundColor: 'var(--status-success-bg)',
                                borderColor: 'color-mix(in srgb, var(--status-success) 35%, transparent)',
                                color: 'var(--status-success-fg)',
                              }
                            : isDetecting
                              ? {
                                  backgroundColor: 'var(--status-info-bg)',
                                  borderColor: 'color-mix(in srgb, var(--status-info) 35%, transparent)',
                                  color: 'var(--status-info-fg)',
                                }
                              : {
                                  backgroundColor: 'var(--bg-surface-raised)',
                                  borderColor: 'var(--border-subtle)',
                                  color: 'var(--text-secondary)',
                                }
                        }
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${isDetecting ? 'animate-pulse' : ''}`}
                          style={{
                            backgroundColor: detectedBoard
                              ? 'var(--status-success)'
                              : isDetecting
                                ? 'var(--status-info)'
                                : 'var(--text-tertiary)',
                          }}
                        />
                        {detectedBoard
                          ? `${t('common:connected')} · ${detectedBoard.port || 'USB'}`
                          : isDetecting
                            ? t('firmware:firmwareFlashView.scanning')
                            : t('firmware:firmwareFlashView.notConnected')}
                      </span>
                    </div>

                    <div className="mb-3">
                      <h2 className="text-sm font-semibold text-content">
                        {t('firmware:firmwareFlashView.connectViaUsb')}
                      </h2>
                      <p className="text-xs text-content-secondary mt-0.5">
                        {t('firmware:firmwareFlashView.selectBoard')}
                      </p>
                    </div>

                    {/* Board picker + Auto-detect / Connect */}
                    <div className="flex gap-2.5">
                      <div className="flex-1 min-w-0">
                        <BoardPicker
                          boards={availableBoards}
                          selectedBoard={selectedBoard}
                          onSelectBoard={setSelectedBoard}
                          isLoading={isFetchingBoards}
                          error={boardsError}
                          placeholder={t('firmware:firmwareFlashView.boardPlaceholder')}
                          initialSearchQuery={boardSearchQuery}
                        />
                      </div>
                      {!detectedBoard && (
                        <button
                          {...ui('button', { variant: selectedBoard ? 'primary' : 'secondary' })}
                          onClick={detectBoard}
                          disabled={isDetecting || isFlashing}
                          title={
                            selectedBoard
                              ? t('firmware:firmwareFlashView.connectToBoard')
                              : t('firmware:firmwareFlashView.autoDetectBoard')
                          }
                          className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center gap-2 shrink-0 ${
                            selectedBoard
                              ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                              : 'bg-surface-raised hover:bg-surface-input text-content border border-subtle'
                          } disabled:opacity-50 disabled:cursor-not-allowed`}
                        >
                          {isDetecting ? (
                            <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          ) : (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d={
                                  selectedBoard
                                    ? 'M13 10V3L4 14h7v7l9-11h-7z'
                                    : 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z'
                                }
                              />
                            </svg>
                          )}
                          {selectedBoard ? t('common:connect') : t('firmware:firmwareFlashView.autoDetect')}
                        </button>
                      )}
                    </div>

                    {/* Detected hardware telemetry strip */}
                    {detectedBoard && (
                      <div className="mt-3 p-3 rounded-xl bg-surface-input border border-subtle flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                        {detectedBoard.name && detectedBoard.name !== 'unknown' && detectedBoard.name !== 'Unknown' && (
                          <span className="font-semibold" style={{ color: 'var(--status-success-fg)' }}>
                            {detectedBoard.name}
                          </span>
                        )}
                        {detectedBoard.currentFirmware && (
                          <span className="font-mono text-content-secondary">
                            {detectedBoard.currentFirmware}
                          </span>
                        )}
                        {detectedBoard.mcuType &&
                          detectedBoard.mcuType !== 'Unknown' &&
                          !detectedBoard.name?.includes(detectedBoard.mcuType) && (
                            <span className="font-mono text-content-secondary">{detectedBoard.mcuType}</span>
                          )}
                        {detectedBoard.detectionMethod && detectedBoard.detectionMethod !== 'vid-pid' && (
                          <span
                            className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase"
                            style={{
                              backgroundColor:
                                detectedBoard.detectionMethod === 'dfu'
                                  ? 'var(--status-warn-bg)'
                                  : 'var(--status-info-bg)',
                              color:
                                detectedBoard.detectionMethod === 'dfu'
                                  ? 'var(--status-warn-fg)'
                                  : 'var(--status-info-fg)',
                            }}
                          >
                            {detectedBoard.detectionMethod}
                          </span>
                        )}
                        {detectedBoard.chipId && (
                          <span className="font-mono text-[11px] text-content-tertiary ml-auto">
                            0x{detectedBoard.chipId.toString(16).padStart(4, '0')}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Detection error notice */}
                    {detectionError && !detectedBoard && (
                      <div
                        className="mt-3 p-3 rounded-xl border text-xs"
                        style={{
                          backgroundColor: 'var(--status-warn-bg)',
                          borderColor: 'color-mix(in srgb, var(--status-warn) 35%, transparent)',
                          color: 'var(--status-warn-fg)',
                        }}
                      >
                        {detectionError}
                      </div>
                    )}

                    {/* Suggested boards when MCU detected via bootloader */}
                    {detectedBoard?.detectionMethod === 'bootloader' && detectedBoard.detectedMcu && (
                      <SuggestedBoards
                        mcuType={detectedBoard.detectedMcu}
                        onSelectBoard={setSelectedBoard}
                        disabled={isFlashing}
                      />
                    )}

                    {/* Manual serial port probing in Advanced mode */}
                    {advancedMode && (
                      <SerialPortPicker
                        ports={availablePorts}
                        isLoading={isLoadingPorts}
                        isProbing={isProbing}
                        onRefresh={loadSerialPorts}
                        onProbe={probePort}
                        disabled={isFlashing}
                      />
                    )}
                  </section>

                  {/* Step 02: Firmware Source & Vehicle Type */}
                  <section data-tour="fw-source" className="bg-surface rounded-2xl border border-subtle p-4 shadow-sm space-y-4">
                    <SectionBadge step="02" label={t('firmware:firmwareFlashView.stepFirmware')} />

                    {/* Firmware Source */}
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-content-tertiary mb-2.5">
                        {t('firmware:firmwareFlashView.firmwareSource')}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {(['ardupilot', 'px4', 'betaflight', 'inav', 'custom'] as const).map((source) => {
                          const active = selectedSource === source && !activeModuleSource && !customBuilderActive;
                          return (
                            <button
                              {...ui('chip', { active })}
                              key={source}
                              onClick={() => {
                                setCustomBuilderActive(false);
                                setModuleSourceKey(null);
                                setSelectedSource(source);
                              }}
                              disabled={isFlashing || isCustomBuilding}
                              className={`px-3.5 py-2 rounded-xl border text-sm font-medium transition-all flex items-center gap-2 ${
                                active
                                  ? 'shadow-sm'
                                  : 'border-subtle bg-surface-input text-content-secondary hover:text-content hover:border-strong'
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
                              {active && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: 'var(--status-info)' }}
                                />
                              )}
                              {firmwareSourceName(source)}
                            </button>
                          );
                        })}
                        {advancedMode && (
                          <button
                            {...ui('chip', { active: customBuilderActive })}
                            type="button"
                            onClick={() => {
                              setModuleSourceKey(null);
                              setSelectedSource('ardupilot');
                              setCustomBuilderActive(true);
                            }}
                            disabled={isFlashing}
                            className={`px-3.5 py-2 rounded-xl border text-sm font-medium transition-all flex items-center gap-2 ${
                              customBuilderActive
                                ? 'shadow-sm'
                                : 'border-subtle bg-surface-input text-content-secondary hover:text-content hover:border-strong'
                            } disabled:opacity-50`}
                            style={
                              customBuilderActive
                                ? {
                                    backgroundColor: 'var(--status-info-bg)',
                                    borderColor: 'var(--status-info)',
                                    color: 'var(--status-info-fg)',
                                  }
                                : undefined
                            }
                          >
                            {customBuilderActive && (
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: 'var(--status-info)' }}
                              />
                            )}
                            <span>{t('firmware:customBuild.sourceLabel')}</span>
                            <span
                              className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide"
                              style={{
                                backgroundColor: 'var(--status-warn-bg)',
                                color: 'var(--status-warn-fg)',
                              }}
                            >
                              {t('firmware:customBuild.experimentalBadge')}
                            </span>
                          </button>
                        )}
                        {moduleSources.map(({ slug, id, value }) => {
                          const active = activeModuleSource?.slug === slug && activeModuleSource.id === id && !customBuilderActive;
                          return (
                            <button
                              {...ui('chip', { active })}
                              key={`${slug}:${id}`}
                              onClick={() => {
                                setCustomBuilderActive(false);
                                setModuleSourceKey(`${slug}:${id}`);
                                setSelectedSource('custom');
                              }}
                              disabled={isFlashing || isCustomBuilding}
                              className={`px-3.5 py-2 rounded-xl border text-sm font-medium transition-all flex items-center gap-2 ${
                                active
                                  ? 'shadow-sm'
                                  : 'border-subtle bg-surface-input text-content-secondary hover:text-content hover:border-strong'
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
                              {value.name}
                            </button>
                          );
                        })}
                      </div>

                      {/* Settings reset warning for iNav/Betaflight */}
                      {(selectedSource === 'inav' || selectedSource === 'betaflight') && (
                        <div
                          className="mt-3 p-3 rounded-xl border text-xs leading-relaxed"
                          style={{
                            backgroundColor: 'var(--status-warn-bg)',
                            borderColor: 'color-mix(in srgb, var(--status-warn) 35%, transparent)',
                            color: 'var(--status-warn-fg)',
                          }}
                        >
                          <p>
                            <Trans
                              i18nKey="firmware:firmwareFlashView.settingsResetWarning"
                              components={{ b: <strong className="font-semibold" /> }}
                            />
                          </p>
                          <p className="mt-1 opacity-85">
                            <Trans
                              i18nKey="firmware:firmwareFlashView.recoveryShort"
                              components={{ b: <strong className="font-semibold" /> }}
                            />
                          </p>
                        </div>
                      )}

                      {/* Unmatched iNav board warning */}
                      {selectedSource === 'inav' && unmatchedBoardWarning && (
                        <div
                          className="mt-3 p-3 rounded-xl border text-xs leading-relaxed"
                          style={{
                            backgroundColor: 'var(--status-danger-bg)',
                            borderColor: 'color-mix(in srgb, var(--status-danger) 40%, transparent)',
                            color: 'var(--status-danger-fg)',
                          }}
                        >
                          <p className="font-semibold">
                            {t('firmware:firmwareFlashView.noExactInavTarget', { board: unmatchedBoardWarning })}
                          </p>
                          <p className="mt-1 opacity-90">
                            <Trans
                              i18nKey="firmware:firmwareFlashView.pinMismatchWarning"
                              components={{ b: <strong className="font-semibold" /> }}
                            />
                          </p>
                          <p className="mt-1.5 text-content-secondary">
                            {t('firmware:firmwareFlashView.sameNameIdentical')}
                          </p>
                          <button
                            {...ui('button', { variant: 'ghost' })}
                            onClick={clearUnmatchedBoardWarning}
                            className="mt-2 text-xs underline opacity-90 hover:opacity-100"
                          >
                            {t('firmware:firmwareFlashView.dismissWarning')}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Vehicle Type - Uniform Icon Tile Grid */}
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
                        <label className="text-xs font-semibold uppercase tracking-wider text-content-tertiary">
                          {t('common:vehicleType')}
                        </label>
                        {selectedSource === 'betaflight' && (
                          <span className="text-[11px]" style={{ color: 'var(--status-warn-fg)' }}>
                            {t('firmware:firmwareFlashView.betaflightOnlyMultirotors')}
                          </span>
                        )}
                        {selectedSource === 'inav' && (
                          <span className="text-[11px]" style={{ color: 'var(--status-info-fg)' }}>
                            {t('firmware:firmwareFlashView.inavSupports')}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                        {(Object.keys(VEHICLE_ICONS) as FirmwareVehicleType[]).map((type) => {
                          const isAvailable = availableVehicleTypes.includes(type);
                          const isSelected = selectedVehicleType === type;
                          const isDisabled = isFlashing || !isAvailable;

                          return (
                            <button
                              {...ui('chip', { active: isSelected })}
                              key={type}
                              onClick={() => isAvailable && setSelectedVehicleType(type)}
                              disabled={isDisabled}
                              title={
                                !isAvailable
                                  ? t('firmware:firmwareFlashView.vehicleNotSupported', {
                                      vehicle: t(VEHICLE_TYPE_KEYS[type]),
                                      source: firmwareSourceName(selectedSource),
                                    })
                                  : t(VEHICLE_TYPE_KEYS[type])
                              }
                              className={`flex flex-col items-center justify-center gap-1.5 px-2 py-3 rounded-xl border text-center transition-all min-h-[76px] ${
                                isSelected
                                  ? 'shadow-sm'
                                  : isAvailable
                                    ? 'border-subtle bg-surface-input text-content-secondary hover:text-content hover:border-strong'
                                    : 'border-subtle bg-surface-raised/40 text-content-tertiary opacity-40 cursor-not-allowed'
                              } ${isFlashing ? 'opacity-50 cursor-not-allowed' : ''}`}
                              style={
                                isSelected
                                  ? {
                                      backgroundColor: 'var(--status-info-bg)',
                                      borderColor: 'var(--status-info)',
                                      color: 'var(--status-info-fg)',
                                    }
                                  : undefined
                              }
                            >
                              <div className="w-6 h-6 shrink-0">{VEHICLE_ICONS[type]}</div>
                              <span
                                className={`text-[11px] font-medium leading-tight line-clamp-2 ${
                                  !isAvailable ? 'line-through' : ''
                                }`}
                              >
                                {t(VEHICLE_TYPE_KEYS[type])}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Step 03: Release Version, Custom File, or ArduPilot Custom Firmware Builder */}
                  {(customBuilderActive || selectedSource === 'custom' || selectedBoard) && (
                    <section className="bg-surface rounded-2xl border border-subtle p-4 shadow-sm space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <SectionBadge
                            step="03"
                            label={
                              customBuilderActive
                                ? t('firmware:customBuild.stepTitle')
                                : t('firmware:firmwareFlashView.stepVersion')
                            }
                          />
                          {customBuilderActive && (
                            <span
                              className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider"
                              style={{
                                backgroundColor: 'var(--status-warn-bg)',
                                color: 'var(--status-warn-fg)',
                              }}
                            >
                              {t('firmware:customBuild.experimentalBadge')}
                            </span>
                          )}
                        </div>
                        {!customBuilderActive && selectedSource !== 'custom' && advancedMode && (
                          <div className="flex items-center gap-3">
                            <label className="flex items-center gap-1.5 text-xs text-content-secondary cursor-pointer">
                              <input
                                type="checkbox"
                                checked={includeBeta}
                                onChange={(e) => setIncludeBeta(e.target.checked)}
                                disabled={isFlashing}
                                className="rounded border bg-surface-input text-blue-500 focus:ring-blue-500"
                              />
                              {t('firmware:firmwareFlashView.includeBeta')}
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-content-secondary cursor-pointer">
                              <input
                                type="checkbox"
                                checked={includeDev}
                                onChange={(e) => setIncludeDev(e.target.checked)}
                                disabled={isFlashing}
                                className="rounded border bg-surface-input text-blue-500 focus:ring-blue-500"
                              />
                              {t('firmware:firmwareFlashView.includeDev')}
                            </label>
                          </div>
                        )}
                      </div>

                      {customBuilderActive ? (
                        <CustomBuildPanel
                          selectedVehicleType={selectedVehicleType}
                          selectedBoardId={selectedBoard?.id ?? null}
                          detectedBoardId={detectedBoard?.boardId ?? null}
                          disabled={isFlashing || isCustomBuilding}
                        />
                      ) : selectedSource === 'custom' ? (
                        <div className="space-y-3">
                          {activeModuleSource && (
                            <ErrorBoundary label={activeModuleSource.slug}>
                              <activeModuleSource.value.component />
                            </ErrorBoundary>
                          )}
                          <div>
                            <label className="block text-xs font-semibold uppercase tracking-wider text-content-tertiary mb-2">
                              {t('firmware:firmwareFlashView.firmwareFile')}
                            </label>
                            <button
                              {...ui('button', { variant: 'secondary' })}
                              onClick={selectCustomFirmware}
                              disabled={isFlashing}
                              className="w-full px-4 py-5 bg-surface-input hover:bg-surface-raised border border-dashed border-strong rounded-xl text-content-secondary hover:text-content transition-colors flex flex-col items-center justify-center gap-1.5"
                            >
                              <svg className="w-5 h-5 text-content-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={1.75}
                                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                                />
                              </svg>
                              {customFirmwarePath ? (
                                <span className="font-mono text-sm font-medium" style={{ color: 'var(--status-info-fg)' }}>
                                  {customFirmwarePath.split(/[\\/]/).pop()}
                                </span>
                              ) : (
                                <span className="text-sm">{t('firmware:firmwareFlashView.selectFile')}</span>
                              )}
                            </button>
                          </div>
                        </div>
                      ) : isFetchingVersions ? (
                        <div className="flex items-center gap-2.5 text-content-secondary text-sm py-3">
                          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          {t('firmware:firmwareFlashView.loadingVersions')}
                        </div>
                      ) : versionsError ? (
                        <div className="text-sm py-2" style={{ color: 'var(--status-danger-fg)' }}>
                          {versionsError}
                        </div>
                      ) : versionGroups.length > 0 ? (
                        <div className="space-y-3">
                          {visibleVersionGroups.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {visibleVersionGroups.slice(0, 4).map((group) => {
                                const active = selectedVersionGroup?.major === group.major;
                                return (
                                  <button
                                    {...ui('chip', { active })}
                                    key={group.major}
                                    onClick={() => setSelectedVersionGroup(group)}
                                    disabled={isFlashing}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all flex items-center gap-1.5 ${
                                      active
                                        ? 'shadow-sm'
                                        : 'bg-surface-input text-content-secondary border-subtle hover:border-strong hover:text-content'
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
                                    <span>
                                      {group.isLatest
                                        ? group.label.replace(/\s*\(Latest[^)]*\)/i, '')
                                        : group.label}
                                    </span>
                                    {group.isLatest && (
                                      <span
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                                        style={{
                                          backgroundColor: 'var(--status-success-bg)',
                                          color: 'var(--status-success-fg)',
                                        }}
                                      >
                                        {t('firmware:firmwareFlashView.latest')}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="text-content-secondary text-sm py-2">
                              {t('firmware:firmwareFlashView.noStableReleases')}
                            </div>
                          )}

                          {selectedVersionGroup && filteredVersions.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-2">
                              {filteredVersions.length <= 6 ? (
                                filteredVersions.map((v) => {
                                  const active = selectedVersion?.version === v.version;
                                  return (
                                    <button
                                      {...ui('chip', { active })}
                                      key={v.version}
                                      onClick={() => setSelectedVersion(v)}
                                      disabled={isFlashing}
                                      className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-medium transition-all flex items-center gap-1.5 ${
                                        active
                                          ? 'shadow-sm'
                                          : 'bg-surface-input border-subtle text-content-secondary hover:border-strong hover:text-content'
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
                                      <span>{v.version}</span>
                                      {v.releaseType !== 'stable' && (
                                        <span className="text-[10px] uppercase opacity-80">{v.releaseType}</span>
                                      )}
                                    </button>
                                  );
                                })
                              ) : (
                                <select
                                  value={selectedVersion?.version || ''}
                                  onChange={(e) => {
                                    const version = filteredVersions.find((v) => v.version === e.target.value);
                                    setSelectedVersion(version || null);
                                  }}
                                  disabled={isFlashing}
                                  className="min-w-[200px] max-w-xs px-3 py-2 bg-surface-input border border-subtle hover:border-strong rounded-xl text-sm font-mono text-content focus:outline-none focus:border-blue-500"
                                >
                                  {filteredVersions.map((v) => (
                                    <option key={v.version} value={v.version}>
                                      {v.version}
                                      {v.releaseType !== 'stable' ? ` (${v.releaseType})` : ''}
                                      {v.fileSize ? ` - ${Math.round(v.fileSize / 1024)} KB` : ''}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {selectedVersion && (
                                <div className="flex items-center gap-1.5 text-[11px] font-mono ml-auto">
                                  <span
                                    className="px-2 py-1 rounded-lg border uppercase font-semibold"
                                    style={
                                      selectedVersion.releaseType === 'stable'
                                        ? {
                                            backgroundColor: 'var(--status-success-bg)',
                                            borderColor: 'color-mix(in srgb, var(--status-success) 30%, transparent)',
                                            color: 'var(--status-success-fg)',
                                          }
                                        : {
                                            backgroundColor: 'var(--status-warn-bg)',
                                            borderColor: 'color-mix(in srgb, var(--status-warn) 30%, transparent)',
                                            color: 'var(--status-warn-fg)',
                                          }
                                    }
                                  >
                                    {selectedVersion.releaseType}
                                  </span>
                                  {selectedVersion.fileSize && (
                                    <span className="px-2 py-1 rounded-lg bg-surface-input border border-subtle text-content-secondary">
                                      {Math.round(selectedVersion.fileSize / 1024)} KB
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : selectedVersionGroup && filteredVersions.length === 0 ? (
                            <div className="text-content-secondary text-sm py-2">
                              {t('firmware:firmwareFlashView.noVersionsMatch', { group: selectedVersionGroup.label })}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="text-content-secondary text-sm py-2">
                          {t('firmware:firmwareFlashView.noFirmwareFound', {
                            board: selectedBoard?.name,
                            vehicle: t(VEHICLE_TYPE_KEYS[selectedVehicleType]),
                          })}
                        </div>
                      )}
                    </section>
                  )}
                </div>

                {/* RIGHT COLUMN: Sticky Target Summary, Flash Pipeline & Live Log */}
                <aside data-tour="fw-target" className="xl:sticky xl:top-4 space-y-4 min-w-0">
                  <div className="bg-surface rounded-2xl border border-subtle shadow-sm overflow-hidden">
                    {/* Hardware Target Header */}
                    <div className="p-4 border-b border-subtle bg-surface-input/60">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary mb-3">
                        {t('firmware:firmwareFlashView.targetTitle')}
                      </div>
                      <div className="flex items-center gap-3.5">
                        <ControllerChipGraphic tone={chipTone} pulsing={isFlashing || isDetecting} />
                        <div className="min-w-0 flex-1">
                          <div className="text-base font-semibold text-content truncate">
                            {(customBuilderActive && customBuild.selectedBoardId) ||
                              selectedBoard?.name ||
                              (detectedBoard?.name && detectedBoard.name !== 'unknown'
                                ? detectedBoard.name
                                : t('firmware:firmwareFlashView.selectBoard'))}
                          </div>
                          <div className="text-xs text-content-secondary font-mono truncate mt-0.5">
                            {detectedBoard
                              ? [detectedBoard.port || 'USB', detectedBoard.mcuType !== 'Unknown' ? detectedBoard.mcuType : null]
                                  .filter(Boolean)
                                  .join(' · ')
                              : selectedBoard?.category || t('firmware:firmwareFlashView.notConnected')}
                          </div>
                        </div>
                      </div>

                      {/* Target firmware summary pill */}
                      {(customBuilderActive || selectedBoard || selectedVersion || customFirmwarePath) && (
                        <div className="mt-4 px-3 py-2.5 rounded-xl bg-surface-base border border-subtle text-xs text-content-secondary leading-relaxed space-y-2">
                          {customBuilderActive ? (
                            <>
                              <div>
                                <Trans
                                  i18nKey="firmware:customBuild.targetSummary"
                                  values={{
                                    vehicle: t(VEHICLE_TYPE_KEYS[selectedVehicleType]),
                                    version: customBuildVersionName || '...',
                                    board: customBuild.selectedBoardId || selectedBoard?.name || t('firmware:firmwareFlashView.boardFallback'),
                                    count: customBuild.selectedFeatures.size,
                                  }}
                                  components={{
                                    v: <strong className="font-semibold" style={{ color: 'var(--status-info-fg)' }} />,
                                    b: <strong className="font-semibold text-content" />,
                                  }}
                                />
                                {(customBuildDiff.added.length > 0 || customBuildDiff.removed.length > 0) && (
                                  <span className="ml-1.5 text-[11px] text-content-tertiary">
                                    ({t('firmware:customBuild.changedFromDefaults', {
                                      count: customBuildDiff.added.length + customBuildDiff.removed.length,
                                    })})
                                  </span>
                                )}
                              </div>
                              {activeFlashUsage && (
                                <div className="space-y-1 pt-1 border-t border-subtle">
                                  <div className="flex items-center justify-between text-[11px] font-mono">
                                    <span className="text-content-tertiary">{t('firmware:customBuild.flashUsageLabel')}</span>
                                    <span className="text-content">
                                      {t('firmware:customBuild.flashUsageValue', {
                                        used: Math.round(activeFlashUsage.usedBytes / 1024),
                                        total: Math.round(activeFlashUsage.totalBytes / 1024),
                                        free: Math.round(activeFlashUsage.freeBytes / 1024),
                                      })}
                                    </span>
                                  </div>
                                  <div className="h-1.5 bg-surface-inset rounded-full overflow-hidden">
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${Math.min(100, activeFlashUsage.usedPercent)}%`,
                                        backgroundColor:
                                          activeFlashUsage.usedPercent > 95
                                            ? 'var(--status-danger)'
                                            : activeFlashUsage.usedPercent > 85
                                              ? 'var(--status-warn)'
                                              : 'var(--status-success)',
                                      }}
                                    />
                                  </div>
                                </div>
                              )}
                            </>
                          ) : selectedSource === 'custom' ? (
                            customFirmwarePath ? (
                              <Trans
                                i18nKey="firmware:firmwareFlashView.summaryCustomFile"
                                values={{
                                  file: customFirmwarePath.split(/[\\/]/).pop(),
                                  board:
                                    detectedBoard?.name ||
                                    selectedBoard?.name ||
                                    t('firmware:firmwareFlashView.boardFallback'),
                                }}
                                components={{ b: <strong className="font-mono text-content font-semibold" /> }}
                              />
                            ) : (
                              t('firmware:firmwareFlashView.summaryCustom', {
                                board:
                                  detectedBoard?.name ||
                                  selectedBoard?.name ||
                                  t('firmware:firmwareFlashView.boardFallback'),
                              })
                            )
                          ) : (
                            <Trans
                              i18nKey="firmware:firmwareFlashView.summary"
                              values={{
                                source: firmwareSourceName(selectedSource),
                                vehicle: t(VEHICLE_TYPE_KEYS[selectedVehicleType]),
                                version: selectedVersion?.version ?? '',
                                board: selectedBoard?.name || detectedBoard?.name || '',
                              }}
                              components={{
                                v: <strong className="font-semibold" style={{ color: 'var(--status-info-fg)' }} />,
                                b: <strong className="font-semibold text-content" />,
                              }}
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Flash Pipeline, Status & Action */}
                    <div className="p-4 space-y-3.5">
                      {/* 5-Stage Pipeline */}
                      <div className="grid grid-cols-5 gap-1">
                        {FLASH_STAGES.map((stage, idx) => {
                          const done = activeStageIdx > idx;
                          const active = activeStageIdx === idx && isFlashing;
                          const failed = flashState === 'error' && activeStageIdx === idx;
                          return (
                            <div key={stage.id} className="flex flex-col items-center gap-1.5">
                              <div
                                className="w-full h-1.5 rounded-full transition-colors"
                                style={{
                                  backgroundColor: failed
                                    ? 'var(--status-danger)'
                                    : done
                                      ? 'var(--status-success)'
                                      : active
                                        ? 'var(--status-info)'
                                        : 'var(--bg-inset)',
                                }}
                              />
                              <span
                                className={`text-[10px] font-medium truncate max-w-full ${
                                  active || done || failed ? 'text-content' : 'text-content-tertiary'
                                }`}
                              >
                                {t(stage.labelKey)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {/* Honest Status + Progress Bar */}
                      <div>
                        <div className="flex items-baseline justify-between gap-2 text-xs mb-1.5">
                          <span
                            className="font-medium truncate"
                            style={{
                              color:
                                flashState === 'error' || (customBuilderActive && customBuild.buildPhase === 'failed')
                                  ? 'var(--status-danger-fg)'
                                  : flashState === 'complete' || canFlash || (customBuilderActive && Boolean(customBuild.readyArtifact))
                                    ? 'var(--status-success-fg)'
                                    : isFlashing || (customBuilderActive && isCustomBuilding)
                                      ? 'var(--status-info-fg)'
                                      : isSerialConnected
                                        ? 'var(--status-warn-fg)'
                                        : 'var(--text-secondary)',
                            }}
                          >
                            {statusHeadline}
                          </span>
                          {((flashState !== 'error' && flashState !== 'idle') || (customBuilderActive && (isCustomBuilding || Boolean(customBuild.readyArtifact)))) && (
                            <span className="font-mono text-content-secondary tabular-nums shrink-0">
                              {Math.round(progressPct)}%
                            </span>
                          )}
                        </div>
                        <div className="h-2 bg-surface-inset rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${progressPct}%`,
                              backgroundColor:
                                flashState === 'error' || (customBuilderActive && customBuild.buildPhase === 'failed')
                                  ? 'var(--status-danger)'
                                  : flashState === 'complete' || (customBuilderActive && Boolean(customBuild.readyArtifact) && !isFlashing)
                                    ? 'var(--status-success)'
                                    : 'var(--status-info)',
                            }}
                          />
                        </div>
                      </div>

                      {/* Success + Post-flash Config */}
                      {flashState === 'complete' && (
                        <div className="space-y-2.5">
                          <div
                            className="p-3.5 rounded-xl border flex items-start gap-2.5"
                            style={{
                              backgroundColor: 'var(--status-success-bg)',
                              borderColor: 'color-mix(in srgb, var(--status-success) 35%, transparent)',
                              color: 'var(--status-success-fg)',
                            }}
                          >
                            <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <div className="text-xs">
                              <p className="font-semibold">{t('firmware:firmwareFlashView.flashedSuccessfully')}</p>
                              {(postFlashState === 'complete' || postFlashState === 'skipped' || postFlashState === 'idle') && (
                                <p className="mt-1 text-content-secondary">
                                  {t('firmware:firmwareFlashView.unplugReconnect')}
                                </p>
                              )}
                            </div>
                          </div>

                          {postFlashState !== 'idle' && postFlashState !== 'skipped' && (
                            <div
                              className="p-3 rounded-xl border text-xs flex items-start gap-2.5"
                              style={{
                                backgroundColor:
                                  postFlashState === 'error'
                                    ? 'var(--status-danger-bg)'
                                    : postFlashState === 'complete'
                                      ? 'var(--status-success-bg)'
                                      : 'var(--status-info-bg)',
                                borderColor:
                                  postFlashState === 'error'
                                    ? 'color-mix(in srgb, var(--status-danger) 35%, transparent)'
                                    : postFlashState === 'complete'
                                      ? 'color-mix(in srgb, var(--status-success) 35%, transparent)'
                                      : 'color-mix(in srgb, var(--status-info) 35%, transparent)',
                                color:
                                  postFlashState === 'error'
                                    ? 'var(--status-danger-fg)'
                                    : postFlashState === 'complete'
                                      ? 'var(--status-success-fg)'
                                      : 'var(--status-info-fg)',
                              }}
                            >
                              {postFlashState === 'error' || postFlashState === 'complete' ? (
                                <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d={
                                      postFlashState === 'error'
                                        ? 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z'
                                        : 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z'
                                    }
                                  />
                                </svg>
                              ) : (
                                <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0 mt-0.5" />
                              )}
                              <div>
                                <p className="font-semibold">
                                  {postFlashState === 'error'
                                    ? t('firmware:firmwareFlashView.platformConfigFailed')
                                    : postFlashState === 'complete'
                                      ? t('firmware:firmwareFlashView.platformConfigured')
                                      : t('firmware:firmwareFlashView.platformConfiguring')}
                                </p>
                                <p className="text-content-secondary mt-0.5">
                                  {postFlashError || postFlashMessage || t('firmware:firmwareFlashView.processing')}
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Flash Error or Boot Pad Wizard Card */}
                      {flashError &&
                        (isBootPadError && selectedBoard ? (
                          <div
                            className="p-4 rounded-xl border space-y-3"
                            style={{
                              backgroundColor: 'var(--status-warn-bg)',
                              borderColor: 'color-mix(in srgb, var(--status-warn) 45%, transparent)',
                            }}
                          >
                            <div className="flex items-center gap-2.5">
                              <div
                                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                                style={{
                                  backgroundColor: 'color-mix(in srgb, var(--status-warn) 22%, transparent)',
                                  color: 'var(--status-warn-fg)',
                                }}
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                </svg>
                              </div>
                              <div>
                                <h3 className="text-sm font-semibold" style={{ color: 'var(--status-warn-fg)' }}>
                                  {t('firmware:bootPadWizard.bootPadsRequired')}
                                </h3>
                                <p className="text-[11px] text-content-secondary">
                                  {t('firmware:firmwareFlashView.manualBootloaderEntry')}
                                </p>
                              </div>
                            </div>
                            <p className="text-xs text-content leading-relaxed">
                              <Trans
                                i18nKey="firmware:firmwareFlashView.usbSerialChip"
                                values={{ board: selectedBoard.name }}
                                components={{ b: <strong className="font-semibold" /> }}
                              />
                            </p>
                            <button
                              {...ui('button', { variant: 'primary' })}
                              onClick={openBootPadWizard}
                              className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-black text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
                            >
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                              </svg>
                              {t('firmware:firmwareFlashView.startFlashWizard')}
                            </button>
                          </div>
                        ) : (
                          <div
                            className="p-3.5 rounded-xl border flex items-start gap-2.5"
                            style={{
                              backgroundColor: 'var(--status-danger-bg)',
                              borderColor: 'color-mix(in srgb, var(--status-danger) 40%, transparent)',
                              color: 'var(--status-danger-fg)',
                            }}
                          >
                            <svg className="w-4 h-4 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                              />
                            </svg>
                            <pre className="text-xs whitespace-pre-wrap font-sans leading-relaxed flex-1">
                              {flashError}
                            </pre>
                          </div>
                        ))}

                      {/* Bootloader pre-flash checklist */}
                      {detectedBoard?.inBootloader && !isFlashing && flashState !== 'complete' && (
                        <BootloaderChecklist
                          canFlash={canFlash}
                          isConnected={isSerialConnected}
                          onReady={startFlash}
                        />
                      )}

                      {/* Advanced Flash Options */}
                      {advancedMode && (
                        <div className="p-3 rounded-xl bg-surface-input border border-subtle space-y-2.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">
                            {t('firmware:firmwareFlashView.optionsTitle')}
                          </div>
                          <label className="flex items-start gap-2 text-xs text-content-secondary cursor-pointer">
                            <input
                              type="checkbox"
                              checked={noRebootSequence}
                              onChange={(e) => setNoRebootSequence(e.target.checked)}
                              disabled={isFlashing}
                              className="mt-0.5 rounded border bg-surface-raised text-blue-500 focus:ring-blue-500"
                            />
                            <div>
                              <span className="text-content font-medium">
                                {t('firmware:firmwareFlashView.noRebootSequence')}
                              </span>
                              <span className="block text-[11px] text-content-tertiary">
                                {t('firmware:firmwareFlashView.alreadyInBootloader')}
                              </span>
                            </div>
                          </label>
                          <label
                            className={`flex items-start gap-2 text-xs text-content-secondary ${
                              eraseMode === 'optional' ? 'cursor-pointer' : 'cursor-not-allowed'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={eraseMode === 'always' || (eraseMode === 'optional' && fullChipErase)}
                              onChange={(e) => setFullChipErase(e.target.checked)}
                              disabled={isFlashing || eraseMode !== 'optional'}
                              className="mt-0.5 rounded border bg-surface-raised text-blue-500 focus:ring-blue-500 disabled:opacity-50"
                            />
                            <div>
                              <span className="text-content font-medium">
                                {t('firmware:firmwareFlashView.fullChipErase')}
                              </span>
                              <span className="block text-[11px] text-content-tertiary leading-snug">
                                {t(eraseMode === 'optional' && !hasBootloaderImage(flashImage) ? 'firmware:firmwareFlashView.fullChipEraseSettings' : ERASE_HINT_KEYS[eraseMode])}
                              </span>
                            </div>
                          </label>
                        </div>
                      )}

                      {/* Custom Build Server Error / Ready Artifact Card */}
                      {customBuilderActive && customBuild.buildError && (
                        <div
                          className="p-3 rounded-xl border text-xs space-y-1"
                          style={{
                            backgroundColor: 'var(--status-danger-bg)',
                            borderColor: 'color-mix(in srgb, var(--status-danger) 40%, transparent)',
                            color: 'var(--status-danger-fg)',
                          }}
                        >
                          <p className="font-semibold">{t('firmware:customBuild.buildErrorTitle')}</p>
                          <p className="leading-relaxed opacity-90">{customBuild.buildError}</p>
                          {customBuild.buildRateLimited && (
                            <p className="text-[11px] opacity-80">{t('firmware:customBuild.rateLimitHint')}</p>
                          )}
                        </div>
                      )}

                      {customBuilderActive && customBuild.readyArtifact && flashState !== 'complete' && (
                        <div
                          className="p-3 rounded-xl border text-xs space-y-1.5"
                          style={{
                            backgroundColor: 'var(--status-success-bg)',
                            borderColor: 'color-mix(in srgb, var(--status-success) 35%, transparent)',
                            color: 'var(--status-success-fg)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{t('firmware:customBuild.artifactReadyTitle')}</span>
                            <button
                              type="button"
                              onClick={() =>
                                void window.electronAPI?.openExternal?.(
                                  `${CUSTOM_BUILD_BASE_URL}/?build_id=${encodeURIComponent(customBuild.readyArtifact!.buildId)}`
                                )
                              }
                              className="text-[11px] underline opacity-90 hover:opacity-100"
                            >
                              #{customBuild.readyArtifact.buildId}
                            </button>
                          </div>
                          <div className="font-mono text-[11px] text-content truncate">
                            {customBuild.readyArtifact.fileName}
                            {customBuild.readyArtifact.sizeBytes
                              ? ` (${t('firmware:customBuild.sizeKb', { kb: Math.round(customBuild.readyArtifact.sizeBytes / 1024) })})`
                              : ''}
                          </div>
                        </div>
                      )}

                      {/* Primary Build / Flash CTA */}
                      {customBuilderActive ? (
                        <div className="space-y-2">
                          {customBuild.readyArtifact ? (
                            <div className="flex gap-2">
                              <button
                                {...ui('button', { variant: 'primary' })}
                                onClick={handleFlashCustomArtifact}
                                disabled={!canFlashCustomArtifact}
                                className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                                  canFlashCustomArtifact
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                                    : 'bg-surface-raised text-content-tertiary cursor-not-allowed border border-subtle'
                                }`}
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M13 10V3L4 14h7v7l9-11h-7z"
                                  />
                                </svg>
                                {t('firmware:customBuild.flashBuiltFirmware')}
                              </button>
                              <button
                                {...ui('button', { variant: 'secondary' })}
                                onClick={() => void customBuild.startBuild()}
                                disabled={!canStartCustomBuild}
                                className="px-3.5 py-3 rounded-xl text-xs font-medium border border-subtle bg-surface-input text-content-secondary hover:text-content hover:border-strong transition-colors disabled:opacity-50"
                              >
                                {t('firmware:customBuild.rebuild')}
                              </button>
                            </div>
                          ) : (
                            <div className="flex gap-2">
                              <button
                                {...ui('button', { variant: 'primary' })}
                                onClick={() => void customBuild.startBuild()}
                                disabled={!canStartCustomBuild}
                                className={`flex-1 px-5 py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                                  canStartCustomBuild
                                    ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                                    : 'bg-surface-raised text-content-tertiary cursor-not-allowed border border-subtle'
                                }`}
                              >
                                {isCustomBuilding ? (
                                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                                ) : (
                                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      strokeWidth={2}
                                      d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
                                    />
                                  </svg>
                                )}
                                {isCustomBuilding
                                  ? t('firmware:customBuild.buildingButton')
                                  : t('firmware:customBuild.buildButton')}
                              </button>
                              {isCustomBuilding && (
                                <button
                                  {...ui('button', { variant: 'danger' })}
                                  onClick={customBuild.cancelBuildMonitoring}
                                  className="px-3.5 py-3 rounded-xl text-xs font-medium border transition-colors"
                                  style={{
                                    backgroundColor: 'var(--status-danger-bg)',
                                    borderColor: 'color-mix(in srgb, var(--status-danger) 35%, transparent)',
                                    color: 'var(--status-danger-fg)',
                                  }}
                                >
                                  {t('common:cancel')}
                                </button>
                              )}
                            </div>
                          )}

                          {isCustomBuilding && customBuild.activeBuildId && (
                            <button
                              type="button"
                              onClick={() =>
                                void window.electronAPI?.openExternal?.(
                                  `${CUSTOM_BUILD_BASE_URL}/?build_id=${encodeURIComponent(customBuild.activeBuildId!)}`
                                )
                              }
                              className="w-full text-[11px] text-content-secondary hover:text-content underline text-center"
                            >
                              {t('firmware:customBuild.viewBuildOnWeb', { id: customBuild.activeBuildId })}
                            </button>
                          )}

                          {isFlashing && (
                            <button
                              {...ui('button', { variant: 'danger' })}
                              onClick={abortFlash}
                              className="w-full px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors"
                              style={{
                                backgroundColor: 'var(--status-danger-bg)',
                                borderColor: 'color-mix(in srgb, var(--status-danger) 35%, transparent)',
                                color: 'var(--status-danger-fg)',
                              }}
                            >
                              {t('common:cancel')}
                            </button>
                          )}
                        </div>
                      ) : showFlashButton && (
                        <div className="flex gap-2.5">
                          <button
                            {...ui('button', { variant: 'primary' })}
                            onClick={startFlash}
                            disabled={!canFlash}
                            className={`flex-1 px-5 py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                              canFlash
                                ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                                : 'bg-surface-raised text-content-tertiary cursor-not-allowed border border-subtle'
                            }`}
                          >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                              />
                            </svg>
                            {t('firmware:bootPadWizard.flashFirmware')}
                          </button>

                          {isFlashing && (
                            <button
                              {...ui('button', { variant: 'danger' })}
                              onClick={abortFlash}
                              className="px-4 py-3 rounded-xl text-sm font-medium border transition-colors"
                              style={{
                                backgroundColor: 'var(--status-danger-bg)',
                                borderColor: 'color-mix(in srgb, var(--status-danger) 35%, transparent)',
                                color: 'var(--status-danger-fg)',
                              }}
                            >
                              {t('common:cancel')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Live Flash Activity Log Card */}
                  <div className="bg-surface rounded-2xl border border-subtle overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setLogOpen((o) => !o)}
                      className="w-full px-4 py-2.5 flex items-center justify-between text-xs hover:bg-surface-raised/50 transition-colors"
                    >
                      <span className="flex items-center gap-2 font-semibold uppercase tracking-wider text-content-tertiary text-[11px]">
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                        {t('firmware:firmwareFlashView.flashLog')}
                        {logEntries.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-surface-raised text-content-secondary font-mono text-[10px]">
                            {logEntries.length}
                          </span>
                        )}
                      </span>
                      <svg
                        className={`w-3.5 h-3.5 text-content-tertiary transition-transform ${logOpen ? 'rotate-180' : ''}`}
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {logOpen && (
                      <div className="px-4 py-3 border-t border-subtle bg-surface-input/70 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1.5">
                        {logEntries.length === 0 ? (
                          <div className="text-content-tertiary italic">
                            {t('firmware:firmwareFlashView.flashLogEmpty')}
                          </div>
                        ) : (
                          logEntries.map((entry) => (
                            <div key={entry.id} className="flex items-start gap-2 leading-snug">
                              <span className="text-content-tertiary shrink-0 tabular-nums">{entry.time}</span>
                              <span
                                className="break-words min-w-0"
                                style={{
                                  color:
                                    entry.level === 'error'
                                      ? 'var(--status-danger-fg)'
                                      : entry.level === 'success'
                                        ? 'var(--status-success-fg)'
                                        : entry.level === 'warn'
                                          ? 'var(--status-warn-fg)'
                                          : 'var(--text-secondary)',
                                }}
                              >
                                {entry.text}
                              </span>
                            </div>
                          ))
                        )}
                        <div ref={logEndRef} />
                      </div>
                    )}
                  </div>

                  {/* Recent Custom Builds Card */}
                  {customBuilderActive && customBuild.recentBuilds.length > 0 && (
                    <div className="bg-surface rounded-2xl border border-subtle overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setRecentBuildsOpen((o) => !o)}
                        className="w-full px-4 py-2.5 flex items-center justify-between text-xs hover:bg-surface-raised/50 transition-colors"
                      >
                        <span className="flex items-center gap-2 font-semibold uppercase tracking-wider text-content-tertiary text-[11px]">
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {t('firmware:customBuild.recentBuildsTitle')}
                          <span className="px-1.5 py-0.5 rounded-full bg-surface-raised text-content-secondary font-mono text-[10px]">
                            {customBuild.recentBuilds.length}
                          </span>
                        </span>
                        <svg
                          className={`w-3.5 h-3.5 text-content-tertiary transition-transform ${recentBuildsOpen ? 'rotate-180' : ''}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>

                      {recentBuildsOpen && (
                        <div className="border-t border-subtle divide-y divide-subtle max-h-48 overflow-y-auto">
                          {customBuild.recentBuilds.map((rec) => (
                            <div
                              key={rec.buildId}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs bg-surface-input/40"
                            >
                              <div className="min-w-0">
                                <div className="font-mono font-semibold text-content truncate">
                                  {rec.boardId} · {rec.versionName}
                                </div>
                                <div className="text-[10px] text-content-tertiary font-mono flex items-center gap-1.5 mt-0.5">
                                  <span>#{rec.buildId}</span>
                                  <span>{t('firmware:customBuild.featureCountShort', { count: rec.enabledCount })}</span>
                                  {rec.flashUsage && (
                                    <span>{t('firmware:customBuild.freeKb', { kb: Math.round(rec.flashUsage.freeBytes / 1024) })}</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {(rec.state === 'SUCCESS' || rec.state === 'RUNNING' || rec.state === 'PENDING') && (
                                  <button
                                    type="button"
                                    onClick={() => void customBuild.loadRecentBuildArtifact(rec)}
                                    disabled={isCustomBuilding || isFlashing}
                                    className="px-2 py-1 rounded-lg border border-subtle bg-surface text-[11px] font-medium text-content hover:border-strong disabled:opacity-50"
                                  >
                                    {t('firmware:customBuild.loadBuild')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void window.electronAPI?.openExternal?.(
                                      `${CUSTOM_BUILD_BASE_URL}/?build_id=${encodeURIComponent(rec.buildId)}`
                                    )
                                  }
                                  title={t('firmware:customBuild.openOnWeb')}
                                  className="p-1 rounded-lg text-content-tertiary hover:text-content"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                  </svg>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => customBuild.removeRecentBuild(rec.buildId)}
                                  title={t('common:remove')}
                                  className="p-1 rounded-lg text-content-tertiary hover:text-red-400"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </aside>
              </div>
            </div>
          </div>

          {/* Boot Pad Flash Wizard Modal */}
          <BootPadWizard
            isOpen={showBootPadWizard}
            onClose={closeBootPadWizard}
            boardName={wizardBoardName || selectedBoard?.name || t('firmware:firmwareFlashView.unknownBoard')}
            firmwareVersion={wizardFirmwareVersion || selectedVersion?.version || ''}
            firmwareSource={
              (wizardFirmwareSource && wizardFirmwareSource in FIRMWARE_SOURCE_NAMES
                ? firmwareSourceName(wizardFirmwareSource as keyof typeof FIRMWARE_SOURCE_NAMES)
                : wizardFirmwareSource) || ''
            }
          />
        </>
      )}
    </div>
  );
}
