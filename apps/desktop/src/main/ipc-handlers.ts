/**
 * IPC Handlers for main process
 * Handles communication between renderer and main process
 */

import { ipcMain, BrowserWindow, dialog, app, shell, safeStorage, session, ShareMenu, webContents as allWebContents, type WebContents } from 'electron';
import { lookupRunway } from './runway-lookup';
import { join, dirname, basename } from 'path';
import { existsSync, readFileSync, statSync, mkdirSync } from 'fs';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { DisplayTarget, DisplayConfig } from '../shared/instrument-display-types.js';
import type { CockpitAsk, CockpitConfig } from '../shared/cockpit-types.js';
import type { CockpitWaypoint } from '../shared/cockpit-types.js';
import { forwardPacketToUsbFeeds, forwardToUsbFeeds, setFeedMission, setFeedRoi } from './instrument-display/display-link.js';
import { allowQuitDuringFlash, trackFlash } from './firmware/flash-running.js';
import type { GraphicsInfo, GraphicsMode } from '../shared/window-types.js';
import Store from 'electron-store';
import {
  recordSigningEvent,
  getAuditLog,
  verifyAuditChain,
  buildEvidencePack,
  redactLegacyFingerprints,
  renderPostureReport,
  type SecureLinkPosture,
} from './signing/signing-audit.js';
import { recordFlight, getFleetHistory, clearFleetHistory } from './logs/fleet-log-history.js';
import type { AuthoredObstacle, SimObstacleStoreSchema } from '../shared/sim-obstacle-types.js';
import {
  listSerialPorts,
  scanPorts,
  SerialTransport,
  TcpTransport,
  UdpTransport,
  type Transport,
  type SerialPortInfo,
  type ScanResult,
} from '@ardudeck/comms';
import { registerCompanionIpcHandlers } from './companion/companion-ipc-handlers.js';
import { registerElrsIpcHandlers } from './elrs/elrs-ipc.js';
import { registerDroneBridgeIpcHandlers } from './dronebridge/dronebridge-ipc-handlers.js';
import { registerCameraSettingsIpcHandlers } from './camera-settings/camera-settings-ipc.js';
import { mavlinkTee, phoneRelay } from './mavlink-tee.js';
import { buildGuideSnapshot } from './link-guides.js';
import { sanitizeGuides } from '../shared/guide-types.js';
import { linkBeacon } from './link-beacon.js';
import { linkClient } from './link-client.js';
import { LINK_SECRET_BYTES } from './link-secure.js';

const PHONE_PAIR_PORT = 14560;
const stationName = (): string => hostname().replace(/\.local$/, '');
import { TlogRecorder } from './tlog/tlog-recorder.js';
import { TlogReplayTransport } from './tlog/tlog-replay.js';
import { setupOverlayHandlers, getApiKey } from './overlays/overlay-ipc-handlers.js';
import { setupTrafficHandlers } from './traffic/traffic-ipc-handlers.js';
import {
  setupNtripHandlers,
  cleanupNtrip,
  setNtripOrchestrator,
  pushOrchestratorNtripStatus,
} from './ntrip/ntrip-ipc-handlers.js';
import { emitToRemote, getAllWindows, getMainWindow } from './window-manager.js';
import { remoteDeckServer, setRemoteGetter, lanAddresses } from './remote-deck/remote-deck-server.js';
import { connectionRegistry } from './connection/connection-registry.js';
import { readGisFile } from './gis/read-gis-file.js';
import { startUdpVehicleWatch } from './udp-vehicle-watch.js';
import { ProfileCollector, isProfileMessage } from './vehicle-profile/profile-collector.js';
import { missionModeId } from '../shared/vehicle-profile.js';
import { missionAutoMode } from '../shared/flight-mode-meta.js';
import {
  ARDUDECK_CAL_CONTROL_ID, ARDUDECK_CAL_CONTROL_CRC_EXTRA, serializeArdudeckCalControl,
  ARDUDECK_CAL_PROGRESS_ID, deserializeArdudeckCalProgress,
  ARDUDECK_CAL_RESULT_ID, deserializeArdudeckCalResult,
} from '@ardudeck/mavlink-ts/dialect';
import { fixThrottle, fixVz, forgetQuirks, noteClimb } from './mavlink-quirks';
import { InavStickOrder } from './inav-stick-order';
import { OrchestrationServerLink } from './connection/orchestration-link.js';
import { makeVehicleKey } from './connection/types.js';
import type { TransportConfig, TransportEntry, TransportId, VehicleEntry } from './connection/types.js';
import { FcOsdReceiver } from './fc-osd.js';
import type { FcOsdLink } from '../shared/fc-osd-types.js';
import { LinkSigner, markForeign, signedTransport } from './link-signing.js';
import { LinkBond, type BondLinkKind, type LinkBondEvent, type LinkBondStatus } from './link-bond.js';
import {
  MAVLinkParser,
  type MAVLinkPacket,
  serializeV1,
  serializeV2,
  serializeV2Async,
  deserializeParamValue,
  serializeParamRequestList,
  serializeParamSet,
  serializeCommandLong,
  serializeCommandAck,
  serializeMissionRequestList,
  serializeMissionRequest,
  serializeMissionRequestInt,
  serializeMissionCount,
  serializeMissionItem,
  serializeMissionItemInt,
  serializeMissionClearAll,
  serializeMissionAck,
  serializeMissionSetCurrent,
  deserializeMissionItemInt,
  deserializeMissionItem,
  serializeSetupSigning,
  getSigningTimestamp,
  generateSigningKey,
  verifySignature,
  MAVLINK_SIGNATURE_BLOCK_LEN,
  SETUP_SIGNING_ID,
  SETUP_SIGNING_CRC_EXTRA,
  PARAM_REQUEST_LIST_ID,
  PARAM_REQUEST_LIST_CRC_EXTRA,
  PARAM_REQUEST_READ_ID,
  PARAM_REQUEST_READ_CRC_EXTRA,
  serializeParamRequestRead,
  PARAM_SET_ID,
  PARAM_SET_CRC_EXTRA,
  COMMAND_LONG_ID,
  COMMAND_LONG_CRC_EXTRA,
  COMMAND_ACK_ID,
  COMMAND_ACK_CRC_EXTRA,
  serializeCommandInt,
  COMMAND_INT_ID,
  COMMAND_INT_CRC_EXTRA,
  MISSION_REQUEST_LIST_ID,
  MISSION_REQUEST_LIST_CRC_EXTRA,
  MISSION_REQUEST_ID,
  MISSION_REQUEST_CRC_EXTRA,
  MISSION_REQUEST_INT_ID,
  MISSION_REQUEST_INT_CRC_EXTRA,
  MISSION_COUNT_ID,
  MISSION_COUNT_CRC_EXTRA,
  MISSION_ITEM_ID,
  MISSION_ITEM_CRC_EXTRA,
  MISSION_ITEM_INT_ID,
  MISSION_ITEM_INT_CRC_EXTRA,
  MISSION_ACK_ID,
  MISSION_ACK_CRC_EXTRA,
  MISSION_CLEAR_ALL_ID,
  MISSION_CLEAR_ALL_CRC_EXTRA,
  MISSION_SET_CURRENT_ID,
  MISSION_SET_CURRENT_CRC_EXTRA,
  serializeHeartbeat,
  HEARTBEAT_ID,
  HEARTBEAT_CRC_EXTRA,
  serializeTimesync,
  deserializeTimesync,
  serializeSystemTime,
  SYSTEM_TIME_ID,
  SYSTEM_TIME_CRC_EXTRA,
  TIMESYNC_ID,
  TIMESYNC_CRC_EXTRA,
  serializeRcChannelsOverride,
  RC_CHANNELS_OVERRIDE_ID,
  RC_CHANNELS_OVERRIDE_CRC_EXTRA,
  serializeSetMode,
  SET_MODE_ID,
  SET_MODE_CRC_EXTRA,
  serializeRequestDataStream,
  REQUEST_DATA_STREAM_ID,
  REQUEST_DATA_STREAM_CRC_EXTRA,
  serializeGpsRtcmData,
  GPS_RTCM_DATA_ID,
  GPS_RTCM_DATA_CRC_EXTRA,
  getAllMessageInfos,
  type ParamValue,
  SERIAL_CONTROL_ID,
  SERIAL_CONTROL_CRC_EXTRA,
  deserializeSerialControl,
} from '@ardudeck/mavlink-ts';
import {
  LED_CONTROL_ID,
  LED_CONTROL_CRC_EXTRA,
  serializeLedControl,
} from '../shared/led-control.js';
import { flashRoute } from '../shared/flash-route.js';
import { eraseAllParameters, type ResetMethod } from './params/reset-defaults.js';
import { parseParamFile, formatParamFile, formatFromPath, type ParamFileEntry } from '../shared/param-file-format.js';
import { IPC_CHANNELS, SEVERITY_LABELS, type PhonePairStatus, type LinkBeaconVehicle, type LinkStationTarget, type ConnectOptions, type ConnectionState, type ConsoleLogEntry, type SavedLayout, type LayoutStoreSchema, type SettingsStoreSchema, type SigningStatus, type TelemetrySpeed, type LegacyStreamConsentRequest, type TransportInfoIpc, type VehicleInfoIpc, type SetActiveSelectionPayload, type VehicleCommand, type MissionVehicleProgress, type OrchestrationIntentIpc, type OrchestrationStatusIpc, type OrchestratorSource, type OrchestratorStatus, type CameraSourceConfig, type GimbalCommand, type CameraCommand, type FrameBlueprintResult, type FrameBlueprintRequest, type ReplayControl, type ReplayStatusIpc, type LinkBondNotice, type CameraFeedbackIpc } from '../shared/ipc-channels.js';
import { DEFAULT_USER_UNIT_PREFERENCES } from '../shared/user-units.js';
import { initAutoUpdater, checkForUpdates, downloadUpdate, installUpdate } from './updater.js';
import type { ParamValuePayload, ParameterProgress } from '../shared/parameter-types.js';
import { PARAMETER_METADATA_URLS, mavTypeToVehicleType, type VehicleType, type ParameterMetadata, type ParameterMetadataStore } from '../shared/parameter-metadata.js';
import { persistsStreamRates, cappedLegacyRates } from '../shared/stream-rates.js';
import { getPx4ParameterMetadata } from './px4-parameter-metadata.js';
import { AP_PERIPH_METADATA_URL, parsePeriphMetadata } from '../shared/periph-param-metadata.js';
import { formatPx4Event, px4EventSeverity, setPx4EventMetadata } from './px4-events/index.js';
import { COMP_METADATA_TYPE, fetchPx4ComponentMetadata } from './px4-component-info/index.js';
import { px4CellVoltageAtThreshold } from '../shared/px4-battery.js';
import { saveCalibrationRecord, listCalibrationRecords, verifyCalibrationRecords, type CalibrationRecord } from './calibration/calibration-records.js';
import type { AttitudeData, PositionData, GpsData, BatteryData, VfrHudData, FlightState, RcChannelsData, NavControllerData, GuidedTargetData, SensorHealth } from '../shared/telemetry-types.js';
import { COPTER_MODES, PLANE_MODES, ROVER_MODES, SUB_MODES, getPx4ModeName } from '../shared/telemetry-types.js';
import type { MissionItem, MissionProgress, MavFrame } from '../shared/mission-types.js';
import { buildDjiWpml, parseDjiWpml } from '../shared/dji-wpml.js';
import { MAV_MISSION_RESULT, MAV_MISSION_TYPE } from '../shared/mission-types.js';
import type { FenceItem, FenceStatus } from '../shared/fence-types.js';
import type { RallyItem } from '../shared/rally-types.js';
import type { DetectedBoard, FirmwareSource, FirmwareVehicleType, FirmwareManifest, FirmwareVersion, FlashResult, FlashOptions } from '../shared/firmware-types.js';
import type { MotorTestStartRequest, MotorTestResponse, EscTelemetryData, EscMotorTelemetry } from '../shared/motor-test-types.js';
import { getBoardInfoFromVersion } from '../shared/board-ids.js';
import { decodeAutopilotVersion } from '../shared/autopilot-version.js';
import { registerProductionIpc, shutdownProduction, releaseProductionPort } from './production/production-ipc.js';
import { detectBoards, fetchFirmwareVersions, downloadFirmware, copyCustomFirmware, flashWithDfu, flashWithAvrdude, flashWithSerialBootloader, flashWithArduPilotBootloader, getArduPilotBoards, getArduPilotVersions, getBetaflightBoards, getBetaflightVersions, resolveBetaflightDownloadUrl, getInavBoards, getInavVersions, fetchCustomBuildVersions, fetchCustomBuildBoards, fetchCustomBuildFeatures, submitCustomBuild, getCustomBuildStatus, getCustomBuildLogs, downloadCustomBuildArtifact, type BoardInfo, type VersionGroup } from './firmware/index.js';
import type { CustomBuildSubmitRequest } from '../shared/custom-build-types.js';
import { scanForEdgeTxCards, probeVolume as probeEdgeTxVolume } from './edgetx/sd-detector.js';
import { getPackage as getEdgeTxPackage, catalogInfo as edgeTxCatalogInfo, ARDUDECK_BW_SCRIPT } from './edgetx/package-registry.js';
import { addTelemetryScreen, removeTelemetryScreen, listModels } from './edgetx/model-telemetry.js';
import { installPackage as installEdgeTxPackage, removePackage as removeEdgeTxPackage, readManifest as readEdgeTxManifest } from './edgetx/package-installer.js';
import type { EdgeTxScanResult, InstalledPackageRecord, TelemetryScreenSummary } from '../shared/edgetx-types.js';
import { registerMspHandlers, tryMspDetection, startMspTelemetry, stopMspTelemetry, stopMotorTest, cleanupMspConnection, exitCliModeIfActive, autoConfigureSitlPlatform, getMspVehicleType, resetSitlAutoConfig } from './msp/index.js';
import { initCalibrationHandlers, cleanupCalibrationHandlers, handleCalibrationStatusText, handleCalibrationCommandAck, handleIncomingCommandLong, handleMagCalProgress, handleMagCalReport, isMavlinkCalibrationActive, cancelCalibration, type MavlinkCalibrationDeps } from './calibration/index.js';
import { initMissionLibraryHandlers, cleanupMissionLibraryHandlers } from './mission-library/index.js';
import { initUserModelsHandlers } from './user-models/user-models-handlers.js';
import { nextTxSeq } from './tx-sequence.js';
import { GpsPassthrough } from './gps/gps-passthrough.js';
import { telemetryKeyFor } from './telemetry-routing.js';
import { MavlinkFtpClient, parseParamPack, PARAM_PCK_PATH, parseFtpPayload } from './mavlink-ftp/index.js';
import { VEHICLE_NAMES, isVehicleHeartbeat } from '@ardudeck/vehicle-core';
import type { CameraOrientation } from '../shared/camera-orientation.js';
import {
  probeArduDeckOs, isOsLinkEndpoint, fetchOsParams, isOsManaged, getOsLinks, setOsActiveLink, openOsLinkSettings,
  startOsSimSwarm, stopOsSimSwarm, getOsSimStatus, connectOsDiscovered,
} from './ardudeck-os.js';
import type { OsDiscoveredVehicle } from '../shared/ardudeck-os-types.js';
import { ingestNamedValueFloat, getScriptHealth, resetHeartbeat, subscribeHealth } from './script-installer/heartbeat-tracker.js';
import * as scriptRegistry from './script-installer/registry-store.js';
import { getScriptBundle } from './script-installer/bundle.js';
import * as installerService from './script-installer/installer-service.js';
import { installScript, setScriptInstallAdapter } from './script-installer/install-script.js';
import sonarLuaSource from './lua-scripts/ardudeck_sonar.lua?raw';
import type { FcAdapter } from './script-installer/installer-service.js';
import type { PreflightFix } from '../shared/script-installer-types.js';
import {
  serializeFileTransferProtocol,
  FILE_TRANSFER_PROTOCOL_ID,
  FILE_TRANSFER_PROTOCOL_CRC_EXTRA,
  VIDEO_STREAM_INFORMATION_ID,
  deserializeVideoStreamInformation,
  GIMBAL_DEVICE_ATTITUDE_STATUS_ID,
  deserializeGimbalDeviceAttitudeStatus,
  GIMBAL_MANAGER_INFORMATION_ID,
  deserializeGimbalManagerInformation,
  CAN_FRAME_ID,
  CAN_FRAME_CRC_EXTRA,
  serializeCanFrame,
  deserializeCanFrame,
  CAN_FILTER_MODIFY_ID,
  CAN_FILTER_MODIFY_CRC_EXTRA,
  serializeCanFilterModify,
} from '@ardudeck/mavlink-ts';
import { DroneCanBridge, MAV_CMD_CAN_FORWARD } from './dronecan/dronecan-bridge.js';
import { canStatsPath, parseCanBusStats } from '../shared/can-bus-stats.js';
import type { DroneCanParamValue } from '../shared/dronecan-types.js';
import { LogDownloadManager, type LogListEntry } from './mavlink-log/index.js';
import { setFcLogBridge, type FcLogDownload } from './testing/log-bridge.js';
import { classifyStream, classifyDatagrams } from './link-doctor/stream-classifier.js';
import { detectElrsModule, setElrsLinkMode, cancelElrsOperation } from './link-doctor/elrs-service.js';
import { CrsfReceiver } from './crsf/crsf-receiver.js';
import { isSurveyDocument, type SurveyDocument } from '../shared/survey-document-types.js';
import { isStoredMission, type StoredMission } from '../shared/mission-library-types.js';
import { wfbngReceiver } from './media/wfbng-receiver.js';
import { decodeServoOutputRaw } from './servo-output-decode.js';
import { decodePx4ParamValue, encodePx4ParamSetValue } from './px4-param-bytewise.js';
import type { FleetParamValue, FleetParamReadResult, FleetParamWrite, FleetParamWriteResult } from '../shared/fleet-param-types.js';
import { writeFile, readFile, mkdir, stat } from 'node:fs/promises';
import { LOG_EXPORT_FORMAT, LOG_EXPORT_VERSION, type LogExportRequest } from '../shared/log-export.js';
import { networkInterfaces, tmpdir, hostname } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { writeFile as writeFileAsync } from 'node:fs/promises';
import { sitlProcess } from './sitl/sitl-process.js';
import { simEngineProcess } from './sim/sim-engine-process.js';
import { mediaEngine } from './media/media-engine.js';
import { vehicleControl } from './vehicle-control/vehicle-control.js';
import { isOwnMedia, listMedia, mediaDir, mediaDragIcon } from './media/media-library.js';
import { CANVAS_STREAM_PATHS, type CanvasStreamSnapshot, type VisionStreamOpenOptions } from '../shared/camera-types.js';
import { openVisionStreamWindow, closeVisionStreamWindow, reportVisionStream, visionStreamSnapshot } from './media/vision-stream-window.js';
import { ardupilotSitlProcess, swarmSitlProcess, ardupilotSitlDownloader, ardupilotRcSender } from './sitl/index.js';
import { px4SitlProcess, px4SitlDownloader } from './sitl/index.js';
import { startSimHandoverServer, stopSimHandoverServer } from './sim/sim-handover-server.js';
import { setupTrainerHandlers, isTrainerSessionActive, setTrainerSession } from './trainer/trainer-ipc-handlers.js';
import { trainerLink } from './trainer/trainer-link.js';
import { trainerSwarm } from './trainer/trainer-swarm.js';
import { EXTERNAL_PHYSICS_PORT } from './sitl/ardupilot-sitl-process.js';
import { resolveReconnectTarget } from './connection/reconnect-target.js';
import { orchestratorProcess } from './orchestrator/orchestrator-process.js';
import {
  initUnifiedLogger,
  shutdownLogger,
} from './logging/index.js';
import {
  detectSimulators,
  flightGearLauncher,
  xplaneLauncher,
  protocolBridge,
  setVirtualRC,
  getVirtualRC,
  resetVirtualRC,
  type SimulatorInfo,
  type FlightGearConfig,
  type XPlaneConfig,
  type BridgeConfig,
  type VirtualRCState,
} from './simulators/index.js';
import { ardupilotFlightGear } from './simulators/ardupilot-flightgear.js';
import { detectFlightGear } from './simulators/simulator-detector.js';
import type { SitlConfig, SitlStatus, ArduPilotSitlConfig, ArduPilotSitlStatus, ArduPilotVehicleType, ArduPilotSitlBuild, ArduPilotReleaseTrack, ArduPilotSitlBinaryInfo, SwarmSitlConfig, SwarmSitlStatus, ArduPilotFlightGearConfig, Px4SitlConfig, Px4SitlStatus, Px4SitlBinaryInfo, Px4ReleaseTrack } from '../shared/ipc-channels.js';
import { openAreaEditorWindow, setMainMapViewport } from './area-editor-window.js';
import { t } from '../shared/i18n/index.js';
import { isMissionPackage, MISSION_PACKAGE_EXT, type MissionPackage } from '../shared/mission-share-types.js';
import { fileNameFromTitle } from '../shared/file-name.js';
import { HAZARDS_FILE_EXTENSION } from '../shared/hazard-types.js';
import { HazardStore, type HazardResult } from './hazards/hazard-store.js';
import { applyReversal, armStandInChannels, DEFAULT_STICK_MAP, overrideChannels, overrideFields, RC_OVERRIDE_IGNORE, releaseChannels, reversedAxes, stickMapFrom, throttleLowPwm, type StickAxis, type StickChannelMap } from '../shared/rc-map.js';

// =============================================================================
// Legacy Board Detection
// =============================================================================

/**
 * Detect if an MSP board is a legacy board that only supports CLI config.
 * Legacy boards don't support modern MSP write commands for PID/Rates/Servo.
 *
 * Legacy criteria:
 * - iNav < 2.1.0 (F3 boards like SPRacing F3)
 * - Betaflight < 4.0 (F3 boards)
 *
 * @param fcVariant - "INAV", "BTFL", "CLFL"
 * @param fcVersion - "2.0.0", "4.5.1", etc.
 * @returns true if the board is legacy and should use CLI-only config
 */
function isLegacyMspBoard(fcVariant: string, fcVersion: string): boolean {
  if (!fcVariant || !fcVersion) return false;

  const parts = fcVersion.split('.').map(Number);
  if (parts.length < 2) return false;
  const major = parts[0]!;
  const minor = parts[1]!;

  // iNav < 2.1.0 → Legacy (F3 boards)
  if (fcVariant === 'INAV') {
    return major < 2 || (major === 2 && minor < 1);
  }

  // Betaflight < 4.0 → Legacy (F3 boards)
  if (fcVariant === 'BTFL') {
    return major < 4;
  }

  // Cleanflight is generally legacy
  if (fcVariant === 'CLFL') {
    return true;
  }

  return false;
}

// Layout storage
const layoutStore = new Store<LayoutStoreSchema>({
  name: 'layouts',
  defaults: {
    activeLayout: 'default',
    layouts: {},
  },
});

// Simulator authored obstacles (persisted per test site)
const simObstaclesStore = new Store<SimObstacleStoreSchema>({
  name: 'sim-obstacles',
  defaults: { sites: {} },
});

/**
 * MAVLink system id this GCS transmits as. Cached (serialization is hot
 * path), refreshed on settings save. Clamped to 1-255: 0 is broadcast and
 * invalid as a source id. Distinct ids let multiple stations share one
 * vehicle without interleaving params/mission/FTP transfers.
 */
function clampGcsSysid(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(255, Math.max(1, Math.round(v)))
    : 255;
}

const tlogRecorder = new TlogRecorder({
  dir: join(app.getPath('userData'), 'tlogs'),
  enabled: () => settingsStore.get('recordTlog') !== false,
});

// Settings/vehicle profile storage
const settingsStore = new Store<SettingsStoreSchema>({
  name: 'settings',
  defaults: {
    missionDefaults: {
      safeAltitudeBuffer: 30,
      defaultWaypointAltitude: 100,
      defaultTakeoffAltitude: 50,
    },
    vehicles: [{
      id: 'default',
      name: 'My Vehicle',
      type: 'copter',
      frameSize: 5,
      weight: 600,
      batteryCells: 4,
      batteryCapacity: 1500,
    }],
    activeVehicleId: 'default',
    unitPreferences: DEFAULT_USER_UNIT_PREFERENCES,
    flightStats: {
      totalFlightTimeSeconds: 0,
      totalDistanceMeters: 0,
      totalMissions: 0,
      lastFlightDate: null,
      lastConnectionDate: null,
    },
  },
});

let gcsSysid = clampGcsSysid(settingsStore.get('gcsSysid'));

let currentTransport: Transport | null = null;
let currentVehicleType = 0; // 1=plane, 2=copter, etc.
// Watchdog for arm/disarm: warns if the vehicle never ACKs a COMMAND 400, so a
// one-way link / wrong sysid / mode reject reads as a message instead of silence.
let armAckWatchdog: ReturnType<typeof setTimeout> | null = null;
// Multi-vehicle shadow: the registry id for the primary (legacy) transport.
// The ConnectionRegistry mirrors the active connection so vehicles are tracked
// by (transport, sysid, compid). Single-vehicle reads stay on the legacy globals.
let primaryTransportId: TransportId | null = null;
// Single-flight guard for COMMS_CONNECT. Each invocation bumps this and captures
// its own value; an older invocation still mid-connect (paused on the driver
// settle delay, or a socket that is still opening) bails the instant it sees a
// newer attempt. Without this, a connect retry storm during a slow SITL/engine
// startup (the wipe reboot briefly drops the port) can leave two live sockets
// on ArduPilot's single-client TCP serial port, one of which SITL never
// services - so parameters and telemetry silently stall.
let connectGeneration = 0;
// TEMP perf probe: raw MAVLink packet broadcast rate to the renderer(s). REMOVE after diagnosis.
// Raw-packet broadcast batching. One webContents.send per packet saturates
// both processes during log downloads (structured clone + IPC per 90-byte
// LOG_DATA chunk capped the whole transfer at ~110KB/s); batching to 50ms
// buckets keeps the inspector/safety-monitor feeds live at 1/25th the IPC
// cost. The preload unpacks the array so renderer subscribers still see
// single packets.
interface RawPacketIpc {
  msgid: number;
  sysid: number;
  compid: number;
  seq: number;
  payload: Uint8Array;
  rxtime: number;
  isMavlink2: boolean;
  isSigned: boolean;
}
const PACKET_BATCH_FLUSH_MS = 50;
const PACKET_BATCH_MAX = 2000;
let packetBatch: RawPacketIpc[] = [];
let packetBatchTimer: NodeJS.Timeout | null = null;
// webContents ids holding at least one live onPacket subscription (the
// preload refcounts and reports); raw frames are batched and sent only while
// this is non-empty, and only to these windows.
const packetStreamWindows = new Set<number>();

function queueRawPacket(mainWindow: BrowserWindow, packet: MAVLinkPacket): void {
  if (packetStreamWindows.size === 0) return;
  packetBatch.push({
    msgid: packet.msgid,
    sysid: packet.sysid,
    compid: packet.compid,
    seq: packet.seq,
    payload: new Uint8Array(packet.payload),
    rxtime: packet.rxtime.getTime(),
    isMavlink2: packet.isMavlink2,
    isSigned: packet.isSigned,
  });
  if (packetBatch.length >= PACKET_BATCH_MAX) {
    flushPacketBatch(mainWindow);
  } else if (!packetBatchTimer) {
    packetBatchTimer = setTimeout(() => flushPacketBatch(mainWindow), PACKET_BATCH_FLUSH_MS);
  }
}
// Tracks last armed state reported to renderer so we only log on transitions
let lastReportedArmed: boolean | null = null;
// GPS diagnostics passthrough; holds the GPS port exclusively, so it only runs disarmed
let gpsPassthrough: GpsPassthrough | null = null;
let mavlinkParser: MAVLinkParser | null = null;
let heartbeatTimeout: NodeJS.Timeout | null = null;
let linkLivenessTimer: NodeJS.Timeout | null = null;
let lastVehicleTrafficMs = 0;
let lastVehicleHeartbeatMs = 0;

// Link Doctor: raw bytes captured while waiting for the first heartbeat,
// classified on timeout to explain WHAT the port was speaking (capped 4KB).
let linkDoctorSample: Uint8Array[] = [];
let linkDoctorSampleBytes = 0;

// Link watchdog: two-stage (stale then disconnect) judged on TOTAL traffic
// silence, never heartbeat silence alone; see link-liveness.ts.
const HEARTBEAT_STALE_MS = LINK_STALE_MS;
const HEARTBEAT_GRACE_MS = LINK_DEAD_MS;
// Legacy constant retained for logging messages referencing the old window.
const HEARTBEAT_WATCHDOG_MS = HEARTBEAT_STALE_MS;

// =============================================================================
// MAVLink Signing State
// =============================================================================

// Encrypted key storage (persisted across sessions)
const signingStore = new Store<{
  encryptedKey?: string;
  linkId?: number;
  sentToFc?: boolean;
  savedKeys?: Array<{ encryptedKey: string; fingerprint: string; label?: string; systemIds?: number[] }>;
}>({
  name: 'mavlink-signing',
  defaults: {},
});

// Parameter history storage (version control per board)
import type { ParamChange, ParamCheckpoint, BoardParamHistory } from '../shared/param-history-types.js';
import { areasToKml, type ExportArea } from '../shared/kml-export.js';
import { evaluateLinkLiveness, LINK_STALE_MS, LINK_DEAD_MS } from './link-liveness.js';
import { installTerrainUplink, terrainUplink } from './terrain/terrain-uplink.js';

/** A vehicle's own heartbeat. System 0 means "everyone" in MAVLink, so a bridge or Wi-Fi module sending from it is never a vehicle. */
function isFromVehicle(vehicleType: number, autopilot: number, packet: { sysid: number; compid: number }): boolean {
  return packet.sysid !== 0 && isVehicleHeartbeat(vehicleType, autopilot, packet.compid);
}
const paramHistoryStore = new Store<{ boards: Record<string, BoardParamHistory> }>({
  name: 'param-history',
  defaults: { boards: {} },
});


/**
 * What board was really on the other end of a USB serial number.
 *
 * A VID/PID table cannot tell a Pixhawk 6C from a 6X when the board ships the
 * 6X descriptor, but the autopilot names itself over MAVLink. Remember that
 * and the port list is right from the second plug-in onwards.
 */
/** Written by main/index.ts before the first window; read back for the UI. */
const graphicsModeStore = new Store<{ graphicsMode: GraphicsMode }>({
  name: 'graphics',
  defaults: { graphicsMode: 'auto' },
});

const boardIdentityStore = new Store<{ usb: Record<string, { board: string; seenAt: number }> }>({
  name: 'usb-board-identity',
  defaults: { usb: {} },
});

function usbIdentityKey(id: { serialNumber?: string; vendorId?: string; productId?: string }): string | null {
  if (id.serialNumber) return `sn:${id.serialNumber}`;
  if (id.vendorId && id.productId) return `vidpid:${id.vendorId}:${id.productId}`;
  return null;
}

function rememberBoardForPort(board: string): void {
  if (!lastSerialUsbId || !board) return;
  const key = usbIdentityKey(lastSerialUsbId);
  if (!key) return;
  const usb = boardIdentityStore.get('usb');
  if (usb[key]?.board === board) return;
  usb[key] = { board, seenAt: Date.now() };
  boardIdentityStore.set('usb', usb);
}

// AI chat conversation storage keyed by log file path
const chatStore = new Store<{ conversations: Record<string, { messages: { role: string; content: string }[]; insightCards: unknown[] }> }>({
  name: 'log-chats',
  defaults: { conversations: {} },
});

// Recent log files
interface RecentLogEntry {
  path: string;
  name: string;
  size: number;
  openedAt: number;
  /** FC identity recorded at download time so the "Downloaded" badge can
   * match reliably. FC log ids renumber as logs rotate, so id alone (or an
   * id parsed out of the filename) lights up the WRONG row after a flight. */
  fcLogId?: number;
  fcTimeUtc?: number;
  fcSizeBytes?: number;
}
const recentLogsStore = new Store<{ logs: RecentLogEntry[] }>({
  name: 'recent-logs',
  defaults: { logs: [] },
});

/**
 * Record a file in the recent-logs list, moving it to the top.
 *
 * CARRIES THE FC IDENTITY FORWARD. Only the download path knows which FC log a
 * file came from, and it stamps fcLogId/fcTimeUtc/fcSizeBytes at that moment.
 * Opening that same file afterwards used to re-insert a bare entry and drop the
 * stamp, so the "Downloaded" badge vanished from the row the moment you opened
 * the log you had just downloaded. It only appeared to work for files still
 * named log_<id>.bin, which fall back to matching on the filename.
 */
function rememberRecentLog(entry: RecentLogEntry): void {
  const logs = recentLogsStore.get('logs');
  const previous = logs.find((l) => l.path === entry.path);
  const merged: RecentLogEntry = {
    ...entry,
    fcLogId: entry.fcLogId ?? previous?.fcLogId,
    fcTimeUtc: entry.fcTimeUtc ?? previous?.fcTimeUtc,
    fcSizeBytes: entry.fcSizeBytes ?? previous?.fcSizeBytes,
  };
  recentLogsStore.set('logs', [merged, ...logs.filter((l) => l.path !== entry.path)].slice(0, 20));
}

let signingEnabled = false;
let signingKey: Uint8Array | null = null;
let signingLinkId = 0;
let signingSentToFc = signingStore.get('sentToFc') ?? false;
let signingKeyMismatch = false;
/** Signing was on and only went off because no key matched, so the next connection starts with it on again. */
let signingOffByMismatch = false;

/** Failed checks in a row before the key counts as wrong. */
const SIGNING_CHECK_FAILURES = 3;
const SIGNING_RECHECK_MS = 2000;
/** Key check of the current connection. It goes on until a key matches; after a new passphrase only that key is tried. */
const signingCheck = { settled: false, failures: 0, lastAt: 0, activeKeyOnly: false };

function resetSigningCheck(activeKeyOnly = false): void {
  signingCheck.settled = false;
  signingCheck.failures = 0;
  signingCheck.lastAt = 0;
  signingCheck.activeKeyOnly = activeKeyOnly;
}

// Multi-key storage: all saved signing keys loaded into memory for auto-matching
// Parallel arrays: allSavedKeys[i] corresponds to allSavedFingerprints[i]
let allSavedKeys: Uint8Array[] = [];
let allSavedFingerprints: string[] = [];

/**
 * Load all saved signing keys from encrypted storage into memory.
 */
function loadAllSavedKeys(): void {
  const saved = signingStore.get('savedKeys') ?? [];
  allSavedKeys = [];
  allSavedFingerprints = [];
  let migrated = false;
  const kept: typeof saved = [];
  for (const entry of saved) {
    try {
      const decrypted = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(Buffer.from(entry.encryptedKey, 'base64'))
        : entry.encryptedKey;
      if (!/^[0-9a-f]{64}$/i.test(decrypted)) { kept.push(entry); continue; }
      const bytes = new Uint8Array(32);
      for (let i = 0; i < 32; i++) {
        bytes[i] = parseInt(decrypted.substring(i * 2, i * 2 + 2), 16);
      }
      const fingerprint = signingFingerprint(bytes);
      if (entry.fingerprint !== fingerprint) {
        entry.fingerprint = fingerprint;
        migrated = true;
      }
      // An older ArduDeck run after a newer one stores the same key again under its own fingerprint.
      const twin = kept.find((k) => k.fingerprint === fingerprint);
      if (twin) {
        twin.label ??= entry.label;
        twin.systemIds = [...new Set([...(twin.systemIds ?? []), ...(entry.systemIds ?? [])])];
        migrated = true;
        continue;
      }
      kept.push(entry);
      allSavedKeys.push(bytes);
      allSavedFingerprints.push(fingerprint);
    } catch {
      kept.push(entry); // unreadable here, left alone
    }
  }
  if (migrated) signingStore.set('savedKeys', kept);
}

/**
 * Save a key to the saved keys list (deduplicates by fingerprint).
 */
function addToSavedKeys(key: Uint8Array): void {
  const fingerprint = signingFingerprint(key);
  const saved = signingStore.get('savedKeys') ?? [];

  // Check if already saved (by fingerprint)
  if (saved.some(k => k.fingerprint === fingerprint)) return;

  // Encrypt and save
  const hex = Array.from(key).map(b => b.toString(16).padStart(2, '0')).join('');
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(hex);
    saved.push({ encryptedKey: encrypted.toString('base64'), fingerprint, systemIds: [] });
  } else {
    saved.push({ encryptedKey: hex, fingerprint, systemIds: [] });
  }
  signingStore.set('savedKeys', saved);

  // Reload into memory
  loadAllSavedKeys();
}

/**
 * Associate a system ID with a saved key (after successful verification).
 * Next time we connect to this sysid, we try this key first.
 */
function associateKeyWithSystem(keyFingerprint: string, sysid: number): void {
  const saved = signingStore.get('savedKeys') ?? [];
  const entry = saved.find(k => k.fingerprint === keyFingerprint);
  if (!entry) return;

  const ids = entry.systemIds ?? [];
  if (!ids.includes(sysid)) {
    entry.systemIds = [...ids, sysid];
    signingStore.set('savedKeys', saved);
    console.log(`[MAVLink Signing] Associated key ${keyFingerprint} with sysid ${sysid}`);
  }
}

/**
 * Get saved key fingerprints for UI display.
 */
function getSavedKeyFingerprints(): Array<{ fingerprint: string; label?: string; systemIds: number[] }> {
  return (signingStore.get('savedKeys') ?? []).map(k => ({
    fingerprint: k.fingerprint,
    label: k.label,
    systemIds: k.systemIds ?? [],
  }));
}

/**
 * Auto-load signing key from encrypted storage.
 * Must be called after app.whenReady() since safeStorage requires it.
 */
function autoLoadSigningKey(): void {
  // Always load the full saved keys list for auto-matching on connect
  loadAllSavedKeys();
  if (allSavedKeys.length > 0) {
    console.log(`[MAVLink Signing] Loaded ${allSavedKeys.length} saved key(s) for auto-matching`);
  }

  if (signingKey) return; // Already loaded
  signingKey = loadSigningKey();
  if (signingKey) {
    // Migrate legacy single-key into the multi-key saved list
    addToSavedKeys(signingKey);

    signingLinkId = signingStore.get('linkId') ?? 0;
    // If key was previously sent to FC, enable signing immediately.
    // This ensures outgoing packets are signed from the first packet,
    // matching Mission Planner behavior and preventing mavproxy crashes
    // when it tries to re-sign unsigned packets for a signed FC link.
    if (signingSentToFc) {
      signingEnabled = true;
      console.log('[MAVLink Signing] Key loaded + signing enabled at startup (previously sent to FC)');
      recordSigningEvent({
        event: 'startup-auto-enable',
        actor: 'startup',
        fingerprint: signingFingerprint(signingKey),
        detail: 'Signing re-enabled at startup from a key previously delivered to the FC',
      });
    } else {
      console.log('[MAVLink Signing] Key loaded from storage at startup');
    }
  }
}

/**
 * Load signing key from encrypted storage.
 * Returns null if no key stored or decryption fails.
 */
function loadSigningKey(): Uint8Array | null {
  try {
    const encrypted = signingStore.get('encryptedKey');
    if (!encrypted) return null;
    if (!safeStorage.isEncryptionAvailable()) return null;
    const decrypted = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
    // Key is stored as hex string
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(decrypted.substring(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Save signing key to encrypted storage.
 */
function saveSigningKey(key: Uint8Array): void {
  if (!safeStorage.isEncryptionAvailable()) {
    // Fallback: store without encryption (platform doesn't support safeStorage)
    const hex = Array.from(key).map(b => b.toString(16).padStart(2, '0')).join('');
    signingStore.set('encryptedKey', hex);
    return;
  }
  const hex = Array.from(key).map(b => b.toString(16).padStart(2, '0')).join('');
  const encrypted = safeStorage.encryptString(hex);
  signingStore.set('encryptedKey', encrypted.toString('base64'));
}

/**
 * Convert a passphrase to a 32-byte signing key using SHA-256.
 * Also accepts raw keys as hex (64 chars) or base64 (44 chars) - used directly without hashing.
 * This matches Mission Planner which can accept both passphrases and raw keys.
 */
async function passphraseToKey(passphrase: string): Promise<Uint8Array> {
  // Detect raw hex key (64 hex chars = 32 bytes)
  if (/^[0-9a-fA-F]{64}$/.test(passphrase)) {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(passphrase.substring(i * 2, i * 2 + 2), 16);
    }
    console.log('[MAVLink Signing] Using raw hex key (64 chars)');
    return bytes;
  }

  // Detect raw base64 key (44 chars = 32 bytes in base64)
  if (/^[A-Za-z0-9+/]{42,44}={0,2}$/.test(passphrase) && passphrase.length >= 42 && passphrase.length <= 44) {
    try {
      const decoded = Buffer.from(passphrase, 'base64');
      if (decoded.length === 32) {
        console.log('[MAVLink Signing] Using raw base64 key (44 chars)');
        return new Uint8Array(decoded);
      }
    } catch {
      // Not valid base64 - fall through to passphrase hashing
    }
  }

  // Default: hash passphrase with SHA-256 (same as Mission Planner & UDPProxy)
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(passphrase).digest();
  return new Uint8Array(hash);
}

/**
 * Get current signing status.
 */
/** 12 hex chars of SHA-256(key): identifies a signing key without revealing any of its bytes. */
function signingFingerprint(key: Uint8Array): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

function getSigningStatus(): SigningStatus {
  return {
    enabled: signingEnabled,
    hasKey: signingKey !== null,
    sentToFc: signingSentToFc,
    keyFingerprint: signingKey ? signingFingerprint(signingKey) : undefined,
    keyBase64: signingKey
      ? Buffer.from(signingKey).toString('base64')
      : undefined,
    keyMismatch: signingKeyMismatch,
    savedKeys: getSavedKeyFingerprints(),
  };
}

/** Snapshot the current secure-link posture for the compliance evidence pack. */
function getSecureLinkPosture(): SecureLinkPosture {
  return {
    signingEnabled,
    hasKey: signingKey !== null,
    sentToFc: signingSentToFc,
    fcSigning: connectionState.fcSigning ?? false,
    keyMismatch: signingKeyMismatch,
    activeFingerprint: signingKey ? signingFingerprint(signingKey) : undefined,
    savedKeys: getSavedKeyFingerprints(),
  };
}

/**
 * Centralized MAVLink packet send helper.
 * Applies signing when enabled, handles v1/v2 selection.
 */
let signingLoggedOnce = false;

/** Before the first packet of a connection: a signing proxy stays silent until it gets a signed (so v2) packet. */
function prepareSigningForConnect(): void {
  resetSigningCheck();
  if (signingOffByMismatch && signingKey) signingEnabled = true;
  signingOffByMismatch = false;
  if (signingEnabled && signingKey) detectedMavlinkVersion = 2;
}

async function sendMavlinkPacket(
  msgid: number,
  payload: Uint8Array,
  crcExtra: number,
  options: { sysid?: number; compid?: number; sequence?: number; link?: object | null } = {}
): Promise<Uint8Array> {
  const { link, ...rest } = options;
  const opts = { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(link ?? currentTransport), ...rest };

  if (signingEnabled && signingKey && detectedMavlinkVersion === 2) {
    if (!signingLoggedOnce) {
      signingLoggedOnce = true;
      console.log(`[MAVLink Signing] Sending signed packet (msgid=${msgid}, len=${payload.length + 13}sig)`);
    }
    return serializeV2Async(msgid, payload, crcExtra, {
      ...opts,
      sign: true,
      signingKey,
      linkId: signingLinkId,
    });
  }

  if (detectedMavlinkVersion === 2) {
    return serializeV2(msgid, payload, crcExtra, opts);
  }

  return serializeV1(msgid, payload, crcExtra, opts);
}

// BSOD FIX: Store handler references for proper cleanup on disconnect
// Without this, handlers accumulate on reconnect cycles causing driver stress
let mavlinkDataHandler: ((data: Uint8Array) => Promise<void>) | null = null;
let transportErrorHandler: ((err: Error) => void) | null = null;
let transportCloseHandler: (() => void) | null = null;

// CRSF telemetry link (ELRS backpack over WiFi). Null on every other link.
const CRSF_BATCH_INTERVAL_MS = 200;
let crsfReceiver: CrsfReceiver | null = null;
let crsfTimer: NodeJS.Timeout | null = null;
let crsfDataHandler: ((data: Uint8Array) => void) | null = null;

function stopCrsfLink(): void {
  if (crsfTimer) {
    clearInterval(crsfTimer);
    crsfTimer = null;
  }
  if (crsfDataHandler && currentTransport) {
    currentTransport.off('data', crsfDataHandler as (...args: unknown[]) => void);
  }
  crsfDataHandler = null;
  crsfReceiver = null;
}

// GCS heartbeat: ArduPilot requires GCS heartbeats to recognize us as a valid GCS
let gcsHeartbeatInterval: NodeJS.Timeout | null = null;

// Stream rate retry: ArduPilot may not accept stream requests until it recognizes us as a GCS
let streamRateRetryTimeout: NodeJS.Timeout | null = null;
// Deferred legacy REQUEST_DATA_STREAM fallback (see sendStreamRateRequests)
let legacyStreamFallbackTimeout: NodeJS.Timeout | null = null;
// True once we've sent SET_MESSAGE_INTERVAL overrides this session, so
// switching to 'fc' knows there is something to undo.
let sessionRatesRequested = false;
// Freshness marker for the primary link's ATTITUDE stream
let lastAttitudeAtMs = 0;

// Telemetry stream rate presets (Hz values per message category).
// 'fc' has no preset on purpose: it means "send no rate requests at all".
const STREAM_RATE_PRESETS: Record<Exclude<TelemetrySpeed, 'fc'>, { attitude: number; position: number; other: number }> = {
  eco:    { attitude: 10, position: 4,  other: 2 },
  normal: { attitude: 30, position: 10, other: 5 },
  max:    { attitude: 50, position: 15, other: 10 },
};

/**
 * Links waiting on the pilot's permission to send legacy stream requests.
 *
 * Reached only when the modern SET_MESSAGE_INTERVAL path produced nothing AND
 * the vehicle is one that SAVES legacy rates into its SR*_ parameters (see
 * shared/stream-rates.ts). Rather than silently rewriting the vehicle or
 * silently leaving the pilot with no telemetry, the decision is theirs.
 */
interface PendingLegacyStreamConsent {
  transport: Transport;
  sysid: number;
  compid: number;
  mavType: number | null;
  isFleetLink: boolean;
}
const pendingLegacyConsent = new Map<string, PendingLegacyStreamConsent>();

/** Vehicles the pilot has already answered for, so they are asked once. */
const legacyConsentAnswered = new Set<string>();

function legacyConsentKey(sysid: number, compid: number): string {
  return `${sysid}:${compid}`;
}

/**
 * Ask the renderer to put the question to the pilot. A no-op if they have
 * already answered for this vehicle this session.
 */
function askForLegacyStreamConsent(
  mainWindow: BrowserWindow,
  pending: PendingLegacyStreamConsent,
  label: string,
): void {
  const requestId = legacyConsentKey(pending.sysid, pending.compid);
  if (legacyConsentAnswered.has(requestId)) return;
  pendingLegacyConsent.set(requestId, pending);
  safeSend(mainWindow, IPC_CHANNELS.TELEMETRY_LEGACY_STREAM_CONSENT_REQUEST, {
    requestId,
    sysid: pending.sysid,
    compid: pending.compid,
    mavType: pending.mavType,
    label,
    isFleetLink: pending.isFleetLink,
  } satisfies LegacyStreamConsentRequest);
}

// Current telemetry speed (updated from settings on connect, from renderer on toggle)
let currentTelemetrySpeed: TelemetrySpeed = 'normal';

// Display flush cap tracks the request-rate selector; 30 Hz ceiling matches
// the mobile app, which runs its horizon there without a render storm.
function telemetryBatchIntervalMs(): number {
  switch (currentTelemetrySpeed) {
    case 'max':    return 33;  // ~30 Hz
    case 'fc':     return 33;  // hands-off: paint the FC's own rate, don't cap it
    case 'normal': return 50;  // ~20 Hz
    default:       return 100; // eco: 10 Hz
  }
}

/**
 * Send REQUEST_DATA_STREAM (msg #66) for legacy stream groups.
 * This is the older, universally-supported method used by Mission Planner.
 * ArduPilot maps stream groups to individual messages internally.
 *
 * Stream groups:
 *   0=ALL, 1=RAW_SENSORS, 2=EXTENDED_STATUS, 3=RC_CHANNELS,
 *   4=RAW_CONTROLLER, 6=POSITION, 10=EXTRA1, 11=EXTRA2, 12=EXTRA3
 */
async function sendLegacyStreamRequests(mainWindow: BrowserWindow, speed: TelemetrySpeed): Promise<void> {
  if (speed === 'fc') return;
  if (!currentTransport?.isOpen || !connectionState.isConnected) return;

  const preset = STREAM_RATE_PRESETS[speed];
  if (!preset) return;

  // ArduPlane SAVES legacy-requested rates into SR*_ (see shared/stream-rates.ts).
  // A GCS must not rewrite a pilot's configuration, so this path is simply not
  // available on those vehicles; the modern per-message path already ran.
  if (persistsStreamRates(connectionState.mavType)) {
    // Not our call to make: these requests would be written into the pilot's
    // SR*_ parameters and outlive the session. Ask.
    sendLog(mainWindow, 'warn',
      'No telemetry, and this vehicle saves legacy stream rates to its SR*_ parameters',
      'Asking before changing the vehicle. See shared/stream-rates.ts.');
    askForLegacyStreamConsent(mainWindow, {
      transport: currentTransport,
      sysid: connectionState.systemId ?? 1,
      compid: connectionState.componentId ?? 1,
      mavType: connectionState.mavType ?? null,
      isFleetLink: false,
    }, connectionState.vehicleType ?? 'this vehicle');
    return;
  }

  // Capped, never the pilot's chosen preset: a fallback must not be able to
  // burn 50 Hz attitude into anything.
  const rates = cappedLegacyRates(preset);

  const targetSys = connectionState.systemId ?? 1;
  const targetComp = connectionState.componentId ?? 1;

  // Map stream groups to Hz rates (same groups Mission Planner requests)
  const streamRequests = [
    { streamId: 1,  hz: rates.other },     // RAW_SENSORS: RAW_IMU, SCALED_PRESSURE, GPS_RAW_INT
    { streamId: 2,  hz: rates.other },     // EXTENDED_STATUS: SYS_STATUS, GPS_RAW_INT, NAV_CONTROLLER
    { streamId: 3,  hz: rates.other },     // RC_CHANNELS: RC_CHANNELS, SERVO_OUTPUT_RAW
    { streamId: 6,  hz: rates.position },  // POSITION: GLOBAL_POSITION_INT, LOCAL_POSITION
    { streamId: 10, hz: rates.attitude },  // EXTRA1: ATTITUDE
    { streamId: 11, hz: rates.position },  // EXTRA2: VFR_HUD
    { streamId: 12, hz: rates.other },     // EXTRA3: BATTERY_STATUS, etc.
  ];

  for (const req of streamRequests) {
    if (!currentTransport?.isOpen) break;
    try {
      const payload = serializeRequestDataStream({
        targetSystem: targetSys,
        targetComponent: targetComp,
        reqStreamId: req.streamId,
        reqMessageRate: req.hz,
        startStop: 1, // 1 = start sending
      });
      const pkt = await sendMavlinkPacket(REQUEST_DATA_STREAM_ID, payload, REQUEST_DATA_STREAM_CRC_EXTRA);
      await currentTransport!.write(pkt);
      await new Promise(resolve => setTimeout(resolve, 20));
    } catch {
      // Non-critical, SET_MESSAGE_INTERVAL is the primary method
    }
  }
}

// Messages whose rates the speed presets manage, with their preset category.
// Shared by the request path and the 'fc' restore path so both cover the
// exact same set.
const TELEM_STREAM_MESSAGES: { msgId: number; cat: 'attitude' | 'position' | 'other'; hz?: number }[] = [
  { msgId: 30, cat: 'attitude' },        // ATTITUDE
  { msgId: 33, cat: 'position' },        // GLOBAL_POSITION_INT
  { msgId: 24, cat: 'other' },           // GPS_RAW_INT
  { msgId: 124, cat: 'other' },          // GPS2_RAW (FC only sends it when a 2nd GPS is present)
  { msgId: 1,  cat: 'other' },           // SYS_STATUS
  { msgId: 35, cat: 'other' },           // RC_CHANNELS_RAW (fallback for ELRS-over-MAVLink)
  { msgId: 65, cat: 'other' },           // RC_CHANNELS
  { msgId: 74, cat: 'other' },           // VFR_HUD
  { msgId: 42, cat: 'other', hz: 2 },    // MISSION_CURRENT (current WP; not honored via SRx on TCP, must request)
  { msgId: 62, cat: 'other', hz: 2 },    // NAV_CONTROLLER_OUTPUT (wp distance/bearing/xtrack)
  { msgId: 36, cat: 'other' },           // SERVO_OUTPUT_RAW
  { msgId: 27, cat: 'other' },           // RAW_IMU
  { msgId: 29, cat: 'other' },           // SCALED_PRESSURE
  { msgId: 168, cat: 'other', hz: 1 },   // WIND (ArduPilot wind estimation, 1Hz is plenty)
  { msgId: 132, cat: 'other', hz: 5 },   // DISTANCE_SENSOR (rangefinder + proximity sectors)
  { msgId: 193, cat: 'other', hz: 2 },   // EKF_STATUS_REPORT (EKF health instrument)
  { msgId: 242, cat: 'other', hz: 0.2 }, // HOME_POSITION (the FC moves home on arm; everything reads it)
  { msgId: 231, cat: 'other', hz: 1 },   // WIND_COV (PX4's wind message; AP uses 168)
  { msgId: 241, cat: 'other' },          // VIBRATION (for motor test view)
  { msgId: 226, cat: 'other', hz: 2 },   // RPM (RPM1/RPM2 sensors, heli head speed)
  { msgId: 147, cat: 'other' },          // BATTERY_STATUS (per-monitor batteries, #126)
  { msgId: 87,  cat: 'other', hz: 2 },   // POSITION_TARGET_GLOBAL_INT (fly-here target/line; AP pushes it unrequested, PX4 only on request)
  { msgId: 11030, cat: 'other' },        // ESC_TELEMETRY_1_TO_4
  { msgId: 11031, cat: 'other' },        // ESC_TELEMETRY_5_TO_8
  { msgId: 11032, cat: 'other' },        // ESC_TELEMETRY_9_TO_12
];

/**
 * One MAV_CMD_SET_MESSAGE_INTERVAL. Interval 0 restores the FC's own rate.
 *
 * Session-only by design: the command never touches the stream-rate
 * parameters, so it is the safe way to try a rate before keeping it.
 */
async function sendMessageInterval(msgId: number, intervalUs: number): Promise<boolean> {
  if (!currentTransport?.isOpen) return false;
  try {
    const cmdPayload = serializeCommandLong({
      targetSystem: connectionState.systemId ?? 1,
      targetComponent: connectionState.componentId ?? 1,
      command: 511, // MAV_CMD_SET_MESSAGE_INTERVAL
      confirmation: 0,
      param1: msgId,
      param2: intervalUs,
      param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
    });
    const pkt = await sendMavlinkPacket(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA);
    await currentTransport!.write(pkt);
    // Small delay between commands so FC can process each one
    await new Promise(resolve => setTimeout(resolve, 30));
    return true;
  } catch (err) {
    console.error(`[StreamRate] Failed to send interval for msg #${msgId}:`, err);
    return false;
  }
}

/**
 * Send MAV_CMD_SET_MESSAGE_INTERVAL for all telemetry streams.
 *
 * SET_MESSAGE_INTERVAL is transient (RAM only). The legacy REQUEST_DATA_STREAM
 * is NOT: ArduPilot persists those rates into the user's SRx_* parameters
 * (persist_streamrates), permanently overwriting rates tuned for a
 * bandwidth-limited link. So legacy is a deferred last resort: it is only sent
 * if no ATTITUDE is flowing a few seconds after the interval commands (very
 * old firmware). If data flows - from our commands or the FC's own configured
 * rates - we never emit it.
 *
 * speed 'fc' sends no requests; if we already overrode rates this session it
 * hands them back to the FC via interval 0 ("restore default rate").
 */
async function sendStreamRateRequests(mainWindow: BrowserWindow, speed: TelemetrySpeed): Promise<void> {
  if (!currentTransport?.isOpen || !connectionState.isConnected) return;

  if (legacyStreamFallbackTimeout) {
    clearTimeout(legacyStreamFallbackTimeout);
    legacyStreamFallbackTimeout = null;
  }

  const sendInterval = sendMessageInterval;

  if (speed === 'fc') {
    currentTelemetrySpeed = 'fc';
    if (sessionRatesRequested) {
      // Undo our session overrides: interval 0 = "restore default rate", so
      // the FC falls back to its configured SRx_* rates immediately.
      sessionRatesRequested = false;
      let restored = 0;
      for (const m of TELEM_STREAM_MESSAGES) {
        if (await sendInterval(m.msgId, 0)) restored++;
      }
      sendLog(mainWindow, 'info', 'Telemetry rate: FC-controlled', `Handed rates back to the FC (${restored}/${TELEM_STREAM_MESSAGES.length} messages restored to FC defaults)`);
    } else {
      sendLog(mainWindow, 'info', 'Telemetry rate: FC-controlled', 'No rate requests sent; the FC streams at its configured SRx_* rates');
    }
    return;
  }

  const rates = STREAM_RATE_PRESETS[speed];
  if (!rates) return;

  let sent = 0;
  for (const m of TELEM_STREAM_MESSAGES) {
    const hz = m.hz ?? rates[m.cat];
    if (await sendInterval(m.msgId, Math.round(1_000_000 / hz))) sent++;
  }
  if (sent > 0) sessionRatesRequested = true;

  // Deferred legacy fallback (see doc comment above): only if nothing flows.
  legacyStreamFallbackTimeout = setTimeout(async () => {
    legacyStreamFallbackTimeout = null;
    if (!currentTransport?.isOpen || !connectionState.isConnected) return;
    if (currentTelemetrySpeed === 'fc') return;
    if (Date.now() - lastAttitudeAtMs < 3000) return; // Telemetry is flowing, don't touch SRx params
    sendLog(mainWindow, 'warn', 'No telemetry after SET_MESSAGE_INTERVAL, falling back to legacy stream requests', 'Note: ArduPilot saves legacy-requested rates into the SRx_* parameters');
    await sendLegacyStreamRequests(mainWindow, currentTelemetrySpeed);
  }, 4000);

  currentTelemetrySpeed = speed;
  sendLog(mainWindow, 'info', `Telemetry rate: ${speed}`, `${sent}/${TELEM_STREAM_MESSAGES.length} cmds sent - ATT ${rates.attitude}Hz, POS ${rates.position}Hz, OTHER ${rates.other}Hz`);
}

/**
 * Request telemetry streams on a SPECIFIC transport for a SPECIFIC vehicle.
 *
 * Unlike sendStreamRateRequests (which only targets the primary currentTransport),
 * this is transport-agnostic and used for background / fleet / swarm / orchestration
 * links. ArduPilot only streams telemetry to a GCS that explicitly requests it: a
 * passively-listening multi-vehicle transport gets HEARTBEAT-only (mode/armed/type
 * show, but GPS/battery/position/attitude stay at zero) until we ask. SITL's SRx_*
 * stream-rate params are NOT honored on a TCP link in current ArduPilot master, so
 * the request must come from us. A single REQUEST_DATA_STREAM is durable (the FC
 * keeps streaming without continuous GCS heartbeats), but real radio links drop
 * packets, so we send a few times.
 */
async function requestStreamsOnTransport(
  transport: Transport,
  sysid: number,
  compid: number,
  speed: TelemetrySpeed,
  /**
   * The vehicle's MAV_TYPE, when the caller knows it. Decides whether the
   * legacy REQUEST_DATA_STREAM half of this function may run at all: on a
   * plane those rates are written into SR*_ and outlive the session. Omitted
   * means unknown, which is treated as persisting.
   */
  mavType?: number,
): Promise<void> {
  if (speed === 'fc') return;
  const preset = STREAM_RATE_PRESETS[speed];
  if (!preset) return;
  const rates = preset;

  const messageIntervals = [
    { msgId: 30, hz: rates.attitude },  // ATTITUDE
    { msgId: 33, hz: rates.position },  // GLOBAL_POSITION_INT
    { msgId: 24, hz: rates.other },     // GPS_RAW_INT
    { msgId: 1,  hz: rates.other },     // SYS_STATUS (battery)
    { msgId: 65, hz: rates.other },     // RC_CHANNELS
    { msgId: 74, hz: rates.other },     // VFR_HUD
    { msgId: 42, hz: 2 },               // MISSION_CURRENT (current WP)
    { msgId: 62, hz: 2 },               // NAV_CONTROLLER_OUTPUT (wp distance/bearing)
    { msgId: 27, hz: rates.other },     // RAW_IMU
  ];

  // Capped, not the pilot's preset: see the guard below and
  // shared/stream-rates.ts. The per-message requests above are session-only
  // and use the full preset; only this legacy table is fenced.
  const legacyRates = cappedLegacyRates(rates);
  const legacyStreams = [
    { streamId: 2,  hz: legacyRates.other },     // EXTENDED_STATUS
    { streamId: 6,  hz: legacyRates.position },  // POSITION
    { streamId: 10, hz: legacyRates.attitude },  // EXTRA1 (ATTITUDE)
    { streamId: 11, hz: legacyRates.position },  // EXTRA2 (VFR_HUD)
    { streamId: 12, hz: legacyRates.other },     // EXTRA3 (battery, etc.)
    { streamId: 1,  hz: legacyRates.other },     // RAW_SENSORS (GPS_RAW_INT)
  ];

  for (const req of messageIntervals) {
    if (!transport.isOpen) return;
    try {
      const intervalUs = Math.round(1_000_000 / req.hz);
      const cmdPayload = serializeCommandLong({
        targetSystem: sysid,
        targetComponent: compid,
        command: 511, // MAV_CMD_SET_MESSAGE_INTERVAL
        confirmation: 0,
        param1: req.msgId,
        param2: intervalUs,
        param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
      });
      const pkt = await sendMavlinkPacket(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { link: transport });
      await transport.write(pkt);
      await new Promise(resolve => setTimeout(resolve, 15));
    } catch {
      // Best-effort; the legacy REQUEST_DATA_STREAM below is the reliable fallback.
    }
  }

  // Legacy REQUEST_DATA_STREAM groups - universally supported and verified to
  // start full telemetry on ArduPilot master where SET_MESSAGE_INTERVAL/SRx params do not.
  //
  // This used to run unconditionally on every fleet link, at the pilot's
  // chosen preset. On a plane that meant rewriting its SR*_ parameters on
  // every connect, which is what a pilot reported. Now: never on a vehicle
  // that saves them, and capped when it does run.
  if (persistsStreamRates(mavType)) {
    // Same rule on a fleet link, and it matters more here: this path used to
    // fire on every connect, so a fleet plane had its parameters rewritten
    // every single time.
    const win = getMainWindow();
    if (win) {
      askForLegacyStreamConsent(win, {
        transport,
        sysid,
        compid,
        mavType: mavType ?? null,
        isFleetLink: true,
      }, `vehicle ${sysid}`);
    }
    return;
  }
  for (const req of legacyStreams) {
    if (!transport.isOpen) return;
    try {
      const payload = serializeRequestDataStream({
        targetSystem: sysid,
        targetComponent: compid,
        reqStreamId: req.streamId,
        reqMessageRate: req.hz,
        startStop: 1,
      });
      const pkt = await sendMavlinkPacket(REQUEST_DATA_STREAM_ID, payload, REQUEST_DATA_STREAM_CRC_EXTRA, { link: transport });
      await transport.write(pkt);
      await new Promise(resolve => setTimeout(resolve, 15));
    } catch {
      // Best-effort.
    }
  }
}

// BSOD FIX: MAVLink processing state to prevent overlapping packet processing
let processingMavlink = false;
const pendingMavlinkData: Uint8Array[] = [];

// Battery fix: Coalesce MAVLink telemetry into a single IPC batch at 10Hz max
// Telemetry batches keyed by source vehicleKey, so a second vehicle or an
// antenna tracker sharing the primary link accumulates into its own batch and
// never corrupts the primary vehicle's telemetry. `'__primary__'` is used
// before the primary transport is registered (early bytes during connect).
let mavlinkTelemetryBatches: Record<string, Record<string, unknown>> = {};
let mavlinkBatchTimer: NodeJS.Timeout | null = null;
// Source vehicleKey for the packet currently being parsed. Set at the top of
// parseTelemetry and read by queueMavlinkTelemetry; safe because parseTelemetry
// and every queue call it triggers run synchronously with no awaits between.
const vehicleProfiles = new ProfileCollector();

/**
 * The mode to select before starting a mission on one specific vehicle.
 *
 * Splits into the firmware families here because the profile only exists for a
 * third-party vehicle; ArduPilot and PX4 are read from their own tables.
 */
function missionModeForVehicle(
  vehicleKey: string,
  autopilot: number,
  mavType: number,
): number | null {
  return missionAutoMode(autopilot, mavType, missionModeId(vehicleProfiles.get(vehicleKey)));
}

let parseVehicleKey = '__primary__';
const PRIMARY_BATCH_KEY = '__primary__';

// RC channel merge: msg 65 (RC_CHANNELS, 18ch) + msg 35 (RC_CHANNELS_RAW, 8ch) fallback.
// Some FCs (e.g. ELRS over MAVLink) may send stale stick data in msg 65 but fresh data in msg 35.
let rcMsg65: { channels: number[]; chancount: number; rssi: number } = { channels: [], chancount: 0, rssi: 0 };
let rcMsg35: { channels: number[]; rssi: number } = { channels: [], rssi: 0 };

function emitMergedRcChannels(mainWindow: BrowserWindow): void {
  const has65 = rcMsg65.chancount > 0;
  const has35 = rcMsg35.channels.length > 0;
  if (!has65 && !has35) return;

  // Base from msg 65 (up to 18 channels), fall back to msg 35 (8 channels)
  const channels = has65 ? [...rcMsg65.channels] : [...rcMsg35.channels];
  const chancount = has65 ? rcMsg65.chancount : rcMsg35.channels.length;
  const rssi = has65 ? rcMsg65.rssi : rcMsg35.rssi;

  // Overlay msg 35 channels 1-8 onto msg 65 when both exist.
  // In normal operation both sources match; when msg 65 has stale sticks, msg 35 fixes them.
  if (has65 && has35) {
    for (let i = 0; i < rcMsg35.channels.length && i < channels.length; i++) {
      channels[i] = rcMsg35.channels[i]!;
    }
  }

  queueMavlinkTelemetry(mainWindow, {
    rcChannels: { channels, chancount, rssi } as RcChannelsData,
  });
}

// Latest RC input per sysid, so arming can tell whether a real transmitter is driving the vehicle.
const rcInputBySysid = new Map<number, { channels: number[]; at: number }>();

/** RC channels the vehicle reported in the last 3 s, or null when it sent none (RC_CHANNELS not streamed). */
function recentRcInput(sysid: number): number[] | null {
  const rc = rcInputBySysid.get(sysid);
  return rc && Date.now() - rc.at < 3000 ? rc.channels : null;
}

function resetRcChannelState(): void {
  rcMsg65 = { channels: [], chancount: 0, rssi: 0 };
  rcMsg35 = { channels: [], rssi: 0 };
  rcInputBySysid.clear();
}

function queueMavlinkTelemetry(mainWindow: BrowserWindow, fields: Record<string, unknown>, vehicleKey?: string) {
  const batch = (mavlinkTelemetryBatches[vehicleKey ?? parseVehicleKey] ??= {});
  Object.assign(batch, fields);
  if (!mavlinkBatchTimer) {
    mavlinkBatchTimer = setTimeout(() => {
      // One TELEMETRY_BATCH per vehicle, tagged so the renderer routes it to the
      // right per-vehicle slice. The active vehicle drives the legacy view.
      for (const [vehicleKey, b] of Object.entries(mavlinkTelemetryBatches)) {
        safeSend(mainWindow, IPC_CHANNELS.TELEMETRY_BATCH, { ...b, __vehicleKey: vehicleKey });
      }
      mavlinkTelemetryBatches = {};
      mavlinkBatchTimer = null;
    }, telemetryBatchIntervalMs());
  }
}

// =============================================================================
// PX4 virtual joystick — neutral MANUAL_CONTROL (69) stream
// =============================================================================
// PX4 gates arming and every stick-flown mode (POSCTL/ALTCTL/...) on having a
// manual control source; without one it spams "PreArm: No manual control
// input", auto-disarms after arming, and refuses mode switches. QGC solves
// this with a virtual joystick; we do the same for SITL: neutral sticks at
// 10Hz (z=0 is center-throttle in PX4's [-1000,1000] mapping = hold). Only on
// loopback links — a real vehicle keeps its real RC (COM_RC_IN_MODE default
// "keep first" would ignore us anyway, but don't even offer it).
const MANUAL_CONTROL_ID = 69;
const MANUAL_CONTROL_CRC_EXTRA = 243;
let px4ManualControlTimer: ReturnType<typeof setInterval> | null = null;

function px4LinkIsLoopback(): boolean {
  const o = lastConnectOptions;
  if (!o || o.type === 'serial') return false;
  const h = o.host ?? o.udpRemoteHost;
  return !h || h === '127.0.0.1' || h === 'localhost';
}

function startPx4ManualControlStream(): void {
  if (px4ManualControlTimer) return;
  if (connectionState.firmware !== 'px4' || !px4LinkIsLoopback()) return;
  const mw = getMainWindow();
  if (mw) sendLog(mw, 'info', 'PX4 SITL: streaming neutral virtual-joystick input (MANUAL_CONTROL)');
  px4ManualControlTimer = setInterval(() => {
    void (async () => {
      try {
        if (!currentTransport?.isOpen || connectionState.firmware !== 'px4') return;
        const payload = new Uint8Array(11);
        const dv = new DataView(payload.buffer);
        dv.setInt16(0, 0, true);  // x — pitch centered
        dv.setInt16(2, 0, true);  // y — roll centered
        dv.setInt16(4, 0, true);  // z — throttle centered (hold)
        dv.setInt16(6, 0, true);  // r — yaw centered
        dv.setUint16(8, 0, true); // buttons
        payload[10] = connectionState.systemId ?? 1;
        const pkt = await sendMavlinkPacket(MANUAL_CONTROL_ID, payload, MANUAL_CONTROL_CRC_EXTRA);
        await currentTransport.write(pkt);
      } catch { /* transport churn mid-send is fine */ }
    })();
  }, 100);
}

function stopPx4ManualControlStream(): void {
  if (px4ManualControlTimer) {
    clearInterval(px4ManualControlTimer);
    px4ManualControlTimer = null;
  }
}

// PX4 motor test (MAV_CMD_ACTUATOR_TEST) re-send timers. PX4 caps a single
// test command at 3 s (Commander::handleCommandActuatorTest clamps timeout_ms
// to 3000), so longer durations are covered by chained re-sends.
let px4MotorTestTimers: NodeJS.Timeout[] = [];

function clearPx4MotorTestTimers(): void {
  for (const t of px4MotorTestTimers) clearTimeout(t);
  px4MotorTestTimers = [];
}

/**
 * BSOD FIX: Clean up all transport event listeners
 * Must be called BEFORE closing transport to prevent orphaned handlers
 */
function cleanupTransportListeners(): void {
  // A reconnect on the same key may be a different vehicle entirely, and inheriting a
  // profile would mean showing screens for capabilities the new one never claimed.
  vehicleProfiles.clear();

  if (currentTransport) {
    if (mavlinkDataHandler) {
      currentTransport.off('data', mavlinkDataHandler as (...args: unknown[]) => void);
    }
    if (transportErrorHandler) {
      currentTransport.off('error', transportErrorHandler as (...args: unknown[]) => void);
    }
    if (transportCloseHandler) {
      currentTransport.off('close', transportCloseHandler as (...args: unknown[]) => void);
    }
  }
  stopCrsfLink();
  void gpsPassthrough?.stop();
  mavlinkDataHandler = null;
  transportErrorHandler = null;
  transportCloseHandler = null;
  processingMavlink = false;
  pendingMavlinkData.length = 0;
  // Multi-vehicle shadow: tear down the registry mirror alongside the legacy
  // listeners. Every teardown path funnels through here, so this is the single
  // place the primary session is unregistered.
  clearPrimarySession();
}

/** Config used for the most recent primary session, reused on auto-reconnect. */
let lastPrimaryConfig: TransportConfig | null = null;

/**
 * Multi-vehicle shadow: register the current legacy transport + parser into the
 * ConnectionRegistry as the primary session. Called once the connection is
 * confirmed to be MAVLink (past MSP detection). Re-registers cleanly if a stale
 * primary id is still around. Pass `config` on a fresh connect; omit it on
 * auto-reconnect to reuse the original connection's config.
 */
function registerPrimarySession(config?: TransportConfig): void {
  if (config) lastPrimaryConfig = config;
  const cfg = config ?? lastPrimaryConfig;
  if (!cfg) return;
  // Drop any stale primary session FIRST, notifying the renderer (VEHICLE_LOST)
  // so it reaps the old vehicle. A bare unregister() here would leave the
  // renderer's knownVehicles holding the previous transport-scoped key; the
  // reconnect then registers a fresh transport (new UUID -> new key) and the old
  // entry lingers as a dead "clone" - one per SITL stop/start cycle, presenting a
  // single SITL as a phantom swarm. clearPrimarySession() no-ops if none is set.
  clearPrimarySession();
  if (currentTransport && mavlinkParser) {
    primaryTransportId = connectionRegistry.register(currentTransport, mavlinkParser, cfg);
  }
}

/** Multi-vehicle shadow: drop the primary session from the registry, if any. */
function clearPrimarySession(): void {
  if (linkBond) dissolveBond(true);
  if (!primaryTransportId) return;
  // Notify the renderer of every vehicle going away before we drop the entry.
  const transport = connectionRegistry.getTransport(primaryTransportId);
  const win = getMainWindow();
  if (transport && win) {
    for (const vehicle of transport.vehicles.values()) {
      safeSend(win, IPC_CHANNELS.COMMS_VEHICLE_LOST, vehicle.key);
    }
  }
  connectionRegistry.unregister(primaryTransportId);
  primaryTransportId = null;
}

// ── One vehicle over several links (SiK, mLRS, LTE) ────────────────────────
// A background link whose heartbeat carries the connected vehicle's sysid joins it instead of
// becoming a second vehicle. currentTransport turns into a proxy that writes through the bond.

const BOND_ORIGIN_ID = 'origin';
let linkBond: LinkBond | null = null;
// Same stats engine with one member, so a lone link still shows rate, loss and RSSI.
let singleLinkStats: LinkBond | null = null;
let singleLinkTimer: NodeJS.Timeout | null = null;

function currentLinkStatus(): LinkBondStatus | null {
  if (linkBond && linkBond.size > 1) return linkBond.status();
  return singleLinkStats ? { ...singleLinkStats.status(), single: true } : null;
}

function noteSingleLinkPacket(packet: MAVLinkPacket): void {
  if (linkBond || !connectionState.isConnected || connectionState.protocol === 'msp' || !currentTransport) return;
  const sysid = connectionState.systemId;
  if (sysid === undefined) return;
  if (!singleLinkStats || singleLinkStats.sysid !== sysid) {
    singleLinkStats = new LinkBond({ sysid });
    singleLinkStats.addMember(BOND_ORIGIN_ID, currentTransport, bondLinkLabel(lastPrimaryConfig), bondLinkKind(lastPrimaryConfig), true, Date.now());
  }
  singleLinkStats.accept(BOND_ORIGIN_ID, packet);
  if (!singleLinkTimer) {
    singleLinkTimer = setInterval(() => {
      if (!connectionState.isConnected) {
        singleLinkStats = null;
        if (singleLinkTimer) clearInterval(singleLinkTimer);
        singleLinkTimer = null;
      }
      if (!linkBond) pushBondStatus(getMainWindow());
    }, 1000);
  }
}
let bondOriginTransport: Transport | null = null;
let bondPacketSink: ((packet: MAVLinkPacket) => void) | null = null;
let bondEvalTimer: NodeJS.Timeout | null = null;
let bondProbeTimer: NodeJS.Timeout | null = null;
let bondStatusTick = 0;
let bondProbeSeq = 1n;
const bondedTransportIds = new Set<TransportId>();
/** Links of the vehicle that closed (radio unplugged, socket dropped), retried until they rejoin. */
const bondRelinks = new Map<string, ReturnType<typeof setInterval>>();
const BOND_RELINK_MS = 2000;
/** An opened link that brings no heartbeat of the vehicle in this time is closed and tried again. */
const BOND_RELINK_JOIN_MS = 8000;
let bondRelinkOpen: ((options: TransportConfig) => Promise<TransportId | null>) | null = null;
let bondRelinkDrop: ((transportId: TransportId) => Promise<void>) | null = null;

function scheduleBondRelink(options: TransportConfig | null): void {
  if (!options || !bondRelinkOpen) return;
  const key = JSON.stringify(options);
  if (bondRelinks.has(key)) return;
  let busy = false;
  let attempt: { id: TransportId; at: number } | null = null;
  const stop = () => {
    clearInterval(timer);
    bondRelinks.delete(key);
  };
  const timer = setInterval(() => {
    if (!connectionState.isConnected || connectionState.protocol === 'msp' || !bondRelinkOpen) {
      stop();
      if (attempt && !bondedTransportIds.has(attempt.id)) void bondRelinkDrop?.(attempt.id);
      return;
    }
    if (busy) return;
    if (attempt && bondedTransportIds.has(attempt.id)) {
      stop();
      return;
    }
    if (attempt && connectionRegistry.getTransport(attempt.id) && Date.now() - attempt.at < BOND_RELINK_JOIN_MS) return;
    busy = true;
    const stale = attempt;
    attempt = null;
    void (async () => {
      if (stale) await bondRelinkDrop?.(stale.id);
      const id = await bondRelinkOpen!(options);
      if (id) attempt = { id, at: Date.now() };
    })().finally(() => { busy = false; });
  }, BOND_RELINK_MS);
  bondRelinks.set(key, timer);
}

function cancelBondRelinks(): void {
  for (const timer of bondRelinks.values()) clearInterval(timer);
  bondRelinks.clear();
}
const bondWaiting = new Set<TransportId>();
const linkSigners = new Map<TransportId, LinkSigner>();

/** The active key first, then the other saved ones. */
function knownSigningKeys(): readonly Uint8Array[] {
  return signingKey ? [signingKey, ...allSavedKeys] : allSavedKeys;
}

function bondLinkKind(cfg?: TransportConfig | null): BondLinkKind {
  if (cfg?.type === 'serial' || cfg?.type === 'udp' || cfg?.type === 'tcp') return cfg.type;
  return 'other';
}

function bondLinkLabel(cfg?: TransportConfig | null): string {
  if (cfg?.type === 'serial') return (cfg.port ?? '').split(/[\\/]/).pop() || t('main:linkBond.serial');
  if (cfg?.type === 'udp') {
    return cfg.udpMode === 'client' && cfg.udpRemoteHost
      ? `UDP ${cfg.udpRemoteHost}:${cfg.udpRemotePort ?? ''}`
      : `UDP ${cfg.udpPort ?? 14550}`;
  }
  if (cfg?.type === 'tcp') return `TCP ${cfg.host ?? ''}:${cfg.tcpPort ?? ''}`;
  return t('main:linkBond.link');
}

function bondedTransportProxy(origin: Transport): Transport {
  return new Proxy(origin, {
    get(target, prop) {
      if (prop === 'write') return (d: Uint8Array) => (linkBond ? linkBond.write(d) : target.write(d));
      if (prop === 'isOpen') return linkBond ? linkBond.allTransports().length > 0 : target.isOpen;
      if (prop === 'close') {
        return async () => {
          await closeBondedLinks();
          if (target.isOpen) await target.close();
        };
      }
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

function bondLabel(id: string | null): string | null {
  if (!id || !linkBond) return null;
  return linkBond.status().members.find((m) => m.id === id)?.label ?? null;
}

function pushBondStatus(win: BrowserWindow | null): void {
  if (!win) return;
  safeSend(win, IPC_CHANNELS.LINK_BOND_CHANGED, currentLinkStatus());
}

function announceBondEvents(win: BrowserWindow | null, events: LinkBondEvent[], removed?: { id: string; label: string | null }): void {
  const labelOf = (id: string | null | undefined) => (removed && id === removed.id ? removed.label : bondLabel(id ?? null));
  for (const event of events) {
    const fromLabel = event.type === 'switched' ? labelOf(event.fromId) : event.type === 'allLost' ? null : labelOf(event.id);
    const toLabel = event.type === 'switched' ? labelOf(event.toId) : null;
    if (win) {
      if (event.type === 'switched') {
        const key = event.reason === 'manual' ? 'main:linkBond.switchedManual' : event.reason === 'recovered' ? 'main:linkBond.switchedBack' : 'main:linkBond.switchedLost';
        sendLog(win, 'warn', t(key, { to: toLabel ?? '', from: fromLabel ?? '' }));
      } else if (event.type === 'lost') {
        sendLog(win, 'warn', t('main:linkBond.linkLost', { link: fromLabel ?? '' }));
      } else if (event.type === 'regained') {
        sendLog(win, 'info', t('main:linkBond.linkRegained', { link: fromLabel ?? '' }));
      }
      const notice: LinkBondNotice = { event, fromLabel, toLabel, at: Date.now() };
      safeSend(win, IPC_CHANNELS.LINK_BOND_EVENT, notice);
    }
  }
  if (events.length > 0) pushBondStatus(win);
}

function startBondTimers(): void {
  stopBondTimers();
  bondEvalTimer = setInterval(() => {
    if (!linkBond) return;
    const win = getMainWindow();
    announceBondEvents(win, linkBond.evaluate());
    if (++bondStatusTick % 4 === 0) pushBondStatus(win);
  }, 250);
  // TIMESYNC on every link: ArduPilot answers on the link a request came in on, so each reply
  // gives that link's round trip.
  bondProbeTimer = setInterval(() => {
    if (!linkBond) return;
    for (const m of linkBond.status().members) {
      const tr = linkBond.transportOf(m.id);
      if (!tr?.isOpen) continue;
      const ts1 = (BigInt(Date.now()) * 1_000_000n) + bondProbeSeq++;
      const payload = new Uint8Array(16);
      new DataView(payload.buffer).setBigInt64(8, ts1, true);
      linkBond.noteProbe(m.id, ts1);
      void sendMavlinkPacket(TIMESYNC_ID, payload, TIMESYNC_CRC_EXTRA, { link: currentTransport ?? tr })
        .then((pkt) => tr.write(pkt))
        .catch(() => {});
    }
  }, 2000);
}

function stopBondTimers(): void {
  if (bondEvalTimer) clearInterval(bondEvalTimer);
  if (bondProbeTimer) clearInterval(bondProbeTimer);
  bondEvalTimer = null;
  bondProbeTimer = null;
}

/** Packets of a link that joined the vehicle: first copies go into the primary pipeline. */
function acceptBondedPacket(transportId: TransportId, packet: MAVLinkPacket): void {
  if (!linkBond?.accept(transportId, packet)) return;
  bondPacketSink?.(packet);
}

/**
 * Called for a heartbeat on a background link. True when that link belongs to the connected
 * vehicle (it joined, or already had): the caller then skips fleet discovery for it.
 */
function tryJoinBond(transportId: TransportId, sysid: number, compid: number, vehicleType: number): boolean {
  if (bondedTransportIds.has(transportId)) return true;
  if (bondWaiting.has(transportId)) {
    if (!connectionState.isConnected) return true;
    bondWaiting.delete(transportId);
  }
  if (!connectionState.isConnected || !currentTransport || connectionState.protocol === 'msp') return false;
  if (sysid !== connectionState.systemId || !bondPacketSink) return false;
  const entry = connectionRegistry.getTransport(transportId);
  if (!entry) return false;
  const win = getMainWindow();
  if (!linkBond) {
    linkBond = new LinkBond({ sysid });
    bondOriginTransport = currentTransport;
    linkBond.addMember(BOND_ORIGIN_ID, currentTransport, bondLinkLabel(lastPrimaryConfig), bondLinkKind(lastPrimaryConfig), true, Date.now());
    currentTransport = bondedTransportProxy(currentTransport);
    if (primaryTransportId) connectionRegistry.replaceTransport(primaryTransportId, currentTransport);
    startBondTimers();
  }
  const label = bondLinkLabel(entry.config);
  linkBond.addMember(transportId, entry.transport, label, bondLinkKind(entry.config));
  bondedTransportIds.add(transportId);
  for (const v of entry.vehicles.values()) if (win) safeSend(win, IPC_CHANNELS.COMMS_VEHICLE_LOST, v.key);
  entry.vehicles.clear();
  // ArduPilot streams per port: this link's port stays heartbeat-only until asked.
  const req = () => {
    if (entry.transport.isOpen) void requestStreamsOnTransport(entry.transport, sysid, compid, currentTelemetrySpeed, vehicleType).catch(() => {});
  };
  req();
  setTimeout(req, 1500);
  if (win) {
    sendLog(win, 'info', t('main:linkBond.joined', { link: label }));
    pushBondStatus(win);
  }
  return true;
}

/** A link of the bond closed or was removed by the pilot. */
function leaveBond(transportId: TransportId): void {
  bondWaiting.delete(transportId);
  if (!linkBond || !bondedTransportIds.delete(transportId)) return;
  const label = bondLabel(transportId);
  const event = linkBond.removeMember(transportId);
  const win = getMainWindow();
  if (event) announceBondEvents(win, [event], { id: transportId, label });
  if (linkBond.size <= 1 && linkBond.has(BOND_ORIGIN_ID)) dissolveBond();
  else pushBondStatus(win);
}

/**
 * Back to a single link: currentTransport is the original connection again. With `keepWaiting`
 * the extra links stay open and rejoin when the vehicle reconnects (reboot, link drop).
 */
function dissolveBond(keepWaiting = false): void {
  if (keepWaiting) for (const id of bondedTransportIds) bondWaiting.add(id);
  stopBondTimers();
  if (bondOriginTransport && currentTransport && currentTransport !== bondOriginTransport) {
    currentTransport = bondOriginTransport;
    if (primaryTransportId) connectionRegistry.replaceTransport(primaryTransportId, currentTransport);
  }
  linkBond?.clear();
  linkBond = null;
  bondOriginTransport = null;
  bondedTransportIds.clear();
  pushBondStatus(getMainWindow());
}

async function closeBondedLinks(): Promise<void> {
  const ids = [...bondedTransportIds, ...bondWaiting];
  cancelBondRelinks();
  dissolveBond();
  bondWaiting.clear();
  for (const id of ids) {
    const entry = connectionRegistry.getTransport(id);
    try {
      if (entry?.transport.isOpen) await entry.transport.close();
    } catch {
      // closing anyway
    }
    connectionRegistry.unregister(id);
    linkSigners.delete(id);
  }
}

/**
 * The original connection closed. True when another link of the vehicle is alive and took over,
 * so the caller must not tear the connection down.
 */
function bondSurvivesOriginLoss(): boolean {
  if (!linkBond?.has(BOND_ORIGIN_ID)) return false;
  const others = linkBond.status().members.filter((m) => m.id !== BOND_ORIGIN_ID && m.alive);
  if (others.length === 0) return false;
  const label = bondLabel(BOND_ORIGIN_ID);
  const event = linkBond.removeMember(BOND_ORIGIN_ID);
  if (event) announceBondEvents(getMainWindow(), [event], { id: BOND_ORIGIN_ID, label });
  scheduleBondRelink(lastPrimaryConfig);
  return true;
}

/**
 * On ArduDeck OS the system owns radios, serial ports and UDP 14550, so the app may
 * attach to the OS link and to simulators on this machine (loopback TCP), nothing else.
 */
function isAllowedOnArduDeckOs(options: ConnectOptions): boolean {
  if (options.type === 'udp' && options.udpMode === 'client') return isOsLinkEndpoint(options.udpRemoteHost, options.udpRemotePort);
  if (options.type === 'tcp') return options.host === '127.0.0.1' || options.host === 'localhost' || options.host === '::1';
  return false;
}

/** Human-readable label for a transport, for the fleet/connection UI. */
function transportLabel(config: TransportConfig): string {
  switch (config.type) {
    case 'serial':
      return config.port ? `${config.port} @ ${config.baudRate ?? 115200}` : 'Serial';
    case 'tcp':
      return `TCP ${config.host ?? ''}:${config.tcpPort ?? ''}`;
    case 'udp':
      return config.udpMode === 'client'
        ? `UDP client ${config.udpRemoteHost ?? ''}:${config.udpRemotePort ?? ''}`
        : `UDP :${config.udpPort ?? 14550}`;
    default:
      return 'Link';
  }
}

/** Project a registry transport entry to its serializable IPC shape. */
function toTransportInfoIpc(t: TransportEntry): TransportInfoIpc {
  return {
    id: t.id,
    kind: t.config.type,
    label: transportLabel(t.config),
    packetsRx: t.stats.packetsRx,
    packetsTx: t.stats.packetsTx,
    lastPacketAt: t.stats.lastPacketAt,
    lastError: t.stats.lastError,
    vehicleCount: t.vehicles.size,
    isPrimary: t.id === primaryTransportId,
  };
}

/** Project a registry vehicle entry to its serializable IPC shape. */
function toVehicleInfoIpc(v: VehicleEntry): VehicleInfoIpc {
  return {
    key: v.key,
    transportId: v.transportId,
    sysid: v.sysid,
    compid: v.compid,
    mavType: v.mavType,
    boardId: v.boardId,
    boardUid: v.boardUid,
    lastHeartbeatAt: v.lastHeartbeatAt,
    isActive: connectionRegistry.getActiveVehicleKey() === v.key,
  };
}

/**
 * Resolve a vehicleKey to the transport and MAVLink addressing needed to send
 * to it. Falls back to the active/primary connection when the key is null or
 * unknown, so legacy single-vehicle callers keep targeting the primary vehicle.
 */
function resolveVehicleTarget(
  vehicleKey: string | null,
): { transport: Transport; sysid: number; compid: number } | null {
  // These targets take MAVLink commands, which an MSP board cannot read
  if (connectionState.isConnected && connectionState.protocol === 'msp') return null;
  if (vehicleKey) {
    const vehicle = connectionRegistry.getVehicleByKey(vehicleKey);
    if (vehicle) {
      const entry = connectionRegistry.getTransport(vehicle.transportId);
      if (entry?.transport.isOpen) {
        return { transport: entry.transport, sysid: vehicle.sysid, compid: vehicle.compid };
      }
    }
  }
  if (currentTransport?.isOpen && connectionState.isConnected) {
    return { transport: currentTransport, sysid: connectionState.systemId ?? 1, compid: 1 };
  }
  // Fleet safety net: no active key pinned and no primary connection (pure fleet
  // mode). Fall back to the first registered vehicle on an open transport so map
  // commands still reach a real vehicle rather than silently no-op'ing.
  for (const v of connectionRegistry.listVehicles()) {
    const entry = connectionRegistry.getTransport(v.transportId);
    if (entry?.transport.isOpen) {
      return { transport: entry.transport, sysid: v.sysid, compid: v.compid };
    }
  }
  return null;
}

/**
 * Transport + sysid for the operator's currently-selected fleet vehicle, falling
 * back to the primary connection when nothing distinct is selected. Flight-control
 * commands (arm / mode / takeoff) target this so clicking a vehicle in the fleet
 * list switches control to it, not just the telemetry view. In the single-vehicle
 * case the active key is the primary vehicle, so behavior is unchanged.
 */
function activeFlightTarget(): { transport: Transport; sysid: number } | null {
  const resolved = resolveVehicleTarget(connectionRegistry.getActiveVehicleKey());
  return resolved ? { transport: resolved.transport, sysid: resolved.sysid } : null;
}

/** The vehicle that configuration features (parameters, calibration, FTP, logs) talk to. */
interface FocusedVehicle {
  transport: Transport;
  sysid: number;
  compid: number;
  firmware: FirmwareSource;
  /** MAV_AUTOPILOT from the heartbeat; 0 is a generic autopilot (Vehicle SDK). */
  autopilotType: number | undefined;
  mavlinkVersion: 1 | 2;
  /** Registry entry; null while the primary link has not registered its vehicle yet. */
  vehicle: VehicleEntry | null;
  /** False when the operator focused a vehicle other than the primary connection's own. */
  isPrimaryVehicle: boolean;
}

function firmwareOfAutopilot(autopilot: number): FirmwareSource {
  return autopilot === 12 ? 'px4' : autopilot === 3 ? 'ardupilot' : 'custom';
}

function primaryVehicleFocus(): FocusedVehicle | null {
  if (!currentTransport?.isOpen || !connectionState.isConnected) return null;
  const sysid = connectionState.systemId ?? 1;
  const vehicle = primaryTransportId ? connectionRegistry.getVehicle(primaryTransportId, sysid, 1) ?? null : null;
  return {
    transport: currentTransport,
    sysid,
    compid: 1,
    firmware: connectionState.firmware ?? 'ardupilot',
    autopilotType: connectionState.autopilotType,
    mavlinkVersion: detectedMavlinkVersion,
    vehicle,
    isPrimaryVehicle: true,
  };
}

/**
 * The selected vehicle, wherever it is connected. With a single vehicle this is the
 * primary connection's vehicle, so configuration features behave exactly as before.
 */
function focusedVehicle(): FocusedVehicle | null {
  const key = connectionRegistry.getActiveVehicleKey();
  const vehicle = key ? connectionRegistry.getVehicleByKey(key) : undefined;
  const isPrimary = vehicle?.transportId === primaryTransportId && vehicle?.sysid === connectionState.systemId;
  if (vehicle && !isPrimary) {
    const entry = connectionRegistry.getTransport(vehicle.transportId);
    if (entry?.transport.isOpen) {
      return {
        transport: entry.transport,
        sysid: vehicle.sysid,
        compid: vehicle.compid,
        firmware: firmwareOfAutopilot(vehicle.autopilot),
        autopilotType: vehicle.autopilot,
        // Fleet links (the orchestrator, background radios) are MAVLink 2.
        mavlinkVersion: 2,
        vehicle,
        isPrimaryVehicle: false,
      };
    }
  }
  return primaryVehicleFocus();
}

/** Any connected vehicle by its fleet key, for work that addresses vehicles other than the focused one. */
function vehicleTargetByKey(key: string): FocusedVehicle | null {
  const vehicle = connectionRegistry.getVehicleByKey(key);
  if (!vehicle) {
    const m = /^primary:(\d+)$/.exec(key);
    return m && Number(m[1]) === connectionState.systemId ? primaryVehicleFocus() : null;
  }
  if (vehicle.transportId === primaryTransportId && vehicle.sysid === connectionState.systemId) return primaryVehicleFocus();
  const entry = connectionRegistry.getTransport(vehicle.transportId);
  if (!entry?.transport.isOpen) return null;
  return {
    transport: entry.transport,
    sysid: vehicle.sysid,
    compid: vehicle.compid,
    firmware: firmwareOfAutopilot(vehicle.autopilot),
    autopilotType: vehicle.autopilot,
    mavlinkVersion: 2,
    vehicle,
    isPrimaryVehicle: false,
  };
}

interface FleetParamWaiter {
  transport: Transport;
  sysid: number;
  paramId: string;
  px4: boolean;
  resolve: (v: FleetParamValue) => void;
}
const fleetParamWaiters = new Set<FleetParamWaiter>();

/** Every PARAM_VALUE from any vehicle on any link, for the fleet parameter reads and writes. */
function tapFleetParam(transport: Transport, packet: MAVLinkPacket): void {
  if (fleetParamWaiters.size === 0) return;
  try {
    const param = deserializeParamValue(packet.payload);
    for (const w of [...fleetParamWaiters]) {
      if (w.transport !== transport || w.sysid !== packet.sysid || w.paramId !== param.paramId) continue;
      fleetParamWaiters.delete(w);
      w.resolve({ value: w.px4 ? decodePx4ParamValue(packet.payload, param.paramType) : param.paramValue, type: param.paramType });
    }
  } catch {
    /* a short or foreign packet; the waiter times out */
  }
}

function awaitFleetParam(target: FocusedVehicle, paramId: string, timeoutMs: number): Promise<FleetParamValue | null> {
  return new Promise((resolve) => {
    const waiter: FleetParamWaiter = {
      transport: target.transport,
      sysid: target.sysid,
      paramId,
      px4: target.firmware === 'px4',
      resolve: (v) => { clearTimeout(timer); resolve(v); },
    };
    const timer = setTimeout(() => { fleetParamWaiters.delete(waiter); resolve(null); }, timeoutMs);
    fleetParamWaiters.add(waiter);
  });
}

const FLEET_PARAM_ATTEMPTS = 3;
const FLEET_PARAM_TIMEOUT_MS = 1200;

async function readFleetParam(target: FocusedVehicle, paramId: string): Promise<FleetParamValue | null> {
  const payload = serializeParamRequestRead({ targetSystem: target.sysid, targetComponent: 1, paramId, paramIndex: -1 });
  for (let attempt = 0; attempt < FLEET_PARAM_ATTEMPTS; attempt++) {
    const answer = awaitFleetParam(target, paramId, FLEET_PARAM_TIMEOUT_MS);
    await sendToFocusedVehicle(target, PARAM_REQUEST_READ_ID, payload, PARAM_REQUEST_READ_CRC_EXTRA);
    const v = await answer;
    if (v) return v;
  }
  return null;
}

async function writeFleetParam(target: FocusedVehicle, w: FleetParamWrite): Promise<FleetParamWriteResult> {
  const setType = resolveParamSetType(w.type);
  const payload = serializeParamSet({ targetSystem: target.sysid, targetComponent: 1, paramId: w.paramId, paramValue: w.value, paramType: setType });
  if (target.firmware === 'px4') encodePx4ParamSetValue(payload, w.value, setType);
  for (let attempt = 0; attempt < PARAM_SET_ATTEMPTS; attempt++) {
    const echo = awaitFleetParam(target, w.paramId, PARAM_ECHO_TIMEOUT_MS);
    await sendToFocusedVehicle(target, PARAM_SET_ID, payload, PARAM_SET_CRC_EXTRA);
    const got = await echo;
    if (!got) continue;
    return Math.fround(got.value) === Math.fround(w.value)
      ? { key: w.key, paramId: w.paramId, status: 'written', kept: got.value }
      : { key: w.key, paramId: w.paramId, status: 'rejected', kept: got.value };
  }
  return { key: w.key, paramId: w.paramId, status: 'noEcho' };
}

/** Armed state of vehicles on fleet links, from their heartbeats. */
const fleetArmed = new WeakMap<Transport, Map<number, boolean>>();

function recordFleetArmed(transport: Transport, sysid: number, baseMode: number, systemStatus: number): void {
  let bySysid = fleetArmed.get(transport);
  if (!bySysid) fleetArmed.set(transport, bySysid = new Map());
  // Same rule as the primary link: ignore the armed flag during boot (UNINIT, BOOT, CALIBRATING).
  bySysid.set(sysid, (baseMode & 0x80) !== 0 && systemStatus >= 3);
}

function isVehicleArmed(transport: Transport, sysid: number): boolean {
  if (transport === currentTransport && sysid === connectionState.systemId) return lastReportedArmed === true;
  return fleetArmed.get(transport)?.get(sysid) === true;
}

/**
 * Features that only work on the primary connection (signing, Lua scripts, GPS
 * passthrough, legacy mission/fence/rally upload, bootloader) refuse while the
 * operator has focused another vehicle, instead of acting on the primary one.
 */
function isPrimaryVehicleFocused(): boolean {
  return focusedVehicle()?.isPrimaryVehicle ?? false;
}

/** Fleet links carry MAVLink only; the primary link may also be MSP or CRSF. */
function isMavlinkFocus(focus: FocusedVehicle): boolean {
  return !focus.isPrimaryVehicle || connectionState.protocol === 'mavlink';
}

function isFromFocusedVehicle(transport: Transport, sysid: number): boolean {
  const focus = focusedVehicle();
  return !!focus && focus.transport === transport && focus.sysid === sysid;
}

/** Frame a message for the focused vehicle's link and send it there. */
async function sendToFocusedVehicle(focus: FocusedVehicle, msgid: number, payload: Uint8Array, crcExtra: number): Promise<void> {
  const packet = await sendMavlinkPacket(msgid, payload, crcExtra, { link: focus.transport });
  await focus.transport.write(packet);
  connectionState.packetsSent++;
}

/**
 * Connection state as the renderer sees it: the link fields describe the primary
 * connection, the vehicle fields describe the focused vehicle. Focusing a fleet
 * vehicle therefore opens every configuration view for it.
 */
function connectionStateForRenderer(): ConnectionState {
  const focus = focusedVehicle();
  if (!focus) return connectionState;
  const v = focus.vehicle;
  const marker = {
    vehicleKey: v?.key ?? `primary:${focus.sysid}`,
    viaFleet: !focus.isPrimaryVehicle,
    primaryLink: !!currentTransport?.isOpen && connectionState.isConnected,
  };
  if (focus.isPrimaryVehicle || !v) return { ...connectionState, focus: marker };
  return {
    ...connectionState,
    isConnected: true,
    protocol: 'mavlink',
    systemId: v.sysid,
    componentId: v.compid,
    autopilot: AUTOPILOT_NAMES[v.autopilot] || `Unknown (${v.autopilot})`,
    autopilotType: v.autopilot,
    firmware: focus.firmware,
    vehicleType: VEHICLE_NAMES[v.mavType] || `Unknown (${v.mavType})`,
    mavType: v.mavType,
    boardId: v.boardId ?? undefined,
    boardUid: v.boardUid ?? undefined,
    boardVersion: undefined,
    firmwareVersion: undefined,
    focus: marker,
  };
}

/** Last vehicle that had focus; transitions through "none" (a reconnect) keep it. */
let lastFocusedIdentity: string | null = null;

function focusIdentity(focus: FocusedVehicle | null): string | null {
  if (!focus) return null;
  return focus.isPrimaryVehicle ? `primary:${focus.sysid}` : focus.vehicle?.key ?? null;
}

/**
 * Call after anything that can change the focused vehicle. Moving to a different
 * vehicle drops the previous one's parameter session; a reconnect of the same
 * vehicle (reboot, link blip) keeps it.
 */
function syncVehicleFocus(mainWindow: BrowserWindow): void {
  const identity = focusIdentity(focusedVehicle());
  if (identity !== null && lastFocusedIdentity !== null && identity !== lastFocusedIdentity) {
    resetParameterSession();
  }
  if (identity !== null) lastFocusedIdentity = identity;
  sendConnectionState(mainWindow);
}

function resetParameterSession(): void {
  if (paramDownloadTimeout) clearTimeout(paramDownloadTimeout);
  paramDownloadTimeout = null;
  paramDownloadActive = false;
  paramRequestInFlight = false;
  paramGapFillMode = false;
  paramRoundPending.clear();
  receivedParams.clear();
  receivedParamIndices.clear();
  expectedParamCount = 0;
  pendingParamReads.clear();
  paramEchoWaiters.clear();
  ftpClient = null;
}

/**
 * iNav before 10 ignores every COMMAND_LONG, SET_MODE and jump without a reply, and refuses the
 * speed and altitude changes. Say so instead of reporting them as sent.
 */
function inavDropsCommand(mainWindow: BrowserWindow | null, transport: Transport, sysid: number): boolean {
  if (!connectionState.paramsUnsupported || connectionState.answersCommands) return false;
  if (transport !== currentTransport || sysid !== connectionState.systemId) return false;
  if (mainWindow) emitStatusText(mainWindow, 4, t('main:ipc.inavNoCommand'));
  return true;
}

/** Send a COMMAND_LONG to a specific vehicle (or the active vehicle if null). */
async function sendCommandLongToVehicle(
  vehicleKey: string | null,
  command: number,
  params: Partial<Record<'param1' | 'param2' | 'param3' | 'param4' | 'param5' | 'param6' | 'param7', number>>,
): Promise<boolean> {
  const target = resolveVehicleTarget(vehicleKey);
  if (!target) {
    const mw = getMainWindow();
    if (mw) sendLog(mw, 'warn', `Vehicle command ${command}: no target vehicle`);
    return false;
  }
  if (inavDropsCommand(getMainWindow(), target.transport, target.sysid)) return false;
  const payload = serializeCommandLong({
    targetSystem: target.sysid,
    targetComponent: 1,
    command,
    confirmation: 0,
    param1: params.param1 ?? 0,
    param2: params.param2 ?? 0,
    param3: params.param3 ?? 0,
    param4: params.param4 ?? 0,
    param5: params.param5 ?? 0,
    param6: params.param6 ?? 0,
    param7: params.param7 ?? 0,
  });
  const packet = await sendMavlinkPacket(COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA, { link: target.transport });
  await target.transport.write(packet);
  connectionState.packetsSent++;
  return true;
}

/** RC channels Action buttons hold, per vehicle; resent so ArduPilot's RC_OVERRIDE_TIME never lapses. */
const actionChannelPins = new Map<string, Map<number, number>>();
let inavSticks: InavStickOrder | null = null;

function isPrimaryTarget(transport: Transport, sysid: number): boolean {
  return transport === currentTransport && sysid === connectionState.systemId;
}

/** Until the vehicle shows its parameters or says it is iNav, its channel order is a guess. */
function vehicleStillUnknown(): boolean {
  return !connectionState.paramsReal && !connectionState.paramsUnsupported;
}

let identifying: Promise<void> | null = null;
let identifiedAt = 0;

/**
 * One small question tells the stacks apart: ArduPilot and PX4 answer PARAM_REQUEST_READ, iNav has
 * no handler for it. Only when it goes unanswered is the list asked, which iNav answers empty.
 */
function identifyVehicle(): Promise<void> {
  identifying ??= (async () => {
    const targetSystem = connectionState.systemId ?? 1;
    const waitFor = async (ms: number) => {
      for (let t = 0; t < ms && vehicleStillUnknown() && connectionState.isConnected; t += 100) {
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    for (let i = 0; i < 3 && vehicleStillUnknown() && connectionState.isConnected; i++) {
      await writePrimary(await sendMavlinkPacket(PARAM_REQUEST_READ_ID,
        serializeParamRequestRead({ targetSystem, targetComponent: 1, paramId: '', paramIndex: 0 }), PARAM_REQUEST_READ_CRC_EXTRA));
      await waitFor(1000);
    }
    if (vehicleStillUnknown() && connectionState.isConnected) {
      await writePrimary(await sendMavlinkPacket(PARAM_REQUEST_LIST_ID,
        serializeParamRequestList({ targetSystem, targetComponent: 1 }), PARAM_REQUEST_LIST_CRC_EXTRA));
      await waitFor(3000);
    }
  })().catch(() => {}).finally(() => {
    identifying = null;
    identifiedAt = Date.now();
  });
  return identifying;
}
let actionChannelTimer: NodeJS.Timeout | null = null;
const ACTION_CHANNEL_RESEND_MS = 1000;

async function sendActionChannels(vehicleKey: string, extra: Record<number, number> = {}): Promise<boolean> {
  const target = resolveVehicleTarget(vehicleKey);
  if (!target) return false;
  // On iNav a frame of its own would keep a released joystick's sticks alive
  if (connectionState.paramsUnsupported && isPrimaryTarget(target.transport, target.sysid)) return false;
  const out = new Array<number>(18).fill(RC_OVERRIDE_IGNORE);
  for (const [ch, pwm] of actionChannelPins.get(vehicleKey) ?? []) out[ch - 1] = pwm;
  for (const [ch, pwm] of Object.entries(extra)) out[Number(ch) - 1] = pwm;
  const payload = serializeRcChannelsOverride({ targetSystem: target.sysid, targetComponent: 1, ...overrideFields(out) });
  const packet = await sendMavlinkPacket(RC_CHANNELS_OVERRIDE_ID, payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA, { link: target.transport });
  await target.transport.write(packet);
  return true;
}

async function setActionChannel(vehicleKey: string, channel: number, pwm: number | null): Promise<boolean> {
  if (!Number.isInteger(channel) || channel < 1 || channel > 18) return false;
  if (pwm !== null && (!Number.isInteger(pwm) || pwm < 800 || pwm > 2200)) return false;
  const target = resolveVehicleTarget(vehicleKey);
  if (!target) return false;
  const map = knownStickMapFor(target.sysid) ?? DEFAULT_STICK_MAP;
  // iNav's stick channels are always the first four, in whatever order
  if ([map.roll, map.pitch, map.throttle, map.yaw].includes(channel)) return false;
  if (isPrimaryTarget(target.transport, target.sysid) && (connectionState.paramsUnsupported || vehicleStillUnknown())) {
    actionChannelPins.delete(vehicleKey);
    if (inavSticks?.hold(channel, pwm)) return true;
    const mainWindow = getMainWindow();
    if (mainWindow) emitStatusText(mainWindow, 4, t(vehicleStillUnknown() ? 'main:ipc.stickWaitVehicle' : 'main:ipc.inavButtonNeedsSticks'));
    return false;
  }
  const pins = actionChannelPins.get(vehicleKey) ?? new Map<number, number>();
  if (pwm === null) {
    pins.delete(channel);
    if (pins.size === 0) actionChannelPins.delete(vehicleKey);
    // 0 hands ch1-8 back to the radio, UINT16_MAX-1 does it for ch9-18.
    return sendActionChannels(vehicleKey, { [channel]: channel <= 8 ? 0 : RC_OVERRIDE_IGNORE - 1 });
  }
  pins.set(channel, pwm);
  actionChannelPins.set(vehicleKey, pins);
  if (!actionChannelTimer) {
    actionChannelTimer = setInterval(() => {
      for (const key of [...actionChannelPins.keys()]) {
        // A vehicle that went away drops its holds rather than grabbing them back on reconnect.
        if (!resolveVehicleTarget(key)) { actionChannelPins.delete(key); continue; }
        void sendActionChannels(key).catch(() => undefined);
      }
      if (actionChannelPins.size === 0 && actionChannelTimer) { clearInterval(actionChannelTimer); actionChannelTimer = null; }
    }, ACTION_CHANNEL_RESEND_MS);
  }
  return sendActionChannels(vehicleKey);
}

/**
 * Ask the vehicle for its component metadata URI, then walk the component
 * information chain to pull its own parameter and event definitions.
 *
 * PX4 only, once per link, entirely best-effort: a vehicle that does not
 * implement the service simply times out and the bundled metadata stays in
 * place. Requests COMPONENT_METADATA (397) first and falls back to the
 * deprecated COMPONENT_INFORMATION (395) for older firmware.
 */
async function refreshPx4ComponentMetadata(mainWindow: BrowserWindow): Promise<void> {
  if (px4ComponentInfoStarted || connectionState.firmware !== 'px4') return;
  px4ComponentInfoStarted = true;

  const targetSys = connectionState.systemId ?? 1;
  const targetComp = 1;

  const requestUri = async (msgid: number): Promise<string | null> => {
    const uri = new Promise<string | null>((resolve) => {
      pendingComponentMetadata = resolve;
      setTimeout(() => {
        if (pendingComponentMetadata === resolve) {
          pendingComponentMetadata = null;
          resolve(null);
        }
      }, 5000);
    });
    await sendCommandLongToVehicle(null, 512 /* MAV_CMD_REQUEST_MESSAGE */, { param1: msgid });
    return uri;
  };

  try {
    const generalUri = (await requestUri(MSG_COMPONENT_METADATA))
      ?? (await requestUri(MSG_COMPONENT_INFORMATION));
    if (!generalUri) {
      sendLog(mainWindow, 'debug', 'PX4 component info: vehicle did not report a metadata URI');
      return;
    }

    // MAVLink FTP has one response route (the module-level ftpClient), so wait
    // for the parameter download to release it rather than corrupting both.
    for (let waited = 0; ftpClient && waited < 60_000; waited += 500) {
      await new Promise((r) => setTimeout(r, 500));
    }
    if (ftpClient) {
      sendLog(mainWindow, 'warn', 'PX4 component info: FTP still busy, skipping metadata fetch');
      return;
    }

    const client = new MavlinkFtpClient({
      sendPacket: async (ftpPayload: Uint8Array) => {
        const ftpMsg = serializeFileTransferProtocol({
          targetNetwork: 0,
          targetSystem: targetSys,
          targetComponent: targetComp,
          payload: Array.from(ftpPayload),
        });
        const packet = await sendMavlinkPacket(FILE_TRANSFER_PROTOCOL_ID, ftpMsg, FILE_TRANSFER_PROTOCOL_CRC_EXTRA);
        await currentTransport!.write(packet);
        connectionState.packetsSent++;
      },
      log: (level, message) => sendLog(mainWindow, level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug', message),
    });
    ftpClient = client;

    try {
      const result = await fetchPx4ComponentMetadata(
        { type: COMP_METADATA_TYPE.GENERAL, uri: generalUri },
        {
          downloadFile: (ftpPath) => client.downloadFile(ftpPath),
          log: (level, message) => sendLog(mainWindow, level === 'debug' ? 'debug' : level, message),
          cacheDir: join(app.getPath('userData'), 'px4-component-metadata-cache'),
        },
      );

      if (result.events) setPx4EventMetadata(result.events);
      if (result.parameters) {
        // Vehicle definitions win over the bundled file, but keep the bundled
        // entries for anything the vehicle did not describe.
        px4VehicleParamMetadata = { ...getPx4ParameterMetadata(), ...result.parameters };
        metadataCache.set('px4', px4VehicleParamMetadata);
        safeSend(mainWindow, IPC_CHANNELS.PARAM_METADATA_RESULT, { metadata: px4VehicleParamMetadata });
      }
    } finally {
      await client.cleanup().catch(() => {});
      if (ftpClient === client) ftpClient = null;
    }
  } catch (err) {
    sendLog(mainWindow, 'warn', `PX4 component info: ${(err as Error).message}`);
  }
}

/**
 * Build a Transport for a background (non-primary) connection. Pure factory:
 * does not open, attach listeners, or touch module state. Kept separate from
 * the primary COMMS_CONNECT switch so that path stays bit-for-bit unchanged.
 */
function buildBackgroundTransport(options: ConnectOptions): Transport {
  switch (options.type) {
    case 'serial':
      if (!options.port) throw new Error(t('main:ipc.portRequired'));
      return new SerialTransport(options.port, {
        baudRate: options.baudRate ?? 115200,
        dtrEnable: options.holdLinesHigh === true,
        rtsEnable: options.holdLinesHigh === true,
        rtscts: options.flowControl === true,
      });
    case 'tcp':
      if (!options.host || !options.tcpPort) throw new Error(t('main:ipc.hostPortRequired'));
      return new TcpTransport({ host: options.host, port: options.tcpPort });
    case 'udp':
      if (options.udpMode === 'client') {
        if (!options.udpRemoteHost || !options.udpRemotePort) {
          throw new Error(t('main:ipc.udpRemoteRequired'));
        }
        return new UdpTransport({
          localPort: options.udpClientLocalPort ?? 14550,
          remoteHost: options.udpRemoteHost,
          remotePort: options.udpRemotePort,
        });
      }
      return new UdpTransport({ localPort: options.udpPort ?? 14550 });
    default:
      throw new Error(`Invalid connection type: ${options.type ?? 'undefined'}. Must be 'serial', 'tcp', or 'udp'.`);
  }
}

/**
 * Pure, side-effect-free telemetry decode for NON-primary (background /
 * orchestration) links. Extracts only the fields the fleet view needs from the
 * common telemetry messages. Unlike parseTelemetry it does NOT drive the param /
 * mission / fence state machines or mutate connectionState - those stay bound to
 * the primary connection. Returns null for messages it doesn't decode.
 */
/**
 * MAVLink v2 truncates trailing zero bytes off every payload, so a hovering or
 * stationary vehicle sends e.g. GLOBAL_POSITION_INT as 27 bytes (hdg=0 dropped)
 * and VFR_HUD as 17 (throttle=0). Zero-padding back to the full wire length is
 * the spec-correct inverse. The fleet decode used hard `length < N` guards
 * instead, silently dropping position/VFR for every vehicle that wasn't moving
 * - fleet map/HUD telemetry froze until a command made the fields non-zero.
 */
function padTo(payload: Uint8Array, len: number): Uint8Array {
  if (payload.length >= len) return payload;
  const out = new Uint8Array(len);
  out.set(payload);
  return out;
}

function readSensorHealth(payload: Uint8Array): SensorHealth {
  return {
    present: readUint32(payload, 0),
    enabled: readUint32(payload, 4),
    health: readUint32(payload, 8),
  };
}

function decodeFleetTelemetry(packet: MAVLinkPacket): Record<string, unknown> | null {
  const { msgid, payload: rawPayload } = packet;
  let payload = rawPayload;
  switch (msgid) {
    case MSG_HEARTBEAT: {
      payload = padTo(payload, 9);
      const customMode = readUint32(payload, 0);
      const vehicleType = payload[4]!;
      const baseMode = payload[6]!;
      const systemStatus = payload[7]!;
      if (!isFromVehicle(vehicleType, payload[5]!, packet)) return null;
      const armed = (baseMode & 0x80) !== 0 && systemStatus >= 3;
      let modeName = `Mode ${customMode}`;
      // PX4 encodes the mode as a main/sub bitfield, keyed by autopilot type,
      // not vehicle type (same branch the active-vehicle decode takes).
      if (payload[5] === 12) modeName = getPx4ModeName(customMode);
      else if (vehicleType === 1 || (vehicleType >= 19 && vehicleType <= 25)) modeName = PLANE_MODES[customMode] || modeName;
      else if ((vehicleType >= 2 && vehicleType <= 4) || (vehicleType >= 13 && vehicleType <= 15) || vehicleType === 29 || vehicleType === 35) modeName = COPTER_MODES[customMode] || modeName;
      else if (vehicleType === 10 || vehicleType === 11) modeName = ROVER_MODES[customMode] || modeName;
      else if (vehicleType === 12) modeName = SUB_MODES[customMode] || modeName;
      const flight: FlightState = { mode: modeName, modeNum: customMode, armed, isFlying: armed && (baseMode & 0x04) !== 0 };
      return { flight };
    }
    case MSG_GLOBAL_POSITION_INT: {
      payload = padTo(payload, 28);
      const position: PositionData = {
        lat: readInt32(payload, 4) / 1e7,
        lon: readInt32(payload, 8) / 1e7,
        alt: readInt32(payload, 12) / 1000,
        relativeAlt: readInt32(payload, 16) / 1000,
        vx: readInt16(payload, 20) / 100,
        vy: readInt16(payload, 22) / 100,
        vz: readInt16(payload, 24) / 100,
        bootMs: readUint32(payload, 0),
      };
      return { position };
    }
    case MSG_GPS_RAW_INT: {
      payload = padTo(payload, 30);
      const gps: GpsData = {
        fixType: payload[28]!,
        satellites: payload[29]!,
        hdop: readUint16(payload, 20) / 100,
        vdop: readUint16(payload, 22) / 100,
        lat: readInt32(payload, 8) / 1e7,
        lon: readInt32(payload, 12) / 1e7,
        alt: readInt32(payload, 16) / 1000,
      };
      return { gps };
    }
    case MSG_SYS_STATUS: {
      payload = padTo(payload, 31);
      const battery: BatteryData = {
        voltage: readUint16(payload, 14) / 1000,
        current: readInt16(payload, 16) / 100,
        remaining: payload[30] === 255 ? -1 : payload[30]!,
      };
      return { battery, sensorHealth: readSensorHealth(payload) };
    }
    case MSG_VFR_HUD: {
      payload = padTo(payload, 20);
      const vfrHud: VfrHudData = {
        airspeed: readFloat(payload, 0),
        groundspeed: readFloat(payload, 4),
        heading: readInt16(payload, 16),
        throttle: fixThrottle(readUint16(payload, 18)),
        alt: readFloat(payload, 8),
        climb: readFloat(payload, 12),
      };
      return { vfrHud };
    }
    case MSG_ATTITUDE: {
      payload = padTo(payload, 28);
      const r2d = 180 / Math.PI;
      const attitude: AttitudeData = {
        roll: readFloat(payload, 4) * r2d,
        pitch: readFloat(payload, 8) * r2d,
        yaw: readFloat(payload, 12) * r2d,
        rollSpeed: readFloat(payload, 16) * r2d,
        pitchSpeed: readFloat(payload, 20) * r2d,
        yawSpeed: readFloat(payload, 24) * r2d,
        bootMs: readUint32(payload, 0),
      };
      return { attitude };
    }
    default:
      return null;
  }
}

/**
 * MAVLink data handler for a background transport (extra link or orchestration
 * server). Records heartbeats for vehicle discovery AND routes full per-vehicle
 * telemetry (position / attitude / battery / mode) so the fleet renders these
 * vehicles live, keyed by their own (transport, sysid, compid). It stays clear
 * of the primary's connectionState and param / mission state machines - those
 * remain bound to the primary link. Telemetry is batched at 10Hz per vehicle.
 */
function createBackgroundDiscoveryHandler(
  transportId: TransportId,
  mainWindow: BrowserWindow,
): (data: Uint8Array) => Promise<void> {
  const queue: Uint8Array[] = [];
  let processing = false;
  const telBatches = new Map<string, Record<string, unknown>>();
  let flushTimer: NodeJS.Timeout | null = null;

  const scheduleFlush = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      for (const [vehicleKey, fields] of telBatches) {
        safeSend(mainWindow, IPC_CHANNELS.TELEMETRY_BATCH, { ...fields, __vehicleKey: vehicleKey });
      }
      telBatches.clear();
    }, 100);
  };

  return async (data: Uint8Array) => {
    queue.push(data);
    if (processing) return;
    processing = true;
    try {
      while (queue.length > 0) {
        const entry = connectionRegistry.getTransport(transportId);
        if (!entry) return;
        const chunk = queue.shift()!;
        for await (const packet of entry.parser.parse(chunk)) {
          connectionRegistry.recordPacketRx(transportId);
          if (packet.msgid === 0 && packet.payload.length >= 6 && isFromVehicle(packet.payload[4]!, packet.payload[5]!, packet)) {
            const change = await linkSigners.get(transportId)?.noteHeartbeat(packet);
            const link = bondLinkLabel(entry.config);
            if (change === 'keyFound') {
              sendLog(mainWindow, 'info', t('main:linkBond.keyFound', { link }));
              // Until now the other side dropped everything, the stream requests too.
              if (bondedTransportIds.has(transportId)) void requestStreamsOnTransport(entry.transport, packet.sysid, packet.compid, currentTelemetrySpeed, packet.payload[4]!).catch(() => {});
            } else if (change === 'keyMissing') {
              sendLog(mainWindow, 'warn', t('main:linkBond.keyMissing', { link }), t('main:linkBond.keyMissingHint'));
            } else if (change === 'signingStopped') {
              sendLog(mainWindow, 'warn', t('main:linkBond.signingStopped', { link }));
            }
          }
          if (bondedTransportIds.has(transportId)) {
            acceptBondedPacket(transportId, packet);
            continue;
          }
          // In pure fleet mode there is no primary connection to detect the wire
          // version from, so adopt it from the fleet link (the orchestrator emits
          // v2). Keeps mission/fence uploads to fleet vehicles on MISSION_ITEM_INT
          // (full 1e7 precision) rather than the low-precision v1 default. Never
          // clobber a live primary connection's own detection.
          if (!connectionState.isConnected) {
            detectedMavlinkVersion = packet.isMavlink2 ? 2 : 1;
          }
          if (packet.msgid === 0 && packet.payload.length >= 8) {
            const vehicleType = packet.payload[4]!;
            if (!isFromVehicle(vehicleType, packet.payload[5]!, packet)) continue;
            if (tryJoinBond(transportId, packet.sysid, packet.compid, vehicleType)) {
              acceptBondedPacket(transportId, packet);
              continue;
            }
            recordFleetArmed(entry.transport, packet.sysid, packet.payload[6]!, packet.payload[7]!);
            const result = connectionRegistry.recordHeartbeat(
              transportId, packet.sysid, packet.compid, vehicleType, packet.payload[5]!,
            );
            if (result?.isNew) {
              // Auto-promote the first discovered fleet vehicle to active so the
              // command seam (activeFlightTarget) has a target in pure fleet mode
              // (no primary connection). Without this, map commands / arm / mode
              // silently no-op until the user happens to click a fleet card. The
              // renderer auto-promotes the same first-discovered vehicle, so the
              // two stay in agreement; an explicit click re-syncs both.
              if (connectionRegistry.getActiveVehicleKey() === null) {
                connectionRegistry.setActive(transportId, result.vehicle.key);
                syncVehicleFocus(mainWindow);
              }
              safeSend(mainWindow, IPC_CHANNELS.COMMS_VEHICLE_DISCOVERED, toVehicleInfoIpc(result.vehicle));
              // Background/fleet links are passive: ArduPilot only streams telemetry
              // to a GCS that requests it, so a freshly-discovered vehicle on this
              // transport emits HEARTBEAT-only until we ask. Request its streams now
              // (and once more shortly after, to survive packet loss on radio links).
              const reqStreams = () => {
                const live = connectionRegistry.getTransport(transportId);
                if (live?.transport?.isOpen) {
                  void requestStreamsOnTransport(
                    live.transport, packet.sysid, packet.compid, currentTelemetrySpeed,
                    vehicleType,
                  ).catch(() => {});
                }
              };
              reqStreams();
              setTimeout(reqStreams, 1500);
            }
          }
          const fields = decodeFleetTelemetry(packet);
          if (fields) {
            const vehicleKey = makeVehicleKey(transportId, packet.sysid, packet.compid);
            const batch = telBatches.get(vehicleKey) ?? {};
            Object.assign(batch, fields);
            telBatches.set(vehicleKey, batch);
            scheduleFlush();
          }

          // Operator feedback that previously existed only on the PRIMARY
          // connection path (handleMavlinkPacket): STATUSTEXT (arm-refusal
          // reasons, prearm failures) and COMMAND_ACK results. Fleet vehicles
          // live on background/orchestration transports, so in fleet mode a
          // refused arm or takeoff produced no reason and no response at all -
          // the Messages panel stayed silent. Tag with the source SYS id since
          // many vehicles share this panel.
          if (packet.msgid === MSG_STATUSTEXT && packet.payload.length >= 51) {
            const severity = packet.payload[0]!;
            const text = new TextDecoder().decode(packet.payload.slice(1, 51)).replace(/\0.*$/, '');
            if (text) {
              const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
              safeSend(mainWindow, IPC_CHANNELS.MAVLINK_STATUSTEXT, {
                severity, severityLabel, text: `SYS ${packet.sysid}: ${text}`,
              });
            }
          } else if (packet.msgid === MSG_TERRAIN_REQUEST) {
            const live = connectionRegistry.getTransport(transportId);
            if (live?.transport?.isOpen) void terrainUplink?.handleRequest(packet, live.transport).catch((err) => console.warn('[terrain] uplink request failed:', err));
          } else if (packet.msgid === MSG_TERRAIN_REPORT) {
            // Same decode as the primary path: gates terrain-relative commands
            // per fleet vehicle. Zero-pad, never length-guard (v2 truncation).
            const p = padTo(packet.payload, 22);
            safeSend(mainWindow, IPC_CHANNELS.MAVLINK_TERRAIN_STATUS, {
              sysid: packet.sysid,
              spacing: readUint16(p, 16),
              pending: readUint16(p, 18),
              loaded: readUint16(p, 20),
            });
          } else if (packet.msgid === MSG_COMMAND_ACK && packet.payload.length >= 3) {
            const ackCommand = readUint16(packet.payload, 0);
            const ackResult = packet.payload[2] ?? 0;
            const FEEDBACK_CMDS: Record<number, string> = {
              400: 'ARM/DISARM', 22: 'Takeoff', 192: 'GO_TO', 176: 'Mode change', 34: 'ORBIT',
            };
            const label = FEEDBACK_CMDS[ackCommand];
            // Mode-change ACCEPTED is routine noise; every other tracked result
            // (accepts and refusals) is operator-relevant.
            if (label && !(ackCommand === 176 && ackResult === 0)) {
              const MAV_RESULT_NAMES = ['ACCEPTED', 'TEMPORARILY_REJECTED', 'DENIED', 'UNSUPPORTED', 'FAILED', 'IN_PROGRESS'];
              const severity = ackResult === 0 ? 6 : 4;
              // Terrain-frame goto refused: the generic FAILED gives the operator
              // nothing to act on, but this cause has a one-click remedy.
              const terrainHint = ackCommand === 192 && ackResult === 4
                && lastGotoFrameBySysid.get(packet.sysid) === 11
                ? ' (terrain-relative sent, vehicle has no terrain data. Switch "Above" to Home in the fly popup)'
                : '';
              safeSend(mainWindow, IPC_CHANNELS.MAVLINK_STATUSTEXT, {
                severity,
                severityLabel: SEVERITY_LABELS[severity] ?? 'INFO',
                text: `SYS ${packet.sysid}: ${label} ${MAV_RESULT_NAMES[ackResult] ?? `UNKNOWN(${ackResult})`}${terrainHint}`,
              });
            }
            if ((ackCommand === 192 || ackCommand === 34 || ackCommand === 21)
              && ackResult !== 0 && ackResult !== 5) {
              safeSend(mainWindow, IPC_CHANNELS.MAVLINK_COMMAND_REJECTED, {
                command: ackCommand, result: ackResult, sysid: packet.sysid,
                frame: ackCommand === 192 ? lastGotoFrameBySysid.get(packet.sysid) : undefined,
              });
            }
          }

          // Fleet links feed the inspector too; the primary link queues its own frames.
          if (entry.transport !== currentTransport) queueRawPacket(mainWindow, packet);
          if (packet.msgid === MSG_PARAM_VALUE && entry.transport !== currentTransport) tapFleetParam(entry.transport, packet);
          if (entry.transport !== currentTransport && isFromFocusedVehicle(entry.transport, packet.sysid)) {
            routeFocusedFleetPacket(mainWindow, packet);
          }

          // Drive a per-vehicle mission upload whose target is on THIS link, so
          // MISSION_UPLOAD_TO_VEHICLE works for background / orchestration links.
          // Match the source sysid too: the orchestrator rewrites each vehicle's
          // north-bound source to its virtual sysid (== target.sysid), so a second
          // vehicle on the same link can't hijack this vehicle's upload handshake.
          if (
            missionUploadState?.target &&
            entry.transport === missionUploadState.target.transport &&
            packet.sysid === missionUploadState.target.sysid
          ) {
            if (packet.msgid === MSG_MISSION_REQUEST || packet.msgid === MSG_MISSION_REQUEST_INT) {
              handleMissionRequestForUpload(mainWindow, packet);
            } else if (packet.msgid === MSG_MISSION_COUNT) {
              handleMissionCountForUpload(mainWindow, packet.payload);
            } else if (packet.msgid === MSG_MISSION_ITEM || packet.msgid === MSG_MISSION_ITEM_INT) {
              handleMissionItemForVerify(mainWindow, packet.msgid, packet.payload);
            } else if (packet.msgid === MSG_MISSION_ACK) {
              handleMissionAckForUpload(mainWindow, packet);
            }
          }

          // Drive a per-vehicle mission DOWNLOAD whose target is on THIS link
          // (same source-sysid match), so MISSION_DOWNLOAD reads back the selected
          // fleet vehicle's mission over a background / orchestration link.
          if (
            missionDownloadState?.target &&
            entry.transport === missionDownloadState.target.transport &&
            packet.sysid === missionDownloadState.target.sysid
          ) {
            if (packet.msgid === MSG_MISSION_COUNT) {
              handleMissionCountForDownload(mainWindow, packet.payload);
            } else if (packet.msgid === MSG_MISSION_ITEM || packet.msgid === MSG_MISSION_ITEM_INT) {
              handleMissionItemForDownload(mainWindow, packet.msgid, packet.payload);
            }
          }
        }
      }
    } finally {
      processing = false;
    }
  };
}

// Auto-reconnect state for expected reboots (EEPROM save, CLI save, etc.) and for
// unexpected drops (signal loss, power cycle, cable unplug) when `auto` is set.
let pendingReconnect: {
  reason: string;
  portPath?: string; // For serial
  host?: string; // For TCP
  tcpPort?: number;
  protocol: 'msp' | 'mavlink';
  baudRate?: number;
  startTime: number;
  attempt: number;
  maxAttempts: number;
  timeoutMs: number;
  /** Full original connect options - drives generic (serial/tcp/udp) auto-reconnect. */
  options?: ConnectOptions;
  /** True for unexpected-drop recovery: exponential backoff, effectively unbounded. */
  auto?: boolean;
} | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
/** The last options we successfully connected with, so an unexpected drop can re-dial the
 * exact same link without any user action. Cleared on a user-initiated disconnect. */
let lastConnectOptions: ConnectOptions | null = null;

/** Our own simulator, not just any vehicle while one happens to run: ArduPilot's is only ever reached over TCP on this computer. */
function linkIsOwnSitl(): boolean {
  if (px4SitlProcess.isRunning) return true;
  const o = lastConnectOptions;
  return ardupilotSitlProcess.isRunning && o?.type === 'tcp' && ['127.0.0.1', 'localhost', '::1'].includes(o.host ?? '');
}
/** USB identity of the connected serial port, so reconnect can find the device even if it
 * re-enumerates to a different path (e.g. /dev/ttyUSB0 -> ttyUSB1, COM4 -> COM5). */
let lastSerialUsbId: { vendorId?: string; productId?: string; serialNumber?: string } | null = null;
/** Set while a user-initiated disconnect is tearing down, so the transport `close` handler
 * doesn't mistake it for a drop and auto-reconnect. */
let suppressAutoReconnect = false;

let logId = 0;
let connectionState: ConnectionState = {
  isConnected: false,
  packetsReceived: 0,
  packetsSent: 0,
};

// Detected MAVLink version from flight controller (1 or 2)
let detectedMavlinkVersion: 1 | 2 = 1; // Default to v1 for compatibility
// True while connected through the ArduDeck OS link service (see ardudeck-os.ts).
let connectedViaOs = false;

// Parameter download state
let expectedParamCount = 0;
let receivedParams = new Map<string, ParamValue>();

/** RCMAP_* of the vehicle whose parameters are cached; ArduPilot defaults for any other or before they load. */
function stickMapFor(sysid: number): StickChannelMap {
  if (focusedVehicle()?.sysid !== sysid) return DEFAULT_STICK_MAP;
  return stickMapFrom((n) => receivedParams.get(n)?.paramValue);
}

/** The vehicle's real RCMAP_*, or null until its parameters are loaded. */
function knownStickMapFor(sysid: number): StickChannelMap | null {
  return focusedVehicle()?.sysid === sysid && receivedParams.has('RCMAP_THROTTLE') ? stickMapFor(sysid) : null;
}

/** Axes the vehicle reads reversed, from its cached RCn_REVERSED. */
function reversedAxesFor(map: StickChannelMap): Set<StickAxis> {
  return reversedAxes(map, (n) => receivedParams.get(n)?.paramValue);
}
let paramDownloadTimeout: NodeJS.Timeout | null = null;
let paramDownloadActive = false; // True only during bulk PARAM_REQUEST_LIST download
let paramDownloadStartTime = 0; // Timestamp for measuring download duration
// Indices seen during the bulk download, so a stalled stream can re-request
// exactly the params that were dropped (SiK links lose PARAM_VALUEs routinely).
let receivedParamIndices = new Set<number>();
let paramListRetries = 0; // Re-sends of PARAM_REQUEST_LIST when nothing arrived at all
let paramStalledRounds = 0; // Consecutive stall recoveries that yielded zero new params
let paramProgressAtLastStall = 0;
let paramInactivityMs = 10000; // Computed per-link at download start
// Gap-fill rounds are targeted reads, so they wait on a short round-trip budget
// rather than the long "is the FC still streaming?" inactivity window.
let paramGapFillMode = false;
let paramGapRoundMs = 3000;
let paramGapChunk = 30;
let paramGapCursor = 0; // Rotates so an index the FC never returns can't starve the rest
let paramGapSendGapMs = 25;
let paramRecoveryInFlight = false;
/** Indices requested in the current gap-fill round and still outstanding. */
const paramRoundPending = new Set<number>();
const PARAM_LIST_MAX_RETRIES = 3;
const PARAM_MAX_STALLED_ROUNDS = 10;

// Resolve the MAV_PARAM_TYPE to put on the wire for a PARAM_SET.
// ArduPilot stores all params as float32 over MAVLink and expects REAL32 (9)
// for every PARAM_SET regardless of the param's native type, so we always
// force REAL32 there. PX4 is strict: it rejects/misinterprets a PARAM_SET whose
// param_type does not match the param's real type, so for PX4 we send the
// actual per-param type (originating from the FC-reported PARAM_VALUE type).
function resolveParamSetType(requestedType: number): number {
  return focusedVehicle()?.firmware === 'px4' ? requestedType : 9; // 9 = MAV_PARAM_TYPE_REAL32
}

/**
 * Parameters as main sees them. This is the authoritative copy: it is filled by
 * both the FTP bulk path and the streamed one, and it exists whatever the
 * renderer is showing. Anything that just wants to READ parameters should come
 * here rather than through a Zustand store that a view has to be mounted for.
 */
export function getVehicleParameters(): {
  complete: boolean;
  expected: number;
  params: Array<{ id: string; value: number; type: number; index: number }>;
} {
  return {
    complete: expectedParamCount > 0 && receivedParams.size >= expectedParamCount,
    expected: expectedParamCount,
    params: [...receivedParams.values()].map((p) => ({
      id: p.paramId,
      value: p.paramValue,
      type: p.paramType,
      index: p.paramIndex,
    })),
  };
}

/** Set once IPC handlers are registered; starts a download from main. */
let requestAllParametersFromMain:
  | (() => Promise<{ success: boolean; error?: string }>)
  | null = null;

export function requestVehicleParameters(): Promise<{ success: boolean; error?: string }> {
  if (!requestAllParametersFromMain) {
    return Promise.resolve({ success: false, error: 'IPC handlers not registered yet' });
  }
  return requestAllParametersFromMain();
}

/** True while a bulk download is running, so callers can wait rather than restart it. */
export function isParameterDownloadActive(): boolean {
  return paramDownloadActive || paramRequestInFlight;
}

// MAVLink FTP client for fast parameter download
let ftpClient: MavlinkFtpClient | null = null;
let droneCan: DroneCanBridge | null = null;
let paramRequestInFlight = false; // Guard against concurrent param download requests
let logDownloadManager: LogDownloadManager | null = null;

// In-flight one-shot PARAM_REQUEST_READ callbacks keyed by paramId. The
// MSG_PARAM_VALUE handler invokes the matching callback when the FC's
// response arrives, then deletes it. Used by PARAM_READ_BATCH for
// post-calibration verification reads where we need a fresh value (the
// receivedParams cache might still hold the pre-cal value).
const pendingParamReads = new Map<string, (value: number, type: number) => void>();

const PARAM_SET_ATTEMPTS = 3;
const PARAM_ECHO_TIMEOUT_MS = 1500;
const FLASH_WRITE_ACK_TIMEOUT_MS = 3000;

// One-shot waiters for the PARAM_VALUE a vehicle echoes after a PARAM_SET, keyed by paramId.
const paramEchoWaiters = new Map<string, Set<(value: number) => void>>();

function awaitParamEcho(paramId: string, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    let waiters = paramEchoWaiters.get(paramId);
    if (!waiters) paramEchoWaiters.set(paramId, waiters = new Set());
    const done = (value: number | null) => {
      clearTimeout(timer);
      waiters!.delete(onEcho);
      if (waiters!.size === 0) paramEchoWaiters.delete(paramId);
      resolve(value);
    };
    const onEcho = (value: number) => done(value);
    const timer = setTimeout(() => done(null), timeoutMs);
    waiters.add(onEcho);
  });
}

// STATUSTEXT chunk reassembly buffer (for multi-chunk messages >50 chars)
const statustextChunkBuffer = new Map<number, { severity: number; chunks: string[]; timer: NodeJS.Timeout | null }>();

/** Last decoded flight-mode name from the primary heartbeat, for command logs. */
let lastFlightModeName = 'Unknown';
// Frame of the last DO_REPOSITION sent to each sysid: a bare FAILED ack can't
// say WHY, but if we sent terrain-frame to a vehicle without terrain data the
// cause is near-certain, so the refusal message can name it and the remedy.
const lastGotoFrameBySysid = new Map<number, number>();
// Last GPS_RAW_INT from the active vehicle, consumed by the NTRIP client's
// GGA position uploads (issue #60). Timestamped so a dead link goes stale.
let lastGpsRawForNtrip: { gps: GpsData; atMs: number } | null = null;

function resetMavlinkDiagCache(): void {
  forgetQuirks();
  homePositionSeen.clear();
  connectionState.paramsReal = false;
  connectionState.paramsUnsupported = false;
  connectionState.gyroInDegrees = false;
  connectionState.answersCommands = false;
  identifiedAt = 0;
  lastReportedArmed = null;
  resetRcChannelState();
}

// Parameter metadata cache (keyed by vehicle type, or 'px4' for bundled PX4 metadata)
const metadataCache = new Map<VehicleType | 'px4', ParameterMetadataStore>();

// Mission download state
let missionDownloadState: {
  expected: number;
  received: Map<number, MissionItem>;
  timeout: NodeJS.Timeout | null;
  /** Re-asks in a row without progress; a lossy link (LTE) drops requests and items. */
  retries: number;
  resendList?: () => Promise<void>;
  // Per-vehicle override (multi-vehicle / fleet): when set, the download targets
  // this transport+sysid instead of the legacy primary, and its MISSION_COUNT /
  // MISSION_ITEM responses are routed in from the background-link handler.
  target?: { transport: Transport; sysid: number };
} | null = null;

// Mission upload state
interface MissionUploadState {
  items: MissionItem[];
  currentSeq: number;
  controller: AbortController;
  timeout: NodeJS.Timeout | null;
  retries: number;
  /** The FC has asked for an item: MISSION_COUNT got through, never send it again (that restarts the FC). */
  started: boolean;
  /** Every item is out but the closing ACK never came: read the mission back and compare before calling it done. */
  verify?: { phase: 'wait' | 'count' | 'items'; next: number; differs: number[] };
  resendCount?: () => Promise<void>;
  // Per-vehicle override: when set, the upload targets this transport+sysid
  // instead of the legacy primary, and completion is reported via onComplete
  // instead of the legacy MISSION_UPLOAD_COMPLETE / MISSION_ERROR events.
  target?: { transport: Transport; sysid: number };
  onComplete?: (ok: boolean, error?: string) => void;
}
let missionUploadState: MissionUploadState | null = null;

const MISSION_RETRY_MS = 1500;
const MISSION_MAX_RETRIES = 5;

/** Wait before re-asking: 1.5 s, longer on a link whose round trip is slow (LTE runs 300-800 ms). */
function missionRetryMs(): number {
  const rtt = linkBond?.status().members.find((m) => m.active)?.rttMs ?? null;
  return Math.max(MISSION_RETRY_MS, rtt !== null ? rtt * 3 : 0);
}

function firstMissingSeq(st: { expected: number; received: Map<number, unknown> }): number | null {
  for (let i = 0; i < st.expected; i++) if (!st.received.has(i)) return i;
  return null;
}

/** Re-ask for the list or the first missing item until it arrives, then give up after a few tries. */
function armDownloadRetry(mainWindow: BrowserWindow): void {
  const st = missionDownloadState;
  if (!st) return;
  if (st.timeout) clearTimeout(st.timeout);
  st.timeout = setTimeout(() => {
    if (missionDownloadState !== st) return;
    if (st.retries >= MISSION_MAX_RETRIES) {
      safeSend(mainWindow, IPC_CHANNELS.MISSION_ERROR, st.expected === 0
        ? 'Timeout: no response from flight controller'
        : `Timeout: received ${st.received.size}/${st.expected} mission items`);
      missionDownloadState = null;
      return;
    }
    st.retries++;
    if (st.expected === 0) {
      sendLog(mainWindow, 'debug', `No mission count yet, asking again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void st.resendList?.().catch(() => {});
    } else {
      const seq = firstMissingSeq(st);
      sendLog(mainWindow, 'debug', `Mission item ${seq} lost, asking again (${st.retries}/${MISSION_MAX_RETRIES})`);
      if (seq !== null) void requestMissionItem(mainWindow, seq);
    }
    armDownloadRetry(mainWindow);
  }, missionRetryMs());
}

/**
 * Before the first request: resend MISSION_COUNT. Mid-upload: resend the item the FC last asked for.
 * After the last item: never resend it (ArduPilot answers a late item with an ERROR ACK although it
 * saved the mission). Give the FC time to ask again on its own, then read the whole mission back and
 * compare: a matching count alone could be the old mission.
 */
function armUploadRetry(mainWindow: BrowserWindow, delayMs = missionRetryMs()): void {
  const st = missionUploadState;
  if (!st) return;
  if (st.timeout) clearTimeout(st.timeout);
  st.timeout = setTimeout(() => {
    if (missionUploadState !== st) return;
    const last = st.started && st.currentSeq >= st.items.length - 1;
    if (last && !st.verify) {
      st.verify = { phase: 'wait', next: 0, differs: [] };
      armUploadRetry(mainWindow, Math.max(3000, missionRetryMs() * 2));
      return;
    }
    if (st.verify?.phase === 'wait') {
      st.verify.phase = 'count';
      st.retries = 0;
    }
    if (st.retries >= MISSION_MAX_RETRIES) {
      settleMissionUpload(mainWindow, false, !st.started
        ? 'Timeout: FC did not request mission items'
        : st.verify ? t('main:ipc.missionUploadUnconfirmed') : 'Upload timeout: FC stopped requesting items');
      return;
    }
    st.retries++;
    const tx = st.target?.transport ?? currentTransport;
    const sysid = st.target?.sysid ?? connectionState.systemId ?? 1;
    if (!st.started) {
      sendLog(mainWindow, 'debug', `No item request yet, sending the mission count again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void st.resendCount?.().catch(() => {});
    } else if (st.verify?.phase === 'count') {
      sendLog(mainWindow, 'debug', `Upload confirmation lost, reading the mission back (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendMissionRequestList(tx, sysid).catch(() => {});
    } else if (st.verify?.phase === 'items') {
      void requestMissionItemOn(tx, sysid, st.verify.next).catch(() => {});
    } else {
      sendLog(mainWindow, 'debug', `Item ${st.currentSeq} may be lost, sending it again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendMissionItem(mainWindow, st.items[st.currentSeq]!);
    }
    armUploadRetry(mainWindow);
  }, delayMs);
}

async function sendMissionRequestList(transport: Transport | null, sysid: number): Promise<void> {
  if (!transport?.isOpen) return;
  let packet: Uint8Array;
  if (detectedMavlinkVersion === 2) {
    const payload = serializeMissionRequestList({ targetSystem: sysid, targetComponent: 1, missionType: MAV_MISSION_TYPE.MISSION });
    packet = await sendMavlinkPacket(MISSION_REQUEST_LIST_ID, payload, MISSION_REQUEST_LIST_CRC_EXTRA, { link: transport });
  } else {
    packet = serializeV1(MISSION_REQUEST_LIST_ID, new Uint8Array([sysid & 0xff, 1]), MISSION_REQUEST_LIST_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }
  await transport.write(packet);
  connectionState.packetsSent++;
}

async function requestMissionItemOn(transport: Transport | null, sysid: number, seq: number): Promise<void> {
  if (!transport?.isOpen) return;
  let packet: Uint8Array;
  if (detectedMavlinkVersion === 2) {
    const payload = serializeMissionRequestInt({ targetSystem: sysid, targetComponent: 1, seq, missionType: MAV_MISSION_TYPE.MISSION });
    packet = await sendMavlinkPacket(MISSION_REQUEST_INT_ID, payload, MISSION_REQUEST_INT_CRC_EXTRA, { link: transport });
  } else {
    packet = serializeV1(MISSION_REQUEST_ID, new Uint8Array([seq & 0xff, (seq >> 8) & 0xff, sysid & 0xff, 1]), MISSION_REQUEST_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }
  await transport.write(packet);
  connectionState.packetsSent++;
}

async function sendMissionAckOn(transport: Transport | null, sysid: number, result: number): Promise<void> {
  if (!transport?.isOpen) return;
  let packet: Uint8Array;
  if (detectedMavlinkVersion === 2) {
    const payload = serializeMissionAck({ targetSystem: sysid, targetComponent: 1, type: result, missionType: MAV_MISSION_TYPE.MISSION });
    packet = await sendMavlinkPacket(MISSION_ACK_ID, payload, MISSION_ACK_CRC_EXTRA, { link: transport });
  } else {
    packet = serializeV1(MISSION_ACK_ID, new Uint8Array([sysid & 0xff, 1, result & 0xff]), MISSION_ACK_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }
  await transport.write(packet);
  connectionState.packetsSent++;
}

function parseMissionCount(payload: Uint8Array): number {
  const countAtOffset0 = payload[0]! | (payload[1]! << 8);
  const countAtOffset2 = payload[2]! | (payload[3]! << 8);
  const looksLikeV2Order = (payload[2] === 0xFF && payload[3] === 0xBE) ||
                           (payload[2] === 0xFF && payload[3] === 0x01) ||
                           countAtOffset2 > 1000;
  return (payload.length >= 5 || looksLikeV2Order) ? countAtOffset0 : countAtOffset2;
}

/** The FC's count while reading back an upload whose ACK was lost. Returns true when it was ours. */
function handleMissionCountForUpload(mainWindow: BrowserWindow, payload: Uint8Array): boolean {
  const st = missionUploadState;
  if (st?.verify?.phase !== 'count') return false;
  if ((payload.length >= 5 ? payload[4]! : 0) !== MAV_MISSION_TYPE.MISSION) return false;
  const count = parseMissionCount(payload);
  if (count !== st.items.length) {
    sendLog(mainWindow, 'warn', `Upload confirmation lost and the vehicle holds ${count} items, not ${st.items.length}`);
    settleMissionUpload(mainWindow, false, t('main:ipc.missionUploadUnconfirmed'));
    return true;
  }
  st.verify = { phase: 'items', next: 0, differs: [] };
  st.retries = 0;
  void requestMissionItemOn(st.target?.transport ?? currentTransport, st.target?.sysid ?? connectionState.systemId ?? 1, 0).catch(() => {});
  armUploadRetry(mainWindow);
  return true;
}

const f32 = (v: number): number => Math.fround(v);
const sameF32 = (a: number, b: number): boolean => f32(a) === f32(b) || (Number.isNaN(a) && Number.isNaN(b));
function sameMissionItem(sent: MissionItem, got: MissionItem, intCoords: boolean): boolean {
  const coord = (a: number, b: number) => intCoords ? Math.round(a * 1e7) === Math.round(b * 1e7) : sameF32(a, b);
  // ArduPilot keeps no frame for commands without a position (speed, camera, RTL).
  const placed = sent.latitude !== 0 || sent.longitude !== 0;
  return sent.command === got.command && (!placed || sent.frame === got.frame)
    && sameF32(sent.param1, got.param1) && sameF32(sent.param2, got.param2)
    && sameF32(sent.param3, got.param3) && sameF32(sent.param4, got.param4)
    && coord(sent.latitude, got.latitude) && coord(sent.longitude, got.longitude)
    && sameF32(sent.altitude, got.altitude);
}

/** One read-back item, compared with what was sent. Success only when every item matches exactly. */
function handleMissionItemForVerify(mainWindow: BrowserWindow, msgid: number, payload: Uint8Array): boolean {
  const st = missionUploadState;
  const v = st?.verify;
  if (!st || v?.phase !== 'items') return false;
  if ((payload.length >= 38 ? payload[37]! : 0) !== MAV_MISSION_TYPE.MISSION) return false;
  const isInt = msgid === MSG_MISSION_ITEM_INT;
  let m: ReturnType<typeof deserializeMissionItemInt>;
  try {
    m = isInt ? deserializeMissionItemInt(payload) : deserializeMissionItem(payload);
  } catch {
    return true;
  }
  if (m.seq !== v.next) return true;
  const got: MissionItem = {
    seq: m.seq, frame: m.frame as MavFrame, command: m.command,
    current: m.current === 1, autocontinue: m.autocontinue === 1,
    param1: m.param1, param2: m.param2, param3: m.param3, param4: m.param4,
    latitude: isInt ? m.x / 1e7 : m.x, longitude: isInt ? m.y / 1e7 : m.y, altitude: m.z,
  };
  // ArduPilot fills seq 0 (home) from its own position, so seq 0 is not compared.
  if (v.next > 0 && !sameMissionItem(st.items[v.next]!, got, isInt)) v.differs.push(v.next);
  v.next++;
  st.retries = 0;
  const tx = st.target?.transport ?? currentTransport;
  const sysid = st.target?.sysid ?? connectionState.systemId ?? 1;
  if (v.next < st.items.length) {
    void requestMissionItemOn(tx, sysid, v.next).catch(() => {});
    armUploadRetry(mainWindow);
    return true;
  }
  void sendMissionAckOn(tx, sysid, MAV_MISSION_RESULT.ACCEPTED).catch(() => {});
  if (v.differs.length === 0) {
    sendLog(mainWindow, 'info', `Upload confirmation was lost; read back all ${st.items.length} items and they match`);
    settleMissionUpload(mainWindow, true);
  } else {
    settleMissionUpload(mainWindow, false, t('main:ipc.missionUploadDiffers', { items: v.differs.join(', ') }));
  }
  return true;
}

/**
 * Terminal-state helper for an in-flight mission upload. Centralizes timer
 * cleanup and routes completion: a per-vehicle upload resolves its onComplete
 * callback; a legacy single-vehicle upload emits the original IPC events so the
 * existing mission view is unchanged.
 */
function settleMissionUpload(mainWindow: BrowserWindow, ok: boolean, error?: string, noSpace = false): void {
  const state = missionUploadState;
  if (!state) return;
  // The renderer offers ways to make a mission fit (split, SD storage, FC terrain following).
  if (noSpace && !state.onComplete) safeSend(mainWindow, IPC_CHANNELS.MISSION_NO_SPACE, state.items.length);
  if (state.timeout) clearTimeout(state.timeout);
  state.controller.abort();
  missionUploadState = null;
  if (state.onComplete) {
    state.onComplete(ok, error);
    return;
  }
  if (ok) {
    sendLog(mainWindow, 'info', `Mission upload complete: ${state.items.length} items`);
    safeSend(mainWindow, IPC_CHANNELS.MISSION_UPLOAD_COMPLETE, state.items.length);
  } else {
    safeSend(mainWindow, IPC_CHANNELS.MISSION_ERROR, error ?? t('main:ipc.missionUploadFailed'));
  }
}

/**
 * Handle an incoming MISSION_REQUEST / MISSION_REQUEST_INT against the active
 * upload (singleton missionUploadState). Sends the requested item to the upload
 * target. Shared by the primary data handler and the background-link handler so
 * a per-vehicle upload works regardless of which link the FC's request arrives
 * on. No-op when no upload is in progress.
 */
function handleMissionRequestForUpload(mainWindow: BrowserWindow, packet: MAVLinkPacket): void {
  const { msgid, payload } = packet;
  if (!missionUploadState) return;
  try {
    // Some FCs use v2 byte order (size-sorted) even in v1 packets.
    // v1: target_system(1), target_component(1), seq(2) - seq at offset 2.
    // v2: seq(2), target_system(1), target_component(1) - seq at offset 0.
    const seqAtOffset0 = payload[0]! | (payload[1]! << 8);
    const seqAtOffset2 = payload[2]! | (payload[3]! << 8);
    const looksLikeV2Order =
      (payload[2] === 0xff && payload[3] === 0xbe) ||
      (payload[2] === 0xff && payload[3] === 0x01) ||
      seqAtOffset2 > 1000;
    const seq = msgid === MSG_MISSION_REQUEST_INT || looksLikeV2Order ? seqAtOffset0 : seqAtOffset2;

    const v = missionUploadState.verify;
    if (v && v.phase !== 'wait') return;
    if (v) missionUploadState.verify = undefined;
    if (seq < missionUploadState.items.length) {
      sendMissionItem(mainWindow, missionUploadState.items[seq]!);
      const advanced = !missionUploadState.started || seq !== missionUploadState.currentSeq;
      missionUploadState.started = true;
      missionUploadState.currentSeq = seq;
      if (advanced) {
        missionUploadState.retries = 0;
        safeSend(mainWindow, IPC_CHANNELS.MISSION_PROGRESS, {
          total: missionUploadState.items.length,
          transferred: seq + 1,
          operation: 'upload',
        } satisfies MissionProgress);
      }
      armUploadRetry(mainWindow);
    }
  } catch (err) {
    sendLog(mainWindow, 'error', 'Failed to parse MISSION_REQUEST', String(err));
  }
}

/**
 * Handle an incoming MISSION_ACK for the active upload only (settle it). Used by
 * the background-link handler; the primary handler's MISSION_ACK case has its
 * own richer handling (clear/download). Returns true if it settled an upload.
 */
function handleMissionAckForUpload(mainWindow: BrowserWindow, packet: MAVLinkPacket): boolean {
  if (!missionUploadState) return false;
  const ackType = packet.payload.length >= 3 ? packet.payload[2]! : 0;
  if (ackType === MAV_MISSION_RESULT.ACCEPTED) {
    settleMissionUpload(mainWindow, true);
  } else {
    settleMissionUpload(mainWindow, false, `Mission error: ${getMissionResultName(ackType)}`, ackType === MAV_MISSION_RESULT.NO_SPACE);
  }
  return true;
}

/**
 * Parse a (non-fence) MISSION_COUNT against the active mission DOWNLOAD and kick
 * off item requests. Shared by the primary data handler and the background-link
 * handler so a per-vehicle download works whichever link the FC replies on. The
 * caller has already excluded the fence case. No-op when no download is active.
 */
function handleMissionCountForDownload(mainWindow: BrowserWindow, payload: Uint8Array): void {
  if (!missionDownloadState) {
    sendLog(mainWindow, 'debug', `Received MISSION_COUNT but no download in progress`);
    return;
  }
  try {
    // MISSION_COUNT byte order (some FCs use v2 size-sorted order even in v1):
    // v1: target_system(1), target_component(1), count(2) - count at offset 2
    // v2: count(2), target_system(1), target_component(1), [mission_type(1)] - count at offset 0
    const count = parseMissionCount(payload);
    // A late duplicate (we asked twice over a lossy link) must not rewind a download in progress.
    if (missionDownloadState.expected > 0) return;
    missionDownloadState.expected = count;
    missionDownloadState.retries = 0;
    sendLog(mainWindow, 'debug', `Mission has ${count} items (payload len: ${payload.length})`);

    if (count === 0) {
      if (missionDownloadState.timeout) clearTimeout(missionDownloadState.timeout);
      safeSend(mainWindow, IPC_CHANNELS.MISSION_COMPLETE, []);
      missionDownloadState = null;
    } else {
      requestMissionItem(mainWindow, 0);
      armDownloadRetry(mainWindow);
    }
  } catch (err) {
    sendLog(mainWindow, 'error', 'Failed to parse MISSION_COUNT', String(err));
  }
}

/**
 * Parse a (non-fence) MISSION_ITEM / MISSION_ITEM_INT against the active mission
 * DOWNLOAD: store the item, report progress, request the next, and complete + ACK
 * when all are in. Shared by the primary and background-link handlers. The caller
 * has already excluded the fence case. No-op when no download is active.
 */
function handleMissionItemForDownload(mainWindow: BrowserWindow, msgid: number, payload: Uint8Array): void {
  if (!missionDownloadState) return;
  try {
    let item: MissionItem;
    if (msgid === MSG_MISSION_ITEM_INT) {
      const msg = deserializeMissionItemInt(payload);
      item = {
        seq: msg.seq, frame: msg.frame as MavFrame, command: msg.command,
        current: msg.current === 1, autocontinue: msg.autocontinue === 1,
        param1: msg.param1, param2: msg.param2, param3: msg.param3, param4: msg.param4,
        latitude: msg.x / 1e7, longitude: msg.y / 1e7, altitude: msg.z,
      };
    } else {
      const msg = deserializeMissionItem(payload);
      item = {
        seq: msg.seq, frame: msg.frame as MavFrame, command: msg.command,
        current: msg.current === 1, autocontinue: msg.autocontinue === 1,
        param1: msg.param1, param2: msg.param2, param3: msg.param3, param4: msg.param4,
        latitude: msg.x, longitude: msg.y, altitude: msg.z,
      };
    }

    if (missionDownloadState.expected === 0 || item.seq >= missionDownloadState.expected) return;
    if (missionDownloadState.received.has(item.seq)) return;
    missionDownloadState.received.set(item.seq, item);
    missionDownloadState.retries = 0;
    safeSend(mainWindow, IPC_CHANNELS.MISSION_ITEM, item);
    safeSend(mainWindow, IPC_CHANNELS.MISSION_PROGRESS, {
      total: missionDownloadState.expected,
      transferred: missionDownloadState.received.size,
      operation: 'download',
    } satisfies MissionProgress);

    if (missionDownloadState.received.size >= missionDownloadState.expected) {
      sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED);
      const items = Array.from(missionDownloadState.received.values()).sort((a, b) => a.seq - b.seq);
      safeSend(mainWindow, IPC_CHANNELS.MISSION_COMPLETE, items);
      sendLog(mainWindow, 'info', `Downloaded ${items.length} mission items`);
      if (missionDownloadState.timeout) clearTimeout(missionDownloadState.timeout);
      missionDownloadState = null;
    } else {
      const next = firstMissingSeq(missionDownloadState);
      if (next !== null) requestMissionItem(mainWindow, next);
      armDownloadRetry(mainWindow);
    }
  } catch (err) {
    sendLog(mainWindow, 'error', 'Failed to parse mission item', String(err));
  }
}

// Fence and rally points travel over the mission protocol with their own mission_type. Same retry
// rules as the mission upload: re-ask on silence, never resend the last item, read back on a lost ACK.
type AuxKind = 'fence' | 'rally';
type AuxItem = FenceItem | RallyItem;

const AUX = {
  fence: {
    type: MAV_MISSION_TYPE.FENCE, item: IPC_CHANNELS.FENCE_ITEM, progress: IPC_CHANNELS.FENCE_PROGRESS,
    complete: IPC_CHANNELS.FENCE_COMPLETE, uploaded: IPC_CHANNELS.FENCE_UPLOAD_COMPLETE,
    cleared: IPC_CHANNELS.FENCE_CLEAR_COMPLETE, error: IPC_CHANNELS.FENCE_ERROR, errorKey: 'main:ipc.fenceError',
  },
  rally: {
    type: MAV_MISSION_TYPE.RALLY, item: IPC_CHANNELS.RALLY_ITEM, progress: IPC_CHANNELS.RALLY_PROGRESS,
    complete: IPC_CHANNELS.RALLY_COMPLETE, uploaded: IPC_CHANNELS.RALLY_UPLOAD_COMPLETE,
    cleared: IPC_CHANNELS.RALLY_CLEAR_COMPLETE, error: IPC_CHANNELS.RALLY_ERROR, errorKey: 'main:ipc.rallyError',
  },
} as const;

function auxKindOf(missionType: number): AuxKind | null {
  return missionType === MAV_MISSION_TYPE.FENCE ? 'fence' : missionType === MAV_MISSION_TYPE.RALLY ? 'rally' : null;
}

interface AuxDownload { expected: number; received: Map<number, AuxItem>; retries: number; timeout: NodeJS.Timeout | null; link: Transport | null }
interface AuxUpload {
  items: AuxItem[];
  started: boolean;
  currentSeq: number;
  retries: number;
  timeout: NodeJS.Timeout | null;
  link: Transport | null;
  verify?: { phase: 'wait' | 'count' | 'items'; next: number; differs: number[] };
}
/** A CLEAR_ALL waiting for its ACK; on silence the count is read back and must be 0. */
interface ClearPending { retries: number; checking: boolean; timeout: NodeJS.Timeout | null; link: Transport | null }

/** A retry timer must never act on a later connection: a resend or error there would be about a transfer that no longer exists. */
function linkGone(st: { link: Transport | null }): boolean {
  return !connectionState.isConnected || currentTransport !== st.link || !currentTransport?.isOpen;
}

const auxDownload: Record<AuxKind, AuxDownload | null> = { fence: null, rally: null };
const auxUpload: Record<AuxKind, AuxUpload | null> = { fence: null, rally: null };
const clearPending = new Map<number, ClearPending>();

async function writePrimary(packet: Uint8Array): Promise<void> {
  if (!currentTransport?.isOpen) return;
  await currentTransport.write(packet);
  connectionState.packetsSent++;
}

function v1Opts() {
  return { sysid: gcsSysid, compid: 190, sequence: currentTransport ? nextTxSeq(currentTransport) : 0 };
}

async function sendRequestListFor(type: number): Promise<void> {
  if (!currentTransport?.isOpen) return;
  const sysid = connectionState.systemId ?? 1;
  await writePrimary(detectedMavlinkVersion === 2
    ? await sendMavlinkPacket(MISSION_REQUEST_LIST_ID, serializeMissionRequestList({ targetSystem: sysid, targetComponent: 1, missionType: type }), MISSION_REQUEST_LIST_CRC_EXTRA)
    : serializeV1(MISSION_REQUEST_LIST_ID, new Uint8Array(type ? [sysid & 0xff, 1, type] : [sysid & 0xff, 1]), MISSION_REQUEST_LIST_CRC_EXTRA_V1, v1Opts()));
}

async function sendCountFor(type: number, count: number): Promise<void> {
  if (!currentTransport?.isOpen) return;
  const sysid = connectionState.systemId ?? 1;
  await writePrimary(detectedMavlinkVersion === 2
    ? await sendMavlinkPacket(MISSION_COUNT_ID, serializeMissionCount({ targetSystem: sysid, targetComponent: 1, count, missionType: type }), MISSION_COUNT_CRC_EXTRA)
    : serializeV1(MISSION_COUNT_ID, new Uint8Array([count & 0xff, (count >> 8) & 0xff, sysid & 0xff, 1, type]), MISSION_COUNT_CRC_EXTRA_V1, v1Opts()));
}

async function sendClearFor(type: number): Promise<void> {
  if (!currentTransport?.isOpen) return;
  const sysid = connectionState.systemId ?? 1;
  await writePrimary(detectedMavlinkVersion === 2
    ? await sendMavlinkPacket(MISSION_CLEAR_ALL_ID, serializeMissionClearAll({ targetSystem: sysid, targetComponent: 1, missionType: type }), MISSION_CLEAR_ALL_CRC_EXTRA)
    : serializeV1(MISSION_CLEAR_ALL_ID, new Uint8Array(type ? [sysid & 0xff, 1, type] : [sysid & 0xff, 1]), MISSION_CLEAR_ALL_CRC_EXTRA_V1, v1Opts()));
}

// Before any fence or rally transfer, ask the vehicle for that list. Firmware without one (iNav)
// ignores mission_type and answers with its waypoint count, and would then clear or overwrite the mission.
type AuxSupport = 'yes' | 'no' | 'silent';
const auxProbes = new Map<number, (answer: AuxSupport) => void>();

async function probeAuxList(type: number): Promise<AuxSupport> {
  for (let attempt = 0; attempt <= MISSION_MAX_RETRIES; attempt++) {
    const answer = await new Promise<AuxSupport>((resolve) => {
      const timer = setTimeout(() => resolve('silent'), missionRetryMs());
      auxProbes.set(type, (a) => { clearTimeout(timer); resolve(a); });
      void sendRequestListFor(type).catch(() => {});
    });
    auxProbes.delete(type);
    if (answer !== 'silent') return answer;
  }
  return 'silent';
}

/** Returns true when the count answered a probe. */
function handleProbeCount(mainWindow: BrowserWindow, missionType: number): boolean {
  const resolve = auxProbes.get(missionType);
  if (resolve) {
    // Close the transfer the request opened
    void sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED, missionType);
    resolve('yes');
    return true;
  }
  if (auxProbes.size === 0 || missionType !== MAV_MISSION_TYPE.MISSION) return false;
  if (missionDownloadState || clearPending.get(MAV_MISSION_TYPE.MISSION)?.checking) return false;
  for (const probe of auxProbes.values()) probe('no');
  return true;
}

/** Error text when the fence or rally list cannot be used safely, null when it can. */
async function auxListError(type: number): Promise<string | null> {
  const answer = await probeAuxList(type);
  if (answer === 'no') return t('main:ipc.auxNotSupported');
  return answer === 'silent' ? t('main:ipc.transferNoResponse') : null;
}

async function sendAuxItem(type: number, item: AuxItem): Promise<void> {
  if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) return;
  const targetSystem = connectionState.systemId ?? 1;
  const common = {
    targetSystem, targetComponent: 1, seq: item.seq, frame: item.frame, command: item.command, current: 0, autocontinue: 1,
    param1: item.param1, param2: item.param2, param3: item.param3, param4: item.param4,
  };
  if (detectedMavlinkVersion === 2) {
    const payload = serializeMissionItemInt({ ...common, x: Math.round(item.latitude * 1e7), y: Math.round(item.longitude * 1e7), z: item.altitude, missionType: type });
    await writePrimary(await sendMavlinkPacket(MISSION_ITEM_INT_ID, payload, MISSION_ITEM_INT_CRC_EXTRA));
  } else {
    const payload = serializeMissionItem({ ...common, x: item.latitude, y: item.longitude, z: item.altitude, missionType: 0 });
    await writePrimary(serializeV1(MISSION_ITEM_ID, payload.slice(0, 37), MISSION_ITEM_CRC_EXTRA_V1, v1Opts()));
  }
}

function parseAuxItem(msgid: number, payload: Uint8Array): { item: AuxItem; isInt: boolean } | null {
  try {
    const isInt = msgid === MSG_MISSION_ITEM_INT;
    const m = isInt ? deserializeMissionItemInt(payload) : deserializeMissionItem(payload);
    return {
      isInt,
      item: {
        seq: m.seq, command: m.command, frame: m.frame, param1: m.param1, param2: m.param2, param3: m.param3, param4: m.param4,
        latitude: isInt ? m.x / 1e7 : m.x, longitude: isInt ? m.y / 1e7 : m.y, altitude: m.z,
      },
    };
  } catch {
    return null;
  }
}

/** ArduPilot stores fence and rally points as whole 1e-7 degrees, whole metres and whole radii. */
function sameAuxItem(kind: AuxKind, sent: AuxItem, got: AuxItem, isInt: boolean): boolean {
  const ll = (a: number, b: number) => isInt ? Math.round(a * 1e7) === Math.round(b * 1e7) : sameF32(a, b);
  if (sent.command !== got.command || !ll(sent.latitude, got.latitude) || !ll(sent.longitude, got.longitude)) return false;
  return kind === 'fence' ? Math.round(sent.param1) === Math.round(got.param1) : Math.round(sent.altitude) === Math.round(got.altitude);
}

function stopTimer(st: { timeout: NodeJS.Timeout | null } | null | undefined): void {
  if (st?.timeout) clearTimeout(st.timeout);
}

function startAuxDownload(mainWindow: BrowserWindow, kind: AuxKind): Promise<void> {
  stopTimer(auxDownload[kind]);
  auxDownload[kind] = { expected: 0, received: new Map(), retries: 0, timeout: null, link: currentTransport };
  armAuxDownload(mainWindow, kind);
  return sendRequestListFor(AUX[kind].type);
}

function armAuxDownload(mainWindow: BrowserWindow, kind: AuxKind): void {
  const st = auxDownload[kind];
  if (!st) return;
  stopTimer(st);
  st.timeout = setTimeout(() => {
    if (auxDownload[kind] !== st) return;
    if (linkGone(st)) {
      auxDownload[kind] = null;
      safeSend(mainWindow, AUX[kind].error, t('main:ipc.notConnected'));
      return;
    }
    if (st.retries >= MISSION_MAX_RETRIES) {
      auxDownload[kind] = null;
      safeSend(mainWindow, AUX[kind].error, st.expected === 0
        ? t('main:ipc.transferNoResponse')
        : t('main:ipc.transferStalled', { got: st.received.size, total: st.expected }));
      return;
    }
    st.retries++;
    if (st.expected === 0) {
      sendLog(mainWindow, 'debug', `No ${kind} count yet, asking again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendRequestListFor(AUX[kind].type).catch(() => {});
    } else {
      const seq = firstMissingSeq(st);
      sendLog(mainWindow, 'debug', `${kind} item ${seq} lost, asking again (${st.retries}/${MISSION_MAX_RETRIES})`);
      if (seq !== null) void requestMissionItem(mainWindow, seq, AUX[kind].type);
    }
    armAuxDownload(mainWindow, kind);
  }, missionRetryMs());
}

function settleAuxUpload(mainWindow: BrowserWindow, kind: AuxKind, ok: boolean, error?: string): void {
  const st = auxUpload[kind];
  if (!st) return;
  stopTimer(st);
  auxUpload[kind] = null;
  if (ok) {
    sendLog(mainWindow, 'info', `Uploaded ${st.items.length} ${kind} items`);
    safeSend(mainWindow, AUX[kind].uploaded, st.items.length);
  } else {
    safeSend(mainWindow, AUX[kind].error, error ?? t('main:ipc.uploadStalled'));
  }
}

function startAuxUpload(mainWindow: BrowserWindow, kind: AuxKind, items: AuxItem[]): Promise<void> {
  cancelClear(AUX[kind].type);
  stopTimer(auxUpload[kind]);
  auxUpload[kind] = { items, started: false, currentSeq: 0, retries: 0, timeout: null, link: currentTransport };
  armAuxUpload(mainWindow, kind);
  return sendCountFor(AUX[kind].type, items.length);
}

function armAuxUpload(mainWindow: BrowserWindow, kind: AuxKind, delayMs = missionRetryMs()): void {
  const st = auxUpload[kind];
  if (!st) return;
  stopTimer(st);
  st.timeout = setTimeout(() => {
    if (auxUpload[kind] !== st) return;
    if (linkGone(st)) {
      settleAuxUpload(mainWindow, kind, false, t('main:ipc.notConnected'));
      return;
    }
    const type = AUX[kind].type;
    const last = st.started && st.currentSeq >= st.items.length - 1;
    if (last && !st.verify) {
      st.verify = { phase: 'wait', next: 0, differs: [] };
      armAuxUpload(mainWindow, kind, Math.max(3000, missionRetryMs() * 2));
      return;
    }
    if (st.verify?.phase === 'wait') {
      st.verify.phase = 'count';
      st.retries = 0;
    }
    if (st.retries >= MISSION_MAX_RETRIES) {
      settleAuxUpload(mainWindow, kind, false, !st.started
        ? t('main:ipc.uploadNotRequested')
        : st.verify ? t('main:ipc.auxUploadUnconfirmed') : t('main:ipc.uploadStalled'));
      return;
    }
    st.retries++;
    if (!st.started) {
      sendLog(mainWindow, 'debug', `No ${kind} item request yet, sending the count again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendCountFor(type, st.items.length).catch(() => {});
    } else if (st.verify?.phase === 'count') {
      sendLog(mainWindow, 'debug', `${kind} upload confirmation lost, reading it back (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendRequestListFor(type).catch(() => {});
    } else if (st.verify?.phase === 'items') {
      void requestMissionItem(mainWindow, st.verify.next, type);
    } else {
      sendLog(mainWindow, 'debug', `${kind} item ${st.currentSeq} may be lost, sending it again (${st.retries}/${MISSION_MAX_RETRIES})`);
      void sendAuxItem(type, st.items[st.currentSeq]!).catch(() => {});
    }
    armAuxUpload(mainWindow, kind);
  }, delayMs);
}

function parseRequestSeq(packet: MAVLinkPacket): number {
  const { msgid, payload } = packet;
  const seqAtOffset0 = payload[0]! | (payload[1]! << 8);
  const seqAtOffset2 = payload[2]! | (payload[3]! << 8);
  const looksLikeV2Order =
    (payload[2] === 0xff && payload[3] === 0xbe) ||
    (payload[2] === 0xff && payload[3] === 0x01) ||
    seqAtOffset2 > 1000;
  return msgid === MSG_MISSION_REQUEST_INT || looksLikeV2Order ? seqAtOffset0 : seqAtOffset2;
}

function handleAuxRequest(mainWindow: BrowserWindow, kind: AuxKind, packet: MAVLinkPacket): void {
  const st = auxUpload[kind];
  if (!st) return;
  const seq = parseRequestSeq(packet);
  const v = st.verify;
  if (v && v.phase !== 'wait') return;
  if (v) st.verify = undefined;
  if (seq >= st.items.length) return;
  void sendAuxItem(AUX[kind].type, st.items[seq]!).catch((err) => sendLog(mainWindow, 'error', `Failed to send ${kind} item ${seq}`, String(err)));
  const advanced = !st.started || seq !== st.currentSeq;
  st.started = true;
  st.currentSeq = seq;
  if (advanced) {
    st.retries = 0;
    safeSend(mainWindow, AUX[kind].progress, { total: st.items.length, transferred: seq + 1, operation: 'upload' });
  }
  armAuxUpload(mainWindow, kind);
}

function handleAuxCount(mainWindow: BrowserWindow, kind: AuxKind, count: number): void {
  const type = AUX[kind].type;
  if (handleClearCount(mainWindow, type, count)) return;
  const up = auxUpload[kind];
  if (up?.verify?.phase === 'count') {
    if (count !== up.items.length) {
      sendLog(mainWindow, 'warn', `${kind} upload confirmation lost and the vehicle holds ${count} items, not ${up.items.length}`);
      void sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED, type);
      settleAuxUpload(mainWindow, kind, false, t('main:ipc.auxUploadUnconfirmed'));
      return;
    }
    up.verify = { phase: 'items', next: 0, differs: [] };
    up.retries = 0;
    void requestMissionItem(mainWindow, 0, type);
    armAuxUpload(mainWindow, kind);
    return;
  }
  const st = auxDownload[kind];
  if (!st || st.expected > 0) return;
  st.expected = count;
  st.retries = 0;
  if (count === 0) {
    stopTimer(st);
    auxDownload[kind] = null;
    safeSend(mainWindow, AUX[kind].complete, []);
    return;
  }
  void requestMissionItem(mainWindow, 0, type);
  armAuxDownload(mainWindow, kind);
}

function handleAuxItem(mainWindow: BrowserWindow, kind: AuxKind, msgid: number, payload: Uint8Array): void {
  const parsed = parseAuxItem(msgid, payload);
  if (!parsed) return;
  const { item, isInt } = parsed;
  const type = AUX[kind].type;
  const up = auxUpload[kind];
  const v = up?.verify;
  if (up && v?.phase === 'items') {
    if (item.seq !== v.next) return;
    if (!sameAuxItem(kind, up.items[v.next]!, item, isInt)) v.differs.push(v.next);
    v.next++;
    up.retries = 0;
    if (v.next < up.items.length) {
      void requestMissionItem(mainWindow, v.next, type);
      armAuxUpload(mainWindow, kind);
      return;
    }
    void sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED, type);
    if (v.differs.length === 0) {
      sendLog(mainWindow, 'info', `${kind} upload confirmation was lost; read back all ${up.items.length} items and they match`);
      settleAuxUpload(mainWindow, kind, true);
    } else {
      settleAuxUpload(mainWindow, kind, false, t('main:ipc.auxUploadDiffers', { items: v.differs.join(', ') }));
    }
    return;
  }
  const st = auxDownload[kind];
  if (!st || st.expected === 0 || item.seq >= st.expected || st.received.has(item.seq)) return;
  st.received.set(item.seq, item);
  st.retries = 0;
  safeSend(mainWindow, AUX[kind].item, item);
  safeSend(mainWindow, AUX[kind].progress, { total: st.expected, transferred: st.received.size, operation: 'download' });
  if (st.received.size >= st.expected) {
    void sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED, type);
    stopTimer(st);
    auxDownload[kind] = null;
    const items = Array.from(st.received.values()).sort((a, b) => a.seq - b.seq);
    safeSend(mainWindow, AUX[kind].complete, items);
    sendLog(mainWindow, 'info', `Downloaded ${items.length} ${kind} items`);
    return;
  }
  const next = firstMissingSeq(st);
  if (next !== null) void requestMissionItem(mainWindow, next, type);
  armAuxDownload(mainWindow, kind);
}

function handleAuxAck(mainWindow: BrowserWindow, kind: AuxKind, ackType: number): void {
  const type = AUX[kind].type;
  const ok = ackType === MAV_MISSION_RESULT.ACCEPTED;
  const reason = t(AUX[kind].errorKey, { reason: getMissionResultName(ackType) });
  settleClear(mainWindow, type, ok, reason);
  const up = auxUpload[kind];
  if (up && !(up.verify && up.verify.phase !== 'wait')) settleAuxUpload(mainWindow, kind, ok, reason);
}

function clearChannels(type: number): { done: string; error: string } {
  const kind = auxKindOf(type);
  return kind ? { done: AUX[kind].cleared, error: AUX[kind].error } : { done: IPC_CHANNELS.MISSION_CLEAR_COMPLETE, error: IPC_CHANNELS.MISSION_ERROR };
}

function cancelClear(type: number): void {
  stopTimer(clearPending.get(type));
  clearPending.delete(type);
}

function startClear(mainWindow: BrowserWindow, type: number): Promise<void> {
  cancelClear(type);
  clearPending.set(type, { retries: 0, checking: false, timeout: null, link: currentTransport });
  armClear(mainWindow, type);
  return sendClearFor(type);
}

/** Silence after CLEAR_ALL: read the count back. 0 means it was cleared; anything else, clear again. */
function armClear(mainWindow: BrowserWindow, type: number): void {
  const st = clearPending.get(type);
  if (!st) return;
  stopTimer(st);
  st.timeout = setTimeout(() => {
    if (clearPending.get(type) !== st) return;
    if (linkGone(st)) {
      clearPending.delete(type);
      safeSend(mainWindow, clearChannels(type).error, t('main:ipc.notConnected'));
      return;
    }
    if (st.retries >= MISSION_MAX_RETRIES) {
      clearPending.delete(type);
      safeSend(mainWindow, clearChannels(type).error, t('main:ipc.clearUnconfirmed'));
      return;
    }
    st.retries++;
    st.checking = true;
    sendLog(mainWindow, 'debug', `Clear confirmation lost (type ${type}), reading the count back (${st.retries}/${MISSION_MAX_RETRIES})`);
    void sendRequestListFor(type).catch(() => {});
    armClear(mainWindow, type);
  }, missionRetryMs());
}

/** The count that answers a clear check. Returns true when it was ours. */
function handleClearCount(mainWindow: BrowserWindow, type: number, count: number): boolean {
  const st = clearPending.get(type);
  if (!st?.checking) return false;
  st.checking = false;
  // ArduPilot keeps home at seq 0 of a cleared mission.
  if (count === 0 || (type === MAV_MISSION_TYPE.MISSION && count === 1)) {
    settleClear(mainWindow, type, true);
    return true;
  }
  void sendMissionAck(mainWindow, MAV_MISSION_RESULT.ACCEPTED, type);
  sendLog(mainWindow, 'debug', `Vehicle still holds ${count} items (type ${type}), clearing again`);
  void sendClearFor(type).catch(() => {});
  armClear(mainWindow, type);
  return true;
}

/** Returns true when a clear was waiting. A failed clear reports the reason unless the caller already did. */
function settleClear(mainWindow: BrowserWindow, type: number, ok: boolean, reason?: string): boolean {
  if (!clearPending.has(type)) return false;
  cancelClear(type);
  const ch = clearChannels(type);
  if (ok) {
    sendLog(mainWindow, 'info', `Cleared mission type ${type} from flight controller`);
    safeSend(mainWindow, ch.done);
  } else if (reason) {
    safeSend(mainWindow, ch.error, reason);
  }
  return true;
}

// Firmware flash state

let firmwareAbortController: AbortController | null = null;

// Autopilot type names (from MAV_AUTOPILOT enum)
const AUTOPILOT_NAMES: Record<number, string> = {
  0: 'Generic',
  3: 'ArduPilot',
  4: 'OpenPilot',
  8: 'Invalid',
  12: 'PX4',
};


// Safely send IPC message to all live windows (main + every detached pop-out).
// The `mainWindow` argument is kept for backwards compatibility with the
// 60+ existing call sites but is no longer the sole target — every detached
// window subscribed to the same channel receives the broadcast too. This is
// how telemetry / status / param events reach pop-out HUDs and graphs.
function flushPacketBatch(_mainWindow: BrowserWindow): void {
  if (packetBatchTimer) {
    clearTimeout(packetBatchTimer);
    packetBatchTimer = null;
  }
  if (packetBatch.length === 0) return;
  const batch = packetBatch;
  packetBatch = [];
  for (const win of getAllWindows()) {
    try {
      if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()
        && packetStreamWindows.has(win.webContents.id)) {
        win.webContents.send(IPC_CHANNELS.MAVLINK_PACKET, batch);
      }
    } catch {
      // window torn down mid-send
    }
  }
}

function safeSend(mainWindow: BrowserWindow, channel: string, ...args: unknown[]): void {
  emitToRemote(channel, args);
  for (const win of getAllWindows()) {
    try {
      if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, ...args);
      }
    } catch {
      // Window was destroyed between getAllWindows() and now; ignore.
    }
  }
  // Defensive: if the manager hasn't been initialized yet for some reason,
  // fall back to the direct mainWindow send so we don't drop events at boot.
  if (getAllWindows().length === 0) {
    try {
      if (!mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send(channel, ...args);
      }
    } catch {
      // ignore
    }
  }
}

function sendLog(mainWindow: BrowserWindow, level: ConsoleLogEntry['level'], message: string, details?: string): void {
  const entry: ConsoleLogEntry = {
    id: ++logId,
    timestamp: Date.now(),
    level,
    message,
    details,
  };
  safeSend(mainWindow, IPC_CHANNELS.CONSOLE_LOG, entry);
}

/**
 * Push a synthetic STATUSTEXT into the renderer's Messages panel, exactly as if
 * the vehicle had sent one. Used to surface GCS-side conditions (e.g. an arm
 * command that never gets an ACK) that would otherwise be invisible.
 */
function emitStatusText(mainWindow: BrowserWindow, severity: number, text: string): void {
  const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
  safeSend(mainWindow, IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
}

// Helper functions to read values from MAVLink payload (little-endian)
function readInt16(payload: Uint8Array, offset: number): number {
  const val = payload[offset]! | (payload[offset + 1]! << 8);
  return val > 0x7FFF ? val - 0x10000 : val;
}

function readUint16(payload: Uint8Array, offset: number): number {
  return payload[offset]! | (payload[offset + 1]! << 8);
}

function readInt32(payload: Uint8Array, offset: number): number {
  const val = payload[offset]! | (payload[offset + 1]! << 8) | (payload[offset + 2]! << 16) | (payload[offset + 3]! << 24);
  return val;
}

function readUint32(payload: Uint8Array, offset: number): number {
  return (payload[offset]! | (payload[offset + 1]! << 8) | (payload[offset + 2]! << 16) | (payload[offset + 3]! << 24)) >>> 0;
}

function readFloat(payload: Uint8Array, offset: number): number {
  const buffer = new ArrayBuffer(4);
  const view = new DataView(buffer);
  view.setUint8(0, payload[offset]!);
  view.setUint8(1, payload[offset + 1]!);
  view.setUint8(2, payload[offset + 2]!);
  view.setUint8(3, payload[offset + 3]!);
  return view.getFloat32(0, true); // little-endian
}

// MAVLink message IDs
const MSG_HEARTBEAT = 0;
const MSG_SYS_STATUS = 1;
const MSG_BATTERY_STATUS = 147;
const MSG_PARAM_VALUE = 22;
const MSG_GPS_RAW_INT = 24;
const MSG_GPS2_RAW = 124;
const MSG_ATTITUDE = 30;
const MSG_GLOBAL_POSITION_INT = 33;
const MSG_RC_CHANNELS_RAW = 35;
const MSG_RC_CHANNELS = 65;
const MSG_RADIO_STATUS = 109;
const MSG_CAMERA_FEEDBACK = 180;
const MSG_NAV_CONTROLLER_OUTPUT = 62;
const MSG_VFR_HUD = 74;
const MSG_EXTENDED_SYS_STATE = 245;
const MSG_POSITION_TARGET_GLOBAL_INT = 87;
const MSG_COMMAND_ACK = 77;

// One-shot COMMAND_ACK waiters keyed by command id, optionally scoped to a vehicle system id.
const commandAckWaiters = new Map<number, Set<(result: number, sysid: number) => void>>();

function awaitCommandAck(command: number, timeoutMs: number, expectedSysid?: number): Promise<number | null> {
  return new Promise((resolve) => {
    let waiters = commandAckWaiters.get(command);
    if (!waiters) commandAckWaiters.set(command, waiters = new Set());
    const done = (result: number | null) => {
      clearTimeout(timer);
      waiters!.delete(onAck);
      resolve(result);
    };
    const onAck = (result: number, sysid: number) => {
      if (expectedSysid != null && sysid !== expectedSysid) return;
      // MAV_RESULT_IN_PROGRESS is a progress notification, not completion.
      if (result === 5) return;
      done(result);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    waiters.add(onAck);
  });
}
const MSG_TERRAIN_REPORT = 136;
const MSG_TERRAIN_REQUEST = 133;
const MSG_WIND = 168;
const MSG_DISTANCE_SENSOR = 132;
const MSG_EKF_STATUS_REPORT = 193;
const MSG_HOME_POSITION = 242;
const MSG_GPS_GLOBAL_ORIGIN = 49;
const homePositionSeen = new Set<string>();
const MSG_WIND_COV = 231;
const MSG_NAMED_VALUE_FLOAT = 251;
const MSG_STATUSTEXT = 253;
// PX4 events interface. Since v1.13 PX4 reports most user-facing warnings and
// errors here rather than as STATUSTEXT, so without this the Messages panel is
// blind to PX4 arming refusals and failsafe reasons.
const MSG_EVENT = 410;

/**
 * Last EVENT sequence rendered per `sysid:compid`. Events are broadcast and may
 * be re-sent when a GCS requests a gap, so the same sequence can arrive twice.
 */
const lastEventSequence = new Map<string, number>();

// Component information service: the vehicle's own parameter/event definitions.
const MSG_COMPONENT_INFORMATION = 395; // deprecated, kept as a fallback
const MSG_COMPONENT_METADATA = 397;

/** Resolver for an in-flight COMPONENT_METADATA/INFORMATION request. */
let pendingComponentMetadata: ((uri: string | null) => void) | null = null;
/** Parameter metadata downloaded from the vehicle, overriding the bundled set. */
let px4VehicleParamMetadata: ParameterMetadataStore | null = null;
/** Guards against running the component-info walk more than once per link. */
let px4ComponentInfoStarted = false;

// Mission message IDs
const MSG_MISSION_ITEM = 39;
const MSG_MISSION_REQUEST = 40;
const MSG_MISSION_SET_CURRENT = 41;
const MSG_MISSION_CURRENT = 42;
const MSG_MISSION_REQUEST_LIST = 43;
const MSG_MISSION_COUNT = 44;
const MSG_MISSION_CLEAR_ALL = 45;
const MSG_MISSION_ITEM_REACHED = 46;
const MSG_MISSION_ACK = 47;
const MSG_MISSION_REQUEST_INT = 51;
const MSG_MISSION_ITEM_INT = 73;

// Autopilot version (for UID extraction)
const MSG_AUTOPILOT_VERSION = 148;

// Vibration and ESC telemetry (for motor test view)
const MSG_VIBRATION = 241;
const MSG_RPM = 226;
const MSG_SERVO_OUTPUT_RAW = 36;
const MSG_ESC_TELEMETRY_1_TO_4 = 11030;
const MSG_ESC_TELEMETRY_5_TO_8 = 11031;
const MSG_ESC_TELEMETRY_9_TO_12 = 11032;

// FTP message ID
const MSG_FILE_TRANSFER_PROTOCOL = 110;

// Compass calibration feedback (DO_START_MAG_CAL)
const MSG_MAG_CAL_PROGRESS = 191;
const MSG_MAG_CAL_REPORT = 192;

// Fence message ID
const MSG_FENCE_STATUS = 162;
const MSG_LOG_ENTRY = 118;
const MSG_LOG_DATA = 120;
const MSG_STORAGE_INFORMATION = 261;

// MAVLink CRC_EXTRA values for v1 paths (manual payload construction without mission_type)
// Per MAVLink spec, CRC_EXTRA excludes extension fields, so these match the generated v2 values
const MISSION_REQUEST_LIST_CRC_EXTRA_V1 = 132;
const MISSION_COUNT_CRC_EXTRA_V1 = 221;
const MISSION_REQUEST_CRC_EXTRA_V1 = 230;
const MISSION_ITEM_CRC_EXTRA_V1 = 254;
const MISSION_CLEAR_ALL_CRC_EXTRA_V1 = 232;
const MISSION_ACK_CRC_EXTRA_V1 = 153;

// Parse telemetry from MAVLink packet
// NOTE: MAVLink v2 orders payload fields by size (largest first for alignment)
/**
 * FILE_TRANSFER_PROTOCOL from the focused vehicle. Payload: targetNetwork(1) +
 * targetSystem(1) + targetComponent(1) + ftpPayload(251). MAVLink v2 trims trailing
 * zeros, so a bare ACK arrives as ~9 bytes and is zero-padded for the FTP parser.
 */
function handleFtpPacket(payload: Uint8Array): void {
  if (!ftpClient || payload.length <= 3) return;
  const ftpPayload = new Uint8Array(251);
  const ftpBytes = payload.subarray(3);
  ftpPayload.set(ftpBytes.subarray(0, Math.min(ftpBytes.length, 251)));
  ftpClient.handleResponse(ftpPayload);
}

/**
 * Configuration replies from a focused vehicle that lives on a fleet link. The
 * fleet handler has already turned its STATUSTEXT and COMMAND_ACK into operator
 * messages; only the configuration state machines are fed here.
 */
function routeFocusedFleetPacket(mainWindow: BrowserWindow, packet: MAVLinkPacket): void {
  const { msgid, payload } = packet;
  switch (msgid) {
    case MSG_PARAM_VALUE:
      handleParamValuePacket(mainWindow, packet);
      break;
    case MSG_FILE_TRANSFER_PROTOCOL:
      handleFtpPacket(payload);
      break;
    case MSG_MAG_CAL_PROGRESS:
      handleMagCalProgressPacket(mainWindow, payload);
      break;
    case MSG_MAG_CAL_REPORT:
      handleMagCalReportPacket(payload);
      break;
    case 76:
      handleVehicleCommandLong(mainWindow, payload);
      break;
    case MSG_COMMAND_ACK:
      if (payload.length >= 3) forwardCalibrationAck(mainWindow, readUint16(payload, 0), payload[2] ?? 0);
      break;
    case MSG_LOG_ENTRY:
    case MSG_LOG_DATA:
    case MSG_STORAGE_INFORMATION:
      logDownloadManager?.handleMessage(msgid, payload);
      break;
    case MSG_STATUSTEXT:
      if (isMavlinkCalibrationActive() && payload.length >= 51) {
        handleCalibrationStatusText(new TextDecoder().decode(payload.slice(1, 51)).replace(/\0.*$/, ''), payload[0]!);
      }
      break;
  }
}

function handleMagCalProgressPacket(mainWindow: BrowserWindow, payload: Uint8Array): void {
  // MAG_CAL_PROGRESS (191) wire order (floats first, then u8s):
  //   direction_x(0) direction_y(4) direction_z(8) f32,
  //   compass_id(12) cal_mask(13) cal_status(14) attempt(15) completion_pct(16) u8,
  //   completion_mask[10](17).
  // completion_pct (and low compass ids) are often 0 early on, so MAVLink v2
  // truncates them; the OOB-safe reads below return 0, which is the real value.
  const compassId = payload[12] ?? 0;
  const calStatus = payload[14] ?? 0;
  const completionPct = payload[16] ?? 0;
  handleMagCalProgress(compassId, calStatus, completionPct);

  // Coverage for the calibration sphere. completion_mask is a bitfield over
  // ArduPilot's 80 geodesic sections, so it says WHICH directions the
  // solver still has no samples for, which a percentage cannot. Zero-pad
  // first: v2 truncation drops the trailing mask bytes early in a run, and
  // those sections genuinely are uncovered.
  if (mainWindow) {
    const full = new Uint8Array(27);
    full.set(payload.subarray(0, Math.min(payload.length, 27)));
    const view = new DataView(full.buffer);
    safeSend(mainWindow, IPC_CHANNELS.CALIBRATION_MAG_COVERAGE, {
      compassId,
      completionPct,
      mask: Array.from(full.subarray(17, 27)),
      direction: [
        view.getFloat32(0, true),
        view.getFloat32(4, true),
        view.getFloat32(8, true),
      ] as [number, number, number],
    });
  }
}

function handleMagCalReportPacket(payload: Uint8Array): void {
  // MAG_CAL_REPORT (192) wire order (10 floats first, then u8s):
  //   fitness(0) ofs_x(4) ofs_y(8) ofs_z(12) diag_x(16) diag_y(20) diag_z(24)
  //   offdiag_x(28) offdiag_y(32) offdiag_z(36) f32,
  //   compass_id(40) cal_mask(41) cal_status(42) autosaved(43) u8.
  // cal_status is non-zero for SUCCESS(4)/FAILED(5+), so it is never truncated
  // away; fitness sits at offset 0 and is always present.
  const fitness = readFloat(payload, 0);
  const compassId = payload[40] ?? 0;
  const calMask = payload[41] ?? 0;
  const calStatus = payload[42] ?? 0;
  handleMagCalReport(compassId, calMask, calStatus, fitness);
}

function handleVehicleCommandLong(mainWindow: BrowserWindow, payload: Uint8Array): void {
  // COMMAND_LONG (76) received FROM FC: ArduPilot sends ACCELCAL_VEHICLE_POS during 6-point calibration
  // Wire layout: param1-7(float32)@0-24, command(U16)@28, targetSystem(U8)@30, targetComponent(U8)@31, confirmation(U8)@32
  if (payload.length >= 30) {
    const incomingCommand = readUint16(payload, 28);
    const incomingParam1 = readFloat(payload, 0);
    sendLog(mainWindow, 'info', `[CAL DIAG] Incoming COMMAND_LONG cmd=${incomingCommand} param1=${incomingParam1} calActive=${isMavlinkCalibrationActive()}`);
    if (isMavlinkCalibrationActive()) {
      handleIncomingCommandLong(incomingCommand, incomingParam1);
    }
  } else {
    sendLog(mainWindow, 'warn', `[CAL DIAG] Incoming COMMAND_LONG too short: ${payload.length} bytes (need 30)`);
  }
}

/**
 * Forward calibration-related COMMAND_ACKs (241=PREFLIGHT_CALIBRATION,
 * 42429=ACCELCAL_VEHICLE_POS, 42006=FIXED_MAG_CAL_YAW). FIXED_MAG_CAL_YAW runs
 * outside the activeCalType state machine, so it is always forwarded for its
 * dedicated pending-ACK resolver.
 */
const MAV_RESULT_LABELS = ['ACCEPTED', 'TEMPORARILY_REJECTED', 'DENIED', 'UNSUPPORTED', 'FAILED', 'IN_PROGRESS'];

function forwardCalibrationAck(mainWindow: BrowserWindow, ackCommand: number, ackResult: number): void {
  const resultName = MAV_RESULT_LABELS[ackResult] ?? `UNKNOWN(${ackResult})`;
  if (ackCommand === 241 || ackCommand === 42429) {
    const calActive = isMavlinkCalibrationActive();
    sendLog(mainWindow, 'info', `[CAL DIAG] COMMAND_ACK cmd=${ackCommand} result=${resultName} calActive=${calActive}`);
    if (calActive) {
      handleCalibrationCommandAck(ackCommand, ackResult);
    }
  } else if (ackCommand === 42006) {
    sendLog(mainWindow, 'info', `[CAL DIAG] COMMAND_ACK cmd=${ackCommand} (FIXED_MAG_CAL_YAW) result=${resultName}`);
    handleCalibrationCommandAck(ackCommand, ackResult);
  }
}

/** A PARAM_VALUE from the focused vehicle, whichever link it arrived on. */
function handleParamValuePacket(mainWindow: BrowserWindow, packet: MAVLinkPacket): void {
  // Deserialize parameter value
  const param = deserializeParamValue(packet.payload);

  // INAV answers PARAM_REQUEST_LIST with one empty PARAM_VALUE (telemetry/mavlink.c), even when posing as ArduPilot
  if (param.paramCount === 0 && !param.paramId) {
    if (!connectionState.paramsUnsupported) {
      connectionState.paramsUnsupported = true;
      // iNav before 10 ignores every COMMAND_LONG and packs gyro rates in deg/s
      connectionState.gyroInDegrees = !connectionState.answersCommands;
      if (connectionState.firmware === 'ardupilot') connectionState.firmware = 'custom';
      paramDownloadActive = false;
      if (paramDownloadTimeout) {
        clearTimeout(paramDownloadTimeout);
        paramDownloadTimeout = null;
      }
      sendLog(mainWindow, 'info', t('main:ipc.inavNoParams'));
      safeSend(mainWindow, IPC_CHANNELS.PARAM_ERROR, t('main:ipc.inavNoParams'));
      sendConnectionState(mainWindow);
    }
    return;
  }
  connectionState.paramsReal = true;
  if (identifying && !paramDownloadActive && param.paramIndex === 0) return;

  // PX4 transmits integer params bytewise: the param_value bytes hold the
  // raw typed integer bits, not a float. Reinterpret from the raw wire
  // bytes (not the already-decoded float, which is lossy for int bits)
  // before the value is cached or forwarded. ArduPilot keeps the float
  // (by-value) decoding from deserializeParamValue unchanged.
  if (focusedVehicle()?.firmware === 'px4') {
    param.paramValue = decodePx4ParamValue(packet.payload, param.paramType);
  }

  // Track received parameters
  receivedParams.set(param.paramId, param);
  expectedParamCount = param.paramCount;
  if (paramDownloadActive && param.paramIndex < 65535) {
    receivedParamIndices.add(param.paramIndex);
  }

  // Resolve any pending one-shot read for this paramId (PARAM_READ_BATCH).
  // Wrapped in try/catch because parseTelemetry runs inside a for-await
  // loop with no top-level error boundary: a thrown error here would
  // skip every subsequent packet in the same chunk, including the
  // COMMAND_ACK that completes a level/gyro calibration.
  try {
    for (const waiter of [...(paramEchoWaiters.get(param.paramId) ?? [])]) waiter(param.paramValue);
    const pendingRead = pendingParamReads.get(param.paramId);
    if (pendingRead) {
      pendingParamReads.delete(param.paramId);
      pendingRead(param.paramValue, param.paramType);
    }
  } catch (err) {
    console.error('[ipc-handlers] pending param read callback threw', err);
  }

  // Reset the stall timer on each received param during a bulk download.
  // In gap-fill mode a round that fills completely starts the next one at
  // link speed instead of idling out the round budget.
  if (paramDownloadActive) {
    paramRoundPending.delete(param.paramIndex);
    if (paramGapFillMode && !paramRecoveryInFlight && paramRoundPending.size === 0
        && receivedParams.size < param.paramCount) {
      if (paramDownloadTimeout) clearTimeout(paramDownloadTimeout);
      paramDownloadTimeout = null;
      setImmediate(() => void recoverParamDownload(mainWindow));
    } else {
      armParamInactivityTimer(mainWindow);
    }
  }

  // Send parameter to renderer
  const paramPayload: ParamValuePayload = {
    paramId: param.paramId,
    paramValue: param.paramValue,
    paramType: param.paramType,
    paramCount: param.paramCount,
    paramIndex: param.paramIndex,
  };
  safeSend(mainWindow, IPC_CHANNELS.PARAM_VALUE, paramPayload);

  // Send progress update
  const progress: ParameterProgress = {
    total: param.paramCount,
    received: receivedParams.size,
    percentage: Math.round((receivedParams.size / param.paramCount) * 100),
  };
  safeSend(mainWindow, IPC_CHANNELS.PARAM_PROGRESS, progress);

  // Check if bulk download is complete (only during active download, not after individual PARAM_SET responses)
  if (paramDownloadActive && receivedParams.size >= param.paramCount) {
    paramDownloadActive = false;
    paramGapFillMode = false;
    paramRoundPending.clear();
    if (paramDownloadTimeout) {
      clearTimeout(paramDownloadTimeout);
      paramDownloadTimeout = null;
    }
    safeSend(mainWindow, IPC_CHANNELS.PARAM_COMPLETE);
    const elapsed = paramDownloadStartTime > 0 ? ((Date.now() - paramDownloadStartTime) / 1000).toFixed(1) : '?';
    sendLog(mainWindow, 'info', `Downloaded ${receivedParams.size} parameters via PARAM_REQUEST_LIST in ${elapsed}s`);
  }
}

function noteAnswersCommands(mainWindow: BrowserWindow): void {
  if (connectionState.answersCommands) return;
  connectionState.answersCommands = true;
  if (!connectionState.gyroInDegrees) return;
  connectionState.gyroInDegrees = false;
  sendConnectionState(mainWindow);
}

function parseTelemetry(mainWindow: BrowserWindow, packet: MAVLinkPacket): void {
  const { msgid, payload } = packet;

  // Scope all telemetry from this packet to its source vehicle. Every
  // queueMavlinkTelemetry call below runs synchronously within this function,
  // so this module var is a safe per-packet channel.
  parseVehicleKey = primaryTransportId
    ? makeVehicleKey(primaryTransportId, packet.sysid, packet.compid)
    : PRIMARY_BATCH_KEY;

  // A vehicle running the ArduDeck Vehicle SDK describing itself. Handled before the
  // switch because these ids are outside the common set and carry no telemetry.
  if (msgid === ARDUDECK_CAL_PROGRESS_ID || msgid === ARDUDECK_CAL_RESULT_ID) {
    try {
      const full = new Uint8Array(msgid === ARDUDECK_CAL_PROGRESS_ID ? 79 : 85);
      full.set(payload.subarray(0, full.length));
      safeSend(
        mainWindow,
        msgid === ARDUDECK_CAL_PROGRESS_ID
          ? IPC_CHANNELS.VEHICLE_CAL_PROGRESS
          : IPC_CHANNELS.VEHICLE_CAL_RESULT,
        {
          vehicleKey: parseVehicleKey,
          ...(msgid === ARDUDECK_CAL_PROGRESS_ID
            ? deserializeArdudeckCalProgress(full)
            : deserializeArdudeckCalResult(full)),
        },
      );
    } catch { /* a malformed frame is one lost update, not a reason to stop */ }
    return;
  }

  if (isProfileMessage(msgid)) {
    const profile = vehicleProfiles.ingest(parseVehicleKey, msgid, payload);
    if (profile) {
      safeSend(mainWindow, IPC_CHANNELS.COMMS_VEHICLE_PROFILE, {
        vehicleKey: parseVehicleKey,
        profile,
      });
    }
    return;
  }

  // Log mission-related messages for debugging
  const missionMsgIds = [39, 40, 41, 42, 43, 44, 45, 46, 47, 51, 73];
  if (missionMsgIds.includes(msgid)) {
    const hexPayload = Array.from(payload).map(b => b.toString(16).padStart(2, '0')).join(' ');
    sendLog(mainWindow, 'debug', `Received MSG #${msgid} (len=${payload.length}): ${hexPayload}`);
  }

  switch (msgid) {
    case SERIAL_CONTROL_ID: {
      if (gpsPassthrough?.isOpen) {
        const full = new Uint8Array(79);
        full.set(payload.subarray(0, 79));
        gpsPassthrough.handleSerialControl(deserializeSerialControl(full));
      }
      break;
    }
    // Camera / gimbal discovery. These ride peripheral component ids (camera,
    // gimbal) so they're scoped to the ACTIVE vehicle key (which keys off the
    // autopilot component) rather than the sender's compid.
    case VIDEO_STREAM_INFORMATION_ID: {
      try {
        const v = deserializeVideoStreamInformation(payload);
        const vehicleKey = connectionRegistry.getActiveVehicleKey() ?? parseVehicleKey;
        safeSend(mainWindow, IPC_CHANNELS.CAMERA_VIDEO_STREAM_INFO, {
          vehicleKey,
          streamId: v.streamId,
          name: v.name,
          uri: v.uri,
          type: v.type,
          framerate: v.framerate,
          resolutionH: v.resolutionH,
          resolutionV: v.resolutionV,
          hfovDeg: v.hfov,
        });
      } catch { /* malformed — ignore */ }
      break;
    }
    case GIMBAL_DEVICE_ATTITUDE_STATUS_ID: {
      try {
        const g = deserializeGimbalDeviceAttitudeStatus(payload);
        // q is [w,x,y,z]; convert to roll/pitch/yaw degrees for display + geolocation.
        const [w, x, y, z] = [g.q[0] ?? 1, g.q[1] ?? 0, g.q[2] ?? 0, g.q[3] ?? 0];
        const RAD = 180 / Math.PI;
        const rollDeg = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * RAD;
        const sp = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
        const pitchDeg = Math.asin(sp) * RAD;
        const yawDeg = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * RAD;
        const vehicleKey = connectionRegistry.getActiveVehicleKey() ?? parseVehicleKey;
        // GIMBAL_DEVICE_FLAGS: YAW_IN_EARTH_FRAME (2048) / YAW_IN_VEHICLE_FRAME (4096); with neither,
        // YAW_LOCK (16) means the yaw is held in the earth frame.
        const flags = g.flags ?? 0;
        const yawEarthFrame = (flags & 2048) !== 0 || ((flags & 4096) === 0 && (flags & 16) !== 0);
        safeSend(mainWindow, IPC_CHANNELS.CAMERA_GIMBAL_ATTITUDE, { vehicleKey, rollDeg, pitchDeg, yawDeg, yawEarthFrame });
      } catch { /* malformed — ignore */ }
      break;
    }
    case GIMBAL_MANAGER_INFORMATION_ID: {
      try {
        const g = deserializeGimbalManagerInformation(payload);
        const RAD = 180 / Math.PI;
        const vehicleKey = connectionRegistry.getActiveVehicleKey() ?? parseVehicleKey;
        safeSend(mainWindow, IPC_CHANNELS.CAMERA_GIMBAL_INFO, {
          vehicleKey,
          capFlags: g.capFlags,
          rollMinDeg: g.rollMin * RAD,
          rollMaxDeg: g.rollMax * RAD,
          pitchMinDeg: g.pitchMin * RAD,
          pitchMaxDeg: g.pitchMax * RAD,
          yawMinDeg: g.yawMin * RAD,
          yawMaxDeg: g.yawMax * RAD,
        });
      } catch { /* malformed — ignore */ }
      break;
    }
    case MSG_HEARTBEAT: {
      // MAVLink wire order: custom_mode(4), type(1), autopilot(1), base_mode(1), system_status(1), mavlink_version(1)
      const customMode = readUint32(payload, 0);
      const vehicleType = payload[4]!;
      const autopilotType = payload[5]!;
      const baseMode = payload[6]!;

      // Companion computer heartbeat detection (MAV_COMP_ID_ONBOARD_COMPUTER = 191)
      if (packet.compid === 191) {
        mainWindow.webContents.send(IPC_CHANNELS.COMPANION_HEARTBEAT, {
          online: true,
          lastSeen: Date.now(),
          systemType: `type-${vehicleType}`,
        });
      }

      // Only process heartbeats from the connected autopilot, not companion computers/cameras/radios/etc.
      if (!isFromVehicle(vehicleType, autopilotType, packet)) break;
      if (connectionState.componentId != null && packet.compid !== connectionState.componentId) break;

      currentVehicleType = vehicleType;
      if (connectionState.isConnected && vehicleStillUnknown() && !identifying && Date.now() - identifiedAt > 10_000) {
        void identifyVehicle();
      }
      const systemStatus = payload[7]!; // MAV_STATE
      const armedFlag = (baseMode & 0x80) !== 0; // MAV_MODE_FLAG_SAFETY_ARMED
      // Reject the armed flag only during the truly transient boot states
      // (UNINIT=0, BOOT=1, CALIBRATING=2). This preserves the #43 fix
      // (Pixhawk 6C false-positive during boot) while accepting STANDBY (3)
      // and above — ArduPilot legitimately reports armed=1 in STANDBY for a
      // brief window after the user arms before transitioning to ACTIVE.
      // Issue #84: the previous `>= 4` check was too strict and caused the
      // toolbar to miss legitimate armed states.
      const armed = armedFlag && systemStatus >= 3;

      // Log armed-state transitions so any future bug reports come with the
      // exact heartbeat values that were observed. Diagnostic only — does not
      // affect behavior.
      if (packet.sysid === (connectionState.systemId ?? packet.sysid) && armed !== lastReportedArmed) {
        sendLog(
          mainWindow,
          'info',
          `Armed state: ${lastReportedArmed === null ? 'init' : lastReportedArmed} → ${armed}`,
          `base_mode=0x${baseMode.toString(16)} system_status=${systemStatus} armed_flag=${armedFlag} sysid=${packet.sysid} compid=${packet.compid}`
        );
        lastReportedArmed = armed;
        if (armed && gpsPassthrough?.isOpen) void gpsPassthrough.stop();
      }

      // Get mode name based on autopilot + vehicle type
      let modeName = `Mode ${customMode}`;
      if (autopilotType === 12) {
        // PX4 encodes the mode in a main/sub bitfield, not by vehicle type.
        modeName = getPx4ModeName(customMode);
      } else
      // Fixed wing and VTOL types use plane modes
      if (vehicleType === 1 || (vehicleType >= 19 && vehicleType <= 25)) {
        modeName = PLANE_MODES[customMode] || modeName;
      } else if ((vehicleType >= 2 && vehicleType <= 4) || (vehicleType >= 13 && vehicleType <= 15) || vehicleType === 29 || vehicleType === 35) {
        // Rotorcraft types: quad, coax, heli, hex, octo, tri, dodeca, deca
        modeName = COPTER_MODES[customMode] || modeName;
      } else if (vehicleType === 10 || vehicleType === 11) {
        // Ground rover and surface boat (boat uses rover modes in ArduPilot)
        modeName = ROVER_MODES[customMode] || modeName;
      } else if (vehicleType === 12) {
        // Submarine
        modeName = SUB_MODES[customMode] || modeName;
      }
      // iNav has no name for some failsafe phases and sends one past the last ArduPilot mode
      const inavUnnamed = connectionState.paramsUnsupported
        && (vehicleType === 1 ? customMode === 23 : customMode === 22);
      if (inavUnnamed) modeName = payload[7] === 5 ? 'Failsafe' : `Mode ${customMode}`;

      const flight: FlightState = {
        mode: modeName,
        modeNum: customMode,
        armed,
        isFlying: armed && (baseMode & 0x04) !== 0, // MAV_MODE_FLAG_CUSTOM_MODE_ENABLED as proxy
      };
      lastFlightModeName = modeName;
      trainerLink.flightMode(modeName);
      queueMavlinkTelemetry(mainWindow, { flight });
      break;
    }

    case MSG_SYS_STATUS: {
      // Payload offset for battery: voltage_battery at offset 14 (uint16 mV), current_battery at 16 (int16 cA), battery_remaining at 30 (int8 %)
      const voltage = readUint16(payload, 14) / 1000; // mV to V
      const currentRaw = readInt16(payload, 16);      // cA, -1 = not measured
      const current = currentRaw === -1 ? 0 : currentRaw / 100;
      const remaining = payload[30] === 255 ? -1 : payload[30]!; // -1 if unknown

      const battery: BatteryData = { voltage, current, currentSensed: currentRaw !== -1, remaining };
      const sensorHealth = readSensorHealth(payload);
      queueMavlinkTelemetry(mainWindow, { battery, sensorHealth });
      break;
    }

    case MSG_BATTERY_STATUS: {
      // Per-monitor battery data (#126). One message per configured monitor;
      // SYS_STATUS above stays the source for the legacy primary slot.
      // v2 zero-truncation: extensions (time_remaining..fault_bitmask) are
      // routinely stripped, always pad before reading.
      const p = padTo(payload, 54);

      // Pack voltage = sum of populated cell slots (mV, 65535 = slot unused).
      // Monitors without per-cell sensing report the whole pack in slot 0;
      // 11-14S packs continue into voltages_ext.
      let mv = 0;
      let cells = 0;
      for (let i = 0; i < 10; i++) {
        const v = readUint16(p, 10 + i * 2);
        if (v !== 65535 && v > 0) { mv += v; cells++; }
      }
      for (let i = 0; i < 4; i++) {
        const v = readUint16(p, 41 + i * 2);
        if (v !== 0 && v !== 65535) { mv += v; cells++; }
      }

      const currentCa = readInt16(p, 30);
      const mah = readInt32(p, 0);
      const tempCdeg = readInt16(p, 8);
      const remainingPct = (p[35]! << 24) >> 24; // int8, -1 = unknown
      const timeRemaining = readInt32(p, 36);

      const instance = {
        id: p[32]!,
        voltage: mv / 1000,
        current: currentCa === -1 ? 0 : currentCa / 100,
        currentSensed: currentCa !== -1,
        remaining: remainingPct < 0 ? -1 : remainingPct,
        ...(mah >= 0 ? { mahDrawn: mah } : {}),
        ...(cells > 1 ? { cellCount: cells, cellVoltage: mv / cells / 1000 } : {}),
        ...(tempCdeg !== 32767 ? { temperature: tempCdeg / 100 } : {}),
        ...(timeRemaining > 0 ? { timeRemaining } : {}),
      };

      // Merge into the pending batch by id, a flat field would let one
      // monitor's frame overwrite another's inside the 100ms batch window.
      const pending = (mavlinkTelemetryBatches[parseVehicleKey]?.batteryInstances ?? {}) as Record<number, unknown>;
      queueMavlinkTelemetry(mainWindow, { batteryInstances: { ...pending, [instance.id]: instance } });
      break;
    }

    case MSG_GPS_RAW_INT: {
      // MAVLink wire order (base fields, size-descending): time_usec(8) @0,
      // lat(4) @8, lon(4) @12, alt(4) @16, eph(2) @20, epv(2) @22, vel(2) @24,
      // cog(2) @26, fix_type(1) @28, satellites_visible(1) @29.
      const lat = readInt32(payload, 8) / 1e7;
      const lon = readInt32(payload, 12) / 1e7;
      const alt = readInt32(payload, 16) / 1000; // mm to m
      const hdop = readUint16(payload, 20) / 100; // eph = hdop * 100
      const vdop = readUint16(payload, 22) / 100; // epv = vdop * 100
      const fixType = payload[28]!;
      const satellites = payload[29]!;

      const gps: GpsData = { fixType, satellites, hdop, vdop, lat, lon, alt };
      // Cache for the NTRIP client's GGA uploads (issue #60)
      lastGpsRawForNtrip = { gps, atMs: Date.now() };
      queueMavlinkTelemetry(mainWindow, { gps });
      break;
    }

    case MSG_GPS2_RAW: {
      // Second GPS receiver. MAVLink wire order (base fields, size-descending):
      // time_usec(8) @0, lat(4) @8, lon(4) @12, alt(4) @16, dgps_age(4) @20,
      // eph(2) @24, epv(2) @26, vel(2) @28, cog(2) @30, fix_type(1) @32,
      // satellites_visible(1) @33, dgps_numch(1) @34. (The extra 4-byte
      // dgps_age shifts the 2-byte and 1-byte fields vs GPS_RAW_INT.)
      const lat = readInt32(payload, 8) / 1e7;
      const lon = readInt32(payload, 12) / 1e7;
      const alt = readInt32(payload, 16) / 1000; // mm to m
      const hdop = readUint16(payload, 24) / 100; // eph = hdop * 100
      const vdop = readUint16(payload, 26) / 100; // epv = vdop * 100
      const fixType = payload[32] ?? 0;
      const satellites = payload[33] ?? 0;

      const gps2: GpsData = { fixType, satellites, hdop, vdop, lat, lon, alt };
      queueMavlinkTelemetry(mainWindow, { gps2 });
      break;
    }

    case MSG_ATTITUDE: {
      // Payload: time_boot_ms(4), roll(4), pitch(4), yaw(4), rollspeed(4), pitchspeed(4), yawspeed(4)
      const roll = readFloat(payload, 4) * (180 / Math.PI);     // rad to deg
      const pitch = readFloat(payload, 8) * (180 / Math.PI);
      const yaw = readFloat(payload, 12) * (180 / Math.PI);
      const rateScale = connectionState.gyroInDegrees ? 1 : 180 / Math.PI;
      const rollSpeed = readFloat(payload, 16) * rateScale;
      const pitchSpeed = readFloat(payload, 20) * rateScale;
      const yawSpeed = readFloat(payload, 24) * rateScale;

      const attitude: AttitudeData = { roll, pitch, yaw, rollSpeed, pitchSpeed, yawSpeed, bootMs: readUint32(payload, 0) };
      lastAttitudeAtMs = Date.now();
      queueMavlinkTelemetry(mainWindow, { attitude });
      break;
    }

    case MSG_GLOBAL_POSITION_INT: {
      // Payload: time_boot_ms(4), lat(4), lon(4), alt(4), relative_alt(4), vx(2), vy(2), vz(2), hdg(2)
      const lat = readInt32(payload, 4) / 1e7;
      const lon = readInt32(payload, 8) / 1e7;
      const alt = readInt32(payload, 12) / 1000;        // mm to m
      const relativeAlt = readInt32(payload, 16) / 1000;
      const vx = readInt16(payload, 20) / 100;          // cm/s to m/s
      const vy = readInt16(payload, 22) / 100;
      const rawVz = readInt16(payload, 24) / 100;
      const vz = connectionState.paramsUnsupported ? fixVz(parseVehicleKey, rawVz) : rawVz;

      const position: PositionData = { lat, lon, alt, relativeAlt, vx, vy, vz, bootMs: readUint32(payload, 0) };
      queueMavlinkTelemetry(mainWindow, { position });
      break;
    }

    case MSG_VFR_HUD: {
      // MAVLink wire order: airspeed(4), groundspeed(4), alt(4), climb(4), heading(2), throttle(2)
      const airspeed = readFloat(payload, 0);
      const groundspeed = readFloat(payload, 4);
      const alt = readFloat(payload, 8);
      const climb = readFloat(payload, 12);
      const heading = readInt16(payload, 16);
      const throttle = fixThrottle(readUint16(payload, 18));
      noteClimb(parseVehicleKey, climb);

      const vfrHud: VfrHudData = { airspeed, groundspeed, heading, throttle, alt, climb };
      queueMavlinkTelemetry(mainWindow, { vfrHud });
      break;
    }

    case MSG_EXTENDED_SYS_STATE: {
      // EXTENDED_SYS_STATE (245): vtol_state(1), landed_state(1). The only
      // place a VTOL reports whether it is hovering, flying on the wing, or
      // mid-transition, which is the phase with the least margin and the one
      // the mode name never shows.
      if (payload.length >= 2) {
        queueMavlinkTelemetry(mainWindow, { vtolState: payload[0] as number });
      }
      break;
    }

    case MSG_WIND: {
      // WIND (168) wire order: direction(4), speed(4), speed_z(4) - all float32
      const direction = readFloat(payload, 0);
      const speed = readFloat(payload, 4);
      const speedZ = readFloat(payload, 8);
      queueMavlinkTelemetry(mainWindow, { wind: { direction, speed, speedZ } });
      break;
    }

    case MSG_WIND_COV: {
      // WIND_COV (231) — PX4's wind estimate (PX4 never sends ArduPilot's
      // WIND/168, so without this every wind display is silently empty on
      // PX4). Wire order: time_usec(8), wind_x(4, north m/s), wind_y(4, east),
      // wind_z(4, down), var_horiz(4), var_vert(4), wind_alt(4),
      // horiz_accuracy(4), vert_accuracy(4).
      const windN = readFloat(payload, 8);
      const windE = readFloat(payload, 12);
      const windD = readFloat(payload, 16);
      // wind_x/y is the wind VELOCITY vector (direction it blows toward);
      // WindData.direction is meteorological (where it comes FROM): +180.
      const dirFrom = (Math.atan2(windE, windN) * 180 / Math.PI + 180 + 360) % 360;
      queueMavlinkTelemetry(mainWindow, {
        wind: { direction: dirFrom, speed: Math.hypot(windN, windE), speedZ: -windD },
      });
      break;
    }

    case MSG_DISTANCE_SENSOR: {
      // DISTANCE_SENSOR (132) wire order: time_boot_ms(4), min_distance(2), max_distance(2),
      //   current_distance(2) cm, type(1), id(1), orientation(1), covariance(1), then extensions
      //   horizontal_fov(4) vertical_fov(4) quaternion(16) signal_quality(1 @38, 0 = not reported).
      const orientation = payload[12] ?? 0;
      const quality = payload[38] ?? 0;
      const reading = {
        distance: readUint16(payload, 8) / 100,
        min: readUint16(payload, 4) / 100,
        max: readUint16(payload, 6) / 100,
        orientation,
        quality: quality === 0 ? null : quality,
      };
      // several sensors arrive within one batch: merge by orientation instead of overwriting
      const pending = (mavlinkTelemetryBatches[parseVehicleKey]?.distanceSensors ?? {}) as Record<number, typeof reading>;
      queueMavlinkTelemetry(mainWindow, { distanceSensors: { ...pending, [orientation]: reading } });
      break;
    }

    case MSG_EKF_STATUS_REPORT: {
      // EKF_STATUS_REPORT (193) wire order: velocity_variance(4), pos_horiz_variance(4),
      //   pos_vert_variance(4), compass_variance(4), terrain_alt_variance(4), flags(2)
      queueMavlinkTelemetry(mainWindow, {
        ekf: {
          velocity: readFloat(payload, 0),
          posHoriz: readFloat(payload, 4),
          posVert: readFloat(payload, 8),
          compass: readFloat(payload, 12),
          terrain: readFloat(payload, 16),
          flags: readUint16(payload, 20),
        },
      });
      break;
    }

    case MSG_HOME_POSITION: {
      // HOME_POSITION (242): latitude(4, i32 degE7), longitude(4, i32 degE7), altitude(4, i32 mm MSL)
      const lat = readInt32(payload, 0) / 1e7;
      const lon = readInt32(payload, 4) / 1e7;
      if (lat === 0 && lon === 0) break;
      homePositionSeen.add(parseVehicleKey);
      queueMavlinkTelemetry(mainWindow, { fcHome: { lat, lon, altMsl: readInt32(payload, 8) / 1000 } });
      break;
    }

    case MSG_GPS_GLOBAL_ORIGIN: {
      // iNav puts its home here and never sends HOME_POSITION. ArduPilot's origin is not home.
      if (!connectionState.paramsUnsupported || homePositionSeen.has(parseVehicleKey)) break;
      const full = padTo(payload, 12);
      const lat = readInt32(full, 0) / 1e7;
      const lon = readInt32(full, 4) / 1e7;
      if (lat === 0 && lon === 0) break;
      queueMavlinkTelemetry(mainWindow, { fcHome: { lat, lon, altMsl: readInt32(full, 8) / 1000 } });
      break;
    }

    case MSG_NAV_CONTROLLER_OUTPUT: {
      // NAV_CONTROLLER_OUTPUT (62) wire order: nav_roll(4), nav_pitch(4),
      //   alt_error(4), aspd_error(4), xtrack_error(4), nav_bearing(2, i16),
      //   target_bearing(2, i16), wp_dist(2, u16)
      // v2 zero-truncation: an idle vehicle (zero bearings/wp_dist) sends a
      // short payload; missing bytes read back as their true value, 0.
      const navController: NavControllerData = {
        altError: readFloat(payload, 8),
        aspdError: readFloat(payload, 12),
        xtrackError: readFloat(payload, 16),
        navBearing: readInt16(payload, 20),
        targetBearing: readInt16(payload, 22),
        wpDist: readUint16(payload, 24),
      };
      queueMavlinkTelemetry(mainWindow, { navController });
      break;
    }

    case MSG_POSITION_TARGET_GLOBAL_INT: {
      // POSITION_TARGET_GLOBAL_INT (87) wire order: time_boot_ms(4),
      //   lat_int(4, i32 degE7), lon_int(4, i32 degE7), alt(4, f32),
      //   vx/vy/vz/afx/afy/afz/yaw/yaw_rate (f32 each, @16..@47),
      //   type_mask(2, u16 @48), coordinate_frame(1, u8 @50).
      // The autopilot broadcasts its ACTIVE guided destination, so this mirrors
      // gotos commanded by ANY GCS on the link. v2 zero-truncation: trailing
      // zero bytes (frame=GLOBAL, low mask bits) are trimmed; the OOB-safe
      // reads below return 0, their true value.
      const guidedTarget: GuidedTargetData = {
        lat: readInt32(payload, 4) / 1e7,
        lon: readInt32(payload, 8) / 1e7,
        alt: readFloat(payload, 12),
        typeMask: readUint16(payload, 48),
        frame: payload[50] ?? 0,
        receivedAt: Date.now(),
      };
      queueMavlinkTelemetry(mainWindow, { guidedTarget });
      break;
    }

    case MSG_RPM: {
      // RPM (226): rpm1(4), rpm2(4) floats; ArduPilot sends -1 for a sensor without a reading.
      // MAVLink v2 truncates trailing zeros (a stopped rotor); missing bytes read back as 0.
      const r1 = readFloat(payload, 0);
      const r2 = readFloat(payload, 4);
      queueMavlinkTelemetry(mainWindow, {
        rpm: { rpm1: r1 >= 0 ? r1 : null, rpm2: r2 >= 0 ? r2 : null, timestamp: Date.now() },
      });
      break;
    }

    case MSG_VIBRATION: {
      // VIBRATION (241) wire order: time_usec(8), vibration_x(4), vibration_y(4),
      //   vibration_z(4), clipping_0(4), clipping_1(4), clipping_2(4)
      // The clipping_* counts are usually 0, so MAVLink v2 truncates them away and
      // the payload arrives ~20 bytes. Require only through vibration_z (offset 16);
      // truncated clipping bytes read back as 0 (their real value).
      if (payload.length >= 20) {
        const x = readFloat(payload, 8);
        const y = readFloat(payload, 12);
        const z = readFloat(payload, 16);
        const clip0 = readUint32(payload, 20);
        const clip1 = readUint32(payload, 24);
        const clip2 = readUint32(payload, 28);
        queueMavlinkTelemetry(mainWindow, {
          vibration: { x, y, z, clip0, clip1, clip2, timestamp: Date.now() },
        });
      }
      break;
    }

    case MSG_MAG_CAL_PROGRESS:
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) handleMagCalProgressPacket(mainWindow, payload);
      break;

    case MSG_MAG_CAL_REPORT:
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) handleMagCalReportPacket(payload);
      break;

    case MSG_SERVO_OUTPUT_RAW: {
      // MAVLink v2 truncates trailing zero bytes and ArduPilot always sends
      // port=0 for the MAIN outputs, so the payload routinely arrives far shorter
      // than its nominal length. decodeServoOutputRaw handles the truncation and
      // is unit-tested in servo-output-decode.test.ts.
      const decoded = decodeServoOutputRaw(payload);
      if (decoded) {
        queueMavlinkTelemetry(mainWindow, {
          servoOutput: { outputs: decoded.outputs, timestamp: Date.now() },
        });
      }
      break;
    }

    case MSG_ESC_TELEMETRY_1_TO_4:
    case MSG_ESC_TELEMETRY_5_TO_8:
    case MSG_ESC_TELEMETRY_9_TO_12: {
      // ESC_TELEMETRY_N_TO_M wire order (size-sorted):
      //   voltage[4] U16, current[4] U16, totalcurrent[4] U16, rpm[4] U16, count[4] U16, temperature[4] U8
      // Total: 44 bytes. Voltage in cV, current in cA, rpm in eRPM.
      // temperature[] (the trailing field) is often 0 (ESC reports no temp), so
      // MAVLink v2 truncates it and the payload arrives ~40 bytes. Require only
      // through rpm (offset 24-31); truncated temperature bytes read back as 0.
      if (payload.length >= 32) {
        const baseMotorIndex =
          msgid === MSG_ESC_TELEMETRY_1_TO_4 ? 0 :
          msgid === MSG_ESC_TELEMETRY_5_TO_8 ? 4 : 8;

        // Build a sparse motors array preserving any previously-received groups
        const existingEsc = (mavlinkTelemetryBatches[parseVehicleKey]?.escTelemetry as EscTelemetryData | undefined)?.motors ?? [];
        const motors: Array<EscMotorTelemetry | undefined> = existingEsc.slice();
        while (motors.length < baseMotorIndex + 4) motors.push(undefined);

        for (let i = 0; i < 4; i++) {
          const voltageCv = readUint16(payload, 0 + i * 2);
          const currentCa = readUint16(payload, 8 + i * 2);
          const rpm = readUint16(payload, 24 + i * 2);
          const tempC = payload[40 + i] ?? 0;
          motors[baseMotorIndex + i] = {
            rpm,
            tempC,
            voltageV: voltageCv / 100,
            currentA: currentCa / 100,
          };
        }
        queueMavlinkTelemetry(mainWindow, {
          escTelemetry: { motors, timestamp: Date.now() } as EscTelemetryData,
        });
      }
      break;
    }

    case MSG_RC_CHANNELS_RAW: {
      // RC_CHANNELS_RAW (msg 35): 8 channels per port — fallback for FCs that don't populate msg 65 fully.
      // v2 wire order: time_boot_ms(U32), chan1-8(U16×8), port(U8), rssi(U8)
      // port (offset 20) is 0 for the primary RC input. When port and rssi are
      // both 0, v2 truncates them away, so `payload[20]` is undefined - treat a
      // missing port byte as 0 (primary) rather than failing the === 0 check.
      const rawPort = payload[20] ?? 0;
      if (rawPort === 0) {
        // Only use port 0 (primary RC input)
        const rawChannels: number[] = [];
        for (let i = 0; i < 8; i++) {
          rawChannels.push(readUint16(payload, 4 + i * 2));
        }
        rcMsg35 = { channels: rawChannels, rssi: payload[21] ?? 0 };
        rcInputBySysid.set(packet.sysid, { channels: rawChannels, at: Date.now() });
        emitMergedRcChannels(mainWindow);
      }
      break;
    }

    case MSG_RC_CHANNELS: {
      // RC_CHANNELS (msg 65): up to 18 channels — primary source.
      // v2 wire order: time_boot_ms(U32), chan1-18(U16×18), chancount(U8), rssi(U8)
      // chancount (offset 40) and rssi (offset 41) are the trailing bytes; v2 can
      // truncate them to 0/absent. Default to 0 so the chancount===0 inference
      // path below still runs instead of reading undefined.
      let chancount = payload[40] ?? 0;
      const rssi = payload[41] ?? 0;
      const channels: number[] = [];
      for (let i = 0; i < 18; i++) {
        channels.push(readUint16(payload, 4 + i * 2));
      }
      // Some FCs (e.g. ELRS over MAVLink) report chancount=0 while still populating
      // valid channel data. Infer count from actual values: valid channels have
      // values in the typical RC range (800-2200), unused ones are 0 or UINT16_MAX.
      if (chancount === 0) {
        let inferred = 0;
        for (let i = 0; i < 18; i++) {
          const v = channels[i]!;
          if (v > 0 && v < 65535) inferred = i + 1;
        }
        chancount = inferred;
      }
      // Trim to actual channel count (unused channels report UINT16_MAX = 65535)
      rcMsg65 = { channels: channels.slice(0, chancount), chancount, rssi };
      rcInputBySysid.set(packet.sysid, { channels: rcMsg65.channels, at: Date.now() });
      emitMergedRcChannels(mainWindow);
      break;
    }

    case MSG_CAMERA_FEEDBACK: {
      // CAMERA_FEEDBACK (180), wire order: time_usec u64@0, lat i32@8, lng i32@12, alt_msl f@16,
      // alt_rel f@20, roll f@24, pitch f@28, yaw f@32, foc_len f@36, img_idx u16@40,
      // target_system u8@42, cam_idx u8@43, flags u8@44, completed_captures u16@45 (extension).
      const p = padTo(payload, 47);
      const feedback: CameraFeedbackIpc = {
        vehicleKey: parseVehicleKey,
        at: Date.now(),
        lat: readInt32(p, 8) / 1e7,
        lng: readInt32(p, 12) / 1e7,
        altMsl: readFloat(p, 16),
        altRel: readFloat(p, 20),
        roll: readFloat(p, 24),
        pitch: readFloat(p, 28),
        yaw: readFloat(p, 32),
        imgIdx: readUint16(p, 40),
        camIdx: p[43]!,
        flags: p[44]!,
        completedCaptures: readUint16(p, 45),
      };
      safeSend(mainWindow, IPC_CHANNELS.CAMERA_FEEDBACK, feedback);
      break;
    }

    case MSG_RADIO_STATUS: {
      // RADIO_STATUS (109) from the telemetry modem (SiK/RFD900/ELRS gateway).
      // v2 wire order (size-sorted): rxerrors(u16)@0, fixed(u16)@2, rssi@4,
      // remrssi@5, txbuf@6, noise@7, remnoise@8. Zero-pad: an idle link with
      // zero errors truncates the tail away.
      const p = padTo(payload, 9);
      // The modem speaks for itself, not for the autopilot: ELRS sends this
      // from its own sysid on compid 68, so keying it by sender files the link
      // quality under a vehicle nobody is watching and the UI reads "--" while
      // the handset shows 100%.
      queueMavlinkTelemetry(mainWindow, {
        radioStatus: {
          rxErrors: readUint16(p, 0),
          fixed: readUint16(p, 2),
          rssi: p[4]!,
          remRssi: p[5]!,
          txbuf: p[6]!,
          noise: p[7]!,
          remNoise: p[8]!,
        },
      }, telemetryKeyFor(msgid, packet.compid, parseVehicleKey, connectionRegistry.getActiveVehicleKey()));
      break;
    }

    case MSG_NAMED_VALUE_FLOAT: {
      // NAMED_VALUE_FLOAT (251):
      //   timeBootMs(U32)@0, value(F32)@4, name(char[10])@8
      // ArduDeck's installed Lua scripts publish a heartbeat here ('AD_HB');
      // the script-installer's heartbeat-tracker watches for it.
      try {
        const value = readFloat(payload, 4);
        const name = new TextDecoder().decode(payload.slice(8, 18)).replace(/\0.*$/, '');
        // AD_HB heartbeats arrive every second - too noisy to log at info.
        // Other NVF names (rare) stay at info so unexpected floats are visible.
        if (name !== 'AD_HB') {
          sendLog(mainWindow, 'info', `NAMED_VALUE_FLOAT received: name="${name}" value=${value}`);
        }
        ingestNamedValueFloat(name, value);
      } catch (err) {
        sendLog(mainWindow, 'warn', `NAMED_VALUE_FLOAT parse failed: ${err instanceof Error ? err.message : err}`);
      }
      break;
    }

    case MSG_COMPONENT_METADATA:
    case MSG_COMPONENT_INFORMATION: {
      // The general metadata URI sits at a DIFFERENT offset in each message,
      // because the deprecated one carries a second CRC ahead of the strings:
      //   COMPONENT_METADATA(397):    time_boot_ms@0, file_crc@4, uri@8   (108)
      //   COMPONENT_INFORMATION(395): time_boot_ms@0, general_crc@4,
      //                               peripherals_crc@8, general_uri@12  (212)
      // Reading 395 at offset 8 lands on the peripherals CRC and yields an
      // empty string (confirmed against PX4 SITL, which answers both).
      //
      // Zero-pad first: the URI is null-padded and MAVLink v2 strips the
      // trailing zeros, so SITL's 397 arrives as 51 bytes, not 108.
      if (!pendingComponentMetadata) break;
      const isDeprecated = packet.msgid === MSG_COMPONENT_INFORMATION;
      const total = isDeprecated ? 212 : 108;
      const uriOffset = isDeprecated ? 12 : 8;
      const full = new Uint8Array(total);
      full.set(payload.subarray(0, Math.min(payload.length, total)));
      const uri = new TextDecoder()
        .decode(full.subarray(uriOffset, uriOffset + 100))
        .replace(/\0.*$/, '')
        .trim();
      const resolve = pendingComponentMetadata;
      pendingComponentMetadata = null;
      resolve(uri || null);
      break;
    }

    case MSG_EVENT: {
      // EVENT layout: id(U32)@0, event_time_boot_ms(U32)@4, sequence(U16)@8,
      // destination_component(U8)@10, destination_system(U8)@11,
      // log_levels(U8)@12, arguments(U8[40])@13. Total 53.
      //
      // MAVLink v2 truncates trailing zero bytes, and an all-zero argument
      // block is the COMMON case here (most events carry no arguments), so
      // zero-pad to the full length before reading rather than length-guarding.
      const full = new Uint8Array(53);
      full.set(payload.subarray(0, Math.min(payload.length, 53)));

      const eventId = readUint32(full, 0);
      const sequence = readUint16(full, 8);
      const logLevels = full[12]!;

      const seqKey = `${packet.sysid}:${packet.compid}`;
      if (lastEventSequence.get(seqKey) === sequence) break;
      lastEventSequence.set(seqKey, sequence);

      const formatted = formatPx4Event(eventId, full.subarray(13), logLevels);
      const severity = formatted ? formatted.severity : px4EventSeverity(logLevels);
      // Protocol/Disabled levels are machine-facing, never shown.
      if (severity === null) break;

      let text: string;
      if (formatted) {
        // Arming-check failures are PX4's equivalent of ArduPilot's "PreArm:"
        // messages. Labelling them the same keeps one Messages panel readable
        // across both firmwares, and matches the announcer's prearm phrase.
        text = formatted.group === 'arming_check' ? `PreArm: ${formatted.text}` : formatted.text;
      } else {
        // Unknown id: a custom PX4 build, or metadata older than the firmware.
        // Stay quiet for informational events, but never swallow a warning or
        // worse - an unexplained id beats silence when something is wrong.
        if (severity > 4) break;
        text = `PX4 event ${eventId}`;
      }

      const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
      mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
      break;
    }

    case MSG_STATUSTEXT: {
      // STATUSTEXT base fields (both 1-byte types, declaration order preserved):
      //   severity(U8)@0, text(char[50])@1
      // Extension fields (after base): id(U16)@51, chunkSeq(U8)@53
      // v1 payloads are 51 bytes (no extensions), v2 payloads are 54 bytes
      const severity = payload[0]!;
      const text = new TextDecoder().decode(payload.slice(1, 51)).replace(/\0.*$/, '');

      // Forward STATUSTEXT from companion computer (MAV_COMP_ID_ONBOARD_COMPUTER = 191)
      if (packet.compid === 191) {
        mainWindow.webContents.send(IPC_CHANNELS.COMPANION_STATUSTEXT, {
          severity,
          text,
        });
      }
      const chunkId = payload.length >= 54 ? readUint16(payload, 51) : 0;
      const chunkSeq = payload.length >= 54 ? (payload[53] ?? 0) : 0;

      if (chunkId === 0) {
        // Single-chunk message — emit immediately
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        // Forward to MAVLink calibration module if calibration is active
        if (isMavlinkCalibrationActive()) handleCalibrationStatusText(text, severity);
      } else {
        // Multi-chunk message — accumulate and reassemble
        let entry = statustextChunkBuffer.get(chunkId);
        if (!entry) {
          entry = { severity, chunks: [], timer: null };
          statustextChunkBuffer.set(chunkId, entry);
        }
        entry.chunks[chunkSeq] = text;

        // Clear previous flush timer
        if (entry.timer) clearTimeout(entry.timer);

        // Check if this is the last chunk (text shorter than 50 chars or contains null)
        const isLastChunk = text.length < 50;
        if (isLastChunk) {
          // Reassemble and emit
          const fullText = entry.chunks.join('');
          const severityLabel = SEVERITY_LABELS[entry.severity] ?? 'INFO';
          mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity: entry.severity, severityLabel, text: fullText });
          if (isMavlinkCalibrationActive()) handleCalibrationStatusText(fullText, entry.severity);
          statustextChunkBuffer.delete(chunkId);
        } else {
          // Set timeout to flush incomplete messages after 2s
          entry.timer = setTimeout(() => {
            const buf = statustextChunkBuffer.get(chunkId);
            if (buf) {
              const fullText = buf.chunks.join('');
              const severityLabel = SEVERITY_LABELS[buf.severity] ?? 'INFO';
              mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity: buf.severity, severityLabel, text: fullText });
              if (isMavlinkCalibrationActive()) handleCalibrationStatusText(fullText, buf.severity);
              statustextChunkBuffer.delete(chunkId);
            }
          }, 2000);
        }
      }
      break;
    }

    case MSG_TERRAIN_REPORT: {
      // TERRAIN_REPORT wire order (size-sorted): lat(i32)@0, lon(i32)@4,
      // terrain_height(f32)@8, current_height(f32)@12, spacing(u16)@16,
      // pending(u16)@18, loaded(u16)@20. v2 zero-truncation: an FC with no
      // terrain data sends pending/loaded as 0 which get truncated away, so
      // zero-pad rather than length-guard (truncated bytes ARE the real value).
      const p = padTo(payload, 22);
      safeSend(mainWindow, IPC_CHANNELS.MAVLINK_TERRAIN_STATUS, {
        sysid: packet.sysid,
        spacing: readUint16(p, 16),
        pending: readUint16(p, 18),
        loaded: readUint16(p, 20),
      });
      break;
    }

    case MSG_COMMAND_ACK: {
      // iNav 9 acks COMMAND_INT too, so only an ack for a COMMAND_LONG-only request counts
      const acked = payload.length >= 2 ? readUint16(payload, 0) : 0;
      if (acked === 511 || acked === 512) noteAnswersCommands(mainWindow);
      // COMMAND_ACK wire layout (verified against pymavlink/common.xml):
      //   command       (uint16) @ 0
      //   result        (uint8)  @ 2
      //   progress      (uint8)  @ 3   (extension)
      //   result_param2 (int32)  @ 4   (extension, NOT reordered)
      //   target_system (uint8)  @ 8   (extension)
      //   target_component (uint8) @ 9 (extension)
      //
      // Non-extension fields are at fixed offsets in BOTH v1 and v2; v2
      // simply appends extension fields after them. The previous "v2 puts
      // result_param2 at offset 0" interpretation was incorrect — extension
      // fields are NEVER reordered, only non-extensions get size-sorted.
      // Result of the bug: COMMAND_ACK from any standard MAVLink sender
      // (SITL, real ArduPilot, Mission Planner, etc) was misparsed and the
      // actual command/result were silently dropped, breaking calibration
      // ACK detection for level/gyro and the wider command-tracking layer.
      const ackCommand = readUint16(payload, 0);
      const ackResult = payload[2] ?? 0;
      if (ackCommand === MAV_CMD_CAN_FORWARD) droneCan?.handleForwardAck(ackResult);
      for (const waiter of [...(commandAckWaiters.get(ackCommand) ?? [])]) waiter(ackResult, packet.sysid);
      // MAV_RESULT: 0=ACCEPTED, 1=TEMPORARILY_REJECTED, 2=DENIED, 3=UNSUPPORTED, 4=FAILED, 5=IN_PROGRESS
      const MAV_RESULT_NAMES = ['ACCEPTED', 'TEMPORARILY_REJECTED', 'DENIED', 'UNSUPPORTED', 'FAILED', 'IN_PROGRESS'];
      const resultName = MAV_RESULT_NAMES[ackResult] ?? `UNKNOWN(${ackResult})`;

      // Log arm/disarm command results prominently and forward to messages panel
      if (ackCommand === 400) {
        if (armAckWatchdog) { clearTimeout(armAckWatchdog); armAckWatchdog = null; }
        const severity = ackResult === 0 ? 6 : 4; // MAV_SEVERITY_INFO=6, WARNING=4
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        const text = ackResult === 0 ? 'ARM/DISARM accepted' : `ARM/DISARM ${resultName}`;
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        sendLog(mainWindow, ackResult === 0 ? 'info' : 'warn', text);
      }

      // Log takeoff command results
      if (ackCommand === 22) {
        const severity = ackResult === 0 ? 6 : 4;
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        const text = ackResult === 0 ? t('main:ipc.takeoffAccepted') : t('main:ipc.takeoffResult', { result: resultName });
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        sendLog(mainWindow, ackResult === 0 ? 'info' : 'warn', text);
      }

      // Log DO_REPOSITION (go-to) results. FAILED almost always means the
      // destination breached the geofence: ArduPilot's set_destination only
      // fails for fence or missing terrain data, and sends no statustext
      // (verified against SITL: FENCE_RADIUS breach = bare FAILED).
      if (ackCommand === 192) {
        const severity = ackResult === 0 ? 6 : 4;
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        const sentTerrainFrame = lastGotoFrameBySysid.get(packet.sysid) === 11;
        const text = ackResult === 0 ? 'GO_TO accepted'
          : ackResult === 4 && sentTerrainFrame
            ? 'GO_TO FAILED - sent terrain-relative but the vehicle has no terrain data. Switch "Above" to Home in the fly popup.'
          : ackResult === 4 ? 'GO_TO FAILED - FC refused: destination outside geofence, mode switch to GUIDED refused, or terrain data missing'
          : `GO_TO ${resultName}`;
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        sendLog(mainWindow, ackResult === 0 ? 'info' : 'warn', text);
      }

      // Log DO_ORBIT (orbit) results
      if (ackCommand === 34) {
        const severity = ackResult === 0 ? 6 : 4;
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        const text = ackResult === 0 ? 'ORBIT accepted' : `ORBIT ${resultName}`;
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        sendLog(mainWindow, ackResult === 0 ? 'info' : 'warn', text);
      }

      // Log DO_SET_MODE (176) results — the FC tells us WHY a mode change was
      // refused (e.g. AUTOTUNE requested on the ground -> TEMPORARILY_REJECTED/
      // FAILED). Without this the request just silently does nothing.
      if (ackCommand === 176 && ackResult !== 0) {
        const text = `Mode change rejected by FC: ${resultName}`;
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity: 4, severityLabel: 'WARNING', text });
        sendLog(mainWindow, 'warn', text, 'DO_SET_MODE was not accepted - the flight controller refused the requested mode (common for AUTOTUNE/AUTO/RTL when preconditions like being airborne or GPS lock are not met).');
      }

      // Log NAV_LAND results
      if (ackCommand === 21) {
        const severity = ackResult === 0 ? 6 : 4;
        const severityLabel = SEVERITY_LABELS[severity] ?? 'INFO';
        const text = ackResult === 0 ? 'LAND accepted' : `LAND ${resultName}`;
        mainWindow.webContents.send(IPC_CHANNELS.MAVLINK_STATUSTEXT, { severity, severityLabel, text });
        sendLog(mainWindow, ackResult === 0 ? 'info' : 'warn', text);
      }

      // A refused nav command must also kill the optimistic target overlay the
      // map drew at send time, otherwise the dotted line promises a flight the
      // FC already declined. IN_PROGRESS (5) is not a refusal.
      if ((ackCommand === 192 || ackCommand === 34 || ackCommand === 21)
        && ackResult !== 0 && ackResult !== 5) {
        safeSend(mainWindow, IPC_CHANNELS.MAVLINK_COMMAND_REJECTED, {
          command: ackCommand, result: ackResult, sysid: packet.sysid,
          frame: ackCommand === 192 ? lastGotoFrameBySysid.get(packet.sysid) : undefined,
        });
      }

      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) {
        forwardCalibrationAck(mainWindow, ackCommand, ackResult);
      }
      break;
    }

    case 76:
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) handleVehicleCommandLong(mainWindow, payload);
      break;

    case MSG_PARAM_VALUE:
      if (currentTransport) tapFleetParam(currentTransport, packet);
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) handleParamValuePacket(mainWindow, packet);
      break;

    // Mission messages - wrap in try-catch for payload size variations
    case MSG_MISSION_COUNT: {
      // Fence and rally reuse this message with mission_type at offset 4 (v2: count(2), sys(1), comp(1), mission_type(1)).
      const countType = payload.length >= 5 ? payload[4]! : 0;
      if (handleProbeCount(mainWindow, countType)) break;
      const countKind = auxKindOf(countType);
      if (countKind) {
        handleAuxCount(mainWindow, countKind, parseMissionCount(payload));
        break;
      }
      if (!missionDownloadState && handleClearCount(mainWindow, MAV_MISSION_TYPE.MISSION, parseMissionCount(payload))) break;

      if (handleMissionCountForUpload(mainWindow, payload)) break;
      // FC responded with mission count during download (shared with the
      // background-link handler so per-vehicle fleet downloads work too).
      handleMissionCountForDownload(mainWindow, payload);
      break;
    }

    case MSG_MISSION_ITEM:
    case MSG_MISSION_ITEM_INT: {
      // Fence and rally items carry mission_type at offset 37 once the v2 extension is present.
      const itemKind = auxKindOf(payload.length >= 38 ? payload[37]! : 0);
      if (itemKind) {
        handleAuxItem(mainWindow, itemKind, msgid, payload);
        break;
      }

      if (handleMissionItemForVerify(mainWindow, msgid, payload)) break;
      // FC sent mission item during download (shared with the background-link
      // handler so per-vehicle fleet downloads work too).
      handleMissionItemForDownload(mainWindow, msgid, payload);
      break;
    }

    case MSG_MISSION_REQUEST:
    case MSG_MISSION_REQUEST_INT: {
      // mission_type at offset 4 (v2: seq(2), sys(1), comp(1), mission_type(1)).
      const reqKind = auxKindOf(payload.length >= 5 ? payload[4]! : 0)
        ?? (missionUploadState ? null : auxUpload.fence ? 'fence' : auxUpload.rally ? 'rally' : null);
      if (reqKind) {
        handleAuxRequest(mainWindow, reqKind, packet);
      } else {
        handleMissionRequestForUpload(mainWindow, packet);
      }
      break;
    }

    case MSG_MISSION_ACK: {
      // FC acknowledged operation
      try {
        // MAVLink v1: 3 bytes (target_system, target_component, type)
        // MAVLink v2: 4 bytes (adds mission_type)
        // type is at byte offset 2
        const ackType = payload.length >= 3 ? payload[2]! : 0;

        // Fence and rally ACKs: mission_type at offset 3 (v2: sys, comp, type, mission_type).
        const ackKind = auxKindOf(payload.length >= 4 ? payload[3]! : 0);
        if (ackKind) {
          handleAuxAck(mainWindow, ackKind, ackType);
          break;
        }

        if (ackType === MAV_MISSION_RESULT.ACCEPTED) {
          if (missionUploadState) {
            settleMissionUpload(mainWindow, true);
          }
          settleClear(mainWindow, MAV_MISSION_TYPE.MISSION, true);
        } else {
          // Error
          const errorMsg = getMissionResultName(ackType);
          sendLog(mainWindow, 'error', `Mission ACK error: ${errorMsg}`);

          if (missionUploadState) {
            // Routes the error to the per-vehicle callback, or emits the legacy
            // MISSION_ERROR event for a single-vehicle upload.
            settleMissionUpload(mainWindow, false, `Mission error: ${errorMsg}`, ackType === MAV_MISSION_RESULT.NO_SPACE);
          } else {
            safeSend(mainWindow, IPC_CHANNELS.MISSION_ERROR, `Mission error: ${errorMsg}`);
          }
          if (missionDownloadState) {
            if (missionDownloadState.timeout) {
              clearTimeout(missionDownloadState.timeout);
            }
            missionDownloadState = null;
          }
          cancelClear(MAV_MISSION_TYPE.MISSION);
        }
      } catch (err) {
        sendLog(mainWindow, 'error', 'Failed to parse MISSION_ACK', String(err));
      }
      break;
    }

    case MSG_MISSION_CURRENT: {
      // FC reports current waypoint. v2 zero-truncation: seq 0 arrives as an
      // EMPTY payload, so zero-pad instead of length-guarding (a guard here
      // silently ate the "back at waypoint 0" report).
      const p = padTo(payload, 2);
      const seq = p[0]! | (p[1]! << 8); // Little-endian uint16
      safeSend(mainWindow, IPC_CHANNELS.MISSION_CURRENT, seq);
      break;
    }

    case MSG_MISSION_ITEM_REACHED: {
      // FC reached a waypoint. Sole field is uint16 seq; for every waypoint
      // below 256 the high byte is zero and v2 truncation trims it, so the
      // packet arrives 1 byte long - zero-pad, never length-guard.
      try {
        const p = padTo(payload, 2);
        const seq = p[0]! | (p[1]! << 8);
        safeSend(mainWindow, IPC_CHANNELS.MISSION_REACHED, seq);
        sendLog(mainWindow, 'info', `Reached waypoint ${seq}`);
      } catch (err) {
        sendLog(mainWindow, 'error', 'Failed to parse MISSION_ITEM_REACHED', String(err));
      }
      break;
    }

    case MSG_FENCE_STATUS: {
      // FENCE_STATUS (162) - breach_status(1), breach_count(2), breach_type(1), breach_time(4)
      // Wire order (MAVLink v2 size-sorted): breach_time(4), breach_count(2), breach_status(1), breach_type(1)
      // All-zero "no breach" reports truncate to nothing under v2 - zero-pad.
      try {
        const p = padTo(payload, 8);
        const status: FenceStatus = {
          breachTime: readUint32(p, 0),
          breachCount: readUint16(p, 4),
          breachStatus: p[6]!,
          breachType: p[7]!,
        };
        safeSend(mainWindow, IPC_CHANNELS.FENCE_STATUS, status);
      } catch (err) {
        sendLog(mainWindow, 'error', 'Failed to parse FENCE_STATUS', String(err));
      }
      break;
    }

    case MSG_AUTOPILOT_VERSION: {
      noteAnswersCommands(mainWindow);
      // AUTOPILOT_VERSION (148) - extract board UID and board type
      // Wire order (v2 size-sorted): capabilities(8), uid(8), flight_sw_version(4),
      //   middleware_sw_version(4), os_sw_version(4), board_version(4), vendor_id(2),
      //   product_id(2), flight_custom_version(8), middleware_custom_version(8),
      //   os_custom_version(8), uid2(18)
      try {
        if (payload.length >= 60) {
          const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
          const uid = view.getBigUint64(8, true);

          // Extract board_version (offset 28, uint32 LE) — contains ArduPilot board type ID
          if (payload.length >= 32 && !connectionState.boardId) {
            const boardVersion = view.getUint32(28, true);
            if (boardVersion > 0) {
              connectionState.boardVersion = boardVersion;
              const boardInfo = getBoardInfoFromVersion(boardVersion);
              if (boardInfo) {
                connectionState.boardId = boardInfo.name;
                rememberBoardForPort(boardInfo.displayName);
                sendConnectionState(mainWindow);
                sendLog(mainWindow, 'info', `Board type: ${boardInfo.name} (ID ${boardVersion})`);
              } else {
                // Naming the firmware beats a VID/PID guess that is confidently wrong.
                if (connectionState.firmware === 'px4') rememberBoardForPort('PX4 autopilot');
                sendLog(mainWindow, 'debug', `Unknown board type ID: ${boardVersion}`);
              }
            }
          }

          const identity = decodeAutopilotVersion(payload);
          const boardUid = identity.boardUid ?? `mavlink-${connectionState.systemId ?? 0}`;

          if (!connectionState.boardUid) {
            connectionState.boardUid = boardUid;
            sendConnectionState(mainWindow);
            sendLog(mainWindow, 'info', `Board UID: ${boardUid}`);
          }

          // Decode and log firmware version
          // ArduPilot packs flight_sw_version as: major(8) | minor(8) | patch(8) | type(8)
          const flightSwVersion = view.getUint32(16, true);
          if (flightSwVersion > 0) {
            const major = (flightSwVersion >> 24) & 0xFF;
            const minor = (flightSwVersion >> 16) & 0xFF;
            const patch = (flightSwVersion >> 8) & 0xFF;
            const vType = flightSwVersion & 0xFF;
            const typeLabel = vType === 255 ? 'official' : vType >= 192 ? `rc${vType - 191}` : vType >= 128 ? `beta${vType - 127}` : vType >= 64 ? `alpha` : 'dev';
            sendLog(mainWindow, 'info', `Firmware: ${connectionState.vehicleType ?? 'ArduPilot'} v${major}.${minor}.${patch} (${typeLabel})`);
            if (connectionState.firmwareVersion !== `${major}.${minor}.${patch}`) {
              connectionState.firmwareVersion = `${major}.${minor}.${patch}`;
              sendConnectionState(mainWindow);
            }
          }
        }
      } catch (err) {
        sendLog(mainWindow, 'debug', 'Failed to parse AUTOPILOT_VERSION', String(err));
      }
      break;
    }

    case CAN_FRAME_ID: {
      if (droneCan) {
        // MAVLink v2 trims trailing zero bytes; pad back to the fixed 16-byte layout.
        const full = new Uint8Array(16);
        full.set(payload.subarray(0, 16));
        const f = deserializeCanFrame(full);
        droneCan.handleFrame(f.bus, f.id, Uint8Array.from(f.data.slice(0, Math.min(f.len, 8))));
      }
      break;
    }

    case MSG_FILE_TRANSFER_PROTOCOL:
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) handleFtpPacket(packet.payload);
      break;

    case MSG_LOG_ENTRY:
    case MSG_LOG_DATA:
    case MSG_STORAGE_INFORMATION:
      if (currentTransport && isFromFocusedVehicle(currentTransport, packet.sysid)) logDownloadManager?.handleMessage(msgid, payload);
      break;
  }
}

/**
 * Inactivity window before the bulk param stream counts as stalled. Low-baud
 * serial links (SiK radios at 57600) get a much longer window: ArduPilot
 * throttles param streaming to a fraction of link bandwidth, so multi-second
 * gaps between PARAM_VALUEs are normal there, not a failure.
 */
function paramInactivityTimeoutMs(link: { type?: string; baudRate?: number } | null): number {
  if (link?.type === 'serial') {
    const baud = link.baudRate ?? 115200;
    if (baud <= 57600) return 30000;
    if (baud <= 115200) return 15000;
  }
  return 10000;
}

/**
 * Missing indices starting from `cursor`, wrapping once. Scanning from 0 every
 * round means an index the FC never returns pins the window to the same first
 * `limit` gaps forever; the cursor walks past it instead.
 */
function missingParamIndices(expected: number, seen: ReadonlySet<number>, limit: number, cursor: number): number[] {
  const missing: number[] = [];
  const start = expected > 0 ? cursor % expected : 0;
  for (let n = 0; n < expected && missing.length < limit; n++) {
    const i = (start + n) % expected;
    if (!seen.has(i)) missing.push(i);
  }
  return missing;
}

/**
 * Per-round budget for gap-fill reads. Unlike the initial stall window this
 * only has to cover one request/response round trip, so it stays short even on
 * slow radios; rounds that fill early are kicked off by the PARAM_VALUE handler.
 */
function paramGapRoundTimeoutMs(link: { type?: string; baudRate?: number } | null): number {
  if (link?.type === 'serial' && (link.baudRate ?? 115200) <= 57600) return 5000;
  return 2500;
}

function armParamInactivityTimer(mainWindow: BrowserWindow): void {
  if (paramDownloadTimeout) clearTimeout(paramDownloadTimeout);
  paramDownloadTimeout = setTimeout(() => {
    void recoverParamDownload(mainWindow);
  }, paramGapFillMode ? paramGapRoundMs : paramInactivityMs);
}

/**
 * The bulk param stream went quiet before completing. Instead of failing
 * outright (the old behavior, which fired a scary PARAM_ERROR while the
 * download was often still alive on slow links), try to recover:
 * - nothing received at all -> the PARAM_REQUEST_LIST itself was probably
 *   lost, re-send it (up to PARAM_LIST_MAX_RETRIES times)
 * - stalled mid-stream -> re-request the missing indices directly via
 *   PARAM_REQUEST_READ (lossy SiK links drop PARAM_VALUEs, and ArduPilot
 *   never re-sends them on its own)
 * Only gives up after PARAM_MAX_STALLED_ROUNDS consecutive rounds with zero
 * new params.
 */
async function recoverParamDownload(mainWindow: BrowserWindow): Promise<void> {
  paramDownloadTimeout = null;
  if (!paramDownloadActive) return;
  if (paramRecoveryInFlight) {
    // A round is still going out; let it finish and re-arm rather than overlapping.
    armParamInactivityTimer(mainWindow);
    return;
  }
  const focus = focusedVehicle();
  if (!focus) {
    paramDownloadActive = false;
    paramGapFillMode = false;
    return;
  }

  const targetSystem = focus.sysid;
  const targetComponent = 1;

  if (expectedParamCount === 0) {
    if (paramListRetries >= PARAM_LIST_MAX_RETRIES) {
      paramDownloadActive = false;
      safeSend(mainWindow, IPC_CHANNELS.PARAM_ERROR,
        `Timeout: no parameters received after ${PARAM_LIST_MAX_RETRIES + 1} requests`);
      return;
    }
    paramListRetries++;
    sendLog(mainWindow, 'warn',
      `No parameters received yet, re-sending PARAM_REQUEST_LIST (attempt ${paramListRetries + 1}/${PARAM_LIST_MAX_RETRIES + 1})`);
    try {
      const payload = serializeParamRequestList({ targetSystem, targetComponent });
      await sendToFocusedVehicle(focus, PARAM_REQUEST_LIST_ID, payload, PARAM_REQUEST_LIST_CRC_EXTRA);
    } catch {
      // Send failed; the re-armed timer below retries next round.
    }
    armParamInactivityTimer(mainWindow);
    return;
  }

  if (receivedParamIndices.size <= paramProgressAtLastStall) {
    paramStalledRounds++;
  } else {
    paramStalledRounds = 0;
  }
  paramProgressAtLastStall = receivedParamIndices.size;

  if (paramStalledRounds >= PARAM_MAX_STALLED_ROUNDS) {
    paramDownloadActive = false;
    paramGapFillMode = false;
    safeSend(mainWindow, IPC_CHANNELS.PARAM_ERROR,
      `Timeout: received ${receivedParams.size}/${expectedParamCount} parameters`);
    return;
  }

  const missing = missingParamIndices(expectedParamCount, receivedParamIndices, paramGapChunk, paramGapCursor);
  if (missing.length === 0) {
    // Every index arrived but the by-name map is smaller (duplicate ids).
    // Nothing left to fetch; call it complete.
    paramDownloadActive = false;
    paramGapFillMode = false;
    safeSend(mainWindow, IPC_CHANNELS.PARAM_COMPLETE);
    return;
  }

  paramGapCursor = (missing[missing.length - 1]! + 1) % Math.max(expectedParamCount, 1);
  if (!paramGapFillMode) {
    paramGapFillMode = true;
    sendLog(mainWindow, 'info',
      `Parameter stream stalled at ${receivedParamIndices.size}/${expectedParamCount}, filling gaps by direct read`);
  }

  paramRoundPending.clear();
  for (const paramIndex of missing) paramRoundPending.add(paramIndex);
  // Arm before sending: a fast link can answer the first read while the rest are
  // still being written, and that handler needs a timer it can cancel.
  armParamInactivityTimer(mainWindow);

  paramRecoveryInFlight = true;
  try {
    for (const paramIndex of missing) {
      if (!paramDownloadActive) break;
      const payload = serializeParamRequestRead({ targetSystem, targetComponent, paramId: '', paramIndex });
      await sendToFocusedVehicle(focus, PARAM_REQUEST_READ_ID, payload, PARAM_REQUEST_READ_CRC_EXTRA);
      // Blasting a whole round back to back overruns a SiK radio's uplink buffer.
      if (paramGapSendGapMs > 0) await new Promise((r) => setTimeout(r, paramGapSendGapMs));
    }
  } catch {
    // Send failed; the armed timer retries next round.
  } finally {
    paramRecoveryInFlight = false;
  }
}

// Helper: Request a mission item from FC
async function requestMissionItem(mainWindow: BrowserWindow, seq: number, missionType: number = MAV_MISSION_TYPE.MISSION): Promise<void> {
  // A per-vehicle mission download targets that vehicle's transport+sysid; fence
  // downloads and legacy single-vehicle downloads stay on the primary connection.
  const dlTarget = missionType === MAV_MISSION_TYPE.MISSION ? missionDownloadState?.target : undefined;
  const transport = dlTarget?.transport ?? currentTransport;
  if (!transport?.isOpen) return;
  if (!dlTarget && !connectionState.isConnected) return;

  let packet: Uint8Array;
  const targetSystem = dlTarget?.sysid ?? connectionState.systemId ?? 1;

  if (detectedMavlinkVersion === 2 && !dlTarget && connectionState.paramsUnsupported) {
    // iNav drops MISSION_REQUEST_INT without a word; it only knows the older MISSION_REQUEST
    const payload = new Uint8Array([seq & 0xff, (seq >> 8) & 0xff, targetSystem & 0xff, 1, missionType]);
    packet = await sendMavlinkPacket(MISSION_REQUEST_ID, payload, MISSION_REQUEST_CRC_EXTRA_V1, { link: transport });
  } else if (detectedMavlinkVersion === 2) {
    // MAVLink v2: Use MISSION_REQUEST_INT (preferred, higher precision)
    const payload = serializeMissionRequestInt({
      targetSystem,
      targetComponent: 1,
      seq,
      missionType,
    });
    packet = await sendMavlinkPacket(MISSION_REQUEST_INT_ID, payload, MISSION_REQUEST_INT_CRC_EXTRA, { link: transport });
  } else {
    // MAVLink v1 packet but use v2 byte order (size-sorted) for payload!
    // ArduPilot uses v2 byte order internally regardless of packet format.
    // v2 order: seq(2), target_system(1), target_component(1) - no mission_type for v1
    // v1 path: manual payload without mission_type extension
    const payload = new Uint8Array(4);
    payload[0] = seq & 0xff;              // seq low byte
    payload[1] = (seq >> 8) & 0xff;       // seq high byte
    payload[2] = targetSystem & 0xff;     // target_system
    payload[3] = 1;                       // target_component
    packet = serializeV1(MISSION_REQUEST_ID, payload, MISSION_REQUEST_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }

  sendLog(mainWindow, 'debug', `Requesting mission item ${seq} (MAVLink v${detectedMavlinkVersion})`);

  transport.write(packet).catch(err => {
    sendLog(mainWindow, 'error', `Failed to request mission item ${seq}`, String(err));
  });
}

// Helper: Send a mission item to FC
async function sendMissionItem(mainWindow: BrowserWindow, item: MissionItem): Promise<void> {
  // Honor a per-vehicle upload target (survey / multi-vehicle); fall back to the
  // legacy primary connection for single-vehicle uploads.
  const upload = missionUploadState;
  if (!upload) return;
  const override = upload.target;
  const transport = override?.transport ?? currentTransport;
  // A per-vehicle upload (fleet / orchestrator) carries its own open transport, and
  // in pure multi-vehicle mode the primary connectionState is idle (isConnected
  // false) - so gating on it here silently dropped every MISSION_ITEM and the
  // upload timed out with "FC stopped requesting items". Only require the primary
  // connection for legacy single-vehicle uploads (no override target).
  if (!transport?.isOpen) return;
  if (!override && !connectionState.isConnected) return;

  let packet: Uint8Array;
  const targetSystem = override?.sysid ?? connectionState.systemId ?? 1;

  // iNav drops MISSION_ITEM_INT without a word, so it gets the older float item
  if (detectedMavlinkVersion === 2 && !override && connectionState.paramsUnsupported) {
    const payload = serializeMissionItem({
      targetSystem,
      targetComponent: 1,
      seq: item.seq,
      frame: item.frame,
      command: item.command,
      current: item.current ? 1 : 0,
      autocontinue: item.autocontinue ? 1 : 0,
      param1: item.param1,
      param2: item.param2,
      param3: item.param3,
      param4: item.param4,
      x: item.latitude,
      y: item.longitude,
      z: item.altitude,
      missionType: MAV_MISSION_TYPE.MISSION,
    });
    packet = await sendMavlinkPacket(MISSION_ITEM_ID, payload, MISSION_ITEM_CRC_EXTRA_V1, { link: transport });
  } else if (detectedMavlinkVersion === 2) {
    // MAVLink v2: Use MISSION_ITEM_INT (preferred, higher precision)
    const payload = serializeMissionItemInt({
      targetSystem,
      targetComponent: 1,
      seq: item.seq,
      frame: item.frame,
      command: item.command,
      current: item.current ? 1 : 0,
      autocontinue: item.autocontinue ? 1 : 0,
      param1: item.param1,
      param2: item.param2,
      param3: item.param3,
      param4: item.param4,
      x: Math.round(item.latitude * 1e7),
      y: Math.round(item.longitude * 1e7),
      z: item.altitude,
      missionType: MAV_MISSION_TYPE.MISSION,
    });
    packet = await sendMavlinkPacket(MISSION_ITEM_INT_ID, payload, MISSION_ITEM_INT_CRC_EXTRA, { link: transport });
  } else {
    // MAVLink v1: Use MISSION_ITEM (legacy format with float lat/lon)
    // v1 payload is 37 bytes (no mission_type), v2 is 38 bytes
    const fullPayload = serializeMissionItem({
      targetSystem,
      targetComponent: 1,
      seq: item.seq,
      frame: item.frame,
      command: item.command,
      current: item.current ? 1 : 0,
      autocontinue: item.autocontinue ? 1 : 0,
      param1: item.param1,
      param2: item.param2,
      param3: item.param3,
      param4: item.param4,
      x: item.latitude,  // Float format for v1
      y: item.longitude,
      z: item.altitude,
      missionType: 0, // Ignored for v1
    });
    // Slice off the last byte (mission_type) for v1
    // v1 path: manual payload without mission_type extension
    const payload = fullPayload.slice(0, 37);
    packet = serializeV1(MISSION_ITEM_ID, payload, MISSION_ITEM_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }

  if (upload.controller.signal.aborted) return;
  sendLog(mainWindow, 'debug', `Sending mission item ${item.seq} (MAVLink v${detectedMavlinkVersion})`);

  const write = transport instanceof UdpTransport
    ? transport.write(packet, { upload: upload.controller.signal, seq: item.seq })
    : transport.write(packet);
  write.catch(err => {
    sendLog(mainWindow, 'error', `Failed to send mission item ${item.seq}`, String(err));
  });
}

// Helper: Send mission ACK
async function sendMissionAck(mainWindow: BrowserWindow, result: number, missionType: number = MAV_MISSION_TYPE.MISSION): Promise<void> {
  // Honor the per-vehicle mission-download target so the closing ACK reaches the
  // fleet vehicle we downloaded from (not the idle primary).
  const dlTarget = missionType === MAV_MISSION_TYPE.MISSION ? missionDownloadState?.target : undefined;
  const transport = dlTarget?.transport ?? currentTransport;
  if (!transport?.isOpen) return;
  if (!dlTarget && !connectionState.isConnected) return;

  let packet: Uint8Array;
  const targetSystem = dlTarget?.sysid ?? connectionState.systemId ?? 1;

  if (detectedMavlinkVersion === 2) {
    const payload = serializeMissionAck({
      targetSystem,
      targetComponent: 1,
      type: result,
      missionType,
    });
    packet = await sendMavlinkPacket(MISSION_ACK_ID, payload, MISSION_ACK_CRC_EXTRA, { link: transport });
  } else {
    // MAVLink v1: 3 bytes (no mission_type)
    // v1 path: manual payload without mission_type extension
    const payload = new Uint8Array(3);
    payload[0] = targetSystem & 0xff;
    payload[1] = 1; // target_component
    payload[2] = result & 0xff;
    packet = serializeV1(MISSION_ACK_ID, payload, MISSION_ACK_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(transport) });
  }

  transport.write(packet).catch(err => {
    sendLog(mainWindow, 'error', 'Failed to send mission ACK', String(err));
  });
}

// Helper: Get human-readable mission result name
function getMissionResultName(result: number): string {
  const names: Record<number, string> = {
    [MAV_MISSION_RESULT.ACCEPTED]: t('main:missionResult.accepted'),
    [MAV_MISSION_RESULT.ERROR]: t('main:missionResult.generalError'),
    [MAV_MISSION_RESULT.UNSUPPORTED_FRAME]: t('main:missionResult.unsupportedFrame'),
    [MAV_MISSION_RESULT.UNSUPPORTED]: t('main:missionResult.unsupportedCommand'),
    [MAV_MISSION_RESULT.NO_SPACE]: t('main:missionResult.noSpace'),
    [MAV_MISSION_RESULT.INVALID]: t('main:missionResult.invalidItem'),
    [MAV_MISSION_RESULT.INVALID_PARAM1]: t('main:missionResult.invalidParam1'),
    [MAV_MISSION_RESULT.INVALID_PARAM2]: t('main:missionResult.invalidParam2'),
    [MAV_MISSION_RESULT.INVALID_PARAM3]: t('main:missionResult.invalidParam3'),
    [MAV_MISSION_RESULT.INVALID_PARAM4]: t('main:missionResult.invalidParam4'),
    [MAV_MISSION_RESULT.INVALID_PARAM5_X]: t('main:missionResult.invalidX'),
    [MAV_MISSION_RESULT.INVALID_PARAM6_Y]: t('main:missionResult.invalidY'),
    [MAV_MISSION_RESULT.INVALID_PARAM7]: t('main:missionResult.invalidZ'),
    [MAV_MISSION_RESULT.INVALID_SEQUENCE]: t('main:missionResult.invalidSequence'),
    [MAV_MISSION_RESULT.DENIED]: t('main:missionResult.denied'),
    [MAV_MISSION_RESULT.OPERATION_CANCELLED]: t('main:missionResult.operationCancelled'),
  };
  return names[result] || t('main:missionResult.unknown', { result });
}

function gisReadMessages() {
  return {
    noKmlInKmz: t('main:ipc.noKmlInKmz'),
    noShpInZip: t('main:ipc.noShpInZip'),
    noShapefileGeometry: t('main:ipc.noShapefileGeometry'),
    tooLarge: t('main:ipc.fileTooLarge'),
  };
}

export function setupIpcHandlers(mainWindow: BrowserWindow): void {
  // GCS terrain uplink: answers the autopilot's TERRAIN_REQUEST from the DEM tiles (module DEMs included).
  installTerrainUplink({
    enabled: () => settingsStore.get('serveTerrain') !== false,
    send: async (msgid, payload, crcExtra, link) => {
      const transport = link as Transport;
      const pkt = await sendMavlinkPacket(msgid, payload, crcExtra, { link: transport });
      await transport.write(pkt);
      connectionState.packetsSent++;
    },
    onStatus: (status) => safeSend(mainWindow, IPC_CHANNELS.TERRAIN_UPLINK_STATUS, status),
  });
  // Auto-load signing key now that app is ready (safeStorage requires app.whenReady)
  autoLoadSigningKey();

  const writeToVehicle = async (msgid: number, payload: Uint8Array, crcExtra: number) => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) return;
    await currentTransport.write(await sendMavlinkPacket(msgid, payload, crcExtra));
    connectionState.packetsSent++;
  };
  droneCan = new DroneCanBridge({
    sendForwardCommand: (bus) => writeToVehicle(COMMAND_LONG_ID, serializeCommandLong({
      targetSystem: connectionState.systemId || 1, targetComponent: 1, command: MAV_CMD_CAN_FORWARD, confirmation: 0,
      param1: bus, param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
    }), COMMAND_LONG_CRC_EXTRA),
    sendFrame: (bus, id, data) => writeToVehicle(CAN_FRAME_ID, serializeCanFrame({
      targetSystem: connectionState.systemId || 1, targetComponent: 1, bus, len: data.length, id, data: Array.from(data),
    }), CAN_FRAME_CRC_EXTRA),
    // CAN_FILTER_MODIFY takes the 1-based bus, like MAV_CMD_CAN_FORWARD. 0 = CAN_FILTER_REPLACE.
    sendFilter: (bus, ids) => writeToVehicle(CAN_FILTER_MODIFY_ID, serializeCanFilterModify({
      targetSystem: connectionState.systemId || 1, targetComponent: 1, bus, operation: 0, numIds: ids.length, ids,
    }), CAN_FILTER_MODIFY_CRC_EXTRA),
    onState: (state) => safeSend(mainWindow, IPC_CHANNELS.DRONECAN_STATE, state),
  });

  const droneCanCall = async <T>(fn: (bridge: DroneCanBridge) => Promise<T>) => {
    if (!droneCan || !connectionState.isConnected) return { success: false as const, error: 'notConnected' };
    try {
      return { success: true as const, data: await fn(droneCan) };
    } catch (err) {
      return { success: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  };
  ipcMain.handle(IPC_CHANNELS.DRONECAN_START, (_e, bus: number) => droneCanCall((b) => b.start(bus)));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_STOP, () => droneCanCall((b) => b.stop()));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_GET_STATE, () => droneCan?.getState() ?? null);
  ipcMain.handle(IPC_CHANNELS.DRONECAN_REFRESH_NODE, (_e, nodeId: number) => droneCanCall((b) => b.requestNodeInfo(nodeId)));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_LIST_PARAMS, (_e, nodeId: number) => droneCanCall((b) =>
    b.listParams(nodeId, (count) => safeSend(mainWindow, IPC_CHANNELS.DRONECAN_PARAM_PROGRESS, { nodeId, count }))));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_SET_PARAM, (_e, nodeId: number, name: string, value: DroneCanParamValue, index: number) =>
    droneCanCall((b) => b.setParam(nodeId, name, value, index)));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_GET_PARAM, (_e, nodeId: number, name: string) => droneCanCall((b) => b.getParam(nodeId, name)));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_SAVE_PARAMS, (_e, nodeId: number) => droneCanCall((b) => b.saveParams(nodeId)));
  ipcMain.handle(IPC_CHANNELS.DRONECAN_RESTART_NODE, (_e, nodeId: number) => droneCanCall((b) => b.restartNode(nodeId)));

  // List available serial ports
  ipcMain.handle(
    IPC_CHANNELS.LED_CONTROL_SET,
    async (_e, rgb: { red: number; green: number; blue: number; rateHz?: number }) => {
      const focus = focusedVehicle();
      if (!focus) {
        return { success: false, error: t('main:ipc.notConnected') };
      }
      try {
        const payload = serializeLedControl({
          targetSystem: focus.sysid,
          targetComponent: 1,
          instance: 0,
          red: rgb.red,
          green: rgb.green,
          blue: rgb.blue,
          rateHz: rgb.rateHz ?? 0,
        });
        await sendToFocusedVehicle(focus, LED_CONTROL_ID, payload, LED_CONTROL_CRC_EXTRA);
        return { success: true };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  // The in-app answer to "is this thing actually using the GPU". A packaged
  // build has no address bar, so about:gpu is unreachable and field reports of
  // "it feels slow" are otherwise unanswerable.
  ipcMain.handle(IPC_CHANNELS.APP_GET_GRAPHICS_INFO, (): GraphicsInfo => {
    let features: Record<string, string> = {};
    try {
      features = app.getGPUFeatureStatus() as unknown as Record<string, string>;
    } catch {
      features = {};
    }
    const accelerated = Object.entries(features)
      .filter(([key]) => key !== 'skia_graphite')
      .some(([, value]) => typeof value === 'string' && value.startsWith('enabled'));
    return {
      features,
      platform: process.platform === 'linux' ? (process.env.XDG_SESSION_TYPE ?? '') : '',
      softwareRendering: Object.keys(features).length > 0 && !accelerated,
      mode: graphicsModeStore.get('graphicsMode', 'auto'),
    };
  });

  // Takes effect at the next launch: Chromium reads these switches before the
  // first window exists, so there is nothing to apply live.
  ipcMain.handle(IPC_CHANNELS.APP_SET_GRAPHICS_MODE, (_e, mode: GraphicsMode) => {
    graphicsModeStore.set('graphicsMode', mode);
    return { success: true };
  });

  ipcMain.handle(IPC_CHANNELS.COMMS_LIST_PORTS, async (): Promise<SerialPortInfo[]> => {
    const usb = boardIdentityStore.get('usb');
    return (await listSerialPorts()).map((p) => {
      const key = usbIdentityKey(p);
      const known = key ? usb[key]?.board : undefined;
      return known ? { ...p, knownBoard: known } : p;
    });
  });

  // The flight controller's own OSD for the synthetic view, which may run in a window of its own.
  const toAllWindows = (channel: string, data: unknown): void => {
    for (const w of BrowserWindow.getAllWindows()) safeSend(w, channel, data);
  };
  const fcOsd = new FcOsdReceiver(
    (frame) => toAllWindows(IPC_CHANNELS.FC_OSD_FRAME, frame),
    (status) => toAllWindows(IPC_CHANNELS.FC_OSD_CHANGED, status),
  );
  ipcMain.handle(IPC_CHANNELS.FC_OSD_START, (_e, link: FcOsdLink) => fcOsd.start(link));
  ipcMain.handle(IPC_CHANNELS.FC_OSD_STOP, () => fcOsd.stop());
  ipcMain.handle(IPC_CHANNELS.FC_OSD_STATUS, () => fcOsd.status());
  app.once('before-quit', () => void fcOsd.stop());

  // Scan ports for MAVLink devices
  ipcMain.handle(IPC_CHANNELS.COMMS_SCAN_PORTS, async (): Promise<ScanResult[]> => {
    return scanPorts({
      onProgress: (port, baudRate, status) => {
        safeSend(mainWindow, 'scan:progress', { port, baudRate, status });
      },
    });
  });

  // Port watcher for detecting new devices (with safety measures)
  let usbForwarding = false;
  let portWatchUnsub: (() => void) | null = null;
  let portWatchInterval: ReturnType<typeof setInterval> | null = null;
  let lastKnownPorts: string[] = [];
  let portWatchErrorCount = 0;
  const PORT_WATCH_INTERVAL = 5000; // 5 seconds - safer for USB drivers
  const PORT_WATCH_MAX_ERRORS = 3; // Stop watching after 3 consecutive errors

  const stopPortWatcher = () => {
    portWatchUnsub?.();
    portWatchUnsub = null;
    if (portWatchInterval) {
      clearInterval(portWatchInterval);
      portWatchInterval = null;
      portWatchErrorCount = 0;
    }
  };

  ipcMain.handle(IPC_CHANNELS.COMMS_START_PORT_WATCH, async (): Promise<void> => {
    // Don't start if already connected - no need to watch for new ports
    if (currentTransport) {
      return;
    }

    // Stop any existing watcher
    stopPortWatcher();

    // Initialize with current ports (with error handling)
    try {
      const ports = await listSerialPorts();
      lastKnownPorts = ports.map(p => p.path);
    } catch (error) {
      console.error('[PortWatcher] Failed to get initial port list:', error);
      lastKnownPorts = [];
    }

    // On USB plug events when libusb loads; otherwise poll every 5 seconds (safer interval)
    const checkPorts = async () => {
      // Safety: Don't poll if we're now connected
      if (currentTransport) {
        stopPortWatcher();
        return;
      }

      try {
        const currentPorts = await listSerialPorts();
        const currentPaths = currentPorts.map(p => p.path);

        // Find new ports
        const newPorts = currentPorts.filter(p => !lastKnownPorts.includes(p.path));

        // Find removed ports
        const removedPorts = lastKnownPorts.filter(p => !currentPaths.includes(p));

        if (newPorts.length > 0) {
          safeSend(mainWindow, IPC_CHANNELS.COMMS_NEW_PORT, { newPorts, removedPorts: [] });
        }

        if (removedPorts.length > 0) {
          safeSend(mainWindow, IPC_CHANNELS.COMMS_NEW_PORT, { newPorts: [], removedPorts });
        }

        lastKnownPorts = currentPaths;
        portWatchErrorCount = 0; // Reset error count on success
      } catch (error) {
        portWatchErrorCount++;
        console.error(`[PortWatcher] Error polling ports (${portWatchErrorCount}/${PORT_WATCH_MAX_ERRORS}):`, error);

        // Stop watching if too many consecutive errors (driver might be unstable)
        if (portWatchErrorCount >= PORT_WATCH_MAX_ERRORS) {
          console.error('[PortWatcher] Too many errors, stopping to prevent system instability');
          stopPortWatcher();
        }
      }
    };
    const { onUsbDevicesChanged, usbEventsAvailable } = await import('./usb-events.js');
    if (usbEventsAvailable()) portWatchUnsub = onUsbDevicesChanged(() => void checkPorts());
    else portWatchInterval = setInterval(() => void checkPorts(), PORT_WATCH_INTERVAL);
  });

  ipcMain.handle(IPC_CHANNELS.COMMS_STOP_PORT_WATCH, async (): Promise<void> => {
    stopPortWatcher();
  });

  // ==================== MULTI-VEHICLE REGISTRY ====================
  // Read-only projections of the ConnectionRegistry plus active-vehicle
  // selection. Single-vehicle flows do not call these; they exist for the
  // fleet/vehicle-selector UI.

  ipcMain.handle(IPC_CHANNELS.COMMS_LIST_TRANSPORTS, async (): Promise<TransportInfoIpc[]> => {
    return connectionRegistry.listTransports().map(toTransportInfoIpc);
  });

  ipcMain.handle(IPC_CHANNELS.COMMS_LIST_VEHICLES, async (): Promise<VehicleInfoIpc[]> => {
    return connectionRegistry.listVehicles().map(toVehicleInfoIpc);
  });
  setRemoteGetter('listVehicles', () => connectionRegistry.listVehicles().map(toVehicleInfoIpc));

  ipcMain.handle(IPC_CHANNELS.COMMS_SET_ACTIVE, async (_, payload: SetActiveSelectionPayload): Promise<void> => {
    // Best-effort: a stale selection (vehicle/transport already gone) must not throw
    // back to the renderer. The renderer's local active pointer is authoritative for
    // the view; this just keeps the main-process command target in sync when valid.
    try {
      connectionRegistry.setActive(payload.transportId, payload.vehicleKey ?? null);
      syncVehicleFocus(mainWindow);
    } catch (err) {
      sendLog(mainWindow, 'warn', 'Ignored stale active-vehicle selection', err instanceof Error ? err.message : String(err));
      // Loud, not just logged: a swallowed selection failure means every map/flight
      // command keeps targeting the PREVIOUS vehicle, which reads as "commands
      // stopped working" while the UI highlights the newly clicked one.
      safeSend(mainWindow, IPC_CHANNELS.MAVLINK_STATUSTEXT, {
        severity: 4,
        severityLabel: 'WARNING',
        text: t('main:ipc.vehicleSelectionFailed', { vehicle: payload.vehicleKey ?? 'none' }),
      });
    }
    // Broadcast to every window so other views (the 3D world pop-out) follow the
    // same active vehicle. The initiating window's local pointer already matches,
    // so applying this is idempotent there.
    safeSend(mainWindow, IPC_CHANNELS.COMMS_ACTIVE_CHANGED, { transportId: payload.transportId, vehicleKey: payload.vehicleKey ?? null });
  });

  // Fleet formations are renderer-only state; main caches the latest map and relays
  // it to every window so the fleet strip and the 3D world pop-out show the same
  // groups. The initiating window applies its own broadcast idempotently (guarded
  // from re-emit); a window opening later hydrates the cache via COMMS_GET_FORMATIONS.
  let lastFormations: Record<string, string[]> = {};
  ipcMain.handle(IPC_CHANNELS.COMMS_SET_FORMATIONS, async (_, formations: Record<string, string[]>): Promise<void> => {
    lastFormations = formations ?? {};
    safeSend(mainWindow, IPC_CHANNELS.COMMS_FORMATIONS_CHANGED, lastFormations);
  });
  ipcMain.handle(IPC_CHANNELS.COMMS_GET_FORMATIONS, async (): Promise<Record<string, string[]>> => lastFormations);

  /** Close a background transport: notify of vehicle loss, then unregister. */
  const removeBackgroundTransport = async (transportId: TransportId): Promise<void> => {
    leaveBond(transportId);
    const entry = connectionRegistry.getTransport(transportId);
    if (!entry) return;
    for (const vehicle of entry.vehicles.values()) {
      safeSend(mainWindow, IPC_CHANNELS.COMMS_VEHICLE_LOST, vehicle.key);
    }
    try {
      if (entry.transport.isOpen) await entry.transport.close();
    } catch {
      // Best-effort close; we unregister regardless.
    }
    connectionRegistry.unregister(transportId);
    linkSigners.delete(transportId);
    syncVehicleFocus(mainWindow);
  };

  ipcMain.handle(IPC_CHANNELS.LINK_BOND_STATUS, () => currentLinkStatus());
  ipcMain.handle(IPC_CHANNELS.LINK_BOND_PIN, (_, id: string | null) => {
    if (!linkBond) return;
    const event = linkBond.pin(id);
    if (event) announceBondEvents(mainWindow, [event]);
    pushBondStatus(mainWindow);
  });

  /**
   * An extra link that has to speak first: a UDP server learns our address from our first packet, and a
   * signing server waits for a signed one. Once the link has joined the vehicle, the heartbeat goes there anyway.
   */
  const greetOnLink = (transportId: TransportId, options: ConnectOptions, signer: LinkSigner): void => {
    const udpClient = options.type === 'udp' && options.udpMode === 'client';
    if (!udpClient && options.type !== 'tcp') return;
    const greet = (): void => {
      const transport = connectionRegistry.getTransport(transportId)?.transport;
      if (!transport) {
        clearInterval(timer);
        return;
      }
      if (!transport.isOpen || bondedTransportIds.has(transportId)) return;
      if (!udpClient && !signer.hasKey && (!signer.silent || !signingKey)) return;
      const payload = serializeHeartbeat({
        type: 6, // MAV_TYPE_GCS
        autopilot: 8, // MAV_AUTOPILOT_INVALID
        baseMode: 0,
        customMode: 0,
        systemStatus: 4, // MAV_STATE_ACTIVE
        mavlinkVersion: 3,
      });
      sendMavlinkPacket(HEARTBEAT_ID, payload, HEARTBEAT_CRC_EXTRA, { link: transport })
        .then((pkt) => transport.write(pkt))
        .catch(() => { /* the next tick tries again */ });
    };
    const timer = setInterval(greet, 1000);
    greet();
  };

  const openBackgroundTransport = async (options: ConnectOptions): Promise<string> => {
    // The registry is MAVLink-only; MSP is mutually exclusive (single, legacy).
    if (connectionState.protocol === 'msp') {
      throw new Error('Cannot add background transports while connected via MSP');
    }
    const signer = new LinkSigner(() => signingKey, knownSigningKeys, () => signingLinkId);
    const transport = signedTransport(buildBackgroundTransport(options), signer);
    const parser = new MAVLinkParser();
    parser.registerMessages(getAllMessageInfos());
    const transportId = connectionRegistry.register(transport, parser, options);
    linkSigners.set(transportId, signer);

    const dataHandler = createBackgroundDiscoveryHandler(transportId, mainWindow);
    transport.on('data', dataHandler);
    transport.on('error', (err: Error) => {
      connectionRegistry.recordTransportError(transportId, err.message);
    });
    transport.on('close', () => {
      // A link the pilot removed has already left the bond, so only a dropped one is retried.
      const relink = bondedTransportIds.has(transportId);
      void removeBackgroundTransport(transportId);
      if (relink) scheduleBondRelink(options);
    });

    try {
      await transport.open();
    } catch (err) {
      await removeBackgroundTransport(transportId);
      throw err;
    }
    greetOnLink(transportId, options, signer);
    return transportId;
  };
  bondRelinkOpen = (options) => openBackgroundTransport(options).catch(() => null);
  bondRelinkDrop = removeBackgroundTransport;

  ipcMain.handle(IPC_CHANNELS.COMMS_ADD_TRANSPORT, (_, options: ConnectOptions): Promise<string> => openBackgroundTransport(options));

  ipcMain.handle(IPC_CHANNELS.COMMS_REMOVE_TRANSPORT, async (_, transportId: string): Promise<void> => {
    if (transportId === primaryTransportId) {
      throw new Error('Cannot remove the primary transport; use disconnect');
    }
    await removeBackgroundTransport(transportId);
  });

  // The single active orchestration link, so fleet-log IPC can drive it (request lists,
  // fetch logs). One link at a time (engine or manual server).
  let activeOrchestrationLink: OrchestrationServerLink | null = null;
  // jobId -> {virtualSysid, logId} for naming the ingested artifact.
  const fleetLogJobs = new Map<string, { virtualSysid: number; logId: number }>();

  /**
   * A fetched fleet log arrived in full. Persist the .bin to disk, parse it, and record a
   * flight summary into the fleet history - the same roll-up the Log List feeds. Best
   * effort; a parse failure must not crash the link.
   */
  async function ingestFleetLogArtifact(jobId: string, bytes: Buffer): Promise<void> {
    try {
      const meta = fleetLogJobs.get(jobId);
      fleetLogJobs.delete(jobId);
      const { app } = await import('electron');
      const path = await import('path');
      const fs = await import('fs/promises');
      const dir = path.join(app.getPath('userData'), 'fleet-logs');
      await fs.mkdir(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const label = meta ? `sys${meta.virtualSysid}-log${meta.logId}` : jobId;
      const filePath = path.join(dir, `fleet-${label}-${stamp}.bin`);
      await fs.writeFile(filePath, bytes);

      const parsed = await parseLogInWorker(filePath, path.basename(filePath));
      const summary = parsed.summary as { vehicleKey: string; fileName: string } | null;
      if (!summary) return;
      recordFlight(summary as Parameters<typeof recordFlight>[0]);
      safeSend(mainWindow, IPC_CHANNELS.FLEET_LOG_JOB_EVENT, {
        type: 'log.ingested', id: jobId, vehicleKey: summary.vehicleKey, fileName: summary.fileName,
      });
    } catch (err) {
      console.warn('[fleet-log] failed to ingest fetched log:', err);
      safeSend(mainWindow, IPC_CHANNELS.FLEET_LOG_JOB_EVENT, {
        type: 'log.job', id: jobId, state: 'failed', message: 'parse/ingest failed',
      });
    }
  }

  // Connect to an orchestration server. Registers as a background transport so
  // its MAVLink-passthrough vehicles are demuxed and surfaced in the fleet just
  // like any other link. Coordination intents go over the same link's control
  // channel (OrchestrationServerLink.submitIntent); intent UX is future work.
  // Build + open an OrchestrationServerLink and register it as a background transport so
  // its passthrough vehicles surface in the fleet. Shared by the manual "Server" source and
  // the auto-connect when the local orchestrator engine comes up.
  async function connectOrchestrationLink(url: string, token?: string, onClose?: () => void): Promise<string> {
    if (connectionState.protocol === 'msp') {
      throw new Error('Cannot add an orchestration link while connected via MSP');
    }
    const link = new OrchestrationServerLink(url, token);
    const parser = new MAVLinkParser();
    parser.registerMessages(getAllMessageInfos());
    const transportId = connectionRegistry.register(link, parser, { type: 'tcp', host: url });

    const dataHandler = createBackgroundDiscoveryHandler(transportId, mainWindow);
    link.on('data', dataHandler);
    link.on('error', (err: Error) => connectionRegistry.recordTransportError(transportId, err.message));
    link.on('close', () => {
      void removeBackgroundTransport(transportId);
      safeSend(mainWindow, IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS, {
        transportId, kind: 'closed',
      } satisfies OrchestrationStatusIpc);
      onClose?.();
    });
    link.onWelcome((info) => {
      safeSend(mainWindow, IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS, {
        transportId, kind: 'welcome', serverName: info.serverName, serverVersion: info.serverVersion, capabilities: info.capabilities,
      } satisfies OrchestrationStatusIpc);
    });
    link.onControl((msg) => {
      safeSend(mainWindow, IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS, {
        transportId, kind: 'control', control: msg as OrchestrationStatusIpc['control'],
      } satisfies OrchestrationStatusIpc);
    });
    link.onRoster((vehicles) => {
      safeSend(mainWindow, IPC_CHANNELS.COMMS_ORCHESTRATION_STATUS, {
        transportId, kind: 'roster', roster: vehicles,
      } satisfies OrchestrationStatusIpc);
    });
    // Fleet log fetch: forward job events to the renderer, and on a completed artifact
    // parse + record it into the fleet history (the same pipeline as opening a file).
    link.onLogEvent((msg) => {
      safeSend(mainWindow, IPC_CHANNELS.FLEET_LOG_JOB_EVENT, msg);
    });
    link.onLogArtifact(({ jobId, bytes }) => {
      void ingestFleetLogArtifact(jobId, bytes);
    });
    // NTRIP status from the engine's fleet-wide client, relayed to the same
    // renderer channel the local client uses (one unified RTK panel).
    link.onNtripStatus((status) => pushOrchestratorNtripStatus(status));

    // Expose this link so the renderer's fleet-log IPC can drive it. There is one
    // orchestration link at a time (engine or manual server), so a single ref suffices.
    activeOrchestrationLink = link;
    const clearRef = () => {
      if (activeOrchestrationLink === link) {
        activeOrchestrationLink = null;
        setNtripOrchestrator(null);
      }
    };
    link.on('close', clearRef);

    await link.open();
    // Hand NTRIP ownership to the engine: it injects corrections fleet-wide,
    // and exactly one injector may own RTCM per vehicle.
    setNtripOrchestrator({
      connect: (cfg, pw) => link.ntripConnect(cfg, pw),
      disconnect: () => link.ntripDisconnect(),
      requestStatus: () => link.ntripRequestStatus(),
      fetchSourcetable: (cfg, pw) => link.ntripFetchSourcetable(cfg, pw),
    });
    return transportId;
  }

  ipcMain.handle(IPC_CHANNELS.COMMS_ADD_ORCHESTRATION_LINK, async (_, url: string, token?: string): Promise<string> => {
    return connectOrchestrationLink(url, token);
  });

  // ── Fleet log fetch over the orchestrator ───────────────────────────────────
  // The desktop addresses fleet vehicles by the virtual sysid it sees on the
  // passthrough channel; the orchestrator maps it to the real link + runs the job.
  ipcMain.handle(IPC_CHANNELS.FLEET_LOG_LIST_REQUEST, async (_, virtualSysid: number): Promise<{ ok: boolean; id?: string; error?: string }> => {
    if (!activeOrchestrationLink) return { ok: false, error: t('main:ipc.noOrchestrator') };
    const id = activeOrchestrationLink.requestLogList(virtualSysid);
    return { ok: true, id };
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_LOG_FETCH, async (_, virtualSysid: number, logId: number): Promise<{ ok: boolean; id?: string; error?: string }> => {
    if (!activeOrchestrationLink) return { ok: false, error: t('main:ipc.noOrchestrator') };
    const id = activeOrchestrationLink.fetchLog(virtualSysid, logId);
    fleetLogJobs.set(id, { virtualSysid, logId });
    return { ok: true, id };
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_LOG_FETCH_CANCEL, async (_, virtualSysid: number): Promise<void> => {
    activeOrchestrationLink?.cancelLogFetch(virtualSysid);
  });

  // ── Local orchestrator engine (the invisible multi-vehicle engine) ──────────
  // Track the auto-connected orchestration link so STOP can tear it down too.
  let orchestratorLinkId: string | null = null;

  const connectToEngine = async (wsUrl: string): Promise<void> => {
    if (orchestratorLinkId) {
      await removeBackgroundTransport(orchestratorLinkId).catch(() => {});
      orchestratorLinkId = null;
    }
    try {
      // Reconnect if the engine link drops while the engine is still running
      // (engine restart, transient WS hiccup). Without this the desktop keeps a
      // dead link and every command writes to a closed socket - "no reaction" -
      // while telemetry quietly stops. Guarded by isRunning so an intentional
      // STOP doesn't trigger a reconnect storm.
      orchestratorLinkId = await connectOrchestrationLink(wsUrl, undefined, () => {
        orchestratorLinkId = null;
        if (orchestratorProcess.isRunning) {
          setTimeout(() => {
            if (orchestratorProcess.isRunning && !orchestratorLinkId) {
              sendLog(mainWindow, 'info', '[engine] link dropped; reconnecting to engine');
              void connectToEngine(wsUrl);
            }
          }, 1000);
        }
      });
    } catch (err) {
      console.error('[Orchestrator] auto-connect failed:', err);
      // Engine is up but the connect failed (e.g. race on spawn): retry shortly.
      if (orchestratorProcess.isRunning) {
        setTimeout(() => { if (orchestratorProcess.isRunning && !orchestratorLinkId) void connectToEngine(wsUrl); }, 1000);
      }
    }
  };

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATOR_START, async (_, sources?: OrchestratorSource[]): Promise<OrchestratorStatus> => {
    const result = await orchestratorProcess.start(sources);
    if (result.success) await connectToEngine(result.wsUrl);
    return orchestratorProcess.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATOR_STOP, async (): Promise<OrchestratorStatus> => {
    if (orchestratorLinkId) {
      await removeBackgroundTransport(orchestratorLinkId).catch(() => {});
      orchestratorLinkId = null;
    }
    orchestratorProcess.stop();
    return orchestratorProcess.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATOR_STATUS, async (): Promise<OrchestratorStatus> => {
    return orchestratorProcess.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATOR_SET_SOURCES, async (_, sources: OrchestratorSource[]): Promise<OrchestratorStatus> => {
    const wasRunning = orchestratorProcess.isRunning;
    const result = await orchestratorProcess.setSources(sources);
    // A restart drops the WS; reconnect the desktop to the fresh engine.
    if (wasRunning && result.success) await connectToEngine(result.wsUrl);
    return orchestratorProcess.getStatus();
  });

  // Submit a group intent to an orchestration link. The server executes the
  // coordination; status streams back via COMMS_ORCHESTRATION_STATUS.
  ipcMain.handle(IPC_CHANNELS.COMMS_SUBMIT_INTENT, async (_, transportId: string, intent: OrchestrationIntentIpc): Promise<string | null> => {
    const entry = connectionRegistry.getTransport(transportId);
    if (entry && entry.transport instanceof OrchestrationServerLink) {
      return entry.transport.submitIntent(intent);
    }
    return null;
  });

  // Send a command to a specific vehicle (used by group commands and survey).
  // Routes to the vehicle's own transport + sysid via the registry.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_VEHICLE_COMMAND, async (_, vehicleKey: string, cmd: VehicleCommand): Promise<boolean> => {
    try {
      switch (cmd.kind) {
        case 'arm':
          return await sendCommandLongToVehicle(vehicleKey, 400, { param1: 1, param2: cmd.force ? 21196 : 0 });
        case 'disarm':
          return await sendCommandLongToVehicle(vehicleKey, 400, { param1: 0, param2: cmd.force ? 21196 : 0 });
        case 'rtl':
          // MAV_CMD_NAV_RETURN_TO_LAUNCH (20) - vehicle-type agnostic, no mode-number lookup needed.
          return await sendCommandLongToVehicle(vehicleKey, 20, {});
        case 'takeoff':
          return await sendCommandLongToVehicle(vehicleKey, 22, { param7: cmd.altitude });
        case 'setmode': {
          const target = resolveVehicleTarget(vehicleKey);
          const armedBit = target && isVehicleArmed(target.transport, target.sysid) ? 128 : 0;
          return await sendCommandLongToVehicle(vehicleKey, 176, { param1: 1 | armedBit, param2: cmd.customMode });
        }
        case 'mission-start': {
          // A mission only runs in the vehicle's mission mode - copter/rover won't start
          // one from MISSION_START alone. Select that mode first, then send
          // MAV_CMD_MISSION_START. Needs the vehicle armed with a mission already uploaded.
          const veh = connectionRegistry.getVehicleByKey(vehicleKey);
          const autoMode = missionModeForVehicle(vehicleKey, veh?.autopilot ?? 0, veh?.mavType ?? 0);
          // Null means the vehicle never said which of its own modes flies a mission, so
          // there is nothing safe to send. MISSION_START still goes out: a firmware that
          // needs no mode change runs it, and one that does answers with a refusal the
          // operator can read. Guessing a number instead would command an unrelated mode.
          if (autoMode !== null) {
            await sendCommandLongToVehicle(vehicleKey, 176, { param1: 1, param2: autoMode });
            await new Promise((r) => setTimeout(r, 300));
          } else {
            sendLog(mainWindow, 'warn', 'Mission start sent without a mode change',
              'This vehicle did not declare which of its modes flies a mission (AD_MODE_MISSION).');
          }
          return await sendCommandLongToVehicle(vehicleKey, 300, {});
        }
        case 'set-servo': {
          // pwm 0 hands the output back to the autopilot (a momentary button let go with no known previous value).
          const ok = Number.isInteger(cmd.channel) && cmd.channel >= 1 && cmd.channel <= 32
            && Number.isInteger(cmd.pwm) && (cmd.pwm === 0 || (cmd.pwm >= 500 && cmd.pwm <= 2500));
          if (!ok) return false;
          sendLog(mainWindow, 'info', `Action: servo ${cmd.channel} -> ${cmd.pwm}us`);
          return await sendCommandLongToVehicle(vehicleKey, 183, { param1: cmd.channel, param2: cmd.pwm });
        }
        case 'set-relay': {
          if (!Number.isInteger(cmd.relay) || cmd.relay < 0 || cmd.relay > 15) return false;
          sendLog(mainWindow, 'info', `Action: relay ${cmd.relay + 1} ${cmd.on ? 'on' : 'off'}`);
          return await sendCommandLongToVehicle(vehicleKey, 181, { param1: cmd.relay, param2: cmd.on ? 1 : 0 });
        }
        case 'command-long': {
          const p = cmd.params;
          if (!Number.isInteger(cmd.command) || cmd.command < 0 || cmd.command > 65535 || !Array.isArray(p) || p.length > 7 || !p.every(Number.isFinite)) return false;
          sendLog(mainWindow, 'info', `Action: command ${cmd.command} (${p.join(', ')})`);
          return await sendCommandLongToVehicle(vehicleKey, cmd.command, {
            param1: p[0], param2: p[1], param3: p[2], param4: p[3], param5: p[4], param6: p[5], param7: p[6],
          });
        }
        case 'rc-channel': {
          sendLog(mainWindow, 'info', `Action: RC${cmd.channel} ${cmd.pwm === null ? 'released' : `-> ${cmd.pwm}us`}`);
          return await setActionChannel(vehicleKey, cmd.channel, cmd.pwm);
        }
        default:
          return false;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Vehicle command failed (${cmd.kind})`, message);
      return false;
    }
  });

  // ==================== Camera / video ====================
  mediaEngine.onPhase = (sourceId, phase) => safeSend(mainWindow, IPC_CHANNELS.CAMERA_START_PHASE, { sourceId, phase });
  const feedWindows = new Set<number>();
  ipcMain.handle(IPC_CHANNELS.CAMERA_START, async (event, source: CameraSourceConfig, resolvedUrl?: string, view = 'view') => {
    const windowId = event.sender.id;
    if (!feedWindows.has(windowId)) {
      feedWindows.add(windowId);
      const letGo = () => mediaEngine.releaseAllFrom(`${windowId}:`);
      event.sender.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) letGo(); });
      event.sender.once('destroyed', () => { feedWindows.delete(windowId); letGo(); });
    }
    const result = await mediaEngine.acquire(source, resolvedUrl, `${windowId}:${view}`);
    // A feed that fails in the field is reported by screenshot, so the reason
    // and the hub's own log lines go to the console where they can be read.
    if (!result.ok && !result.cancelled) {
      const where = resolvedUrl ?? source.url ?? source.kind;
      sendLog(
        mainWindow,
        'error',
        `Camera "${source.label ?? source.id}" failed: ${result.error ?? 'unknown error'}`,
        [
          `source: ${where}`,
          `transport: ${source.rtspTransport ?? 'automatic'}`,
          ...mediaEngine.recentHubLog(),
          ...(mediaEngine.recentFfmpegLog().length
            ? ['--- ffmpeg ---', ...mediaEngine.recentFfmpegLog()]
            : []),
        ].join('\n'),
      );
    }
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_STOP, async (event, sourceId: string, view = 'view', linger = false) => {
    await mediaEngine.release(sourceId, `${event.sender.id}:${view}`, linger);
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_SNAPSHOT, async (_, sourceId: string, orientation?: CameraOrientation) => {
    return mediaEngine.snapshot(sourceId, orientation);
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_RECORD_TOGGLE, async (_, sourceId: string, orientation?: CameraOrientation) => {
    return mediaEngine.toggleRecord(sourceId, orientation);
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_REVEAL_MEDIA, (_, filePath: string) => {
    if (typeof filePath === 'string' && isOwnMedia(filePath)) shell.showItemInFolder(filePath);
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_MEDIA_LIST, () => listMedia());
  ipcMain.handle(IPC_CHANNELS.CAMERA_MEDIA_OPEN_FOLDER, async (_, kind: 'video' | 'photo') => {
    await shell.openPath(mediaDir(kind === 'photo' ? 'photos' : 'videos'));
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_MEDIA_OPEN, async (_, filePath: string) => {
    if (typeof filePath === 'string' && isOwnMedia(filePath)) await shell.openPath(filePath);
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_MEDIA_TRASH, async (_, filePath: string) => {
    if (typeof filePath !== 'string' || !isOwnMedia(filePath)) return false;
    try { await shell.trashItem(filePath); return true; } catch { return false; }
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_MEDIA_REPAIR, async (_, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.endsWith('.mp4') || !isOwnMedia(filePath)) return { ok: false };
    return mediaEngine.repairRecording(filePath);
  });
  ipcMain.on(IPC_CHANNELS.CAMERA_MEDIA_DRAG, (event, filePath: string) => {
    if (typeof filePath !== 'string' || !isOwnMedia(filePath)) return;
    event.sender.startDrag({ file: filePath, icon: mediaDragIcon() });
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_DIAGNOSTICS, async () => {
    return mediaEngine.diagnostics();
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_ENGINE_STATUS, async () => {
    return mediaEngine.getStatus();
  });
  ipcMain.handle(IPC_CHANNELS.CAMERA_ENGINE_INSTALL, async () => {
    return mediaEngine.downloadBinaries((line) => safeSend(mainWindow, IPC_CHANNELS.CAMERA_ENGINE_INSTALL_LOG, line));
  });

  // A window that streams, or flies a simulator, keeps running while covered, or it freezes
  // whenever another window sits on top of it. Refcounted: a restart's start can
  // land before the previous publisher's stop.
  const keepAwakeBySender = new Map<number, number>();
  const watchedSenders = new Set<number>();
  // A reload or renderer crash never sends the matching stop, which would leave
  // the window rendering at full rate while covered until the app restarts.
  const resetKeepAwake = (sender: WebContents) => {
    keepAwakeBySender.delete(sender.id);
    if (!sender.isDestroyed()) sender.setBackgroundThrottling(true);
  };
  const setKeepAwake = (sender: WebContents, on: boolean) => {
    if (sender.isDestroyed()) return;
    if (!watchedSenders.has(sender.id)) {
      watchedSenders.add(sender.id);
      const id = sender.id;
      sender.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) resetKeepAwake(sender);
      });
      sender.on('render-process-gone', () => resetKeepAwake(sender));
      sender.once('destroyed', () => {
        keepAwakeBySender.delete(id);
        watchedSenders.delete(id);
      });
    }
    const count = Math.max(0, (keepAwakeBySender.get(sender.id) ?? 0) + (on ? 1 : -1));
    if (count) keepAwakeBySender.set(sender.id, count); else keepAwakeBySender.delete(sender.id);
    sender.setBackgroundThrottling(count === 0);
  };
  ipcMain.handle(IPC_CHANNELS.JOYSTICK_KEEP_AWAKE, (e, on: boolean) => setKeepAwake(e.sender, on === true));
  // "With HUD" captures the window's own compositor output (tab capture, no OS
  // screen-recording permission). Only an app main frame may capture itself, never a module frame.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const frame = request.frame;
    const wc = frame ? allWebContents.fromFrame(frame) : undefined;
    if (frame && wc && frame === wc.mainFrame && !frame.url.startsWith('ardudeck-module:')) callback({ video: frame });
    else callback({});
  });
  ipcMain.handle(IPC_CHANNELS.CANVAS_STREAM_START, async (e, path: string) => {
    if (!CANVAS_STREAM_PATHS.includes(path)) return { ok: false, error: `Unknown stream path ${path}` };
    const result = await mediaEngine.preparePublish(path);
    if (result.ok) {
      setKeepAwake(e.sender, true);
      sendLog(mainWindow, 'info', 'RTSP stream started', result.rtspUrl);
    } else {
      sendLog(mainWindow, 'error', `RTSP stream ${path} failed: ${result.error ?? 'unknown error'}`, mediaEngine.recentHubLog().join('\n'));
    }
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.CANVAS_STREAM_STOP, (e) => {
    setKeepAwake(e.sender, false);
  });
  ipcMain.handle(IPC_CHANNELS.VISION_STREAM_OPEN, (_e, opts: VisionStreamOpenOptions) => {
    openVisionStreamWindow({ withHud: opts?.withHud !== false });
  });
  ipcMain.handle(IPC_CHANNELS.VISION_STREAM_CLOSE, () => closeVisionStreamWindow());
  ipcMain.handle(IPC_CHANNELS.VISION_STREAM_REPORT, (e, next: CanvasStreamSnapshot) => reportVisionStream(e.sender, next));
  ipcMain.handle(IPC_CHANNELS.VISION_STREAM_GET, () => visionStreamSnapshot());
  ipcMain.handle(IPC_CHANNELS.CANVAS_STREAM_STATUS, (_e, path: string) =>
    CANVAS_STREAM_PATHS.includes(path) ? mediaEngine.publishStatus(path) : { publishing: false, readers: 0 });

  ipcMain.handle(IPC_CHANNELS.GUIDES_LOOKUP_RUNWAY, async (_e, a: unknown, b: unknown) => {
    const pt = (p: unknown) => {
      const o = p as { lat?: unknown; lon?: unknown } | null;
      return o && typeof o.lat === 'number' && typeof o.lon === 'number' && Number.isFinite(o.lat) && Number.isFinite(o.lon) ? { lat: o.lat, lon: o.lon } : null;
    };
    const pa = pt(a);
    const pb = pt(b);
    if (!pa || !pb) return null;
    try {
      return await lookupRunway(pa, pb);
    } catch (err) {
      console.warn('[runway-lookup]', err);
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.CAMERA_GIMBAL_COMMAND, async (_, vehicleKey: string, cmd: GimbalCommand): Promise<boolean> => {
    try {
      switch (cmd.kind) {
        case 'pitchyaw': {
          const deviceId = cmd.deviceId ?? 0;
          if (cmd.via === 'mount') {
            // Legacy/alt mounts driven via MAV_CMD_DO_MOUNT_CONTROL (205) with
            // absolute angle targeting: param1=pitch, param2=roll, param3=yaw,
            // param7=mode (2 = MAV_MOUNT_MODE_MAVLINK_TARGETING). No rate mode.
            return await sendCommandLongToVehicle(vehicleKey, 205, {
              param1: cmd.pitchDeg, param2: 0, param3: cmd.yawDeg, param7: 2,
            });
          }
          // MAV_CMD_DO_GIMBAL_MANAGER_PITCHYAW (1000). Absolute angles go in
          // param1/2; rates go in param3/4 with the angle params NaN. param7 =
          // gimbal device id (0 = all). param5 = manager flags (0 = default).
          if (cmd.rate) {
            return await sendCommandLongToVehicle(vehicleKey, 1000, {
              param1: NaN, param2: NaN, param3: cmd.pitchDeg, param4: cmd.yawDeg, param5: 0, param7: deviceId,
            });
          }
          return await sendCommandLongToVehicle(vehicleKey, 1000, {
            param1: cmd.pitchDeg, param2: cmd.yawDeg, param3: NaN, param4: NaN, param5: 0, param7: deviceId,
          });
        }
        case 'point-roi': {
          // MAV_CMD_DO_SET_ROI_LOCATION (195) as COMMAND_INT so lat/lon keep
          // full degE7 precision (a float COMMAND_LONG would lose ~metres).
          const target = resolveVehicleTarget(vehicleKey);
          if (!target) return false;
          const payload = serializeCommandInt({
            targetSystem: target.sysid,
            targetComponent: target.compid,
            frame: 0,        // MAV_FRAME_GLOBAL — z is AMSL metres
            command: 195,
            current: 0,
            autocontinue: 0,
            param1: cmd.deviceId ?? 0,  // gimbal device id (0 = all)
            param2: 0, param3: 0, param4: 0,
            x: Math.round(cmd.lat * 1e7),
            y: Math.round(cmd.lon * 1e7),
            z: cmd.alt,
          });
          const ackPromise = awaitCommandAck(195, 3000, target.sysid);
          const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
          await target.transport.write(packet);
          connectionState.packetsSent++;
          const ack = await ackPromise;
          if (ack !== 0) {
            sendLog(mainWindow, 'warn', `Set ROI was not accepted by sysid ${target.sysid}`, ack == null ? 'No COMMAND_ACK received' : `MAV_RESULT=${ack}`);
            return false;
          }
          return true;
        }
        case 'roi-none':
          // MAV_CMD_DO_SET_ROI_NONE (197) — release the ROI lock.
          return await sendCommandLongToVehicle(vehicleKey, 197, {});
        case 'retract':
          // MAV_CMD_DO_MOUNT_CONTROL (205), MAV_MOUNT_MODE_RETRACT (0) in param7.
          return await sendCommandLongToVehicle(vehicleKey, 205, { param7: 0 });
        case 'center':
          // DO_MOUNT_CONTROL, MAV_MOUNT_MODE_NEUTRAL (1).
          return await sendCommandLongToVehicle(vehicleKey, 205, { param7: 1 });
        default:
          return false;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Gimbal command failed (${cmd.kind})`, message);
      return false;
    }
  });

  ipcMain.handle(IPC_CHANNELS.CAMERA_CAMERA_COMMAND, async (_, vehicleKey: string, cmd: CameraCommand): Promise<boolean> => {
    try {
      if (cmd.kind === 'zoom') {
        // MAV_CMD_SET_CAMERA_ZOOM (531). param1 = ZOOM_TYPE (1 continuous, 2 range).
        return await sendCommandLongToVehicle(vehicleKey, 531, {
          param1: cmd.mode === 'range' ? 2 : 1, param2: cmd.value,
        });
      }
      // MAV_CMD_SET_CAMERA_FOCUS (532), same param convention.
      return await sendCommandLongToVehicle(vehicleKey, 532, {
        param1: cmd.mode === 'range' ? 2 : 1, param2: cmd.value,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Camera command failed (${cmd.kind})`, message);
      return false;
    }
  });

  // ==================== AUTO-RECONNECT LOGIC ====================
  // Handles automatic reconnection after expected reboots (EEPROM save, CLI save, etc.)

  /**
   * Check if auto-reconnect is pending
   */
  const isReconnectPending = (): boolean => pendingReconnect !== null;

  /**
   * Cancel reconnection and return to disconnected state
   */
  const cancelReconnect = (reason: string): void => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    pendingReconnect = null;
    resetMavlinkDiagCache();
    connectionState = {
      isConnected: false,
      isReconnecting: false,
      packetsReceived: 0,
      packetsSent: 0,
    };
    sendConnectionState(mainWindow);
    sendLog(mainWindow, 'warn', 'Reconnection cancelled', reason);
  };

  /** GCS heartbeats at 1 Hz until the vehicle's first heartbeat arrives and the regular ones take over. */
  const startEarlyGcsHeartbeat = (options: ConnectOptions): void => {
    const needed = (options.type === 'udp' && options.udpMode === 'client')
      || (options.type === 'tcp' && signingEnabled && signingKey !== null);
    if (!needed) return;
    const send = (): void => {
      // No MAVLink handler: the port is being asked for MSP.
      if (!currentTransport?.isOpen || !mavlinkDataHandler) return;
      const payload = serializeHeartbeat({
        type: 6, // MAV_TYPE_GCS
        autopilot: 8, // MAV_AUTOPILOT_INVALID
        baseMode: 0,
        customMode: 0,
        systemStatus: 4, // MAV_STATE_ACTIVE
        mavlinkVersion: 3,
      });
      sendMavlinkPacket(HEARTBEAT_ID, payload, HEARTBEAT_CRC_EXTRA)
        .then((pkt) => currentTransport?.write(pkt))
        .catch(() => { /* the next tick tries again */ });
    };
    send();
    if (gcsHeartbeatInterval) clearInterval(gcsHeartbeatInterval);
    gcsHeartbeatInterval = setInterval(send, 1000);
  };

  /**
   * Clear both heartbeat timers and any stale-link state. Call this from any
   * connection teardown path to avoid leaving orphan timers behind.
   */
  const clearHeartbeatTimers = (): void => {
    if (linkLivenessTimer) {
      clearInterval(linkLivenessTimer);
      linkLivenessTimer = null;
    }
    connectionState.isStale = false;
    connectionState.staleSince = undefined;
    connectionState.heartbeatQuiet = false;
  };

  /**
   * Force-disconnect the current link. Used when the grace period after a
   * stale link expires without heartbeats resuming.
   */
  const forceDisconnectStaleLink = (silentMs: number = HEARTBEAT_GRACE_MS): void => {
    if (!connectionState.isConnected) return;
    sendLog(mainWindow, 'warn', 'Vehicle link lost', `No data received for ${silentMs / 1000}s, disconnecting`);
    if (currentTransport?.isOpen) {
      currentTransport.close().catch(() => {});
    } else {
      cleanupMspConnection();
      clearHeartbeatTimers();
      if (gcsHeartbeatInterval) {
        clearInterval(gcsHeartbeatInterval);
        gcsHeartbeatInterval = null;
      }
      if (mavlinkBatchTimer) {
        clearTimeout(mavlinkBatchTimer);
        mavlinkBatchTimer = null;
        mavlinkTelemetryBatches = {};
      }
      currentTransport = null;
      mavlinkParser = null;
      resetMavlinkDiagCache();
      connectionState.isConnected = false;
      connectionState.isWaitingForHeartbeat = false;
      connectionState.isStale = false;
      connectionState.staleSince = undefined;
      // Renderer must see the reconnect intent in the SAME event as the
      // disconnect, or its store-wipe guard runs before the flag arrives.
      const willAutoReconnect = !suppressAutoReconnect && !!lastConnectOptions;
      if (willAutoReconnect) {
        connectionState.isReconnecting = true;
        connectionState.reconnectReason = t('main:ipc.linkLost');
      }
      sendLog(mainWindow, 'info', 'Connection closed');
      sendConnectionState(mainWindow);
      if (willAutoReconnect) scheduleAutoReconnect(t('main:ipc.linkLost'));
    }
  };

  /** Every valid decoded frame from the vehicle link counts as liveness. */
  const noteVehicleTraffic = (): void => {
    lastVehicleTrafficMs = Date.now();
    if (connectionState.isStale) {
      const downMs = connectionState.staleSince ? Date.now() - connectionState.staleSince : 0;
      connectionState.isStale = false;
      connectionState.staleSince = undefined;
      sendLog(mainWindow, 'info', 'Vehicle link recovered', downMs > 0 ? `Link was silent for ${(downMs / 1000).toFixed(1)}s` : undefined);
      sendConnectionState(mainWindow);
    }
  };

  const noteVehicleHeartbeat = (): void => {
    lastVehicleHeartbeatMs = Date.now();
    if (connectionState.heartbeatQuiet) {
      connectionState.heartbeatQuiet = false;
      sendLog(mainWindow, 'info', 'Vehicle heartbeat resumed');
      sendConnectionState(mainWindow);
    }
  };

  const checkLinkLiveness = (): void => {
    if (!connectionState.isConnected) return;
    const verdict = evaluateLinkLiveness({
      nowMs: Date.now(),
      lastTrafficMs: lastVehicleTrafficMs,
      lastHeartbeatMs: lastVehicleHeartbeatMs,
    });

    if (verdict.dead) {
      forceDisconnectStaleLink();
      return;
    }

    if (verdict.stale && !connectionState.isStale) {
      connectionState.isStale = true;
      connectionState.staleSince = Date.now();
      sendLog(mainWindow, 'warn', 'Vehicle link stale', `No data for ${HEARTBEAT_STALE_MS / 1000}s - link kept open, waiting for recovery`);
      sendConnectionState(mainWindow);
    }

    if (verdict.heartbeatQuiet !== !!connectionState.heartbeatQuiet) {
      connectionState.heartbeatQuiet = verdict.heartbeatQuiet;
      if (verdict.heartbeatQuiet) {
        sendLog(mainWindow, 'warn', 'Vehicle heartbeat quiet', 'Telemetry is flowing but no heartbeat is arriving - link kept up');
      }
      sendConnectionState(mainWindow);
    }
  };

  const startLinkLivenessWatchdog = (): void => {
    lastVehicleTrafficMs = Date.now();
    lastVehicleHeartbeatMs = Date.now();
    if (linkLivenessTimer) clearInterval(linkLivenessTimer);
    linkLivenessTimer = setInterval(checkLinkLiveness, 1000);
  };

  /**
   * Create the MAVLink data handler with backpressure support.
   * Reusable for both initial connection and reconnection.
   */
  // Everything the app does with one packet from the connected vehicle, whichever link brought it.
  // Only the original connection decides the shared signing state: every extra link has its own (link-signing.ts).
  const processPrimaryPacket = async (packet: MAVLinkPacket, fromOrigin = true): Promise<void> => {
            connectionState.packetsReceived++;
            noteVehicleTraffic();
            if (!(currentTransport instanceof TlogReplayTransport)) tlogRecorder.record(packet.buffer, packet.rxtime.getTime());

            // Detect signed incoming packets from FC. Only a CRC-checked packet counts: an
            // unknown msgid is unverified bytes, and its signed bit proves nothing.
            // Another ground station on the same proxy may sign with its own key, so only the vehicle counts.
            const fromVehicle = connectionState.systemId !== undefined
              ? packet.sysid === connectionState.systemId && packet.compid === (connectionState.componentId ?? packet.compid)
              : packet.msgid === 0 && isFromVehicle(packet.payload[4]!, packet.payload[5]!, packet);
            const firstSigned = !connectionState.fcSigning;
            const checkDue = signingCheck.failures < SIGNING_CHECK_FAILURES || Date.now() - signingCheck.lastAt >= SIGNING_RECHECK_MS;
            if (fromOrigin && packet.isSigned && packet.crcValidated && fromVehicle && (firstSigned || (!signingCheck.settled && checkDue))) {
              signingCheck.lastAt = Date.now();
              if (firstSigned) {
                connectionState.fcSigning = true;
                sendLog(mainWindow, 'info', 'FC is sending signed packets - MAVLink signing is active on the vehicle');
              }

              // Verify our key against the FC's signed packets on EVERY new connection.
              // This catches key mismatches when a proxy (mavproxy) overwrites the FC's key.
              // If the current key doesn't match, try ALL saved keys (like Mission Planner).
              // Must await so signing state is resolved BEFORE subsequent packets are sent.
              if (packet.signature) {
                try {
                  const packetDataWithoutSig = packet.buffer.slice(0, packet.buffer.length - MAVLINK_SIGNATURE_BLOCK_LEN);

                  const fcSysid = connectionState.systemId ?? packet.sysid;
                  const currentKeyFingerprint = signingKey ? signingFingerprint(signingKey) : null;

                  // Try current key first
                  let matchedKey: Uint8Array | null = null;
                  let matchedFingerprint: string | null = null;
                  const triedFingerprints: string[] = [];

                  if (signingKey && currentKeyFingerprint) {
                    triedFingerprints.push(currentKeyFingerprint);
                    const isValid = await verifySignature(signingKey, packetDataWithoutSig, packet.signature, true);
                    if (isValid) {
                      matchedKey = signingKey;
                      matchedFingerprint = currentKeyFingerprint;
                    }
                  }

                  // If current key didn't match, try saved keys - prioritize keys
                  // previously associated with this FC's sysid, skip current key (already tried)
                  if (!matchedKey && !signingCheck.activeKeyOnly && allSavedKeys.length > 0) {
                    const saved = signingStore.get('savedKeys') ?? [];
                    // Build priority order: keys matching this sysid first, then the rest
                    const indices = allSavedKeys.map((_, i) => i);
                    const rank = (i: number): number => (saved.some((k) => k.fingerprint === allSavedFingerprints[i] && k.systemIds?.includes(fcSysid)) ? 0 : 1);
                    indices.sort((a, b) => rank(a) - rank(b));

                    for (const idx of indices) {
                      const fp = allSavedFingerprints[idx]!;
                      // Skip if same as current key (already tried above)
                      if (fp === currentKeyFingerprint) continue;
                      triedFingerprints.push(fp);
                      const savedKey = allSavedKeys[idx]!;
                      const isValid = await verifySignature(savedKey, packetDataWithoutSig, packet.signature, true);
                      if (isValid) {
                        matchedKey = savedKey;
                        matchedFingerprint = fp;
                        break;
                      }
                    }
                  }

                  // Track whether signing state changed so we can re-trigger requests
                  const wasSigningEnabled = signingEnabled;

                  if (matchedKey) {
                    // Switch to the matched key (may be a different saved key)
                    if (matchedKey !== signingKey) {
                      signingKey = matchedKey;
                      saveSigningKey(matchedKey);
                      signingLinkId = signingStore.get('linkId') ?? 0;
                      const fp = matchedFingerprint!.slice(0, 8);
                      sendLog(mainWindow, 'info', `Auto-matched saved signing key ${fp}...`);
                    }
                    signingCheck.settled = true;
                    signingOffByMismatch = false;
                    signingEnabled = true;
                    signingKeyMismatch = false;
                    connectionState.signingEnabled = true;
                    const fingerprint = signingFingerprint(signingKey!);
                    sendLog(mainWindow, 'info', `MAVLink signing auto-enabled (key ${fingerprint}... verified against FC sysid=${fcSysid})`);
                    recordSigningEvent({
                      event: 'key-auto-matched',
                      actor: 'auto',
                      fingerprint: matchedFingerprint ?? fingerprint,
                      sysid: fcSysid,
                      transport: currentTransport?.portName,
                      detail: `Saved key verified against FC and signing auto-enabled${wasSigningEnabled ? '' : ' (was off)'}`,
                    });
                    // Associate this key with the FC's system ID for future fast-matching
                    if (matchedFingerprint) {
                      associateKeyWithSystem(matchedFingerprint, fcSysid);
                    }
                    safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
                  } else if (triedFingerprints.length > 0) {
                    signingCheck.failures++;
                    // One bad packet proves nothing, and later rechecks stay quiet until a key matches.
                    if (!signingCheck.activeKeyOnly && signingCheck.failures === SIGNING_CHECK_FAILURES) {
                      // Key mismatch - disable signing to prevent proxy errors.
                      if (signingEnabled) signingOffByMismatch = true;
                      signingEnabled = false;
                      signingKeyMismatch = true;
                      connectionState.signingEnabled = false;
                      const triedList = triedFingerprints.map(f => f.slice(0, 8) + '...').join(', ');
                      sendLog(mainWindow, 'warn',
                        `Signing key mismatch - tried ${triedFingerprints.length} key(s): [${triedList}], none matched FC sysid=${fcSysid}.`,
                        'Enter the correct passphrase, or paste the raw key (hex/base64) from Mission Planner in the Connection panel.'
                      );
                      recordSigningEvent({
                        event: 'key-mismatch',
                        actor: 'system',
                        sysid: fcSysid,
                        transport: currentTransport?.portName,
                        detail: `FC sends signed packets but none of ${triedFingerprints.length} saved key(s) matched`,
                      });
                      safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
                    }
                  } else if (firstSigned) {
                    sendLog(mainWindow, 'warn', 'Vehicle requires MAVLink signing but no key is configured. Set a signing passphrase in the Connection panel before connecting.');
                  }

                  // RACE CONDITION FIX: If signing state changed after connection was
                  // already established, initial requests (stream rates, FTP params) were
                  // sent with the wrong signing state and got dropped by the FC.
                  // Re-trigger them now with the corrected signing state.
                  if (signingEnabled !== wasSigningEnabled && connectionState.isConnected) {
                    sendLog(mainWindow, 'info', 'Signing state changed after connect - re-requesting streams and params');
                    setTimeout(async () => {
                      if (!currentTransport?.isOpen || !connectionState.isConnected) return;
                      await sendStreamRateRequests(mainWindow, currentTelemetrySpeed);
                    }, 500);
                    // Notify renderer to re-trigger param fetch
                    safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
                  }
                } catch {
                  // Non-critical - signing verification failed, continue without signing
                }
              }

              sendConnectionState(mainWindow);
            }

            // Handle heartbeat (msgid 0)
            if (packet.msgid === 0) {
              // MAVLink v2 reorders payload by size (largest first):
              // custom_mode(4) at offset 0, type(1) at offset 4, autopilot(1) at offset 5
              // Note: ArduPilot uses v2 byte order even with v1 packet framing
              const vehicleType = packet.payload[4]!;
              const autopilotType = packet.payload[5]!;

              // Skip heartbeats from non-vehicle components (companion computers, cameras, GCS, radios, etc.)
              // These send their own heartbeats but don't represent the actual vehicle
              if (!isFromVehicle(vehicleType, autopilotType, packet)) {
                sendLog(mainWindow, 'debug', `Ignoring heartbeat from non-vehicle component: ${VEHICLE_NAMES[vehicleType] || vehicleType} (sysid=${packet.sysid}, compid=${packet.compid})`);
                return;
              }

              // From the vehicle only: a v1 heartbeat of another ground station would turn signing off.
              if (fromOrigin) detectedMavlinkVersion = packet.isMavlink2 ? 2 : 1;

              if (connectionState.isConnected) {
                noteVehicleHeartbeat();
              }

              // Multi-vehicle shadow: mirror this vehicle into the registry,
              // keyed by (transport, sysid, compid) so a second vehicle or a
              // tracker never clobbers the primary. Auto-promote the first
              // discovered vehicle to active so single-vehicle behavior is
              // unchanged. Legacy connectionState reads below are untouched.
              if (primaryTransportId) {
                const discovered = connectionRegistry.recordHeartbeat(
                  primaryTransportId, packet.sysid, packet.compid, vehicleType,
                  packet.payload[5]!,
                );
                if (discovered) {
                  if (connectionRegistry.getActiveVehicleKey() === null) {
                    connectionRegistry.setActive(primaryTransportId, discovered.vehicle.key);
                    syncVehicleFocus(mainWindow);
                  }
                  if (discovered.isNew) {
                    safeSend(mainWindow, IPC_CHANNELS.COMMS_VEHICLE_DISCOVERED, toVehicleInfoIpc(discovered.vehicle));
                  }
                }
              }

              // First heartbeat from a real vehicle - connection confirmed!
              if (connectionState.isWaitingForHeartbeat) {
                if (heartbeatTimeout) {
                  clearTimeout(heartbeatTimeout);
                  heartbeatTimeout = null;
                }

                connectionState.isWaitingForHeartbeat = false;
                connectionState.isConnected = true;
                // A heartbeat means we're back: clear any reconnect-in-progress UI state.
                connectionState.isReconnecting = false;
                connectionState.reconnectAttempt = undefined;
                connectionState.protocol = 'mavlink';
                connectionState.systemId = packet.sysid;
                connectionState.componentId = packet.compid;
                connectionState.autopilot = AUTOPILOT_NAMES[autopilotType] || `Unknown (${autopilotType})`;
                connectionState.autopilotType = autopilotType;
                connectionState.firmware = autopilotType === 12 ? 'px4' : autopilotType === 3 ? 'ardupilot' : 'custom';
                connectionState.vehicleType = VEHICLE_NAMES[vehicleType] || `Unknown (${vehicleType})`;
                connectionState.mavType = vehicleType;
                connectionState.mavlinkVersion = detectedMavlinkVersion;
                connectionState.signingEnabled = signingEnabled;
                // (iNav SITL uses MSP - tracked separately.)
                connectionState.isSitl = linkIsOwnSitl();

                // PX4 needs a manual-control source before it arms cleanly or
                // enters stick modes; feed the SITL a neutral virtual joystick.
                if (connectionState.firmware === 'px4') startPx4ManualControlStream();
                else stopPx4ManualControlStream();

                sendLog(mainWindow, 'info', `Connected to ${connectionState.autopilot} ${connectionState.vehicleType}`, `System ID: ${packet.sysid}, Component ID: ${packet.compid}, MAVLink v${detectedMavlinkVersion}`);
                sendConnectionState(mainWindow);

                // Request AUTOPILOT_VERSION to get board UID for param history
                try {
                  const cmdPayload = serializeCommandLong({
                    targetSystem: packet.sysid,
                    targetComponent: packet.compid,
                    command: 512, // MAV_CMD_REQUEST_MESSAGE
                    confirmation: 0,
                    param1: MSG_AUTOPILOT_VERSION,
                    param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
                  });
                  // Use sendMavlinkPacket to apply signing when enabled
                  const pkt = await sendMavlinkPacket(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA);
                  await currentTransport!.write(pkt);
                } catch {
                  // Non-critical - boardUid will use fallback
                }

                // Start sending GCS heartbeats at 1Hz
                // ArduPilot requires GCS heartbeats to recognize us as a valid GCS
                const sysId = packet.sysid;
                const compId = packet.compid;
                const mavVer = detectedMavlinkVersion;

                const sendGcsHeartbeat = () => {
                  if (!currentTransport?.isOpen) return;
                  try {
                    const hbPayload = serializeHeartbeat({
                      type: 6, // MAV_TYPE_GCS
                      autopilot: 8, // MAV_AUTOPILOT_INVALID
                      baseMode: 0,
                      customMode: 0,
                      systemStatus: 4, // MAV_STATE_ACTIVE
                      mavlinkVersion: 3,
                    });
                    // Use sendMavlinkPacket to apply signing when enabled
                    sendMavlinkPacket(HEARTBEAT_ID, hbPayload, HEARTBEAT_CRC_EXTRA)
                      .then(pkt => (linkBond
                        ? Promise.allSettled(linkBond.allTransports().map((tr) => tr.write(pkt))).then(() => undefined)
                        : currentTransport?.write(pkt)))
                      .catch(() => {});
                  } catch {
                    // Non-critical
                  }
                };

                // SYSTEM_TIME on connect and every 60 s: a companion or FC with no RTC and no GPS fix
                // takes the ground station's clock to date its logs.
                let hbTick = 0;
                const sendGcsTick = () => {
                  sendGcsHeartbeat();
                  if (hbTick++ % 60 !== 0 || !currentTransport?.isOpen) return;
                  const timePayload = serializeSystemTime({
                    timeUnixUsec: BigInt(Date.now()) * 1000n,
                    timeBootMs: Math.floor(process.uptime() * 1000) >>> 0,
                  });
                  sendMavlinkPacket(SYSTEM_TIME_ID, timePayload, SYSTEM_TIME_CRC_EXTRA)
                    .then(pkt => (linkBond
                      ? Promise.allSettled(linkBond.allTransports().map((tr) => tr.write(pkt))).then(() => undefined)
                      : currentTransport?.write(pkt)))
                    .catch(() => {});
                };

                // Send first GCS heartbeat immediately
                sendGcsTick();
                if (gcsHeartbeatInterval) clearInterval(gcsHeartbeatInterval);
                gcsHeartbeatInterval = setInterval(sendGcsTick, 1000);

                // Start the link watchdog to detect the vehicle going offline
                startLinkLivenessWatchdog();

                // Request individual message streams via MAV_CMD_SET_MESSAGE_INTERVAL + REQUEST_DATA_STREAM
                // Uses stored speed preference from settings
                setTimeout(async () => {
                  const savedSpeed = (settingsStore.get('telemetrySpeed') as TelemetrySpeed | undefined) ?? 'normal';
                  // A simulator has no rates of its own: hands off would leave it with heartbeats only.
                  currentTelemetrySpeed = savedSpeed === 'fc' && linkIsOwnSitl() ? 'normal' : savedSpeed;
                  await sendStreamRateRequests(mainWindow, currentTelemetrySpeed);
                }, 1500);

                // Retry stream requests after 5s in case the FC wasn't ready the first time
                // ArduPilot may need 3-5 heartbeats before accepting a new GCS
                if (streamRateRetryTimeout) clearTimeout(streamRateRetryTimeout);
                streamRateRetryTimeout = setTimeout(async () => {
                  streamRateRetryTimeout = null;
                  if (!currentTransport?.isOpen || !connectionState.isConnected) return;
                  if (currentTelemetrySpeed === 'fc') return; // Nothing to retry, we never ask
                  sendLog(mainWindow, 'debug', 'Retrying stream rate requests');
                  await sendStreamRateRequests(mainWindow, currentTelemetrySpeed);
                }, 5000);
              }
            }

            // Parse telemetry data from known message types
            parseTelemetry(mainWindow, packet);
            if (packet.msgid === MSG_TERRAIN_REQUEST && currentTransport) void terrainUplink?.handleRequest(packet, currentTransport).catch((err) => console.warn('[terrain] uplink request failed:', err));
            // Answer TIMESYNC requests (tc1 == 0) with our clock in ns, ts1 echoed. A non-zero
            // tc1 is itself a reply, and our own packets are skipped, so two stations cannot loop.
            if (packet.msgid === TIMESYNC_ID && currentTransport?.isOpen
              && !(packet.sysid === gcsSysid && packet.compid === 190)) {
              // MAVLink 2 strips trailing zero bytes, so a small ts1 arrives short: pad to full length.
              const ts = new Uint8Array(18);
              ts.set(packet.payload.subarray(0, 18));
              const { tc1, ts1 } = deserializeTimesync(ts);
              // Bytes 16/17 are the target_system/target_component extension: 0 or us only
              const targetSys = ts[16]!;
              const targetComp = ts[17]!;
              if (tc1 === 0n && (targetSys === 0 || targetSys === gcsSysid) && (targetComp === 0 || targetComp === 190)) {
                const tsPayload = serializeTimesync({ tc1: BigInt(Date.now()) * 1000000n, ts1 });
                sendMavlinkPacket(TIMESYNC_ID, tsPayload, TIMESYNC_CRC_EXTRA)
                  .then(pkt => currentTransport?.write(pkt))
                  .catch(() => {});
              }
            }
            vehicleControl.notePacket(packet);

            // Broadcast raw frame to the renderer windows holding a live
            // onPacket subscription, batched into 50ms buckets (see
            // flushPacketBatch). PACKET_BATCH_MAX bounds memory if the flush
            // timer is starved by a busy event loop. The payload is COPIED
            // (typed array, one memcpy): the parser may reuse its buffer
            // before the batch flushes.
            queueRawPacket(mainWindow, packet);

            // Log packets (limit to not spam)
            if (connectionState.packetsReceived <= 10 || connectionState.packetsReceived % 100 === 0) {
              sendLog(mainWindow, 'packet', `MSG #${packet.msgid}`, `sysid=${packet.sysid} compid=${packet.compid} seq=${packet.seq} len=${packet.payload.length}`);
            }

            // Update packet count periodically
            if (connectionState.packetsReceived % 50 === 0) {
              sendConnectionState(mainWindow);
            }
  };
  bondPacketSink = (packet) => {
    // A packet the original connection missed: the phone relay never saw it either.
    mavlinkTee.forward(packet.buffer);
    phoneRelay.forward(packet.buffer);
    forwardPacketToUsbFeeds(packet.buffer);
    void processPrimaryPacket(packet, false).catch((err) => console.error('[link-bond] packet error:', err));
  };

  const createMavlinkDataHandler = (): ((data: Uint8Array) => Promise<void>) => {
    return async (data: Uint8Array) => {
      if (!mavlinkParser) return;

      // Second-screen tee: mirror the raw stream before any parsing so the
      // phone sees exactly what the radio delivered.
      mavlinkTee.forward(data);
      phoneRelay.forward(data);
      forwardToUsbFeeds(data);

      // Link Doctor: keep a raw sample of what arrived while we waited for a
      // heartbeat, so a failed connect can say what the port was speaking.
      if (connectionState.isWaitingForHeartbeat && linkDoctorSampleBytes < 4096) {
        linkDoctorSample.push(data);
        linkDoctorSampleBytes += data.length;
      }

      // BSOD FIX: Queue data and process with backpressure
      pendingMavlinkData.push(data);

      // Skip if already processing - prevents overlapping async loops
      if (processingMavlink) return;
      processingMavlink = true;

      try {
        while (pendingMavlinkData.length > 0) {
          const chunk = pendingMavlinkData.shift()!;

          for await (const packet of mavlinkParser.parse(chunk)) {
            if (linkBond && !linkBond.accept(BOND_ORIGIN_ID, packet)) continue;
            if (!linkBond) noteSingleLinkPacket(packet);
            await processPrimaryPacket(packet);
          }

          // BSOD FIX: Yield to event loop between chunks to prevent starvation
          if (pendingMavlinkData.length > 0) {
            await new Promise(r => setImmediate(r));
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.stack || err.message : JSON.stringify(err);
        console.error('[MAVLink] Data handler error:', msg);
        sendLog(mainWindow, 'error', `MAVLink processing error: ${msg}`);
      } finally {
        processingMavlink = false;
      }
    };
  };

  /**
   * Attempt MAVLink reconnection: set up parser/pipeline and wait for heartbeat.
   * Returns true if heartbeat received and connection restored.
   */
  const attemptMavlinkReconnect = async (transportDesc: string): Promise<boolean> => {
    // Clean up old MAVLink state
    cleanupTransportListeners();
    mavlinkParser = new MAVLinkParser();
    mavlinkParser.registerMessages(getAllMessageInfos());

    // Set up full MAVLink pipeline
    mavlinkDataHandler = createMavlinkDataHandler();
    currentTransport!.on('data', mavlinkDataHandler);

    // Multi-vehicle shadow: re-register the primary session after reconnect,
    // reusing the original connection's config.
    registerPrimarySession();

    // Set up error/close handlers
    transportErrorHandler = (error: Error) => {
      if (!isReconnectPending()) {
        console.error('Transport error:', error);
        sendLog(mainWindow, 'error', 'Transport error', error.message);
      }
      safeSend(mainWindow, 'connection:error', error.message);
    };
    currentTransport!.on('error', transportErrorHandler);

    transportCloseHandler = () => {
      // Another link of the vehicle is alive: it carries on, nothing to tear down.
      if (!isReconnectPending() && bondSurvivesOriginLoss()) return;
      if (heartbeatTimeout) {
        clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
      }
      clearHeartbeatTimers();
      if (isReconnectPending()) {
        // Pause GCS heartbeats during reconnect (will restart on new heartbeat)
        if (gcsHeartbeatInterval) {
          clearInterval(gcsHeartbeatInterval);
          gcsHeartbeatInterval = null;
        }
        if (streamRateRetryTimeout) {
          clearTimeout(streamRateRetryTimeout);
          streamRateRetryTimeout = null;
        }
        if (legacyStreamFallbackTimeout) {
          clearTimeout(legacyStreamFallbackTimeout);
          legacyStreamFallbackTimeout = null;
        }
        sessionRatesRequested = false; // Reboot resets the FC's in-RAM rates
        // Release the dead transport NOW. Keeping the old SerialPort instance
        // (and its fd) around while the board re-enumerates can leave the tty
        // node busy/zombied on macOS, so every reconnect open fails until a
        // manual connect closes it (8-minute stuck "Rebooting..." spinner).
        cleanupTransportListeners();
        try { if (currentTransport?.isOpen) currentTransport.close(); } catch { /* already gone */ }
        currentTransport = null;
        sendLog(mainWindow, 'info', 'Connection closed for reboot, will reconnect...');
        return;
      }
      // Unexpected close (e.g. physical USB disconnect) - full cleanup
      // so port watcher can restart and detect reconnected devices
      const wasConnected = connectionState.isConnected;
      cancelCalibration(t('main:ipc.fcDisconnected'));
      cleanupMspConnection();
      cleanupTransportListeners();
      if (gcsHeartbeatInterval) {
        clearInterval(gcsHeartbeatInterval);
        gcsHeartbeatInterval = null;
      }
      if (mavlinkBatchTimer) {
        clearTimeout(mavlinkBatchTimer);
        mavlinkBatchTimer = null;
        mavlinkTelemetryBatches = {};
      }
      if (legacyStreamFallbackTimeout) {
        clearTimeout(legacyStreamFallbackTimeout);
        legacyStreamFallbackTimeout = null;
      }
      sessionRatesRequested = false;
      lastAttitudeAtMs = 0;
      currentTransport = null;
      mavlinkParser = null;
      resetMavlinkDiagCache();
      resetHeartbeat();   // clear ArduDeck script-heartbeat state across FC swaps
      clearHeartbeatTimers();
      connectionState.isConnected = false;
      connectionState.isWaitingForHeartbeat = false;
      // Renderer must see the reconnect intent in the SAME event as the
      // disconnect, or its store-wipe guard runs before the flag arrives.
      const willAutoReconnect = wasConnected && !suppressAutoReconnect && !!lastConnectOptions;
      if (willAutoReconnect) {
        connectionState.isReconnecting = true;
        connectionState.reconnectReason = t('main:ipc.linkDropped');
      }
      sendLog(mainWindow, 'info', 'Connection closed');
      sendConnectionState(mainWindow);
      if (willAutoReconnect) scheduleAutoReconnect(t('main:ipc.linkDropped'));
    };
    currentTransport!.on('close', transportCloseHandler);

    // Signal heartbeat detection - the data handler will set isConnected when heartbeat arrives
    connectionState.isWaitingForHeartbeat = true;
    connectionState.fcSigning = false;
    prepareSigningForConnect();
    if (lastConnectOptions) startEarlyGcsHeartbeat(lastConnectOptions);
    connectionState.transport = transportDesc;
    connectionState.packetsReceived = 0;
    connectionState.packetsSent = 0;

    // Wait for MAVLink heartbeat with timeout
    const heartbeatReceived = await new Promise<boolean>((resolve) => {
      const checkInterval = setInterval(() => {
        if (connectionState.isConnected) {
          clearInterval(checkInterval);
          resolve(true);
        }
      }, 100);
      setTimeout(() => {
        clearInterval(checkInterval);
        resolve(false);
      }, 2500);
    });

    if (heartbeatReceived) {
      connectionState.isReconnecting = false;
      sendConnectionState(mainWindow);
      sendLog(mainWindow, 'info', 'Reconnected successfully!', `${connectionState.autopilot} ${connectionState.vehicleType}`);
      return true;
    }

    // Failed - clean up MAVLink pipeline
    cleanupTransportListeners();
    connectionState.isWaitingForHeartbeat = false;
    return false;
  };

  /**
   * Attempt to reconnect to the board
   */
  const attemptReconnect = async (): Promise<void> => {
    if (!pendingReconnect) return;

    const now = Date.now();
    const elapsed = now - pendingReconnect.startTime;

    // Check timeout
    if (elapsed > pendingReconnect.timeoutMs || pendingReconnect.attempt >= pendingReconnect.maxAttempts) {
      cancelReconnect('Reconnection timed out - board may need manual reconnection');
      return;
    }

    pendingReconnect.attempt++;
    connectionState.reconnectAttempt = pendingReconnect.attempt;
    sendConnectionState(mainWindow);

    // Unexpected-drop recovery backs off exponentially (1s..15s) and never gives up; a
    // known-reboot reconnect keeps its tight fixed cadence.
    const retryMs = pendingReconnect.auto
      ? Math.min(1000 * 2 ** Math.min(pendingReconnect.attempt - 1, 4), 15000)
      : 500;
    sendLog(mainWindow, 'info', pendingReconnect.auto
      ? `Reconnect attempt ${pendingReconnect.attempt}`
      : `Reconnect attempt ${pendingReconnect.attempt}/${pendingReconnect.maxAttempts}`);

    // Validate we have connection info (UDP has neither portPath nor host).
    if (!pendingReconnect.portPath && !pendingReconnect.host && pendingReconnect.options?.type !== 'udp') {
      cancelReconnect('No connection info available for reconnect');
      return;
    }

    try {
      if (pendingReconnect.portPath) {
        // Serial reconnection - check if the port is available, matching by USB identity so
        // a radio that re-enumerated to a new path (ttyUSB0 -> ttyUSB1) is still found.
        const ports = await listSerialPorts();
        let portAvailable = ports.some(p => p.path === pendingReconnect!.portPath);
        if (!portAvailable && lastSerialUsbId && (lastSerialUsbId.serialNumber || lastSerialUsbId.vendorId)) {
          const match = ports.find(p =>
            p.vendorId === lastSerialUsbId!.vendorId
            && p.productId === lastSerialUsbId!.productId
            && (!lastSerialUsbId!.serialNumber || p.serialNumber === lastSerialUsbId!.serialNumber));
          if (match) {
            sendLog(mainWindow, 'info', `Radio re-enumerated to ${match.path}, reconnecting there`);
            pendingReconnect.portPath = match.path;
            if (pendingReconnect.options) pendingReconnect.options.port = match.path;
            portAvailable = true;
          }
        }

        if (!portAvailable) {
          // Info, not debug: an invisible reason is exactly how the stuck
          // "Rebooting..." spinner went undiagnosable in the field.
          sendLog(mainWindow, 'info', `Port ${pendingReconnect.portPath} not available yet, retrying in ${retryMs}ms...`);
          reconnectTimer = setTimeout(() => attemptReconnect(), retryMs);
          return;
        }

        // Drop any stale transport left from the pre-reboot session before
        // re-opening the port (an fd still open on it reads as busy).
        if (currentTransport) {
          try { if (currentTransport.isOpen) currentTransport.close(); } catch { /* ignore */ }
          currentTransport = null;
        }

        // Port is back - attempt connection
        const transport = new SerialTransport(pendingReconnect.portPath, {
          baudRate: pendingReconnect.baudRate || 115200,
          dtrEnable: pendingReconnect.options?.holdLinesHigh === true,
          rtsEnable: pendingReconnect.options?.holdLinesHigh === true,
          rtscts: pendingReconnect.options?.flowControl === true,
          diagnostics: (m) => sendLog(mainWindow, 'debug', `[Serial] ${m}`),
        });

        await transport.open();
        currentTransport = transport;

        if (pendingReconnect.protocol === 'mavlink') {
          // MAVLink reconnection - set up full pipeline and wait for heartbeat
          connectionState.portPath = pendingReconnect.portPath;
          const connected = await attemptMavlinkReconnect(
            `${pendingReconnect.portPath} @ ${pendingReconnect.baudRate || 115200}`
          );
          if (connected) {
            pendingReconnect = null;
            return;
          }
        } else {
          // Re-detect MSP protocol
          const mspInfo = await tryMspDetection(currentTransport, mainWindow);
          if (mspInfo) {
            const vehicleType = await getMspVehicleType(mspInfo.fcVariant) || 'Unknown';

            connectionState = {
              isConnected: true,
              isReconnecting: false,
              protocol: 'msp',
              transport: 'serial',
              connectionType: 'serial',
              portPath: pendingReconnect.portPath,
              fcVariant: mspInfo.fcVariant,
              fcVersion: mspInfo.fcVersion,
              boardId: mspInfo.boardId,
              apiVersion: mspInfo.apiVersion,
              autopilot: mspInfo.fcVariant,
              vehicleType,
              isLegacyBoard: isLegacyMspBoard(mspInfo.fcVariant, mspInfo.fcVersion),
              packetsReceived: 0,
              packetsSent: 0,
            };

            // Setup transport handlers for the new connection
            setupReconnectTransportHandlers(transport);

            sendConnectionState(mainWindow);
            sendLog(mainWindow, 'info', 'Reconnected successfully!', `${mspInfo.fcVariant} ${mspInfo.fcVersion}`);

            pendingReconnect = null;
            return;
          }
        }
      } else if (pendingReconnect.host) {
        // TCP reconnection (SITL)
        // Check if this was a SITL connection and BOTH SITL flavours are gone.
        // Either one being alive on TCP 5760 means the reconnect target is
        // valid - cancelling on iNav-only check would kill ArduPilot SITL
        // reconnects (and vice versa).
        if (
          pendingReconnect.host === '127.0.0.1'
          && pendingReconnect.tcpPort === 5760
          && !sitlProcess.isRunning
          && !ardupilotSitlProcess.isRunning
        ) {
          cancelReconnect('SITL is no longer running - reconnection cancelled');
          return;
        }

        const transport = new TcpTransport({
          host: pendingReconnect.host,
          port: pendingReconnect.tcpPort || 5760,
        });

        await transport.open();
        currentTransport = transport;

        if (pendingReconnect.protocol === 'mavlink') {
          // MAVLink reconnection over TCP
          const connected = await attemptMavlinkReconnect(
            `TCP ${pendingReconnect.host}:${pendingReconnect.tcpPort || 5760}`
          );
          if (connected) {
            // MAVLink reconnect path → ArduPilot SITL is the relevant flavour.
            connectionState.isSitl = linkIsOwnSitl();
            pendingReconnect = null;
            return;
          }
        } else {
          const mspInfo = await tryMspDetection(currentTransport, mainWindow);
          if (mspInfo) {
            const vehicleType = await getMspVehicleType(mspInfo.fcVariant) || 'Unknown';

            connectionState = {
              isConnected: true,
              isReconnecting: false,
              protocol: 'msp',
              transport: 'tcp',
              connectionType: 'tcp',
              fcVariant: mspInfo.fcVariant,
              fcVersion: mspInfo.fcVersion,
              boardId: mspInfo.boardId,
              apiVersion: mspInfo.apiVersion,
              autopilot: mspInfo.fcVariant,
              vehicleType,
              isLegacyBoard: isLegacyMspBoard(mspInfo.fcVariant, mspInfo.fcVersion),
              // MSP reconnect path → iNav SITL is the relevant flavour.
              isSitl: sitlProcess.isRunning,
              packetsReceived: 0,
              packetsSent: 0,
            };

            setupReconnectTransportHandlers(transport);

            sendConnectionState(mainWindow);
            sendLog(mainWindow, 'info', 'Reconnected successfully!', `${mspInfo.fcVariant} ${vehicleType}`);

            pendingReconnect = null;
            return;
          }
        }
      } else if (pendingReconnect.options?.type === 'udp') {
        // UDP reconnection (rebind the socket). Reached after the heartbeat watchdog
        // force-closes a silent UDP link, or if the socket errors.
        const o = pendingReconnect.options;
        const transport = o.udpMode === 'client' && o.udpRemoteHost && o.udpRemotePort
          ? new UdpTransport(linkClient.endpoint(o))
          : new UdpTransport({ localPort: o.udpPort ?? 14550 });

        await transport.open();
        currentTransport = transport;

        const name = o.udpMode === 'client'
          ? `UDP client ${o.udpRemoteHost}:${o.udpRemotePort}`
          : `UDP :${o.udpPort ?? 14550}`;

        if (pendingReconnect.protocol === 'mavlink') {
          const connected = await attemptMavlinkReconnect(name);
          if (connected) {
            pendingReconnect = null;
            return;
          }
        } else {
          const mspInfo = await tryMspDetection(currentTransport, mainWindow);
          if (mspInfo) {
            const vehicleType = await getMspVehicleType(mspInfo.fcVariant) || 'Unknown';
            connectionState = {
              isConnected: true,
              isReconnecting: false,
              protocol: 'msp',
              transport: 'udp',
              connectionType: 'udp',
              fcVariant: mspInfo.fcVariant,
              fcVersion: mspInfo.fcVersion,
              boardId: mspInfo.boardId,
              apiVersion: mspInfo.apiVersion,
              autopilot: mspInfo.fcVariant,
              vehicleType,
              isLegacyBoard: isLegacyMspBoard(mspInfo.fcVariant, mspInfo.fcVersion),
              packetsReceived: 0,
              packetsSent: 0,
            };
            setupReconnectTransportHandlers(transport);
            sendConnectionState(mainWindow);
            sendLog(mainWindow, 'info', 'Reconnected successfully!', `${mspInfo.fcVariant} ${vehicleType}`);
            pendingReconnect = null;
            return;
          }
        }
      }

      // Protocol detection failed - close and retry
      sendLog(mainWindow, 'info', 'Reconnect: link opened but no heartbeat/protocol yet, retrying...');
      currentTransport?.close();
      currentTransport = null;
      reconnectTimer = setTimeout(() => attemptReconnect(), retryMs);

    } catch (err) {
      // Never retry silently: a busy tty (stale fd) or open error looping
      // invisibly is indistinguishable from a hang for the operator.
      sendLog(mainWindow, 'warn', 'Reconnect attempt failed', err instanceof Error ? err.message : String(err));
      // Clean up any partially opened transport
      if (currentTransport) {
        try {
          if (currentTransport.isOpen) {
            currentTransport.close();
          }
        } catch {
          // Ignore close errors
        }
      }
      currentTransport = null;
      reconnectTimer = setTimeout(() => attemptReconnect(), retryMs);
    }
  };

  /**
   * Setup transport handlers after successful reconnection
   */
  const setupReconnectTransportHandlers = (transport: Transport): void => {
    // Clean up any existing handlers first
    cleanupTransportListeners();

    // Setup error handler - don't spam during reconnect
    transportErrorHandler = (error: Error) => {
      if (!isReconnectPending()) {
        console.error('Transport error:', error);
        sendLog(mainWindow, 'error', 'Transport error', error.message);
      }
      safeSend(mainWindow, 'connection:error', error.message);
    };
    transport.on('error', transportErrorHandler);

    // Setup close handler (reuse same logic as initial connection)
    transportCloseHandler = () => {
      // Another link of the vehicle is alive: it carries on, nothing to tear down.
      if (!isReconnectPending() && bondSurvivesOriginLoss()) return;
      if (heartbeatTimeout) {
        clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
      }

      clearHeartbeatTimers();

      // Check if this is an expected close (reboot in progress)
      if (isReconnectPending()) {
        if (gcsHeartbeatInterval) {
          clearInterval(gcsHeartbeatInterval);
          gcsHeartbeatInterval = null;
        }
        if (streamRateRetryTimeout) {
          clearTimeout(streamRateRetryTimeout);
          streamRateRetryTimeout = null;
        }
        if (legacyStreamFallbackTimeout) {
          clearTimeout(legacyStreamFallbackTimeout);
          legacyStreamFallbackTimeout = null;
        }
        sessionRatesRequested = false; // Reboot resets the FC's in-RAM rates
        // Release the dead transport NOW (see the matching branch in the
        // initial-connect close handler for why: stale fd = busy tty).
        cleanupTransportListeners();
        try { if (currentTransport?.isOpen) currentTransport.close(); } catch { /* already gone */ }
        currentTransport = null;
        sendLog(mainWindow, 'info', 'Connection closed for reboot, will reconnect...');
        return; // Don't update state - reconnect logic handles it
      }

      // Unexpected close (e.g. physical USB disconnect) - full cleanup
      // so port watcher can restart and detect reconnected devices
      cancelCalibration(t('main:ipc.fcDisconnected'));
      cleanupMspConnection();
      cleanupTransportListeners();
      if (gcsHeartbeatInterval) {
        clearInterval(gcsHeartbeatInterval);
        gcsHeartbeatInterval = null;
      }
      if (mavlinkBatchTimer) {
        clearTimeout(mavlinkBatchTimer);
        mavlinkBatchTimer = null;
        mavlinkTelemetryBatches = {};
      }
      const wasConnected = connectionState.isConnected;
      currentTransport = null;
      mavlinkParser = null;
      resetMavlinkDiagCache();
      connectionState.isConnected = false;
      connectionState.isWaitingForHeartbeat = false;
      sendLog(mainWindow, 'info', 'Connection closed');
      sendConnectionState(mainWindow);
      // The link was up and dropped on its own: recover it automatically.
      if (wasConnected && !suppressAutoReconnect && lastConnectOptions) scheduleAutoReconnect(t('main:ipc.linkDropped'));
    };
    transport.on('close', transportCloseHandler);
  };

  /**
   * Schedule auto-reconnect after an expected reboot operation.
   * Call this BEFORE sending the reboot command.
   */
  const scheduleReconnect = (options: {
    reason: string;
    delayMs: number; // Wait time before first reconnect attempt (board reboot time)
    timeoutMs?: number; // Total time to keep trying (default 5000ms)
    maxAttempts?: number; // Max connection attempts (default 10)
  }): void => {
    const { reason, delayMs, timeoutMs = 5000, maxAttempts = 10 } = options;

    // Cancel any existing reconnect
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    // Where to dial is decided by `resolveReconnectTarget`, which is a pure function so the
    // rule it encodes can be tested: `connectionState` is only populated WHILE connected, so a
    // reconnect scheduled after the link has already gone must fall back to the options the
    // user last connected with. See that module for what happened when it did not.
    const target = resolveReconnectTarget(connectionState, lastConnectOptions);
    pendingReconnect = {
      reason,
      portPath: target.portPath,
      host: target.host,
      options: target.options,
      tcpPort: target.tcpPort,
      protocol: target.protocol,
      baudRate: target.baudRate,
      startTime: Date.now() + delayMs, // Start timing from after initial delay
      attempt: 0,
      maxAttempts,
      timeoutMs,
    };

    // Update UI immediately
    connectionState.isReconnecting = true;
    connectionState.reconnectReason = reason;
    connectionState.reconnectAttempt = 0;
    connectionState.reconnectMaxAttempts = maxAttempts;
    sendConnectionState(mainWindow);

    sendLog(mainWindow, 'info', `Reconnect scheduled: ${reason}`, `Will attempt in ${delayMs}ms`);

    // Schedule first attempt after delay
    reconnectTimer = setTimeout(() => attemptReconnect(), delayMs);
  };

  /**
   * Schedule recovery from an UNEXPECTED link drop (signal loss, power cycle, cable unplug).
   * Unlike scheduleReconnect (built for a known board reboot), this re-dials the exact link
   * the user last connected with - serial / TCP / UDP - using exponential backoff and
   * effectively never giving up, so a vehicle that comes back is picked up automatically.
   * No-op if there's nothing to reconnect to or a reconnect is already running.
   */
  const scheduleAutoReconnect = (reason: string): void => {
    if (!lastConnectOptions || suppressAutoReconnect || isReconnectPending()) return;
    // A CRSF link has no protocol handshake to redo: the listening socket stays
    // bound and the link comes back by itself when frames resume. Running it
    // through the MAVLink/MSP reconnect machinery would only probe MSP at it.
    if (lastConnectOptions.protocol === 'crsf') return;
    const o = lastConnectOptions;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }

    const tcpPortNum = typeof o.tcpPort === 'string' ? parseInt(o.tcpPort, 10) : o.tcpPort;
    pendingReconnect = {
      reason,
      options: o,
      auto: true,
      portPath: o.type === 'serial' ? o.port : undefined,
      host: o.type === 'tcp' ? o.host : undefined,
      tcpPort: tcpPortNum,
      protocol: (lastLinkProtocol ?? o.protocol) === 'msp' ? 'msp' : 'mavlink',
      baudRate: o.baudRate ?? 115200,
      startTime: Date.now(),
      attempt: 0,
      maxAttempts: Number.MAX_SAFE_INTEGER,
      timeoutMs: Number.MAX_SAFE_INTEGER,
    };

    connectionState.isReconnecting = true;
    connectionState.reconnectReason = reason;
    connectionState.reconnectAttempt = 0;
    sendConnectionState(mainWindow);
    sendLog(mainWindow, 'warn', 'Link lost - reconnecting automatically', reason);

    reconnectTimer = setTimeout(() => attemptReconnect(), 1000);
  };

  // Export scheduleReconnect for use by MSP handlers
  // We'll make it available via a global reference since MSP handlers are in separate file
  (globalThis as Record<string, unknown>).__ardudeck_scheduleReconnect = scheduleReconnect;
  // MSP has no heartbeat: its poll loop reports a silent link here
  (globalThis as Record<string, unknown>).__ardudeck_linkLost = (silentMs: number) => {
    if (!isReconnectPending()) forceDisconnectStaleLink(silentMs);
  };

  // IPC handler to cancel reconnection (user requested)
  ipcMain.handle(IPC_CHANNELS.RECONNECT_CANCEL, async (): Promise<void> => {
    cancelReconnect('Cancelled by user');
  });

  // ==================== END AUTO-RECONNECT LOGIC ====================

  // Connect to a device
  const udpVehicleWatch = isOsManaged() ? null : startUdpVehicleWatch({
    port: 14550,
    isBusy: () => !!currentTransport?.isOpen || connectionRegistry.hasAnyTransport(),
  });
  ipcMain.handle(IPC_CHANNELS.UDP_VEHICLE_SEEN, () => udpVehicleWatch?.current() ?? null);
  app.once('before-quit', () => udpVehicleWatch?.stop());

  ipcMain.handle(IPC_CHANNELS.COMMS_CONNECT, async (_, options: ConnectOptions): Promise<boolean> => {
    udpVehicleWatch?.pause();
    await stopMotorTest(1500);
    // On ArduDeck OS the system owns the vehicle link: the app may only attach
    // to it. Opening the radio, a serial port or UDP 14550 directly would fight
    // the link service for the same hardware and port.
    if (isOsManaged() && !isAllowedOnArduDeckOs(options)) {
      sendLog(mainWindow, 'warn', t('main:ardudeckOs.connectBlocked'));
      return false;
    }
    // Claim this connect attempt. Any older attempt still in flight will see a
    // newer generation at its next checkpoint and abandon itself, so we never
    // end up with two sockets racing to the same target.
    const myConnectGeneration = ++connectGeneration;

    linkClient.attach(options.type === 'udp' ? options.linkStation : undefined);

    // Cancel any pending auto-reconnect (user is manually connecting)
    if (pendingReconnect) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      pendingReconnect = null;
      connectionState.isReconnecting = false;
    }

    // Remember how to re-dial this exact link so an unexpected drop (signal loss, power
    // cycle, cable unplug) recovers on its own. Capturing the serial port's USB identity
    // lets reconnect find the device even if it re-enumerates to a different path.
    lastConnectOptions = { ...options };
    lastLinkProtocol = undefined;
    connectedViaOs = false;
    suppressAutoReconnect = false;
    lastSerialUsbId = null;
    // The operator picked this port for the main connection: a production bay holding it lets go.
    if (options.type === 'serial' && options.port) await releaseProductionPort(options.port);
    if (options.type === 'serial' && options.port) {
      void listSerialPorts()
        .then((ports) => {
          const m = ports.find((p) => p.path === options.port);
          lastSerialUsbId = m ? { vendorId: m.vendorId, productId: m.productId, serialNumber: m.serialNumber } : null;
        })
        .catch(() => { lastSerialUsbId = null; });
    }

    // Clear any existing heartbeat timeout
    if (heartbeatTimeout) {
      clearTimeout(heartbeatTimeout);
      heartbeatTimeout = null;
    }

    // BSOD FIX: Clean up existing listeners before closing
    cleanupTransportListeners();

    // A new link means the old virtual joystick must not keep transmitting.
    stopPx4ManualControlStream();
    clearPx4MotorTestTimers();

    // Disconnect existing connection. Close unconditionally, not only when
    // isOpen: a UDP transport whose open() failed (or whose error path fired)
    // can report isOpen=false while its socket still holds the port, and
    // skipping close here is how the app EADDRINUSE-blocks its own reconnect.
    if (currentTransport) {
      try { await currentTransport.close(); } catch { /* already gone */ }
    }
    currentTransport = null;

    // BSOD FIX: Wait for driver to fully release port resources
    // Windows USB-serial drivers (CH340, CP210x, FTDI) need time to cleanup.
    // TCP/UDP have no such driver, and adding the delay there only widens the
    // window where a connect retry can race in against a slow-starting SITL.
    if (options.type === 'serial') {
      await new Promise(r => setTimeout(r, 500));
    }

    // A newer connect attempt arrived during the settle delay. Abandon this one
    // before opening a socket, so only the latest attempt ever dials the target.
    if (myConnectGeneration !== connectGeneration) {
      sendLog(mainWindow, 'info', 'Connection attempt superseded by a newer request; abandoning the stale one.');
      return false;
    }

    try {
      // Create appropriate transport
      let transportName = '';
      switch (options.type) {
        case 'serial':
          if (!options.port) throw new Error(t('main:ipc.portRequired'));
          // DTR and RTS stay low unless the user holds them high: either line resets ESP32 wiring
          // (ELRS TX modules). Radios on RTS/CTS use the flow-control option, where the driver owns RTS.
          currentTransport = new SerialTransport(options.port, {
            baudRate: options.baudRate ?? 115200,
            dtrEnable: options.holdLinesHigh === true,
            rtsEnable: options.holdLinesHigh === true,
            rtscts: options.flowControl === true,
            // Debug-level: visible with "Show debug logs", for USB issues like ELRS modules rebooting on connect.
            diagnostics: (m) => sendLog(mainWindow, 'debug', `[Serial] ${m}`),
          });
          transportName = `${options.port} @ ${options.baudRate ?? 115200}${options.flowControl ? ' RTS/CTS' : ''}`;
          break;
        case 'tcp':
          if (!options.host || !options.tcpPort) throw new Error(t('main:ipc.hostPortRequired'));
          currentTransport = new TcpTransport({
            host: options.host,
            port: options.tcpPort,
          });
          transportName = `TCP ${options.host}:${options.tcpPort}`;
          break;
        case 'udp':
          if (options.udpMode === 'client') {
            if (!options.udpRemoteHost || !options.udpRemotePort) throw new Error(t('main:ipc.udpRemoteRequired'));
            // Bind to a fixed local port (default 14550). ArduPilot UDPIN
            // latches the source IP+port of the first packet it receives and
            // replies there for the lifetime of the link; using an ephemeral
            // port (0) breaks reconnects because the new source port doesn't
            // match the one the FC cached. See issue #86.
            const endpoint = linkClient.endpoint(options);
            const clientLocalPort = endpoint.localPort;
            currentTransport = new UdpTransport(endpoint);
            connectedViaOs = isOsLinkEndpoint(options.udpRemoteHost, options.udpRemotePort);
            transportName = connectedViaOs
              ? t('main:ardudeckOs.transportName')
              : `UDP client ${options.udpRemoteHost}:${options.udpRemotePort}${options.linkStation ? '' : ` (local :${clientLocalPort})`}`;
          } else {
            currentTransport = new UdpTransport({
              localPort: options.udpPort ?? 14550,
            });
            transportName = `UDP :${options.udpPort ?? 14550}`;
          }
          break;
        case 'replay': {
          if (!options.replayPath) throw new Error(t('main:ipc.replayFileRequired'));
          const replay = new TlogReplayTransport(options.replayPath);
          replay.setStatusListener((status) => safeSend(mainWindow, IPC_CHANNELS.TLOG_REPLAY_STATUS, status));
          currentTransport = replay;
          // A replay that ends or is closed must never redial.
          suppressAutoReconnect = true;
          transportName = t('main:ipc.replayTransportName', { file: replay.portName });
          break;
        }
        default:
          throw new Error(`Invalid connection type: ${options.type ?? 'undefined'}. Must be 'serial', 'tcp', 'udp' or 'replay'.`);
      }

      // Defensive check - should never happen after the switch, but prevents null access
      if (!currentTransport) {
        throw new Error('Failed to create transport - this should not happen');
      }

      // Hold our own reference: a newer connect may reassign currentTransport
      // while this socket is opening, and we must be able to tear down exactly
      // the socket this attempt created (not the winner's).
      const thisTransport = currentTransport;

      sendLog(mainWindow, 'info', `Opening ${transportName}...`);

      // Create parser
      mavlinkParser = new MAVLinkParser();
      mavlinkParser.registerMessages(getAllMessageInfos());

      // BSOD FIX: MAVLink data handler with backpressure to prevent event loop starvation
      // Stored at module level so we can properly remove it on disconnect
      mavlinkDataHandler = createMavlinkDataHandler();

      // Setup data handler
      currentTransport.on('data', mavlinkDataHandler);

      // BSOD FIX: Store handler references for proper cleanup
      transportErrorHandler = (error: Error) => {
        // Don't spam logs during reconnection attempts
        if (!isReconnectPending()) {
          console.error('Transport error:', error);
          sendLog(mainWindow, 'error', 'Transport error', error.message);
        }
        safeSend(mainWindow, 'connection:error', error.message);
      };
      currentTransport.on('error', transportErrorHandler);

      // BSOD FIX: Store handler references for proper cleanup
      transportCloseHandler = () => {
        // Another link of the vehicle is alive: it carries on, nothing to tear down.
        if (!isReconnectPending() && bondSurvivesOriginLoss()) return;
        if (heartbeatTimeout) {
          clearTimeout(heartbeatTimeout);
          heartbeatTimeout = null;
        }

        clearHeartbeatTimers();

        // Check if this is an expected close (reboot in progress)
        if (isReconnectPending()) {
          // Release the dead transport NOW (stale fd = busy tty on macOS).
          cleanupTransportListeners();
          try { if (currentTransport?.isOpen) currentTransport.close(); } catch { /* already gone */ }
          currentTransport = null;
          sendLog(mainWindow, 'info', 'Connection closed for reboot, will reconnect...');
          return; // Don't update state - reconnect logic handles it
        }

        // Unexpected close (e.g. physical USB disconnect) - full cleanup
        // so port watcher can restart and detect reconnected devices
        cancelCalibration(t('main:ipc.fcDisconnected'));
        cleanupMspConnection();
        cleanupTransportListeners();
        if (mavlinkBatchTimer) {
          clearTimeout(mavlinkBatchTimer);
          mavlinkBatchTimer = null;
          mavlinkTelemetryBatches = {};
        }
        // Stop the GCS heartbeat sender. The route-punch path (#86, #88)
        // can start this BEFORE we receive the FC's first heartbeat, so
        // it must be cleared even on early-close to avoid a leaked
        // interval ticking forever against a null transport.
        if (gcsHeartbeatInterval) {
          clearInterval(gcsHeartbeatInterval);
          gcsHeartbeatInterval = null;
        }
        const wasConnected = connectionState.isConnected;
        currentTransport = null;
        mavlinkParser = null;
        resetMavlinkDiagCache();
        connectionState.isConnected = false;
        connectionState.isWaitingForHeartbeat = false;
        sendLog(mainWindow, 'info', 'Connection closed');
        sendConnectionState(mainWindow);
        // The link was up and dropped on its own: recover it automatically.
        if (wasConnected && !suppressAutoReconnect && lastConnectOptions) scheduleAutoReconnect(t('main:ipc.linkDropped'));
      };
      currentTransport.on('close', transportCloseHandler);

      // Open connection
      await currentTransport.open();

      // A newer connect superseded us while this socket was opening. Tear this
      // orphan down rather than leave a second live socket fighting for the FC's
      // single-client TCP serial port. Detach listeners first so this close does
      // not run the shared close handler and clobber the winner's module state.
      if (myConnectGeneration !== connectGeneration) {
        // BaseTransport extends EventEmitter; detach listeners so this orphan's
        // close does not run the shared close handler against the winner's state.
        const emitter = thisTransport as { removeAllListeners?: () => void };
        try { emitter.removeAllListeners?.(); } catch { /* ignore */ }
        try { await thisTransport.close(); } catch { /* ignore */ }
        sendLog(mainWindow, 'info', 'Connection attempt superseded while opening; closed the stale socket.');
        return false;
      }

      // CRSF: the one-way telemetry stream an ELRS TX backpack broadcasts over
      // WiFi. There is nothing to detect and nothing to ask for, so the link is
      // "up" exactly while the aircraft's frames keep arriving.
      if (options.protocol === 'crsf') {
        if (mavlinkDataHandler) {
          currentTransport.off('data', mavlinkDataHandler as (...args: unknown[]) => void);
        }
        mavlinkParser = null;
        mavlinkDataHandler = null;

        const receiver = new CrsfReceiver();
        crsfReceiver = receiver;
        crsfDataHandler = (data: Uint8Array) => {
          const decoded = receiver.feed(data, Date.now());
          if (decoded > 0) connectionState.packetsReceived = (connectionState.packetsReceived ?? 0) + decoded;
        };
        currentTransport.on('data', crsfDataHandler);

        connectionState = {
          isConnected: false,
          isWaitingForHeartbeat: true,
          protocol: 'crsf',
          transport: transportName,
          connectionType: options.type,
          packetsReceived: 0,
          packetsSent: 0,
        };
        sendConnectionState(mainWindow);
        sendLog(
          mainWindow,
          'info',
          'Listening for CRSF telemetry...',
          `${transportName}. Read-only link: no missions, parameters or commands. For two-way control switch the ELRS link mode to MAVLink and connect as MAVLink.`,
        );

        crsfTimer = setInterval(() => {
          if (crsfReceiver !== receiver) return;
          const live = !receiver.isStale(Date.now());
          if (live !== connectionState.isConnected) {
            connectionState.isConnected = live;
            connectionState.isWaitingForHeartbeat = !live;
            sendConnectionState(mainWindow);
            sendLog(
              mainWindow,
              live ? 'info' : 'warn',
              live ? 'CRSF telemetry received' : 'CRSF telemetry stopped',
              receiver.linkLine() ?? undefined,
            );
          }
          const batch = receiver.batch();
          if (Object.keys(batch).length > 0) {
            safeSend(mainWindow, IPC_CHANNELS.TELEMETRY_BATCH, batch);
          }
        }, CRSF_BATCH_INTERVAL_MS);

        return true;
      }

      // If protocol is forced to MSP, skip MAVLink detection entirely
      if (options.protocol === 'msp') {
        sendLog(mainWindow, 'info', `Port opened, using MSP protocol (forced)...`);

        // Remove the MAVLink data handler that was attached above (line ~1589)
        // Without this, the closure stays attached and fires on every serial byte chunk
        if (mavlinkDataHandler) {
          currentTransport.off('data', mavlinkDataHandler as (...args: unknown[]) => void);
        }
        mavlinkParser = null;
        mavlinkDataHandler = null;

        // Set state to connecting (NOT waiting for heartbeat)
        connectionState = {
          isConnected: false,
          isWaitingForHeartbeat: false,
          transport: transportName,
          connectionType: options.type,
          packetsReceived: 0,
          packetsSent: 0,
        };
        sendConnectionState(mainWindow);

        // Go directly to MSP detection
        const mspInfo = await tryMspDetection(currentTransport, mainWindow);

        if (mspInfo) {
          const isLegacy = isLegacyMspBoard(mspInfo.fcVariant, mspInfo.fcVersion);
          sendLog(mainWindow, 'info', `Connected to ${mspInfo.fcVariant} ${mspInfo.fcVersion}${isLegacy ? ' (Legacy - CLI only)' : ''}`, `Board: ${mspInfo.boardId}`);

          // Get actual vehicle type from mixer config (not hardcoded)
          const vehicleType = await getMspVehicleType(mspInfo.fcVariant) || 'Unknown';

          // Normalize tcpPort to number for comparisons
          const tcpPortNum = typeof options.tcpPort === 'string' ? parseInt(options.tcpPort, 10) : options.tcpPort;
          // This is the MSP path → iNav SITL is what we expect to be running.
          const isSitlConnection = sitlProcess.isRunning && options.host === '127.0.0.1' && tcpPortNum === 5760;

          connectionState = {
            isConnected: true,
            isWaitingForHeartbeat: false,
            protocol: 'msp',
            transport: transportName,
            portPath: options.port, // Store port path for reconnection
            connectionType: options.type,
            fcVariant: mspInfo.fcVariant,
            fcVersion: mspInfo.fcVersion,
            boardId: mspInfo.boardId,
            apiVersion: mspInfo.apiVersion,
            autopilot: mspInfo.fcVariant,
            vehicleType,
            isLegacyBoard: isLegacy,
            isSitl: isSitlConnection,
            packetsReceived: connectionState.packetsReceived,
            packetsSent: connectionState.packetsSent,
          };
          sendConnectionState(mainWindow);

          // SITL auto-configure: if iNav SITL, configure platform based on profile name
          if (isSitlConnection && mspInfo.fcVariant === 'INAV') {
            const profileName = sitlProcess.currentProfileName;
            const platformChanged = await autoConfigureSitlPlatform(profileName);
            if (platformChanged) {
              // Board will reboot - close current transport and auto-reconnect
              sendLog(mainWindow, 'info', 'SITL platform changed, reconnecting...', `Changed to match profile: ${profileName}`);

              // Small delay to ensure reboot command is sent before closing transport
              await new Promise(resolve => setTimeout(resolve, 500));
              currentTransport?.close();
              currentTransport = null;
              resetMavlinkDiagCache();
              connectionState = { isConnected: false, isWaitingForHeartbeat: false, packetsReceived: 0, packetsSent: 0 };
              sendConnectionState(mainWindow);

              // Wait for SITL to reboot (typically ~3-4 seconds)
              await new Promise(resolve => setTimeout(resolve, 4000));

              // Auto-reconnect to SITL
              sendLog(mainWindow, 'info', 'Reconnecting to SITL...');
              try {
                const tcpTransport = new TcpTransport({
                  host: '127.0.0.1',
                  port: 5760,
                });
                await tcpTransport.open();
                currentTransport = tcpTransport;

                // Re-detect MSP
                const newMspInfo = await tryMspDetection(currentTransport, mainWindow);
                if (newMspInfo) {
                  const newVehicleType = await getMspVehicleType(newMspInfo.fcVariant) || 'Unknown';

                  connectionState = {
                    isConnected: true,
                    isWaitingForHeartbeat: false,
                    protocol: 'msp',
                    transport: 'tcp',
                    connectionType: 'tcp',
                    fcVariant: newMspInfo.fcVariant,
                    fcVersion: newMspInfo.fcVersion,
                    boardId: newMspInfo.boardId,
                    apiVersion: newMspInfo.apiVersion,
                    autopilot: newMspInfo.fcVariant,
                    vehicleType: newVehicleType,
                    isLegacyBoard: isLegacyMspBoard(newMspInfo.fcVariant, newMspInfo.fcVersion),
                    isSitl: true,
                    packetsReceived: 0,
                    packetsSent: 0,
                  };
                  sendConnectionState(mainWindow);
                  sendLog(mainWindow, 'info', `Reconnected: ${newMspInfo.fcVariant} ${newVehicleType}`, `Platform auto-configured to ${newVehicleType}`);
                  return true;
                }
              } catch (reconnectErr) {
                console.error('[SITL] Auto-reconnect failed:', reconnectErr);
                sendLog(mainWindow, 'warn', 'Auto-reconnect failed', 'Please reconnect manually');
              }
              return true; // Still return success, platform was changed
            }
          }

          return true;
        } else {
          const errorMsg = t('main:ipc.noMspResponseDevice');
          sendLog(mainWindow, 'error', 'MSP detection failed', errorMsg);
          safeSend(mainWindow, 'connection:error', errorMsg);
          currentTransport?.close();
          return false;
        }
      }

      sendLog(mainWindow, 'info', `Port opened, waiting for MAVLink heartbeat...`);

      // Multi-vehicle shadow: register the primary session now that the link is
      // confirmed MAVLink (the MSP path returned earlier). Vehicles populate as
      // their heartbeats arrive.
      registerPrimarySession(options);

      // ── UDP-client route-punch (#86, #88) ────────────────────────────────
      // UDP is connectionless: until the GCS sends *something*, the FC /
      // mavp2p / mavlink-router / SIYI HM30 telemetry endpoint has no idea
      // where to route its heartbeat back to. The ticket reporters saw
      // "waiting for MAVLink heartbeat (forced)" hang forever — Mission
      // Planner works in the same setup because it spams GCS heartbeats
      // from the moment the connection opens. Mirror that behaviour here.
      //
      // Scope: UDP client, and TCP when signing is on (a signing proxy stays
      // silent until it gets a signed packet). Serial does not need it, and UDP server mode auto-learns
      // the remote endpoint from the first incoming packet so the punch is
      // unnecessary there. We start at 1Hz immediately; when the FC's first
      // heartbeat arrives, the handler at sendGcsHeartbeat clears
      // gcsHeartbeatInterval and reinstalls its own (with sysid/compid
      // captured from the FC) — same variable, seamless handover.
      prepareSigningForConnect();
      startEarlyGcsHeartbeat(options);

      // Set state to waiting for heartbeat (NOT connected yet)
      connectionState = {
        isConnected: false,
        isWaitingForHeartbeat: true,
        transport: transportName,
        portPath: options.port, // Store port path for reconnection after reboot
        connectionType: options.type,
        packetsReceived: 0,
        packetsSent: 0,
      };
      linkDoctorSample = [];
      linkDoctorSampleBytes = 0;
      sendConnectionState(mainWindow);

      // Set heartbeat timeout - try MSP if no MAVLink heartbeat
      // Auto-detection strategy:
      //   Serial: always try MSP fallback (physical FC, safe to probe)
      //   TCP/UDP: only try MSP if zero MAVLink data was received
      //     - If MAVLink data arrived (but no heartbeat), the remote end is MAVLink
      //       (e.g. mavproxy sending status packets first) — do NOT send MSP probe
      //       bytes which would corrupt the stream and potentially crash mavproxy.
      //     - If no data at all, likely an MSP device (they wait to be polled).
      // When protocol is forced to 'msp' via UI toggle, the early-exit above handles it.
      // When forced to 'mavlink', we skip MSP fallback entirely below.
      heartbeatTimeout = setTimeout(async () => {
        if (connectionState.isWaitingForHeartbeat && currentTransport?.isOpen) {
          // If user explicitly selected MAVLink, never try MSP fallback
          if (options.protocol === 'mavlink') {
            sendLog(mainWindow, 'warn', 'No MAVLink heartbeat received yet, still waiting (MAVLink forced)...', `Transport: ${transportName}`);
            return;
          }

          const isNetworkTransport = options.type === 'tcp' || options.type === 'udp';
          const receivedMavlinkData = connectionState.packetsReceived > 0;

          if (isNetworkTransport && receivedMavlinkData) {
            // Got MAVLink packets but no heartbeat yet — keep waiting for heartbeat
            // This protects mavproxy and other MAVLink endpoints from MSP probe corruption
            sendLog(mainWindow, 'warn', `Received ${connectionState.packetsReceived} MAVLink packet(s) but no heartbeat yet, still waiting...`, `Transport: ${transportName}`);
            return;
          }

          // Serial: always try MSP fallback
          // TCP/UDP with no data: likely MSP device, try detection
          sendLog(mainWindow, 'info', 'No MAVLink heartbeat, trying MSP protocol...');

          // IMPORTANT: Remove MAVLink handler before trying MSP
          // BSOD FIX: Use stored handler reference and clear it
          if (mavlinkDataHandler) {
            currentTransport.off('data', mavlinkDataHandler as (...args: unknown[]) => void);
            mavlinkDataHandler = null;
          }
          mavlinkParser = null;
          processingMavlink = false;
          pendingMavlinkData.length = 0;

          // Try MSP detection
          const mspInfo = await tryMspDetection(currentTransport, mainWindow);

          if (mspInfo) {
            // MSP detected! Update connection state
            const isLegacy = isLegacyMspBoard(mspInfo.fcVariant, mspInfo.fcVersion);
            sendLog(mainWindow, 'info', `Connected to ${mspInfo.fcVariant} ${mspInfo.fcVersion}${isLegacy ? ' (Legacy - CLI only)' : ''}`, `Board: ${mspInfo.boardId}`);

            // Get actual vehicle type from mixer config (not hardcoded)
            const vehicleType = await getMspVehicleType(mspInfo.fcVariant) || 'Unknown';

            connectionState = {
              isConnected: true,
              isWaitingForHeartbeat: false,
              protocol: 'msp',
              transport: transportName,
              portPath: options.port, // Store port path for reconnection
              fcVariant: mspInfo.fcVariant,
              fcVersion: mspInfo.fcVersion,
              boardId: mspInfo.boardId,
              apiVersion: mspInfo.apiVersion,
              autopilot: mspInfo.fcVariant, // Show variant as autopilot
              vehicleType,
              isLegacyBoard: isLegacy,
              packetsReceived: connectionState.packetsReceived,
              packetsSent: connectionState.packetsSent,
            };
            sendConnectionState(mainWindow);

            // NOTE: MSP telemetry is NOT auto-started here.
            // The renderer will start/stop telemetry based on which view is active.
            // This prevents wasted polling when user is on config screens.
          } else {
            // Neither MAVLink nor MSP. Ask the Link Doctor what the port was
            // actually speaking so the error explains itself.
            const sample = new Uint8Array(linkDoctorSampleBytes);
            let offset = 0;
            for (const chunk of linkDoctorSample) {
              sample.set(chunk.subarray(0, Math.min(chunk.length, sample.length - offset)), offset);
              offset += chunk.length;
              if (offset >= sample.length) break;
            }
            const diagnosis = classifyStream(sample);
            safeSend(mainWindow, IPC_CHANNELS.CONNECTION_DIAGNOSIS, diagnosis);
            const errorMsg = diagnosis.protocol === 'silence' || diagnosis.protocol === 'unknown'
              ? t('main:ipc.noProtocolResponse')
              : diagnosis.summary;
            sendLog(mainWindow, 'error', 'No protocol detected', `${errorMsg} (link doctor: ${diagnosis.protocol})`);
            safeSend(mainWindow, 'connection:error', errorMsg);
            connectionState.isWaitingForHeartbeat = false;
            sendConnectionState(mainWindow);
            currentTransport?.close();
          }
        }
      }, 2500); // Shorter timeout, then try MSP

      return true;
    } catch (error) {
      console.error('Connection failed:', error);
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Connection failed', message);
      currentTransport = null;
      mavlinkParser = null;
      return false;
    }
  });

  // ── Link Doctor / ELRS module setup ─────────────────────────────────────
  // Serial ports are exclusive: these probes open their own transport, so
  // they refuse to touch the port the primary connection is using.
  const assertPortFree = (port: string): void => {
    if (currentTransport?.isOpen && connectionState.portPath === port) {
      throw new Error(t('main:ipc.portInUse'));
    }
  };

  ipcMain.handle(IPC_CHANNELS.LINKDOCTOR_PROBE, async (_e, port: string, baudRate: number) => {
    assertPortFree(port);
    const transport = new SerialTransport(port, { baudRate });
    const chunks: Uint8Array[] = [];
    let total = 0;
    const onData = (d: Uint8Array): void => {
      if (total < 8192) {
        chunks.push(d);
        total += d.length;
      }
    };
    await transport.open();
    transport.on('data', onData);
    try {
      await new Promise((r) => setTimeout(r, 1800));
    } finally {
      transport.off('data', onData);
      try { await transport.close(); } catch { /* port may vanish mid-probe */ }
    }
    const sample = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      sample.set(c, off);
      off += c.length;
    }
    return classifyStream(sample);
  });

  // ELRS TX Backpack (and other WiFi bridges) broadcast MAVLink to UDP 14550
  // until a GCS answers. Listening briefly is enough to detect one - this is
  // the only path for internal TX modules, which have no USB serial at all.
  ipcMain.handle(IPC_CHANNELS.LINKDOCTOR_PROBE_UDP, async (_e, port: number) => {
    if (currentTransport?.isOpen && connectionState.connectionType === 'udp') {
      throw new Error(t('main:ipc.udpAlreadyActive'));
    }
    udpVehicleWatch?.pause();
    const dgram = await import('node:dgram');
    return await new Promise<{ diagnosis: ReturnType<typeof classifyStream>; sender: string | null }>(
      (resolve, reject) => {
        const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        const chunks: Uint8Array[] = [];
        let total = 0;
        let sender: string | null = null;
        let done = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { socket.close(); } catch { /* already closed */ }
          // Datagram-aware classification: video streams (RTP/MPEG-TS) are
          // only recognisable with packet boundaries intact.
          resolve({ diagnosis: classifyDatagrams(chunks), sender });
        };
        const timer = setTimeout(finish, 2500);
        socket.on('message', (msg, rinfo) => {
          if (total < 8192) {
            chunks.push(new Uint8Array(msg));
            total += msg.length;
          }
          sender = `${rinfo.address}:${rinfo.port}`;
          if (total >= 2048) finish(); // plenty to classify - return early
        });
        socket.on('error', (err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { socket.close(); } catch { /* already closed */ }
          reject(err);
        });
        socket.bind(port);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.ELRS_DETECT, async (_e, port: string) => {
    assertPortFree(port);
    sendLog(mainWindow, 'info', `Looking for an ELRS module on ${port}...`);
    const info = await detectElrsModule(port);
    if (info) {
      sendLog(mainWindow, 'info', `ELRS module found: ${info.name} (${info.firmware ?? 'unknown firmware'}), Link Mode: ${info.linkMode?.value ?? 'n/a'}`);
    }
    return info;
  });

  ipcMain.handle(IPC_CHANNELS.ELRS_SET_LINK_MODE, async (_e, port: string, targetMode: string) => {
    assertPortFree(port);
    sendLog(mainWindow, 'info', `Changing ELRS Link Mode to ${targetMode} on ${port}...`);
    const result = await setElrsLinkMode(port, targetMode, 120_000, (progress) => {
      safeSend(mainWindow, IPC_CHANNELS.ELRS_PROGRESS, progress);
    });
    sendLog(
      mainWindow,
      result.status === 'confirmed' || result.status === 'probable' ? 'info' : 'warn',
      `ELRS Link Mode change: ${result.status}`,
    );
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.ELRS_CANCEL, async () => {
    cancelElrsOperation();
  });

  // ── wfb-ng dongle receiver (WiFiLink / OpenIPC direct reception) ────────
  wfbngReceiver.setLogSink((level, line) => sendLog(mainWindow, level, line));
  mediaEngine.logSink = (level, line) => sendLog(mainWindow, level, line);

  ipcMain.handle(IPC_CHANNELS.WFBNG_STATUS, async () => wfbngReceiver.getStatus());

  ipcMain.handle(IPC_CHANNELS.WFBNG_INSTALL, async () =>
    wfbngReceiver.download((line) => sendLog(mainWindow, 'info', line)));

  ipcMain.handle(IPC_CHANNELS.WFBNG_LOCAL_IPS, async (): Promise<string[]> => {
    const nets = networkInterfaces();
    const ips: string[] = [];
    for (const addrs of Object.values(nets)) {
      for (const a of addrs ?? []) {
        if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
      }
    }
    // Prefer common LAN ranges first (192.168.x, 10.x, 172.16-31.x).
    return ips.sort((x, y) => (x.startsWith('192.168') ? -1 : y.startsWith('192.168') ? 1 : 0));
  });

  ipcMain.handle(IPC_CHANNELS.WFBNG_IMPORT_KEY, async () => {
    const result = await dialog.showOpenDialog({
      title: t('main:ipc.importPairingKeyTitle'),
      filters: [{ name: 'gs.key', extensions: ['key'] }, { name: t('main:fileFilters.allFilesLower'), extensions: ['*'] }],
      properties: ['openFile'],
    });
    const file = result.filePaths[0];
    if (result.canceled || !file) return { imported: false };
    wfbngReceiver.importGsKey(file);
    sendLog(mainWindow, 'info', 'wfb-ng pairing key imported');
    return { imported: true };
  });

  ipcMain.handle(IPC_CHANNELS.WFBNG_SET_OPTIONS, async (_e, opts: { channel?: number; bandwidth?: 20 | 40 }) => {
    wfbngReceiver.setOptions(opts);
  });

  // Disconnect
  gpsPassthrough = new GpsPassthrough({
    send: async (payload) => {
      if (!currentTransport?.isOpen) return;
      const packet = await sendMavlinkPacket(SERIAL_CONTROL_ID, payload, SERIAL_CONTROL_CRC_EXTRA);
      await currentTransport.write(packet);
      connectionState.packetsSent++;
    },
    emit: (e) => safeSend(mainWindow, IPC_CHANNELS.GPS_DIAG_EVENT, e),
  });

  ipcMain.handle(IPC_CHANNELS.GPS_DIAG_START, async (): Promise<{ ok: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) return { ok: false, error: t('main:ipc.notConnected') };
    if (lastConnectOptions?.protocol === 'crsf' || connectionState.protocol !== 'mavlink') {
      return { ok: false, error: 'GPS diagnostics need a MAVLink connection' };
    }
    if (connectionState.firmware === 'px4') return { ok: false, error: 'GPS diagnostics are ArduPilot only' };
    if (lastReportedArmed) return { ok: false, error: 'Disarm first: the vehicle loses its GPS while diagnostics run' };
    await gpsPassthrough!.start();
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.GPS_DIAG_STOP, async (): Promise<void> => {
    await gpsPassthrough?.stop();
  });

  ipcMain.handle(IPC_CHANNELS.GPS_DIAG_BRIDGE_START, async (_e, port: number): Promise<{ ok: boolean; error?: string }> => {
    if (!gpsPassthrough?.isOpen) return { ok: false, error: t('main:ipc.startGpsDiagnosticsFirst') };
    return gpsPassthrough.startBridge(port);
  });

  ipcMain.handle(IPC_CHANNELS.GPS_DIAG_BRIDGE_STOP, async (): Promise<void> => {
    gpsPassthrough?.stopBridge();
  });

  ipcMain.handle(IPC_CHANNELS.COMMS_DISCONNECT, async (): Promise<void> => {
    await stopMotorTest(1500);
    linkClient.detach();
    await closeBondedLinks();
    // User is intentionally disconnecting: stop the transport `close` handler from
    // mistaking this teardown for a drop and auto-reconnecting, and forget the saved link.
    suppressAutoReconnect = true;
    lastConnectOptions = null;
    lastSerialUsbId = null;

    // Cancel any pending auto-reconnect (user is intentionally disconnecting)
    if (pendingReconnect || reconnectTimer) {
      cancelReconnect('User disconnected');
    }

    // Tear down any in-flight calibration so its module-scope state can't
    // survive into the next connection (otherwise the next start would fail
    // with "Another calibration is already in progress").
    cancelCalibration(t('main:ipc.userDisconnected'));

    stopPx4ManualControlStream();
    clearPx4MotorTestTimers();

    try {
      // Exit CLI mode first (sends 'exit' command to leave board in MSP mode)
      // This prevents board staying in CLI mode after disconnect
      // NOTE: exitCliModeIfActive has internal timeout, won't block forever
      await exitCliModeIfActive();

      // Full cleanup of MSP connection (stops telemetry AND clears transport)
      cleanupMspConnection();

      // BSOD FIX: Clean up all event listeners BEFORE closing transport
      // This prevents orphaned handlers that accumulate on reconnect cycles
      cleanupTransportListeners();

      // Clear heartbeat timeout to prevent reconnection attempts
      if (heartbeatTimeout) {
        clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
      }

      clearHeartbeatTimers();

      // Clear GCS heartbeat interval
      if (gcsHeartbeatInterval) {
        clearInterval(gcsHeartbeatInterval);
        gcsHeartbeatInterval = null;
      }

      // Clear MAVLink telemetry batch timer
      if (mavlinkBatchTimer) {
        clearTimeout(mavlinkBatchTimer);
        mavlinkBatchTimer = null;
        mavlinkTelemetryBatches = {};
      }

      if (currentTransport) {
        const transport = currentTransport;
        try {
          // Only attempt close if actually open
          if (transport.isOpen) {
            // Use timeout to prevent hanging on close
            const closePromise = transport.close();
            const timeoutPromise = new Promise<void>((_, reject) =>
              setTimeout(() => reject(new Error('Transport close timeout')), 2000)
            );

            await Promise.race([closePromise, timeoutPromise]);
          }
        } catch (closeErr) {
          // Transport may already be closed or in bad state - force cleanup
          console.warn('[Disconnect] Transport close error (forcing cleanup):', closeErr);

          // Try to remove all listeners to prevent further issues
          try {
            (transport as unknown as { removeAllListeners(): void }).removeAllListeners();
          } catch {
            // Ignore
          }
        }
      }
    } catch (error) {
      // Log but don't crash on disconnect errors
      console.error('[Disconnect] Error during disconnect:', error);
    } finally {
      // Always reset state, even if errors occurred
      // This ensures we can reconnect even if close failed
      currentTransport = null;
      mavlinkParser = null;
      paramRequestInFlight = false;
      if (legacyStreamFallbackTimeout) {
        clearTimeout(legacyStreamFallbackTimeout);
        legacyStreamFallbackTimeout = null;
      }
      sessionRatesRequested = false;
      lastAttitudeAtMs = 0;
      resetMavlinkDiagCache();
      if (ftpClient) {
        ftpClient.cleanup().catch(() => {});
        ftpClient = null;
      }
      droneCan?.reset();
      // Vehicle-supplied PX4 metadata belongs to the link that supplied it; the
      // next vehicle may run different firmware, so fall back to the bundled
      // definitions until it reports its own.
      px4ComponentInfoStarted = false;
      px4VehicleParamMetadata = null;
      pendingComponentMetadata = null;
      lastEventSequence.clear();
      metadataCache.delete('px4');
      setPx4EventMetadata(null);
      signingKeyMismatch = false;
      connectionState = {
        isConnected: false,
        signingEnabled,
        packetsReceived: 0,
        packetsSent: 0,
      };
      sendConnectionState(mainWindow);
    }
  });

  // Send MAVLink message
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SEND, async (_, payload: number[]): Promise<boolean> => {
    if (!currentTransport?.isOpen) {
      return false;
    }

    try {
      await currentTransport.write(new Uint8Array(payload));
      connectionState.packetsSent++;
      return true;
    } catch (error) {
      console.error('Send failed:', error);
      return false;
    }
  });

  // Layout management handlers
  ipcMain.handle(IPC_CHANNELS.LAYOUT_GET_ALL, async (): Promise<Record<string, SavedLayout>> => {
    return layoutStore.get('layouts', {});
  });

  ipcMain.handle(IPC_CHANNELS.LAYOUT_GET, async (_, name: string): Promise<SavedLayout | null> => {
    const layouts = layoutStore.get('layouts', {});
    return layouts[name] || null;
  });

  ipcMain.handle(IPC_CHANNELS.LAYOUT_SAVE, async (_, name: string, data: unknown): Promise<void> => {
    const layouts = layoutStore.get('layouts', {});
    const now = Date.now();
    const existing = layouts[name];

    layouts[name] = {
      name,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      data,
    };

    layoutStore.set('layouts', layouts);
  });

  ipcMain.handle(IPC_CHANNELS.LAYOUT_DELETE, async (_, name: string): Promise<void> => {
    const layouts = layoutStore.get('layouts', {});
    delete layouts[name];
    layoutStore.set('layouts', layouts);

    // If deleted layout was active, reset to default
    if (layoutStore.get('activeLayout') === name) {
      layoutStore.set('activeLayout', 'default');
    }
  });

  // Sharing a workspace layout: a file where the user picks, or the macOS share sheet.
  ipcMain.handle(IPC_CHANNELS.LAYOUT_EXPORT_FILE, async (e, fileName: string, content: string): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
    const result = await dialog.showSaveDialog(win, {
      title: t('main:ipc.saveLayoutTitle'),
      defaultPath: join(app.getPath('documents'), fileName),
      filters: [{ name: t('main:fileFilters.workspaceLayout'), extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    await writeFileAsync(result.filePath, content, 'utf8');
    return result.filePath;
  });
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SHARE, async (e, fileName: string, content: string): Promise<boolean> => {
    if (process.platform !== 'darwin') return false;
    const filePath = join(tmpdir(), fileName);
    await writeFileAsync(filePath, content, 'utf8');
    const win = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
    new ShareMenu({ filePaths: [filePath] }).popup({ window: win });
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_ACTIVE, async (_, name: string): Promise<void> => {
    layoutStore.set('activeLayout', name);
  });

  ipcMain.handle(IPC_CHANNELS.LAYOUT_GET_ACTIVE, async (): Promise<string> => {
    return layoutStore.get('activeLayout', 'default');
  });

  ipcMain.handle(IPC_CHANNELS.TLOG_OPEN_FOLDER, async (): Promise<boolean> => {
    mkdirSync(tlogRecorder.folder, { recursive: true });
    return (await shell.openPath(tlogRecorder.folder)) === '';
  });

  ipcMain.handle(IPC_CHANNELS.TLOG_REPLAY_PICK, async (_event, kind: 'tlog' | 'bin' = 'tlog'): Promise<string | null> => {
    let defaultPath: string;
    if (kind === 'tlog') {
      mkdirSync(tlogRecorder.folder, { recursive: true });
      defaultPath = tlogRecorder.folder;
    } else {
      const recent = recentLogsStore.get('logs').find((l) => /\.bin$/i.test(l.path));
      defaultPath = recent ? dirname(recent.path) : app.getPath('downloads');
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: t('main:ipc.replayPickTitle'),
      defaultPath,
      properties: ['openFile'],
      filters: kind === 'tlog'
        ? [{ name: t('main:ipc.replayFilterTlog'), extensions: ['tlog'] }]
        : [{ name: t('main:ipc.replayFilterBin'), extensions: ['bin', 'BIN'] }],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.TLOG_REPLAY_CONTROL, async (_event, control: ReplayControl): Promise<ReplayStatusIpc | null> => {
    if (!(currentTransport instanceof TlogReplayTransport)) return null;
    const replay = currentTransport;
    switch (control.action) {
      case 'play': replay.play(); break;
      case 'pause': replay.pause(); break;
      case 'seek': replay.seek(control.ms); break;
      case 'speed': replay.setSpeed(control.speed); break;
    }
    return replay.status();
  });

  // Settings/Vehicle profile handlers
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, async (): Promise<SettingsStoreSchema> => {
    return settingsStore.store;
  });
  setRemoteGetter('getDisplaySettings', () => ({
    unitPreferences: settingsStore.get('unitPreferences') ?? null,
    experienceLevel: settingsStore.get('experienceLevel') ?? null,
    uiVisibility: settingsStore.get('uiVisibility') ?? null,
  }));

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SAVE, async (_, settings: SettingsStoreSchema): Promise<void> => {
    settingsStore.set(settings);
    gcsSysid = clampGcsSysid(settings.gcsSysid);
  });

  // Simulator authored obstacles, keyed by test site id.
  ipcMain.handle(IPC_CHANNELS.SIM_OBSTACLES_GET, async (_, siteId: string): Promise<AuthoredObstacle[]> => {
    const sites = simObstaclesStore.get('sites', {});
    return sites[siteId] ?? [];
  });

  ipcMain.handle(IPC_CHANNELS.SIM_OBSTACLES_SAVE, async (_, siteId: string, obstacles: AuthoredObstacle[]): Promise<void> => {
    const sites = simObstaclesStore.get('sites', {});
    sites[siteId] = obstacles;
    simObstaclesStore.set('sites', sites);
  });

  // Current connection state — lets detached windows opened after connect (which
  // missed the one-shot CONNECTION_STATE broadcast) hydrate on mount.
  ipcMain.handle(IPC_CHANNELS.CONNECTION_GET_STATE, async (): Promise<ConnectionState> => connectionStateForRenderer());
  setRemoteGetter('getConnectionState', connectionStateForRenderer);

  // Telemetry stream rate control (MAVLink only)
  /**
   * The pilot's answer to "may I write this vehicle's stream-rate
   * parameters?". Granting sends the legacy REQUEST_DATA_STREAM set at the
   * capped rates; declining simply records the answer so they are not asked
   * again this session.
   */
  ipcMain.handle(
    IPC_CHANNELS.TELEMETRY_LEGACY_STREAM_CONSENT,
    async (_, requestId: string, granted: boolean): Promise<{ success: boolean }> => {
      const pending = pendingLegacyConsent.get(requestId);
      pendingLegacyConsent.delete(requestId);
      legacyConsentAnswered.add(requestId);

      const mainWindow = getMainWindow();
      if (!granted) {
        if (mainWindow) {
          sendLog(mainWindow, 'info', 'Legacy stream request declined',
            'The vehicle keeps its own SR*_ rates. Raise them on the vehicle if telemetry is too slow.');
        }
        return { success: true };
      }
      if (!pending || !pending.transport.isOpen) return { success: false };

      const preset = STREAM_RATE_PRESETS[currentTelemetrySpeed === 'fc' ? 'eco' : currentTelemetrySpeed];
      const rates = cappedLegacyRates(preset ?? { attitude: 10, position: 4, other: 2 });
      const streams = [
        { streamId: 2,  hz: rates.other },
        { streamId: 6,  hz: rates.position },
        { streamId: 10, hz: rates.attitude },
        { streamId: 11, hz: rates.position },
        { streamId: 12, hz: rates.other },
        { streamId: 1,  hz: rates.other },
      ];
      for (const req of streams) {
        if (!pending.transport.isOpen) break;
        try {
          const payload = serializeRequestDataStream({
            targetSystem: pending.sysid,
            targetComponent: pending.compid,
            reqStreamId: req.streamId,
            reqMessageRate: req.hz,
            startStop: 1,
          });
          const pkt = await sendMavlinkPacket(REQUEST_DATA_STREAM_ID, payload, REQUEST_DATA_STREAM_CRC_EXTRA, { link: pending.transport });
          await pending.transport.write(pkt);
          await new Promise(resolve => setTimeout(resolve, 20));
        } catch {
          // Best effort; the pilot can retry by reconnecting.
        }
      }
      if (mainWindow) {
        sendLog(mainWindow, 'info',
          `Legacy stream rates requested (ATT ${rates.attitude}Hz)`,
          'This vehicle saves them into its SR*_ parameters, as you approved.');
      }
      return { success: true };
    },
  );

  /**
   * Per-message rates for this session only. Used by the Telemetry panel's
   * "Try now", which must never write the pilot's stream-rate parameters.
   */
  ipcMain.handle(IPC_CHANNELS.TELEMETRY_SET_MESSAGE_RATES, async (
    _,
    rates: Array<{ msgId: number; hz: number }>,
  ): Promise<{ success: boolean; sent: number }> => {
    if (!connectionState.isConnected) return { success: false, sent: 0 };
    let sent = 0;
    for (const { msgId, hz } of rates) {
      // 0 Hz means "hand this message back to the FC's own rate", below 0 "back to what this session asks for"
      const preset = hz < 0 && currentTelemetrySpeed !== 'fc' ? TELEM_STREAM_MESSAGES.find((m) => m.msgId === msgId) : undefined;
      const wanted = preset && currentTelemetrySpeed !== 'fc' ? preset.hz ?? STREAM_RATE_PRESETS[currentTelemetrySpeed][preset.cat] : hz;
      const intervalUs = wanted > 0 ? Math.round(1_000_000 / wanted) : 0;
      if (await sendMessageInterval(msgId, intervalUs)) sent++;
    }
    return { success: sent > 0, sent };
  });

  ipcMain.handle(IPC_CHANNELS.TELEMETRY_SET_STREAM_RATE, async (_, speed: TelemetrySpeed): Promise<{ success: boolean }> => {
    if (connectionState.protocol !== 'mavlink' || !connectionState.isConnected) {
      return { success: false };
    }
    await sendStreamRateRequests(mainWindow, speed);
    return { success: true };
  });

  // ============================================================================
  // MAVLink Signing handlers
  // ============================================================================

  // Set signing key from passphrase (hashed with SHA-256)
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_SET_KEY, async (_, passphrase: string): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!passphrase || passphrase.length === 0) {
        return { success: false, error: t('main:ipc.passphraseEmpty') };
      }
      const key = await passphraseToKey(passphrase);
      const savedBefore = (signingStore.get('savedKeys') ?? []).length;
      signingKey = key;
      signingLinkId = signingStore.get('linkId') ?? 0;
      saveSigningKey(key);
      // Also save to multi-key list for auto-matching on future connections
      addToSavedKeys(key);
      const savedAfter = (signingStore.get('savedKeys') ?? []).length;
      signingSentToFc = false;
      signingKeyMismatch = false;
      signingOffByMismatch = false;
      resetSigningCheck(true);
      signingStore.set('sentToFc', false);
      sendLog(mainWindow, 'info', `Signing key set, fingerprint ${signingFingerprint(key)} (${savedAfter} key${savedAfter > 1 ? 's' : ''} stored)`);
      recordSigningEvent({
        event: 'key-set',
        actor: 'user',
        fingerprint: signingFingerprint(key),
        detail: savedAfter > savedBefore ? `New signing key stored (${savedAfter} total)` : 'Signing key set (already in saved list)',
      });
      safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
      return { success: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: msg };
    }
  });

  // Enable signing on outgoing packets
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_ENABLE, async (): Promise<{ success: boolean; error?: string }> => {
    if (!signingKey) {
      // Try to load from storage
      signingKey = loadSigningKey();
      if (!signingKey) {
        return { success: false, error: t('main:ipc.noSigningKeySetPassphrase') };
      }
    }
    signingEnabled = true;
    connectionState.signingEnabled = true;
    sendConnectionState(mainWindow);
    safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
    sendLog(mainWindow, 'info', 'MAVLink signing enabled');
    recordSigningEvent({
      event: 'signing-enabled',
      actor: 'user',
      fingerprint: signingKey ? signingFingerprint(signingKey) : undefined,
      transport: currentTransport?.portName,
      detail: 'Outgoing packet signing enabled',
    });
    return { success: true };
  });

  // Disable signing on outgoing packets
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_DISABLE, async (): Promise<{ success: boolean }> => {
    signingCheck.settled = true;
    signingOffByMismatch = false;
    signingEnabled = false;
    connectionState.signingEnabled = false;
    sendConnectionState(mainWindow);
    safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
    sendLog(mainWindow, 'info', 'MAVLink signing disabled');
    recordSigningEvent({
      event: 'signing-disabled',
      actor: 'user',
      fingerprint: signingKey ? signingFingerprint(signingKey) : undefined,
      transport: currentTransport?.portName,
      detail: 'Outgoing packet signing disabled',
    });
    return { success: true };
  });

  // Get current signing status
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_GET_STATUS, async (): Promise<SigningStatus> => {
    // Try loading key from storage if not in memory
    if (!signingKey) {
      signingKey = loadSigningKey();
    }
    return getSigningStatus();
  });

  // Send SETUP_SIGNING message to the flight controller
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_SEND_TO_FC, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (connectionState.protocol !== 'mavlink') {
      return { success: false, error: t('main:ipc.signingMavlinkOnly') };
    }
    if (detectedMavlinkVersion !== 2) {
      return { success: false, error: t('main:ipc.signingNeedsV2') };
    }
    if (!signingKey) {
      return { success: false, error: t('main:ipc.noSigningKey') };
    }
    // The message carries the key in plain text, so it never goes out on an extra link, which may be somebody's server.
    const vehicleLink = bondOriginTransport ?? currentTransport;
    if (!vehicleLink.isOpen) {
      return { success: false, error: t('main:ipc.signingNeedsFirstLink') };
    }

    try {
      const targetSys = connectionState.systemId ?? 1;
      const targetComp = connectionState.componentId ?? 1;

      const payload = serializeSetupSigning({
        targetSystem: targetSys,
        targetComponent: targetComp,
        secretKey: Array.from(signingKey),
        initialTimestamp: getSigningTimestamp(),
      });

      // Send SETUP_SIGNING unsigned (FC doesn't know the key yet)
      // Sent twice for reliability, matching Mission Planner behavior
      const packet = serializeV2(SETUP_SIGNING_ID, payload, SETUP_SIGNING_CRC_EXTRA, {
        sysid: gcsSysid,
        compid: 190,
      });

      await vehicleLink.write(packet);
      connectionState.packetsSent++;
      await vehicleLink.write(packet);
      connectionState.packetsSent++;

      signingSentToFc = true;
      signingKeyMismatch = false;
      signingOffByMismatch = false;
      resetSigningCheck(true);

      // Auto-enable signing after sending to FC (matches Mission Planner)
      signingEnabled = true;
      connectionState.signingEnabled = true;
      signingStore.set('sentToFc', true);

      const isNetwork = connectionState.connectionType === 'tcp' || connectionState.connectionType === 'udp';
      if (isNetwork) {
        sendLog(mainWindow, 'info', `SETUP_SIGNING sent to FC over network (sys=${targetSys}, comp=${targetComp})`,
          'If using a proxy, consider setting up signing via direct serial connection for reliability.');
      } else {
        sendLog(mainWindow, 'info', `SETUP_SIGNING sent to FC (sys=${targetSys}, comp=${targetComp})`);
      }
      recordSigningEvent({
        event: 'key-sent-to-fc',
        actor: 'user',
        fingerprint: signingFingerprint(signingKey),
        sysid: targetSys,
        transport: vehicleLink.portName,
        detail: isNetwork ? 'SETUP_SIGNING delivered over network link; signing auto-enabled' : 'SETUP_SIGNING delivered over serial link; signing auto-enabled',
      });

      // Verify delivery: wait up to 3 seconds for FC to respond with signed packets
      if (isNetwork && !connectionState.fcSigning) {
        const delivered = await new Promise<boolean>((resolve) => {
          const checkInterval = setInterval(() => {
            if (connectionState.fcSigning) {
              clearInterval(checkInterval);
              resolve(true);
            }
          }, 200);
          setTimeout(() => {
            clearInterval(checkInterval);
            resolve(false);
          }, 3000);
        });
        if (!delivered) {
          sendLog(mainWindow, 'warn', 'SETUP_SIGNING may not have reached the FC.',
            'No signed response received. Retry or configure signing via direct serial connection.');
        }
      }

      safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
      return { success: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send SETUP_SIGNING', msg);
      return { success: false, error: msg };
    }
  });

  // Disable signing on FC and remove local key
  // Sends SETUP_SIGNING with all-zero key + timestamp=0 to FC (matches Mission Planner)
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_REMOVE_KEY, async (): Promise<{ success: boolean; error?: string }> => {
    // If connected to a MAVLink FC, send zero-key SETUP_SIGNING to disable on FC side
    if (currentTransport?.isOpen && connectionState.isConnected && connectionState.protocol === 'mavlink') {
      const vehicleLink = bondOriginTransport ?? currentTransport;
      if (!vehicleLink.isOpen) {
        return { success: false, error: t('main:ipc.signingNeedsFirstLink') };
      }
      try {
        const targetSys = connectionState.systemId ?? 1;
        const targetComp = connectionState.componentId ?? 1;
        const payload = serializeSetupSigning({
          targetSystem: targetSys,
          targetComponent: targetComp,
          secretKey: new Array(32).fill(0),
          initialTimestamp: 0n,
        });
        // When signing is active, send SIGNED so the FC accepts it.
        // An unsigned packet would be silently dropped by a signing-enabled FC.
        const packet = signingEnabled && signingKey && detectedMavlinkVersion === 2
          ? serializeV2(SETUP_SIGNING_ID, payload, SETUP_SIGNING_CRC_EXTRA, {
              sysid: gcsSysid,
              compid: 190,
              sign: true,
              signingKey,
              linkId: signingLinkId,
            })
          : serializeV2(SETUP_SIGNING_ID, payload, SETUP_SIGNING_CRC_EXTRA, {
              sysid: gcsSysid,
              compid: 190,
            });
        await vehicleLink.write(packet);
        connectionState.packetsSent++;
        await vehicleLink.write(packet);
        connectionState.packetsSent++;
        sendLog(mainWindow, 'info', `SETUP_SIGNING (disable) sent to FC (sys=${targetSys}, comp=${targetComp})`);
      } catch (error) {
        const msg = error instanceof Error ? error.message : t('common:unknownError');
        sendLog(mainWindow, 'error', 'Failed to send disable-signing to FC', msg);
        return { success: false, error: `Failed to disable on FC: ${msg}` };
      }
    }

    // Capture the fingerprint before we drop the key, for the audit trail.
    const removedFingerprint = signingKey ? signingFingerprint(signingKey) : undefined;

    // Clean up local state
    signingKey = null;
    signingCheck.settled = true;
    signingOffByMismatch = false;
    signingEnabled = false;
    signingSentToFc = false;
    signingStore.delete('encryptedKey');
    signingStore.delete('sentToFc');
    connectionState.signingEnabled = false;
    sendConnectionState(mainWindow);
    safeSend(mainWindow, IPC_CHANNELS.MAVLINK_SIGNING_STATUS, getSigningStatus());
    sendLog(mainWindow, 'info', 'MAVLink signing disabled and key removed');
    recordSigningEvent({
      event: 'key-removed',
      actor: 'user',
      fingerprint: removedFingerprint,
      transport: currentTransport?.portName,
      detail: 'Active signing key removed locally (zero-key sent to FC if connected)',
    });
    return { success: true };
  });

  // Return the tamper-evident signing audit log + a live chain verification, for
  // the Compliance view.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_AUDIT_GET, async () => {
    const entries = getAuditLog();
    return { entries: redactLegacyFingerprints(entries), chain: verifyAuditChain(entries), posture: getSecureLinkPosture() };
  });

  // Build and save a secure-link compliance evidence pack: machine-readable JSON
  // plus a human-readable Markdown posture report a buyer can hand to a reviewer.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_SIGNING_EVIDENCE_EXPORT, async (): Promise<{ success: boolean; error?: string; path?: string }> => {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const dlg = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.exportEvidenceTitle'),
        defaultPath: `ardudeck-secure-link-evidence-${stamp}.json`,
        filters: [
          { name: t('main:fileFilters.evidencePack'), extensions: ['json'] },
          { name: t('main:fileFilters.postureReport'), extensions: ['md'] },
        ],
      });
      if (dlg.canceled || !dlg.filePath) return { success: false, error: 'Cancelled' };

      const pack = buildEvidencePack({
        posture: getSecureLinkPosture(),
        connection: {
          connected: connectionState.isConnected,
          transport: currentTransport?.portName,
          sysid: connectionState.systemId,
          mavlinkVersion: detectedMavlinkVersion,
          boardUid: connectionState.boardUid ?? null,
        },
        app: {
          name: app.getName(),
          version: app.getVersion(),
          platform: `${process.platform} ${process.arch}`,
          electron: process.versions.electron ?? 'unknown',
        },
        generatedAt: Date.now(),
      });

      const fs = await import('fs/promises');
      // The reviewer-facing report goes alongside the JSON regardless of which
      // extension they picked, so they always get both the data and the readable
      // summary. The chosen path drives which one opens by default.
      const isMd = dlg.filePath.toLowerCase().endsWith('.md');
      const jsonPath = isMd ? dlg.filePath.replace(/\.md$/i, '.json') : dlg.filePath;
      const mdPath = isMd ? dlg.filePath : dlg.filePath.replace(/\.json$/i, '.md');
      await fs.writeFile(jsonPath, JSON.stringify(pack, null, 2), 'utf-8');
      await fs.writeFile(mdPath, renderPostureReport(pack), 'utf-8');
      sendLog(mainWindow, 'info', `Secure-link evidence pack exported (${pack.auditLog.length} audit entries, chain ${pack.chain.ok ? 'verified' : 'BROKEN'})`);
      return { success: true, path: dlg.filePath };
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: msg };
    }
  });

  // Parameter management handlers

  /**
   * Request parameters via traditional PARAM_REQUEST_LIST (fallback path).
   * Sends the MAVLink message and lets the PARAM_VALUE handler in parseTelemetry
   * stream results back to the renderer.
   */
  async function requestParamsTraditional(focus: FocusedVehicle): Promise<{ success: boolean; error?: string }> {
    receivedParams.clear();
    receivedParamIndices.clear();
    expectedParamCount = 0;
    paramListRetries = 0;
    paramStalledRounds = 0;
    paramProgressAtLastStall = 0;
    paramInactivityMs = paramInactivityTimeoutMs(lastConnectOptions);
    paramGapRoundMs = paramGapRoundTimeoutMs(lastConnectOptions);
    paramGapFillMode = false;
    paramGapCursor = 0;
    paramRoundPending.clear();
    const slowSerial = lastConnectOptions?.type === 'serial' && (lastConnectOptions.baudRate ?? 115200) <= 57600;
    paramGapChunk = slowSerial ? 20 : 60;
    // Never zero: back-to-back request bursts overflow radio uplink FIFOs
    // (ELRS TX buffers 1024 B and corrupts frames on overflow).
    paramGapSendGapMs = slowSerial ? 30 : 25;
    paramDownloadActive = true;
    paramDownloadStartTime = Date.now();

    if (paramDownloadTimeout) {
      clearTimeout(paramDownloadTimeout);
      paramDownloadTimeout = null;
    }

    try {
      const targetSys = focus.sysid;
      const targetComp = 1; // MAV_COMP_ID_AUTOPILOT1

      const payload = serializeParamRequestList({
        targetSystem: targetSys,
        targetComponent: targetComp,
      });

      await sendToFocusedVehicle(focus, PARAM_REQUEST_LIST_ID, payload, PARAM_REQUEST_LIST_CRC_EXTRA);

      sendLog(mainWindow, 'info', 'Requesting parameters (traditional PARAM_REQUEST_LIST)...');

      armParamInactivityTimer(mainWindow);

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to request parameters', message);
      return { success: false, error: message };
    }
  }

  /**
   * ArduDeck OS fast path: when connected through the OS link service, take
   * the parameter set it already cached for this board instead of
   * downloading it again. Same delivery as the FTP path (PARAM_BULK_LOAD).
   */
  async function requestParamsFromOsCache(): Promise<boolean> {
    if (!connectedViaOs) return false;
    const snap = await fetchOsParams(connectionState.boardUid ?? undefined);
    if (!snap) return false;
    receivedParams.clear();
    expectedParamCount = snap.paramCount;
    const bulkPayload: ParamValuePayload[] = snap.params.map((p) => {
      const entry: ParamValuePayload = {
        paramId: p.paramId,
        paramValue: p.paramValue,
        paramType: p.paramType,
        paramCount: snap.paramCount,
        paramIndex: p.paramIndex,
        defaultValue: p.defaultValue,
      };
      receivedParams.set(p.paramId, entry);
      return entry;
    });
    safeSend(mainWindow, IPC_CHANNELS.PARAM_BULK_LOAD, bulkPayload);
    connectionState.paramsReal = true;
    sendLog(mainWindow, 'info', `Loaded ${bulkPayload.length} parameters from ArduDeck OS cache`);
    return true;
  }

  /**
   * Try downloading parameters via MAVLink FTP (fast path).
   * Downloads @PARAM/param.pck and parses the packed binary format.
   * Returns true if successful (params sent to renderer), false to trigger fallback.
   */
  async function requestParamsViaFtp(focus: FocusedVehicle): Promise<boolean> {
    const ftpStartTime = Date.now();
    const targetSys = focus.sysid;
    const targetComp = 1;

    // Create FTP client if needed
    ftpClient = new MavlinkFtpClient({
      sendPacket: async (ftpPayload: Uint8Array) => {
        // Wrap FTP payload in FILE_TRANSFER_PROTOCOL MAVLink message
        const ftpMsg = serializeFileTransferProtocol({
          targetNetwork: 0,
          targetSystem: targetSys,
          targetComponent: targetComp,
          payload: Array.from(ftpPayload),
        });

        await sendToFocusedVehicle(focus, FILE_TRANSFER_PROTOCOL_ID, ftpMsg, FILE_TRANSFER_PROTOCOL_CRC_EXTRA);
      },
      log: (level, message) => {
        sendLog(mainWindow, level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug', message);
      },
    });

    // Download the packed parameter file
    const fileData = await ftpClient.downloadFile(
      PARAM_PCK_PATH,
      (received, total) => {
        const percentage = total > 0 ? Math.round((received / total) * 100) : 0;
        safeSend(mainWindow, IPC_CHANNELS.PARAM_PROGRESS, {
          total: 0, // We don't know param count yet during FTP download
          received: 0,
          percentage,
        });
      },
    );

    // Cleanup FTP client
    ftpClient = null;

    if (!fileData || fileData.length === 0) {
      return false;
    }

    // Parse the packed parameter file
    const result = parseParamPack(fileData);
    if (!result || result.params.length === 0) {
      sendLog(mainWindow, 'warn', 'FTP: param.pck parse failed or empty');
      return false;
    }
    // A truncated pck decodes cleanly up to the cut and used to be delivered
    // as the full set, leaving the renderer with silently missing params
    // (e.g. PID tab failing scheme detection until a manual refresh). Treat
    // incomplete as failure so the traditional download (with gap-fill
    // recovery) takes over.
    if (!result.complete || result.params.length < result.totalParams) {
      sendLog(mainWindow, 'warn',
        `FTP: param.pck incomplete (${result.params.length}/${result.totalParams}), falling back to traditional download`);
      return false;
    }

    const ftpElapsed = ((Date.now() - ftpStartTime) / 1000).toFixed(1);
    sendLog(mainWindow, 'info', `Downloaded ${result.params.length} parameters via MAVLink FTP in ${ftpElapsed}s`);

    // Build bulk payload and populate receivedParams for PARAM_SET validation
    receivedParams.clear();
    expectedParamCount = result.totalParams;
    const paramCount = result.params.length;
    const bulkPayload: ParamValuePayload[] = [];

    for (let i = 0; i < paramCount; i++) {
      const p = result.params[i]!;
      const entry: ParamValuePayload = {
        paramId: p.name,
        paramValue: p.value,
        paramType: p.type,
        paramCount: result.totalParams,
        paramIndex: i,
        defaultValue: p.defaultValue,
      };

      receivedParams.set(p.name, entry);
      bulkPayload.push(entry);
    }

    // Single IPC event with all params — renderer applies in one state update
    safeSend(mainWindow, IPC_CHANNELS.PARAM_BULK_LOAD, bulkPayload);

    return true;
  }

  // Request all parameters from flight controller
  // Strategy: try MAVLink FTP first (fast), fall back to PARAM_REQUEST_LIST (universal)
  // Let main-process callers (the MCP test driver) start a download without
  // going through the renderer. Reading parameters must not depend on which
  // view happens to be mounted.
  requestAllParametersFromMain = async () => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (focus.isPrimaryVehicle && await requestParamsFromOsCache()) return { success: true };
    if (focus.mavlinkVersion === 2 && focus.firmware !== 'px4') {
      try {
        if (await requestParamsViaFtp(focus)) return { success: true };
      } catch { /* fall through to the streamed path */ }
    }
    return requestParamsTraditional(focus);
  };

  ipcMain.handle(IPC_CHANNELS.PARAM_REQUEST_ALL, async (): Promise<{ success: boolean; error?: string }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (lastConnectOptions?.protocol === 'crsf') {
      return { success: false, error: 'CRSF telemetry is read-only: parameters need a MAVLink link' };
    }

    // Guard against concurrent requests (renderer may fire multiple times on connect)
    if (paramRequestInFlight) {
      return { success: true }; // Already in progress
    }
    // A UDP link that has not heard from the vehicle yet has nowhere to send.
    // Attempting anyway throws inside FTP and again in the fallback, which is
    // three log lines per try and nothing gained: say so once instead.
    const transport = focus.transport as typeof focus.transport & { canWrite?: boolean };
    if (transport.canWrite === false) {
      return { success: false, error: t('main:ipc.vehicleNotHeard') };
    }
    paramRequestInFlight = true;

    try {
      if (focus.isPrimaryVehicle && await requestParamsFromOsCache()) return { success: true };
      if (focus.isPrimaryVehicle && vehicleStillUnknown()) await identifyVehicle();
      if (focus.isPrimaryVehicle && connectionState.paramsUnsupported) {
        // iNav: no parameters to fetch and no FTP to wait for
        safeSend(mainWindow, IPC_CHANNELS.PARAM_ERROR, t('main:ipc.inavNoParams'));
        return { success: true };
      }

      // Only attempt FTP on MAVLink v2 connections (FTP requires v2).
      // Skip it on PX4 outright: @PARAM/param.pck is an ArduPilot virtual
      // file, so on PX4 the fast path can only ever burn its open-timeout
      // before falling back — a guaranteed connect-time stall for nothing.
      // Same reasoning for a generic autopilot: a third-party firmware serving the
      // Vehicle SDK has no FTP server, so the fast path is a stall it cannot win.
      const genericAutopilot = focus.autopilotType === 0;
      if (focus.mavlinkVersion === 2 && focus.firmware !== 'px4' && !genericAutopilot) {
        try {
          sendLog(mainWindow, 'info', 'Requesting parameters via MAVLink FTP (fast path)...');
          const ftpSuccess = await requestParamsViaFtp(focus);
          if (ftpSuccess) {
            if (focus.isPrimaryVehicle) connectionState.paramsReal = true;
            return { success: true };
          }
          sendLog(mainWindow, 'info', 'FTP not available, falling back to traditional parameter download...');
        } catch (err) {
          sendLog(mainWindow, 'debug', `FTP attempt failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Fallback: traditional PARAM_REQUEST_LIST
      return requestParamsTraditional(focus);
    } finally {
      paramRequestInFlight = false;
    }
  });

  // Fleet: read the same parameters from several vehicles, whichever is focused.
  ipcMain.handle(IPC_CHANNELS.FLEET_PARAMS_READ, async (_, keys: string[], paramIds: string[]): Promise<FleetParamReadResult[]> => {
    const total = keys.length * paramIds.length;
    let done = 0;
    const tick = () => safeSend(mainWindow, IPC_CHANNELS.FLEET_PARAMS_PROGRESS, { done: ++done, total });
    return Promise.all(keys.map(async (key): Promise<FleetParamReadResult> => {
      const target = vehicleTargetByKey(key);
      if (!target) {
        done += paramIds.length;
        return { key, ok: false, error: 'notConnected', armed: false, firmware: 'custom', mavType: null, values: {} };
      }
      const values: Record<string, FleetParamValue | null> = {};
      try {
        for (const id of paramIds) {
          values[id] = await readFleetParam(target, id);
          tick();
        }
      } catch {
        return { key, ok: false, error: 'notConnected', armed: false, firmware: target.firmware, mavType: target.vehicle?.mavType ?? null, values: {} };
      }
      const anyAnswer = Object.values(values).some((v) => v !== null);
      return {
        key,
        ok: anyAnswer,
        error: anyAnswer ? undefined : 'noReply',
        armed: isVehicleArmed(target.transport, target.sysid),
        firmware: target.firmware,
        mavType: target.vehicle?.mavType ?? connectionState.mavType ?? null,
        values,
      };
    }));
  });

  // Fleet: write per vehicle, each value confirmed by the vehicle's own echo. Armed vehicles are refused.
  ipcMain.handle(IPC_CHANNELS.FLEET_PARAMS_WRITE, async (_, writes: FleetParamWrite[]): Promise<FleetParamWriteResult[]> => {
    const byKey = new Map<string, FleetParamWrite[]>();
    for (const w of writes) byKey.set(w.key, [...(byKey.get(w.key) ?? []), w]);
    let done = 0;
    const tick = () => safeSend(mainWindow, IPC_CHANNELS.FLEET_PARAMS_PROGRESS, { done: ++done, total: writes.length });
    const perVehicle = await Promise.all([...byKey].map(async ([key, list]): Promise<FleetParamWriteResult[]> => {
      const target = vehicleTargetByKey(key);
      const out: FleetParamWriteResult[] = [];
      for (const w of list) {
        if (!target) out.push({ key, paramId: w.paramId, status: 'notConnected' });
        else if (isVehicleArmed(target.transport, target.sysid)) out.push({ key, paramId: w.paramId, status: 'armed' });
        else {
          try {
            out.push(await writeFleetParam(target, w));
          } catch {
            out.push({ key, paramId: w.paramId, status: 'failed' });
          }
        }
        tick();
      }
      const written = out.filter((r) => r.status === 'written').length;
      sendLog(mainWindow, 'info', `Fleet parameters: ${written}/${list.length} written on ${target ? `SYS ${target.sysid}` : key}`);
      return out;
    }));
    return perVehicle.flat();
  });

  // Set a single parameter
  ipcMain.handle(IPC_CHANNELS.PARAM_SET, async (_, paramId: string, value: number, type: number): Promise<{ success: boolean; error?: string }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }

    try {
      // Check if this param exists on the FC (if we have a param list)
      if (receivedParams.size > 0 && !receivedParams.has(paramId)) {
        sendLog(mainWindow, 'warn', `Parameter "${paramId}" does not exist on this flight controller`);
        return { success: false, error: `Parameter "${paramId}" not found on this board. Use the Parameters list to see available parameters.` };
      }

      // Build PARAM_SET message
      const setType = resolveParamSetType(type);
      const payload = serializeParamSet({
        targetSystem: focus.sysid,
        targetComponent: 1, // MAV_COMP_ID_AUTOPILOT1
        paramId,
        paramValue: value,
        paramType: setType,
      });
      // PX4 expects integer params bytewise (raw int bits in the value field);
      // ArduPilot keeps the float32 (by-value) bytes written above.
      if (focus.firmware === 'px4') {
        encodePx4ParamSetValue(payload, value, setType);
      }

      // The vehicle answers every PARAM_SET with a PARAM_VALUE carrying the value it kept.
      // Resend on silence, and only report success once that echo matches.
      let echoed: number | null = null;
      for (let attempt = 0; attempt < PARAM_SET_ATTEMPTS && echoed === null; attempt++) {
        const echo = awaitParamEcho(paramId, PARAM_ECHO_TIMEOUT_MS);
        await sendToFocusedVehicle(focus, PARAM_SET_ID, payload, PARAM_SET_CRC_EXTRA);
        echoed = await echo;
      }
      if (echoed === null) {
        sendLog(mainWindow, 'warn', `No confirmation for ${paramId} = ${value}`);
        return { success: false, error: t('main:ipc.paramNoEcho', { param: paramId }) };
      }
      if (Math.fround(echoed) !== Math.fround(value)) {
        sendLog(mainWindow, 'warn', `${paramId}: vehicle kept ${echoed}, not ${value}`);
        return { success: false, error: t('main:ipc.paramRejected', { param: paramId, value: echoed }) };
      }

      sendLog(mainWindow, 'info', `Set parameter ${paramId} = ${value}`);

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Failed to set parameter ${paramId}`, message);
      return { success: false, error: message };
    }
  });

  // Set multiple parameters in rapid succession (batch mode for file import)
  // Fires all PARAM_SET messages with minimal delay instead of waiting for each confirmation.
  // The FC echoes PARAM_VALUE for each accepted param which the renderer handles via the
  // existing onParamValue listener. We collect confirmations here to report success/fail counts.
  ipcMain.handle(IPC_CHANNELS.PARAM_SET_BATCH, async (_, params: Array<{ paramId: string; value: number; type: number }>): Promise<{
    success: boolean;
    sent: number;
    confirmed: number;
    failed: string[];
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, sent: 0, confirmed: 0, failed: [], error: t('main:ipc.notConnected') };
    }

    if (params.length === 0) {
      return { success: true, sent: 0, confirmed: 0, failed: [] };
    }

    sendLog(mainWindow, 'info', `Batch setting ${params.length} parameters...`);

    const pendingConfirms = new Set<string>();
    const failed: string[] = [];
    let sent = 0;
    let confirmedCount = 0;
    // Guards the polling resolve from firing on an empty pendingConfirms
    // BEFORE the send loop has had a chance to enqueue everything. Without
    // this, the interval can resolve at the first tick where size === 0
    // (either at startup, or transiently between sends if the FC echoes
    // PARAM_VALUE faster than we can queue the next PARAM_SET) and the
    // remaining params are silently abandoned and counted as failed.
    let allSent = false;

    // Stream progress to the renderer so the compare modal's progress bar
    // can advance during the batch instead of jumping 0 → 100% at the end.
    // sent  = how many PARAM_SET messages we've put on the wire (write-side)
    // confirmed = how many got a PARAM_VALUE echo back from the FC (read-side)
    const emitProgress = () => {
      safeSend(mainWindow, IPC_CHANNELS.PARAM_SET_BATCH_PROGRESS, {
        sent,
        confirmed: confirmedCount,
        total: params.length,
      });
    };
    emitProgress();

    // Track confirmations via PARAM_VALUE responses echoed by the FC.
    // The main message loop already updates receivedParams on each PARAM_VALUE.
    // We poll receivedParams to detect when values match what we sent.
    const timeoutMs = Math.max(5000, params.length * 200);
    const confirmPromise = new Promise<void>((resolve) => {
      const deadline = Date.now() + timeoutMs;

      const intervalCheck = setInterval(() => {
        let confirmedThisTick = 0;
        for (const id of [...pendingConfirms]) {
          const p = params.find(pp => pp.paramId === id);
          if (!p) continue;
          const received = receivedParams.get(id);
          if (received && Math.fround(received.paramValue) === Math.fround(p.value)) {
            pendingConfirms.delete(id);
            confirmedCount++;
            confirmedThisTick++;
          }
        }
        if (confirmedThisTick > 0) emitProgress();
        // Only resolve on size===0 once the send loop has finished enqueuing.
        // Otherwise the deadline is the only exit, which keeps the polling
        // alive for the rest of the batch.
        if ((allSent && pendingConfirms.size === 0) || Date.now() >= deadline) {
          clearInterval(intervalCheck);
          for (const id of pendingConfirms) {
            failed.push(id);
          }
          resolve();
        }
      }, 50);
    });

    // Fire all PARAM_SET messages with small inter-message delays
    try {
      for (const p of params) {
        // Skip params that don't exist on FC
        if (receivedParams.size > 0 && !receivedParams.has(p.paramId)) {
          failed.push(p.paramId);
          continue;
        }

        try {
          const setType = resolveParamSetType(p.type);
          const payload = serializeParamSet({
            targetSystem: focus.sysid,
            targetComponent: 1,
            paramId: p.paramId,
            paramValue: p.value,
            paramType: setType,
          });
          if (focus.firmware === 'px4') {
            encodePx4ParamSetValue(payload, p.value, setType);
          }

          await sendToFocusedVehicle(focus, PARAM_SET_ID, payload, PARAM_SET_CRC_EXTRA);
          pendingConfirms.add(p.paramId);
          sent++;
          emitProgress();

          // Small delay between messages to avoid overwhelming the FC serial buffer
          if (sent < params.length) {
            await new Promise(r => setTimeout(r, 20));
          }
        } catch {
          failed.push(p.paramId);
        }
      }
    } finally {
      allSent = true;
    }

    // Wait for confirmations (or timeout)
    await confirmPromise;

    const confirmed = sent - pendingConfirms.size;
    sendLog(mainWindow, 'info', `Batch complete: ${confirmed}/${sent} confirmed, ${failed.length} failed`);

    return {
      success: failed.length === 0,
      sent,
      confirmed,
      failed,
    };
  });

  // Read a batch of specific params by name. Used by post-calibration
  // verification to fetch FRESH values from the FC (the renderer's param
  // cache may still hold pre-cal values for INS_* and friends because
  // the FC doesn't broadcast PARAM_VALUE on internal cal saves).
  //
  // Sends one PARAM_REQUEST_READ per name in parallel and waits for the
  // matching PARAM_VALUE responses via the pendingParamReads map. Each
  // read is bounded by a 1500ms timeout so a missing-on-this-board param
  // (e.g. INS_ACC3* on a single-IMU board) doesn't block the whole batch.
  /**
   * Read named parameters straight off the vehicle, one PARAM_REQUEST_READ
   * each. Shared by PARAM_READ_BATCH and the post-reboot calibration check,
   * which must NOT trust the renderer's parameter cache: the cache is what the
   * FC said before the reboot, and the whole point is to find out what it says
   * now. Missing params are simply absent from the result.
   */
  const readParamsFromVehicle = async (paramIds: string[]): Promise<Record<string, number>> => {
    const focus = focusedVehicle();
    if (!focus) return {};
    const targetSystem = focus.sysid;
    const PER_PARAM_TIMEOUT_MS = 1500;

    const readOne = (paramId: string): Promise<number | null> => new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingParamReads.delete(paramId);
        resolve(null);
      }, PER_PARAM_TIMEOUT_MS);

      pendingParamReads.set(paramId, (value) => {
        clearTimeout(timer);
        resolve(value);
      });

      (async () => {
        try {
          const reqPayload = serializeParamRequestRead({
            targetSystem,
            targetComponent: 1,
            paramId,
            paramIndex: -1,
          });
          await sendToFocusedVehicle(focus, PARAM_REQUEST_READ_ID, reqPayload, PARAM_REQUEST_READ_CRC_EXTRA);
        } catch {
          clearTimeout(timer);
          pendingParamReads.delete(paramId);
          resolve(null);
        }
      })();
    });

    // Small batches and up to three passes: firing every request at once over a telemetry radio drops replies,
    // and an unread value must not read as a lost calibration (#159).
    const values: Record<string, number> = {};
    let pending = [...paramIds];
    for (let pass = 0; pass < 3 && pending.length > 0; pass++) {
      for (let i = 0; i < pending.length; i += 8) {
        const chunk = pending.slice(i, i + 8);
        const results = await Promise.all(chunk.map(readOne));
        chunk.forEach((id, k) => {
          const v = results[k];
          if (v !== null && v !== undefined) values[id] = v;
        });
      }
      pending = pending.filter((id) => !(id in values));
    }
    return values;
  };

  /** Record what a calibration wrote, so the reboot can be checked against it. */
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_RECORD_SAVE, (_, boardUid: string, record: CalibrationRecord) => {
    if (!boardUid) return { success: false, error: t('main:ipc.noBoardIdentity') };
    saveCalibrationRecord(boardUid, record);
    return { success: true };
  });

  ipcMain.handle(IPC_CHANNELS.CALIBRATION_RECORD_LIST, (_, boardUid: string): CalibrationRecord[] => {
    if (!boardUid) return [];
    return listCalibrationRecords(boardUid);
  });

  // The check that closes the "FC rebooted, so it must be fine" gap: nothing else proves the values survived.
  ipcMain.handle(IPC_CHANNELS.CALIBRATION_RECORD_VERIFY, async (_, boardUid: string): Promise<{
    success: boolean;
    records?: CalibrationRecord[];
    error?: string;
  }> => {
    if (!boardUid) return { success: false, error: t('main:ipc.noBoardIdentity') };
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    const records = await verifyCalibrationRecords(boardUid, readParamsFromVehicle, (record, verified) => {
      sendLog(mainWindow, verified ? 'info' : 'error', `Calibration check (${record.type}): ${record.persistence?.summary ?? ''}`);
      // CRITICAL in Messages so the voice announcer picks it up: a log line is exactly what gets missed.
      if (!verified && mainWindow) {
        emitStatusText(mainWindow, 2, t('main:ipc.calibrationLost', { type: record.type }));
      }
    });
    return { success: true, records };
  });

  ipcMain.handle(IPC_CHANNELS.PARAM_READ_BATCH, async (_, paramIds: string[]): Promise<{
    success: boolean;
    values: Record<string, number>;
    types: Record<string, number>;
    missing: string[];
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, values: {}, types: {}, missing: paramIds, error: t('main:ipc.notConnected') };
    }
    if (!Array.isArray(paramIds) || paramIds.length === 0) {
      return { success: true, values: {}, types: {}, missing: [] };
    }

    const targetSystem = focus.sysid;
    const targetComponent = 1;
    const PER_PARAM_TIMEOUT_MS = 1500;

    const readOne = (paramId: string): Promise<{ value: number; type: number } | null> => new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pendingParamReads.get(paramId)) {
          pendingParamReads.delete(paramId);
        }
        resolve(null); // missing — treat as "param not on this FC"
      }, PER_PARAM_TIMEOUT_MS);

      pendingParamReads.set(paramId, (value, type) => {
        clearTimeout(timer);
        resolve({ value, type });
      });

      // Fire the PARAM_REQUEST_READ. Errors during send fall through to
      // the timeout — we don't want a single bad param to crash the batch.
      (async () => {
        try {
          const reqPayload = serializeParamRequestRead({
            targetSystem,
            targetComponent,
            paramId,
            paramIndex: -1,
          });
          await sendToFocusedVehicle(focus, PARAM_REQUEST_READ_ID, reqPayload, PARAM_REQUEST_READ_CRC_EXTRA);
        } catch {
          clearTimeout(timer);
          pendingParamReads.delete(paramId);
          resolve(null);
        }
      })();
    });

    const results = await Promise.all(paramIds.map(readOne));
    const values: Record<string, number> = {};
    const types: Record<string, number> = {};
    const missing: string[] = [];
    paramIds.forEach((id, i) => {
      const v = results[i];
      if (v === null || v === undefined) {
        missing.push(id);
      } else {
        values[id] = v.value;
        types[id] = v.type;
      }
    });

    return { success: true, values, types, missing };
  });

  // Fetch parameter metadata from ArduPilot
  ipcMain.handle(IPC_CHANNELS.PARAM_METADATA_FETCH, async (_, mavType: number): Promise<{ success: boolean; metadata?: ParameterMetadataStore; error?: string }> => {
    // PX4 has no live XML endpoint - serve the bundled QGC JSON instead.
    // Metadata is per-firmware, not per-vehicle, so we key the cache on 'px4'.
    if (connectionState.firmware === 'px4') {
      // Ask the vehicle for its OWN definitions in the background. That covers
      // custom and newer builds the bundled file predates; when it lands it is
      // pushed over PARAM_METADATA_RESULT. Never block the UI on it: the
      // transfer runs over MAVLink FTP and can take a while on a slow link.
      if (mainWindow) void refreshPx4ComponentMetadata(mainWindow);

      const cached = px4VehicleParamMetadata ?? metadataCache.get('px4');
      if (cached) {
        return { success: true, metadata: cached };
      }
      const metadata = getPx4ParameterMetadata();
      metadataCache.set('px4', metadata);
      sendLog(mainWindow, 'info', `Loaded ${Object.keys(metadata).length} PX4 parameter definitions from bundled metadata`);
      return { success: true, metadata };
    }

    const vehicleType = mavTypeToVehicleType(mavType);
    if (!vehicleType) {
      return { success: false, error: `Unknown vehicle type: ${mavType}` };
    }

    // Check in-memory cache first
    const cached = metadataCache.get(vehicleType);
    if (cached) {
      sendLog(mainWindow, 'info', `Using cached parameter metadata for ${vehicleType}`);
      return { success: true, metadata: cached };
    }

    // Check disk cache (survives app restarts, works offline)
    const cacheDir = join(app.getPath('userData'), 'param-metadata-cache');
    const cacheFile = join(cacheDir, `${vehicleType}.json`);
    const maxCacheAge = 7 * 24 * 60 * 60 * 1000; // 7 days

    let diskCacheMetadata: ParameterMetadataStore | null = null;
    try {
      const { stat } = await import('node:fs/promises');
      const fileStat = await stat(cacheFile);
      const age = Date.now() - fileStat.mtimeMs;
      if (age < maxCacheAge) {
        const data = await readFile(cacheFile, 'utf-8');
        diskCacheMetadata = JSON.parse(data) as ParameterMetadataStore;
        metadataCache.set(vehicleType, diskCacheMetadata);
        sendLog(mainWindow, 'info', `Loaded ${Object.keys(diskCacheMetadata).length} parameter definitions for ${vehicleType} from disk cache`);
        return { success: true, metadata: diskCacheMetadata };
      }
      // Cache exists but stale - keep reference as fallback
      const data = await readFile(cacheFile, 'utf-8');
      diskCacheMetadata = JSON.parse(data) as ParameterMetadataStore;
    } catch {
      // No disk cache or read error - continue to fetch
    }

    const url = PARAMETER_METADATA_URLS[vehicleType];
    sendLog(mainWindow, 'info', `Fetching parameter metadata from ${url}...`);

    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const xml = await response.text();
      const metadata = parseParameterXml(xml);

      // Cache in memory
      metadataCache.set(vehicleType, metadata);

      // Cache to disk
      try {
        const { mkdir } = await import('node:fs/promises');
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFile, JSON.stringify(metadata));
      } catch {
        // Non-critical - disk cache write failed
      }

      sendLog(mainWindow, 'info', `Loaded ${Object.keys(metadata).length} parameter definitions for ${vehicleType}`);
      return { success: true, metadata };
    } catch (error) {
      // Network fetch failed - use stale disk cache if available
      if (diskCacheMetadata) {
        metadataCache.set(vehicleType, diskCacheMetadata);
        sendLog(mainWindow, 'warn', `Offline - using cached parameter metadata for ${vehicleType} (may be outdated)`);
        return { success: true, metadata: diskCacheMetadata };
      }
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Failed to fetch parameter metadata`, message);
      return { success: false, error: message };
    }
  });

  // Write parameters to flash (persistent storage)
  // Sends MAV_CMD_PREFLIGHT_STORAGE (245) with param1=1 (write all)
  ipcMain.handle(IPC_CHANNELS.PARAM_WRITE_FLASH, async (): Promise<{ success: boolean; unconfirmed?: boolean; error?: string }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }

    try {
      // MAV_CMD_PREFLIGHT_STORAGE = 245
      // param1 = 1 (MAV_PFS_CMD_WRITE_ALL - write all params to storage)
      const payload = serializeCommandLong({
        targetSystem: focus.sysid,
        targetComponent: 1, // MAV_COMP_ID_AUTOPILOT1
        command: 245, // MAV_CMD_PREFLIGHT_STORAGE
        confirmation: 0,
        param1: 1, // MAV_PFS_CMD_WRITE_ALL
        param2: 0,
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });

      // ArduPilot saves each parameter as it takes the PARAM_SET (the echo the write waits for) and
      // answers this command DENIED for anything but a reset (GCS_Common.cpp), so its ACK says nothing.
      if (focus.firmware === 'ardupilot') {
        await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
        return { success: true };
      }
      const ack = awaitCommandAck(245, FLASH_WRITE_ACK_TIMEOUT_MS);
      await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
      sendLog(mainWindow, 'info', 'Writing parameters to flash...');
      const result = await ack;
      if (result === null) {
        // Not every firmware ACKs the storage command, so silence is a warning, not a failure.
        sendLog(mainWindow, 'warn', 'No COMMAND_ACK for the flash write');
        return { success: true, unconfirmed: true };
      }
      if (result !== 0) {
        return { success: false, error: t('main:ipc.flashWriteRejected', { result }) };
      }
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to write parameters to flash', message);
      return { success: false, error: message };
    }
  });

  // Reboot the flight controller via MAVLink
  // Sends MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN (246) with param1=1 (normal reboot).
  // SITL caveat: ArduPilot SITL handles this command by calling exit() — it
  // does NOT respawn itself. So for SITL we skip the MAVLink command entirely
  // and just restart the child process; the new SITL boots from the just-saved
  // eeprom.bin so any prior PARAM_SET / PREFLIGHT_STORAGE work persists.
  // Erase every stored parameter on the primary ArduPilot or PX4 vehicle; the renderer reboots it next.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_RESET_PARAMS, async (): Promise<{ success: boolean; method?: ResetMethod; error?: string }> => {
    const focus = focusedVehicle();
    if (!focus || !focus.isPrimaryVehicle || !isMavlinkFocus(focus)) return { success: false, error: t('main:ipc.notConnected') };
    if (focus.firmware !== 'ardupilot' && focus.firmware !== 'px4') return { success: false, error: t('main:ipc.resetParamsArduPilotOnly') };
    if (isVehicleArmed(focus.transport, focus.sysid)) return { success: false, error: t('main:ipc.resetParamsDisarmFirst') };
    try {
      const result = await eraseAllParameters({
        awaitAck: awaitCommandAck,
        sendCommand: async (command, param1) => {
          const payload = serializeCommandLong({
            targetSystem: focus.sysid, targetComponent: 1, command, confirmation: 0,
            param1, param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
          });
          await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
        },
        setParam: async (paramId, value) => {
          const payload = serializeParamSet({
            targetSystem: focus.sysid, targetComponent: 1, paramId, paramValue: value,
            paramType: resolveParamSetType(receivedParams.get(paramId)?.paramType ?? 4),
          });
          await sendToFocusedVehicle(focus, PARAM_SET_ID, payload, PARAM_SET_CRC_EXTRA);
          return true;
        },
      }, 3000, focus.firmware === 'ardupilot');
      if (!result.ok) return { success: false, error: t('main:ipc.resetParamsFailed') };
      sendLog(mainWindow, 'warn', `All parameters erased (${result.method}); reboot to load the defaults`);
      return { success: true, method: result.method };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Parameter reset failed', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.MAVLINK_REBOOT, async (): Promise<boolean> => {
    const focus = focusedVehicle();
    if (!focus) {
      return false;
    }
    if (inavDropsCommand(mainWindow, currentTransport!, focus.sysid)) return false;

    if (!focus.isPrimaryVehicle && focus.vehicle) {
      // Its fleet link redials the vehicle by itself; the primary reconnect logic stays out of it.
      return sendCommandLongToVehicle(focus.vehicle.key, 246, { param1: 1 });
    }

    const isArdupilotSitl = !!connectionState.isSitl && ardupilotSitlProcess.isRunning;

    try {
      // Schedule auto-reconnect FIRST so the transport-close handler treats
      // the impending disconnect as expected rather than tearing down state
      // we still need (matches the pattern in ftpUpload's SITL path above).
      scheduleReconnect({
        reason: isArdupilotSitl ? t('main:ipc.restartingSitlApply') : t('main:ipc.rebootingFc'),
        delayMs: isArdupilotSitl ? 6000 : 3000,
        timeoutMs: 60000,
        maxAttempts: isArdupilotSitl ? 40 : 30,
      });

      if (isArdupilotSitl) {
        sendLog(mainWindow, 'info', 'Restarting SITL process (MAVLink reboot kills SITL without respawn)');
        const restartResult = await ardupilotSitlProcess.restart();
        if (!restartResult.success) {
          cancelReconnect(`SITL restart failed: ${restartResult.error ?? 'unknown error'}`);
          sendLog(mainWindow, 'error', 'SITL restart failed', restartResult.error ?? 'unknown error');
          return false;
        }
        return true;
      }

      const payload = serializeCommandLong({
        targetSystem: focus.sysid,
        targetComponent: 1,
        command: 246, // MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN
        confirmation: 0,
        param1: 1, // 1 = normal reboot autopilot
        param2: 0,
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });

      await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);

      sendLog(mainWindow, 'info', 'Sent reboot command to flight controller');

      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to reboot flight controller', message);
      return false;
    }
  });

  // ARM / DISARM via MAV_CMD_COMPONENT_ARM_DISARM (command 400)
  ipcMain.handle(IPC_CHANNELS.MAVLINK_ARM_DISARM, async (_, arm: boolean, force?: boolean): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      // Don't fail silently — this reads as a dead button otherwise.
      emitStatusText(mainWindow, 4, `Cannot ${arm ? 'arm' : 'disarm'}: no active vehicle`);
      sendLog(mainWindow, 'warn', `${arm ? 'ARM' : 'DISARM'} ignored: no active flight target`);
      return false;
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;

    try {
      // When arming without a transmitter, ArduPilot needs RC input.
      // Auto-start the SITL RC sender if SITL is running so ArduPilot
      // gets continuous 50Hz RC input and doesn't trigger RC failsafe.
      if (arm && ardupilotSitlProcess.isRunning && !ardupilotRcSender.isRunning
          && !ardupilotRcSender.hasExternalSource) {
        ardupilotRcSender.start();
        sendLog(mainWindow, 'info', 'Auto-started RC sender for SITL arming');
        // Give ArduPilot time to see RC input before arm command
        await new Promise(resolve => setTimeout(resolve, 500));
      }

      // Also send a one-shot RC_CHANNELS_OVERRIDE via MAVLink as a fallback for
      // arming without a transmitter. Aux channels MUST be UINT16_MAX ("ignore")
      // or we hijack FLTMODE_CH and can slam the vehicle into a non-armable mode
      // right as we arm (this bit rovers, whose FLTMODE_CH commonly sits in 5-8).
      // Only stand in for a missing transmitter. With a handset actually driving RC, this
      // override would OUTRANK it and freeze the sticks at centre/idle the moment we armed.
      const standInMap = arm && !ardupilotRcSender.hasExternalSource ? knownStickMapFor(target.sysid) : null;
      const standIn = standInMap
        ? armStandInChannels(standInMap, recentRcInput(target.sysid), throttleLowPwm((n) => receivedParams.get(n)?.paramValue, standInMap.throttle))
        : null;
      if (standIn) {
        const rcPayload = serializeRcChannelsOverride({
          targetSystem: target.sysid,
          targetComponent: 1,
          ...overrideFields(standIn),
        });
        const rcPacket = await sendMavlinkPacket(RC_CHANNELS_OVERRIDE_ID, rcPayload, RC_CHANNELS_OVERRIDE_CRC_EXTRA, { link: target.transport });
        await target.transport.write(rcPacket);
        // Give ArduPilot time to process the RC input
        await new Promise(resolve => setTimeout(resolve, 500));
      }

      const payload = serializeCommandLong({
        targetSystem: target.sysid,
        targetComponent: 1,
        command: 400, // MAV_CMD_COMPONENT_ARM_DISARM
        confirmation: 0,
        param1: arm ? 1 : 0,      // 1 = arm, 0 = disarm
        param2: force ? 21196 : 0, // ArduPilot: 21196 = force arm/disarm (bypass safety checks)
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });

      const packet = await sendMavlinkPacket(COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Sent ${arm ? 'ARM' : 'DISARM'} command${force ? ' (FORCE)' : ''} to sysid ${target.sysid}`);

      // Watchdog: the FC always ACKs COMMAND 400. If none arrives, the command
      // isn't reaching the vehicle (wrong sysid, one-way link, mode reject) —
      // surface that instead of leaving the operator staring at a silent button.
      if (armAckWatchdog) clearTimeout(armAckWatchdog);
      armAckWatchdog = setTimeout(() => {
        armAckWatchdog = null;
        emitStatusText(mainWindow, 4, `No response to ${arm ? 'ARM' : 'DISARM'} from sysid ${target.sysid} — check flight mode, sysid and link`);
      }, 3000);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Failed to ${arm ? 'arm' : 'disarm'}`, message);
      return false;
    }
  });

  // Switch ArduPilot flight mode. We send BOTH:
  //   1. MAV_CMD_DO_SET_MODE (command 176) via COMMAND_LONG — the modern,
  //      universally-supported path. FCU returns COMMAND_ACK so we know
  //      whether it took. This is what Mission Planner, QGC, and every
  //      current GCS use.
  //   2. The legacy SET_MODE message (msg 11) as a follow-up — some older
  //      ArduPilot builds and certain edge states accept the message but
  //      not the command. Belt-and-suspenders.
  // Symptom that drove us here: from a disarmed RTL state on a tailsitter,
  // legacy SET_MODE alone was being silently dropped — user couldn't get
  // out of RTL to arm. The COMMAND_LONG path resolves it.
  // Start, accept, cancel or save a calibration the vehicle declared. The routine runs
  // on the vehicle; this only carries the button press.
  ipcMain.handle(
    IPC_CHANNELS.VEHICLE_CAL_CONTROL,
    async (_, calId: string, action: number): Promise<boolean> => {
      const target = activeFlightTarget();
      if (!target) return false;
      try {
        const payload = serializeArdudeckCalControl({
          targetSystem: target.sysid,
          targetComponent: 1,
          calAction: action,
          calId,
        });
        const packet = await sendMavlinkPacket(
          ARDUDECK_CAL_CONTROL_ID, payload, ARDUDECK_CAL_CONTROL_CRC_EXTRA,
          { link: target.transport },
        );
        await target.transport.write(packet);
        connectionState.packetsSent++;
        return true;
      } catch (error) {
        sendLog(mainWindow, 'error', 'Calibration control failed',
          error instanceof Error ? error.message : t('common:unknownError'));
        return false;
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.MAVLINK_SET_MODE, async (_, customMode: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      return false;
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;

    try {
      const armedBit = isVehicleArmed(target.transport, target.sysid) ? 128 : 0;
      const baseMode = 1 | armedBit; // MAV_MODE_FLAG_CUSTOM_MODE_ENABLED + armed bit

      // DO_SET_MODE param semantics differ by firmware. ArduPilot reads the
      // whole custom mode number from param2. PX4's commander casts param2 to
      // a uint8 MAIN mode and param3 to the SUB mode, so handing it the packed
      // 32-bit value ((main<<16)|(sub<<24)) truncates to main=0 and the switch
      // is silently refused. Unpack for PX4.
      const isPx4Mode = connectionState.firmware === 'px4';
      const px4Main = (customMode >> 16) & 0xff;
      const px4Sub = (customMode >> 24) & 0xff;

      // 1. MAV_CMD_DO_SET_MODE — preferred path
      const cmdPayload = serializeCommandLong({
        targetSystem: target.sysid,
        targetComponent: 1,
        command: 176, // MAV_CMD_DO_SET_MODE
        confirmation: 0,
        param1: baseMode,
        param2: isPx4Mode ? px4Main : customMode,
        param3: isPx4Mode ? px4Sub : 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });
      const cmdPacket = await sendMavlinkPacket(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { link: target.transport });
      await target.transport.write(cmdPacket);
      connectionState.packetsSent++;

      // 2. Legacy SET_MODE — fallback for older builds that don't honor cmd 176
      const setModePayload = serializeSetMode({
        targetSystem: target.sysid,
        baseMode,
        customMode,
      });
      const setModePacket = await sendMavlinkPacket(SET_MODE_ID, setModePayload, SET_MODE_CRC_EXTRA, { link: target.transport });
      await target.transport.write(setModePacket);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Sent SET_MODE customMode=${customMode} (DO_SET_MODE + legacy) to sysid ${target.sysid}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to set mode', message);
      return false;
    }
  });

  // MAV_CMD_NAV_VTOL_TAKEOFF (command 84) — vertical takeoff for VTOL /
  // tailsitter / quadplane. Vehicle hovers up to `altitude` and holds
  // position.
  //
  // CRITICAL: must be sent via COMMAND_INT (msg 75), NOT COMMAND_LONG
  // (msg 76). NAV_VTOL_TAKEOFF carries an altitude in z; ArduPilot reads the
  // surrounding frame to know whether that's MSL or home-relative. With
  // COMMAND_LONG there is no frame field — ArduPilot defaults to absolute
  // MSL on this command, so `z=10m` means "fly to 10m AMSL". Home is
  // typically at >10m MSL → target is "below current alt" → FCU declares
  // takeoff complete instantly, motors spin briefly then drop to 0%, vehicle
  // sits there armed in the post-takeoff state. Using COMMAND_INT with
  // MAV_FRAME_GLOBAL_RELATIVE_ALT_INT (frame=6) makes the altitude relative
  // to home, which is what every GCS expects.
  // Sending plain NAV_TAKEOFF (22) to a tail-standing aircraft pitches it
  // forward into the ground — separate IPC keeps the call sites unambiguous
  // about which one they want.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_COMMAND_VTOL_TAKEOFF, async (_, altitude: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      return false;
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;
    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: 6,         // MAV_FRAME_GLOBAL_RELATIVE_ALT_INT
        command: 84,      // MAV_CMD_NAV_VTOL_TAKEOFF
        current: 0,
        autocontinue: 0,
        // param1 (transition heading): 0 = use vehicle's current heading
        param1: 0,
        param2: 0,
        param3: 0,
        param4: 0,
        x: 0,             // lat unused for VTOL takeoff (climbs in place)
        y: 0,             // lon unused for VTOL takeoff
        z: altitude,      // home-relative metres
      });
      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;
      sendLog(mainWindow, 'info', `Sent VTOL_TAKEOFF (COMMAND_INT, rel-alt=${altitude}m) to sysid ${target.sysid}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send VTOL takeoff command', message);
      return false;
    }
  });

  // MAV_CMD_NAV_TAKEOFF (command 22) - takeoff to altitude.
  // param1 = minimum pitch angle (deg). Copter ignores it; plane uses it as
  // initial climb pitch. 0° means "climb level" → plane won't lift off.
  // Default 15° is a safe climb pitch for fixed-wing.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_COMMAND_TAKEOFF, async (_, altitude: number, pitchDeg?: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      return false;
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;

    const pitch = typeof pitchDeg === 'number' ? pitchDeg : 15;

    try {
      const payload = serializeCommandLong({
        targetSystem: target.sysid,
        targetComponent: 1,
        command: 22,
        confirmation: 0,
        param1: pitch,
        param2: 0,
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: altitude,
      });

      const packet = await sendMavlinkPacket(COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Sent TAKEOFF command to sysid ${target.sysid}, altitude=${altitude}m pitch=${pitch}°`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send takeoff command', message);
      return false;
    }
  });

  // Cargo steering and commands go to whatever vehicle the pilot is commanding.
  vehicleControl.setBackend({
    target: () => {
      const t = resolveVehicleTarget(connectionRegistry.getActiveVehicleKey());
      return t ? { sysid: t.sysid, compid: t.compid } : null;
    },
    send: async (msgid, payload, crcExtra) => {
      const t = resolveVehicleTarget(connectionRegistry.getActiveVehicleKey());
      if (!t?.transport.isOpen) return false;
      const packet = await sendMavlinkPacket(msgid, payload, crcExtra, { link: t.transport });
      await t.transport.write(packet);
      connectionState.packetsSent++;
      return true;
    },
  });

  // MAV_CMD_DO_REPOSITION (command 192) via COMMAND_INT - fly to a location in GUIDED mode.
  // Uses COMMAND_INT (msg 75) instead of COMMAND_LONG so lat/lon are int32 (degrees * 1e7)
  // which preserves full precision. COMMAND_LONG float32 truncates coordinates.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_GOTO, async (_, lat: number, lon: number, alt: number, frame?: number, yawRad?: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      sendLog(mainWindow, 'warn', 'Move command: no active vehicle to command');
      return false;
    }

    // Altitude reference frame (COMMAND_INT *_INT variants): 6 = rel home
    // (default, legacy behavior), 11 = terrain, 5 = AMSL. Guard to the three
    // supported codes so a bad renderer value can't send a garbage frame.
    const altFrame = frame === 11 || frame === 5 ? frame : 6;

    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: altFrame,    // MAV_FRAME_GLOBAL_{RELATIVE_ALT,TERRAIN_ALT,}_INT
        command: 192,       // MAV_CMD_DO_REPOSITION
        current: 0,
        autocontinue: 0,
        param1: -1,         // groundspeed: -1 = use default
        param2: 1,          // MAV_DO_REPOSITION_FLAGS_CHANGE_MODE (auto-switch to GUIDED)
        param3: 0,          // reserved
        // Yaw: PX4 stores param4 RAW into position_setpoint.yaw, which is in
        // RADIANS (navigator_main.cpp v1.15.4: rep->current.yaw = cmd.param4).
        // 0 forces the whole leg to be flown FACING NORTH; NaN = default yaw
        // behavior (face direction of travel). A finite yawRad (Look Here on
        // PX4) pins the heading. ArduPilot ignores it here — keep legacy 0.
        param4: connectionState.firmware === 'px4'
          ? (typeof yawRad === 'number' && Number.isFinite(yawRad) ? yawRad : NaN)
          : 0,
        x: Math.round(lat * 1e7),  // latitude as int32 (degrees * 1e7)
        y: Math.round(lon * 1e7),  // longitude as int32 (degrees * 1e7)
        z: alt,             // altitude (meters, relative to the frame above)
      });

      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;
      lastGotoFrameBySysid.set(target.sysid, altFrame);

      // Mode + target sysid at send time: a FAILED ack with fence off means
      // either "not in GUIDED and the mode switch was refused" or the wrong
      // vehicle got the command - this line discriminates.
      const frameName = altFrame === 11 ? 'terrain' : altFrame === 5 ? 'AMSL' : 'rel-home';
      // Flag when the pinned selection did not resolve and the command fell back
      // to the primary/first vehicle - the "clicked SYS 7, commanded SYS 1" case.
      const activeKey = connectionRegistry.getActiveVehicleKey();
      const pinned = activeKey ? connectionRegistry.getVehicleByKey(activeKey) : null;
      const fallback = !pinned || pinned.sysid !== target.sysid ? ' [FALLBACK TARGET - fleet selection did not resolve]' : '';
      sendLog(mainWindow, fallback ? 'warn' : 'info', `Sent DO_REPOSITION to ${lat.toFixed(7)}, ${lon.toFixed(7)}, alt=${alt.toFixed(1)}m ${frameName} (mode=${lastFlightModeName}, sysid=${target.sysid})${fallback}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send GO_TO command', message);
      return false;
    }
  });

  // MAV_CMD_DO_ORBIT (command 34) via COMMAND_INT - orbit a point at a given altitude.
  // ArduPilot copters/planes will switch to CIRCLE mode and orbit the specified center.
  // radius positive = clockwise orbit, negative = counter-clockwise (when viewed from above).
  // Concrete numeric defaults are used instead of NaN because some ArduPilot
  // build configs reject NaN params for DO_ORBIT.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_ORBIT, async (_, lat: number, lon: number, alt: number, radius: number, frame?: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      sendLog(mainWindow, 'warn', 'ORBIT command skipped: no active vehicle');
      return false;
    }

    // Altitude frame: 6 = rel home (default), 11 = terrain, 5 = AMSL.
    const altFrame = frame === 11 || frame === 5 ? frame : 6;

    // ArduPlane (plane and quadplane) has no DO_ORBIT: it circles a DO_REPOSITION target,
    // param3 = loiter radius, param4 non-zero = CCW (GCS_MAVLink_Plane.cpp handle_command_int_do_reposition)
    const activeKey = connectionRegistry.getActiveVehicleKey();
    const veh = activeKey ? connectionRegistry.getVehicleByKey(activeKey) : null;
    const mavType = veh?.mavType ?? connectionState.mavType;
    const isArduPilot = veh ? veh.autopilot === 3 : connectionState.firmware === 'ardupilot';
    const isArduPlane = isArduPilot && mavType !== undefined && (mavType === 1 || (mavType >= 19 && mavType <= 25));
    if (isArduPlane) {
      try {
        const payload = serializeCommandInt({
          targetSystem: target.sysid,
          targetComponent: 1,
          frame: altFrame,
          command: 192,       // MAV_CMD_DO_REPOSITION
          current: 0,
          autocontinue: 0,
          param1: -1,         // groundspeed: default
          param2: 1,          // MAV_DO_REPOSITION_FLAGS_CHANGE_MODE (GUIDED)
          param3: Math.abs(radius),
          param4: radius < 0 ? 1 : 0,
          x: Math.round(lat * 1e7),
          y: Math.round(lon * 1e7),
          z: alt,
        });
        const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
        await target.transport.write(packet);
        connectionState.packetsSent++;
        lastGotoFrameBySysid.set(target.sysid, altFrame);
        sendLog(mainWindow, 'info', `Sent plane orbit (DO_REPOSITION) center=${lat.toFixed(7)}, ${lon.toFixed(7)} alt=${alt.toFixed(1)}m radius=${Math.abs(radius)}m ${radius < 0 ? 'CCW' : 'CW'}`);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common:unknownError');
        sendLog(mainWindow, 'error', 'Failed to send ORBIT command', message);
        return false;
      }
    }

    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: altFrame,    // MAV_FRAME_GLOBAL_{RELATIVE_ALT,TERRAIN_ALT,}_INT
        command: 34,        // MAV_CMD_DO_ORBIT
        current: 0,
        autocontinue: 0,
        param1: radius,     // radius (m); negative = CCW
        param2: 5,          // velocity (m/s); positive = use this speed
        param3: 0,          // yaw behavior: 0 = HOLD_FRONT_TO_CIRCLE_CENTER (face center)
        param4: 0,          // orbits to complete; 0 = unlimited
        x: Math.round(lat * 1e7),
        y: Math.round(lon * 1e7),
        z: alt,
      });

      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Sent DO_ORBIT center=${lat.toFixed(7)}, ${lon.toFixed(7)} alt=${alt.toFixed(1)}m radius=${radius}m`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send ORBIT command', message);
      return false;
    }
  });

  /**
   * MAV_CMD_DO_CHANGE_SPEED (178) for a live guided move.
   *
   * speedType is not cosmetic: ArduPilot aircraft act on airspeed (0) while
   * rovers and PX4 only act on ground speed (1), so the caller decides.
   */
  ipcMain.handle(IPC_CHANNELS.MAVLINK_CHANGE_SPEED, async (_, speedMs: number, speedType: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) return false;
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;

    try {
      // COMMAND_INT, like the neighbouring guided commands: ArduPilot's
      // handler signature is command_int and newer firmware is narrowing what
      // it accepts as COMMAND_LONG.
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: 0,
        command: 178,     // MAV_CMD_DO_CHANGE_SPEED
        current: 0,
        autocontinue: 0,
        param1: speedType,
        param2: speedMs,  // must be > 0 or ArduPilot denies it
        param3: -1,       // throttle: unchanged
        param4: 0,        // absolute value, not an offset
        x: 0,
        y: 0,
        z: 0,
      });
      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;
      sendLog(mainWindow, 'info', `Sent DO_CHANGE_SPEED ${speedMs.toFixed(1)} m/s (type ${speedType})`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send DO_CHANGE_SPEED', message);
      return false;
    }
  });

  /**
   * MAV_CMD_DO_CHANGE_ALTITUDE (186): new target altitude above home for the
   * current navigation target (ArduPlane AUTO, GUIDED, LOITER, CRUISE).
   * param2 is the altitude frame; 3 = MAV_FRAME_GLOBAL_RELATIVE_ALT.
   */
  ipcMain.handle(IPC_CHANNELS.MAVLINK_CHANGE_ALTITUDE, async (_, altitudeM: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target || !Number.isFinite(altitudeM)) return false;
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;

    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: 0,
        command: 186,     // MAV_CMD_DO_CHANGE_ALTITUDE
        current: 0,
        autocontinue: 0,
        param1: altitudeM,
        param2: 3,        // MAV_FRAME_GLOBAL_RELATIVE_ALT
        param3: 0,
        param4: 0,
        x: 0,
        y: 0,
        z: 0,
      });
      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;
      sendLog(mainWindow, 'info', `Sent DO_CHANGE_ALTITUDE ${altitudeM.toFixed(1)} m (relative)`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send DO_CHANGE_ALTITUDE', message);
      return false;
    }
  });

  // MAV_CMD_NAV_LAND (command 21) via COMMAND_INT - land at a specific lat/lon.
  // Sent as a guided-mode command; ArduPilot switches to LAND and descends at the target.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_LAND, async (_, lat: number, lon: number): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) return false;

    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: 3,           // MAV_FRAME_GLOBAL_RELATIVE_ALT
        command: 21,        // MAV_CMD_NAV_LAND
        current: 0,
        autocontinue: 0,
        param1: 0,          // abort altitude (0 = use default)
        param2: 0,          // precision land mode (0 = normal)
        param3: 0,          // empty
        param4: NaN,        // desired yaw on touchdown (NaN = current heading)
        x: Math.round(lat * 1e7),
        y: Math.round(lon * 1e7),
        z: 0,               // landing altitude (ignored on touchdown)
      });

      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Sent NAV_LAND at ${lat.toFixed(7)}, ${lon.toFixed(7)}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send LAND command', message);
      return false;
    }
  });

  // MAV_CMD_USER_1..5 via COMMAND_INT - dispatches to FC-side Lua script handlers.
  // Used by ArduDeck's installed scripts (e.g. orbit) to receive structured
  // commands with full lat/lon precision + 4 float params.
  ipcMain.handle(IPC_CHANNELS.MAVLINK_USER_COMMAND, async (
    _, cmdId: number, lat: number, lon: number, alt: number,
    param1: number, param2: number, param3: number, param4: number,
  ): Promise<boolean> => {
    const target = activeFlightTarget();
    if (!target) {
      sendLog(mainWindow, 'warn', 'USER_COMMAND skipped: no active vehicle');
      return false;
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return false;
    if (cmdId < 31010 || cmdId > 31014) {
      sendLog(mainWindow, 'error', `USER_COMMAND rejected: cmdId ${cmdId} outside USER_1..5 range`);
      return false;
    }
    try {
      const payload = serializeCommandInt({
        targetSystem: target.sysid,
        targetComponent: 1,
        frame: 6,           // MAV_FRAME_GLOBAL_RELATIVE_ALT_INT
        command: cmdId,
        current: 0,
        autocontinue: 0,
        param1, param2, param3, param4,
        x: Math.round(lat * 1e7),
        y: Math.round(lon * 1e7),
        z: alt,
      });
      const packet = await sendMavlinkPacket(COMMAND_INT_ID, payload, COMMAND_INT_CRC_EXTRA, { link: target.transport });
      await target.transport.write(packet);
      connectionState.packetsSent++;
      sendLog(mainWindow, 'info', `Sent USER_${cmdId - 31009} lat=${lat.toFixed(7)} lon=${lon.toFixed(7)} alt=${alt} p1=${param1} p2=${param2}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', `Failed to send USER_${cmdId - 31009}`, message);
      return false;
    }
  });

  // ─── Script Installer IPC ──────────────────────────────────────────────────
  // Builds an FcAdapter against the local main-process closures (transport,
  // connectionState, sendMavlinkPacket etc) and wires the renderer-facing
  // installer API. State updates are pushed on SCRIPT_INSTALLER_STATE.

  const buildFcAdapter = (): FcAdapter => ({
    // Stable per-FC ID. Until AUTOPILOT_VERSION uid tracking is wired in, derive
    // a session-stable ID from the connection's transport+systemId. Replace
    // with the real uid2 from AUTOPILOT_VERSION when available.
    getAutopilotUid: () => {
      if (!connectionState.isConnected) return null;
      const sys = connectionState.systemId ?? 1;
      const transport = connectionState.portPath ?? connectionState.transport ?? 'unknown';
      return `sys${sys}@${transport}`;
    },
    getVehicleLabel: () => connectionState.autopilot ?? connectionState.vehicleType ?? null,
    isFtpSupported: () => Boolean(currentTransport?.isOpen && connectionState.isConnected),
    isVehicleArmed: () => lastReportedArmed === true,
    isSitl: () => connectionState.isSitl === true,
    probeWritability: async (probePath: string) => {
      // SITL: write directly to the host filesystem in the SITL working dir.
      // We control the SITL launcher (cwd = dirname(binaryPath)), so we know
      // exactly where /APM/scripts/ should go - no need to round-trip through
      // FTP. Probe = check the working dir is writable.
      if (connectionState.isSitl) {
        const cfg = ardupilotSitlProcess.currentConfig;
        if (!cfg) return { verdict: 'no_response' as const, detail: t('main:ipc.sitlConfigLost') };
        try {
          const binaryPath = ardupilotSitlProcess.getBinaryPath(cfg.vehicleType, cfg.releaseTrack, cfg.model);
          const fs = await import('fs/promises');
          const path = await import('path');
          // SITL loads scripts from <cwd>/scripts/, not /APM/scripts/.
          const scriptsDir = path.join(path.dirname(binaryPath), 'scripts');
          await fs.mkdir(scriptsDir, { recursive: true });
          // Quick write+delete probe to confirm permissions.
          const probe = path.join(scriptsDir, '.ardudeck_probe');
          await fs.writeFile(probe, '');
          await fs.unlink(probe);
          return { verdict: 'writable' as const };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { verdict: 'rejected' as const, detail: t('main:ipc.sitlWriteFailed', { error: msg }) };
        }
      }
      const targetSys = connectionState.systemId ?? 1;
      const targetComp = 1;
      const probeClient = new MavlinkFtpClient({
        sendPacket: async (ftpPayload: Uint8Array) => {
          const ftpMsg = serializeFileTransferProtocol({
            targetNetwork: 0,
            targetSystem: targetSys,
            targetComponent: targetComp,
            payload: Array.from(ftpPayload),
          });
          const packet = await sendMavlinkPacket(FILE_TRANSFER_PROTOCOL_ID, ftpMsg, FILE_TRANSFER_PROTOCOL_CRC_EXTRA);
          await currentTransport!.write(packet);
          connectionState.packetsSent++;
        },
        log: (level, message) => sendLog(mainWindow, level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug', message),
      });
      const previousFtpClient = ftpClient;
      ftpClient = probeClient;
      try {
        const result = await probeClient.probeWrite(probePath, 1500);
        if (result.ok) return { verdict: 'writable' as const };
        const err = result.error ?? 'unknown';
        if (/no response/i.test(err)) {
          return { verdict: 'no_response' as const, detail: t('main:ipc.writeProbeNoResponse') };
        }
        if (/FileNotFound/i.test(err)) {
          return { verdict: 'no_sd_card' as const, detail: t('main:ipc.parentDirMissing') };
        }
        return { verdict: 'rejected' as const, detail: t('main:ipc.writeProbeRejected', { error: String(err) }) };
      } finally {
        ftpClient = previousFtpClient;
      }
    },
    readParams: async (paramIds: string[]): Promise<Record<string, number>> => {
      // Reuse the existing PARAM_READ_BATCH path. We don't want to duplicate
      // the per-param request/timeout machinery, so call ourselves through
      // the same internal helper (extracted into a local closure if needed).
      // For simplicity we call the IPC handler's underlying logic here.
      const targetSystem = connectionState.systemId ?? 1;
      const targetComponent = 1;
      const PER_PARAM_TIMEOUT_MS = 1500;
      const out: Record<string, number> = {};
      await Promise.all(paramIds.map((paramId) => new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (pendingParamReads.get(paramId)) pendingParamReads.delete(paramId);
          resolve();
        }, PER_PARAM_TIMEOUT_MS);
        pendingParamReads.set(paramId, (value) => {
          clearTimeout(timer);
          out[paramId] = value;
          resolve();
        });
        (async () => {
          try {
            const reqPayload = serializeParamRequestRead({
              targetSystem, targetComponent, paramId, paramIndex: -1,
            });
            const packet = await sendMavlinkPacket(PARAM_REQUEST_READ_ID, reqPayload, PARAM_REQUEST_READ_CRC_EXTRA);
            await currentTransport!.write(packet);
            connectionState.packetsSent++;
          } catch {
            clearTimeout(timer);
            resolve();
          }
        })();
      })));
      return out;
    },
    setParam: async (paramId: string, value: number): Promise<boolean> => {
      // Best-effort PARAM_SET. We trust the existing receivedParams to track
      // the resulting PARAM_VALUE update; here we just send and verify by
      // re-reading after a short delay.
      try {
        const targetSystem = connectionState.systemId ?? 1;
        const targetComponent = 1;
        // Look up paramType from receivedParams cache, default to REAL32 (9).
        const cached = receivedParams.get(paramId);
        const paramType = resolveParamSetType(cached?.paramType ?? 9);
        const setPayload = serializeParamSet({
          targetSystem, targetComponent, paramId, paramValue: value, paramType,
        });
        if (connectionState.firmware === 'px4') {
          encodePx4ParamSetValue(setPayload, value, paramType);
        }
        const packet = await sendMavlinkPacket(PARAM_SET_ID, setPayload, PARAM_SET_CRC_EXTRA);
        await currentTransport!.write(packet);
        connectionState.packetsSent++;
        // Verify
        await new Promise(r => setTimeout(r, 500));
        const verify = await new Promise<number | null>((resolve) => {
          const timer = setTimeout(() => {
            if (pendingParamReads.get(paramId)) pendingParamReads.delete(paramId);
            resolve(null);
          }, 1500);
          pendingParamReads.set(paramId, (v) => { clearTimeout(timer); resolve(v); });
          (async () => {
            const reqPayload = serializeParamRequestRead({
              targetSystem, targetComponent, paramId, paramIndex: -1,
            });
            const pkt = await sendMavlinkPacket(PARAM_REQUEST_READ_ID, reqPayload, PARAM_REQUEST_READ_CRC_EXTRA);
            await currentTransport!.write(pkt);
            connectionState.packetsSent++;
          })().catch(() => {});
        });
        return verify === value;
      } catch (err) {
        sendLog(mainWindow, 'error', `setParam ${paramId} failed`, err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    rebootAndReconnect: async (timeoutSec: number): Promise<boolean> => {
      try {
        const targetSystem = connectionState.systemId ?? 1;
        const targetComponent = 1;
        // Schedule auto-reconnect BEFORE sending the reboot command, so the
        // existing reconnect machinery captures the connection options while
        // the connection is still alive (it reads connectionState).
        scheduleReconnect({
          reason: t('main:ipc.scriptInstallApplyingParam'),
          delayMs: 4000,    // typical FC boot time
          timeoutMs: timeoutSec * 1000,
          maxAttempts: 20,
        });
        const cmdPayload = serializeCommandLong({
          targetSystem, targetComponent,
          command: 246, // MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN
          confirmation: 0,
          param1: 1, param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
        });
        const packet = await sendMavlinkPacket(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA);
        await currentTransport!.write(packet);
        connectionState.packetsSent++;
        sendLog(mainWindow, 'info', 'Sent FC reboot command; waiting for reconnect…');
        // Poll for reconnect via the existing auto-reconnect logic
        const deadline = Date.now() + timeoutSec * 1000;
        while (Date.now() < deadline) {
          if (connectionState.isConnected && !connectionState.isReconnecting) {
            // Give the FC a moment to send its first heartbeat after reconnect
            // so subsequent param reads have a known systemId.
            await new Promise(r => setTimeout(r, 500));
            return true;
          }
          await new Promise(r => setTimeout(r, 250));
        }
        sendLog(mainWindow, 'warn', 'FC did not reconnect within the timeout window');
        return false;
      } catch (err) {
        sendLog(mainWindow, 'error', 'reboot failed', err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    ftpUpload: async (path: string, contents: Uint8Array, onProgress) => {
      // SITL: bypass MAVLink-FTP entirely and write straight to the host
      // filesystem in the SITL working dir. ArduPilot's SITL FTP-write path
      // is genuinely unreliable, but we control the launcher's cwd so we
      // know exactly where the script should land. After writing, we also
      // restart the SITL process - ArduPilot only loads scripts at boot,
      // and a MAVLink reboot command on SITL kills the process without
      // respawning it (HAL_SITL just exit()s).
      if (connectionState.isSitl) {
        const cfg = ardupilotSitlProcess.currentConfig;
        if (!cfg) throw new Error(t('main:ipc.sitlLauncherUnavailable'));
        const fs = await import('fs/promises');
        const nodePath = await import('path');
        const binaryPath = ardupilotSitlProcess.getBinaryPath(cfg.vehicleType, cfg.releaseTrack, cfg.model);
        // SITL reads scripts from <cwd>/scripts/ — the /APM/ prefix used in
        // FC-style paths is the SD-card mount point on real hardware and does
        // NOT exist in HAL_SITL's filesystem. We strip the /APM/ prefix and
        // also write a copy to the FTP-virtual location so MAVLink-FTP-based
        // tooling sees the same file.
        const relPath = path.replace(/^\/+/, '');
        const sitlRelPath = relPath.replace(/^APM\//, '');
        const sitlFsPath = nodePath.join(nodePath.dirname(binaryPath), sitlRelPath);
        const ftpMirrorPath = nodePath.join(nodePath.dirname(binaryPath), relPath);
        await fs.mkdir(nodePath.dirname(sitlFsPath), { recursive: true });
        await fs.mkdir(nodePath.dirname(ftpMirrorPath), { recursive: true });
        onProgress(0, contents.length);
        await fs.writeFile(sitlFsPath, contents);
        await fs.writeFile(ftpMirrorPath, contents);
        onProgress(contents.length, contents.length);
        sendLog(mainWindow, 'info', `SITL: wrote ${contents.length} B → ${sitlFsPath} (and FTP mirror)`);

        // Restart SITL so ArduPilot loads the freshly-written script.
        //
        // Order matters here:
        //  1. Schedule the reconnect FIRST so isReconnectPending() returns
        //     true when the transport-close handler fires - otherwise the
        //     handler would do full cleanup (clearing currentTransport etc.)
        //     and the later reconnect would have no transport to recreate.
        //  2. Use restart() which actually awaits the process exit before
        //     respawning - the stock stop() is fire-and-forget and races
        //     the OS releasing TCP port 5760 against the new bind.
        //  3. Verify start() succeeded - it returns {success, error}, not
        //     throws; silent failures here were the previous bug.
        sendLog(mainWindow, 'info', 'SITL: restarting process to load the new script…');
        scheduleReconnect({
          reason: t('main:ipc.scriptInstallRestartingSitl'),
          delayMs: 8000,
          timeoutMs: 60000,
          maxAttempts: 40,
        });

        const restartResult = await ardupilotSitlProcess.restart();
        if (!restartResult.success) {
          throw new Error(t('main:ipc.sitlRestartFailed', { error: restartResult.error ?? 'unknown error' }));
        }
        sendLog(mainWindow, 'info', `SITL: relaunched OK, waiting for ArduPilot to boot and load the script…`);
        return true;
      }

      const targetSys = connectionState.systemId ?? 1;
      const targetComp = 1;
      const client = new MavlinkFtpClient({
        sendPacket: async (ftpPayload: Uint8Array) => {
          const ftpMsg = serializeFileTransferProtocol({
            targetNetwork: 0,
            targetSystem: targetSys,
            targetComponent: targetComp,
            payload: Array.from(ftpPayload),
          });
          const packet = await sendMavlinkPacket(FILE_TRANSFER_PROTOCOL_ID, ftpMsg, FILE_TRANSFER_PROTOCOL_CRC_EXTRA);
          await currentTransport!.write(packet);
          connectionState.packetsSent++;
        },
        log: (level, message) => {
          sendLog(mainWindow, level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug', message);
        },
      });
      // Route incoming FTP responses to this client for the duration of upload.
      // The existing global ftpClient is for downloads; we temporarily redirect.
      const previousFtpClient = ftpClient;
      ftpClient = client;
      try {
        const result = await client.uploadFile(path, contents, onProgress);
        if (!result.ok) {
          // Surface the actual NAK message via a thrown error so the installer
          // service can include it in the user-facing error modal.
          throw new Error(result.error ?? 'FTP upload failed');
        }
        return true;
      } finally {
        ftpClient = previousFtpClient;
      }
    },
    getLoadedScriptCount: async () => null, // not implemented (best-effort optional check)
  });

  // Push script-health transitions to the renderer + auto-register the FC
  // when a previously-unknown vehicle starts publishing the AD_HB heartbeat.
  // This closes the loop for users who side-loaded the script manually:
  // they don't need to reopen any dialog, the registry just notices the
  // heartbeat and treats the FC as having ArduDeck commands installed.
  subscribeHealth((health) => {
    safeSend(mainWindow, IPC_CHANNELS.SCRIPT_HEALTH_CHANGED, health);
    if (health.status === 'present') {
      const adapter = buildFcAdapter();
      const uid = adapter.getAutopilotUid();
      if (!uid) return;
      const existing = scriptRegistry.get(uid);
      if (existing) return; // already known
      const bundle = getScriptBundle();
      const entry = scriptRegistry.buildFreshEntry({
        autopilotUid: uid,
        vehicleLabel: adapter.getVehicleLabel(),
        scriptVersion: String(health.version),
        scriptSha256: bundle.manifest.sha256,
        enabledCommands: bundle.manifest.commands.map(c => c.name),
        installMethod: 'manual',
      });
      scriptRegistry.setEntry(entry);
      sendLog(mainWindow, 'info', `Detected manually-installed ArduDeck script v${health.version} on ${uid}`);
    }
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_GET_MANIFEST, () => {
    return getScriptBundle().manifest;
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_GET_SOURCE, () => {
    return getScriptBundle().source;
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_RUN_PREFLIGHT, async () => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return [{
        id: 'not_connected',
        label: t('main:ipc.notConnectedFc'),
        severity: 'block' as const,
        detail: t('main:ipc.connectBeforePreflight'),
        fix: null,
      }];
    }
    const adapter = buildFcAdapter();
    const bundle = getScriptBundle();
    const requiredParams = bundle.manifest.requirements.map(r => r.param);
    const params = await adapter.readParams([...requiredParams, 'SCR_LD_NUM']);
    const loadedScriptCount = await adapter.getLoadedScriptCount();
    const { runPreflight } = await import('./script-installer/preflight.js');
    return runPreflight({
      manifest: bundle.manifest,
      paramValues: params,
      vehicleArmed: adapter.isVehicleArmed(),
      ftpSupported: adapter.isFtpSupported(),
      loadedScriptCount: loadedScriptCount ?? undefined,
    });
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_BEGIN, async () => {
    const adapter = buildFcAdapter();
    const bundle = getScriptBundle();
    void installerService.beginInstall({
      bundle,
      adapter,
      emitter: (phase) => safeSend(mainWindow, IPC_CHANNELS.SCRIPT_INSTALLER_STATE, phase),
    });
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_GRANT_CONSENT, () => {
    installerService.grantConsent();
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_APPLY_FIX, async (_, fix: PreflightFix) => {
    await installerService.applyFix(fix);
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_CANCEL, () => {
    installerService.cancelInstall();
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_GET_REGISTRY, () => {
    const adapter = buildFcAdapter();
    const uid = adapter.getAutopilotUid();
    return uid ? scriptRegistry.get(uid) : null;
  });
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_GET_ALL_REGISTRY, () => {
    return scriptRegistry.getAll();
  });
  // Save the bundled Lua source to a user-chosen file path. Used as the
  // manual-install fallback when MAVLink FTP write is rejected by the FC.
  // The user copies the resulting .lua to /APM/scripts/ on the SD card and
  // reboots; the script registers itself when the heartbeat arrives.
  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_SAVE_TO_DISK, async (): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const bundle = getScriptBundle();
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveLuaScriptTitle'),
        defaultPath: bundle.manifest.filename,
        filters: [
          { name: t('main:fileFilters.luaScript'), extensions: ['lua'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) return { success: false, error: 'Cancelled' };
      const fs = await import('fs/promises');
      await fs.writeFile(result.filePath, bundle.sourceBytes);
      sendLog(mainWindow, 'info', `Saved ${bundle.manifest.filename} → ${result.filePath} (${bundle.sourceBytes.length} bytes, sha256 ${bundle.manifest.sha256.slice(0, 12)}…)`);
      return { success: true, filePath: result.filePath };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendLog(mainWindow, 'error', `Failed to save Lua script to disk: ${msg}`);
      return { success: false, error: msg };
    }
  });

  setScriptInstallAdapter(buildFcAdapter);

  // ─── MAVLink-FTP file browser (read-only) ──────────────────────────
  // Both handlers share the same transient FtpClient pattern as the script
  // installer's probeWritability: build a client wired to the live MAVLink
  // transport, swap it into the global ftpClient slot so incoming
  // FILE_TRANSFER_PROTOCOL responses reach it, do the operation, restore.

  function buildBrowserFtpClient(focus: FocusedVehicle): MavlinkFtpClient {
    const targetSys = focus.sysid;
    const targetComp = 1;
    return new MavlinkFtpClient({
      sendPacket: async (ftpPayload: Uint8Array) => {
        const ftpMsg = serializeFileTransferProtocol({
          targetNetwork: 0,
          targetSystem: targetSys,
          targetComponent: targetComp,
          payload: Array.from(ftpPayload),
        });
        await sendToFocusedVehicle(focus, FILE_TRANSFER_PROTOCOL_ID, ftpMsg, FILE_TRANSFER_PROTOCOL_CRC_EXTRA);
      },
      log: (level, message) => sendLog(mainWindow, level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug', message),
    });
  }

  // ArduPilot's AP_Filesystem multiplexes several virtual filesystems behind
  // well-known prefixes. Only some of them implement opendir, so only some
  // are browsable:
  //   - "APM"     - SD card root (FATFS on real hw; on SITL POSIX maps to
  //                 cwd, may return FileNotFound depending on the build)
  //   - "@SYS"    - opendir at root only (threads.txt, etc.)
  //   - "@ROMFS"  - embedded firmware filesystem, opendir works
  // "@PARAM" and "@MISSION" deliberately omitted: they expose virtual files
  // (param.pck, mission.dat) for direct OpenFileRO access but their
  // backends do not implement opendir, so listing them returns FailErrno
  // with a meaningless stale errno. Users access those via the Parameters
  // and Mission views instead.
  const VIRTUAL_ROOTS: ReadonlyArray<{ kind: 'dir'; name: string }> = [
    { kind: 'dir', name: 'APM' },
    { kind: 'dir', name: '@SYS' },
    { kind: 'dir', name: '@ROMFS' },
  ];

  ipcMain.handle(IPC_CHANNELS.MAVLINK_FTP_LIST, async (_, path: string): Promise<{
    success: boolean;
    entries?: Array<{ kind: 'dir' | 'file'; name: string; size?: number }>;
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'MAVLink-FTP requires a MAVLink connection' };
    }
    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      const result = await client.listDirectory(path);
      const isRoot = path === '/' || path === '';

      if ('error' in result) {
        if (isRoot) {
          // The FC rejected listing "/" (typical on SITL POSIX). Fall back to
          // the synthesized virtual mount points so the user has somewhere to go.
          return { success: true, entries: [...VIRTUAL_ROOTS] };
        }
        return { success: false, error: `Could not list ${path}: ${result.error}` };
      }

      if (isRoot) {
        const seen = new Set(result.entries.map(e => e.name));
        const merged = [...result.entries, ...VIRTUAL_ROOTS.filter(v => !seen.has(v.name))];
        return { success: true, entries: merged };
      }
      return { success: true, entries: result.entries };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    } finally {
      ftpClient = previous;
    }
  });

  ipcMain.handle(IPC_CHANNELS.MAVLINK_FTP_DOWNLOAD, async (_, fcPath: string): Promise<{
    success: boolean;
    savedTo?: string;
    bytes?: number;
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'MAVLink-FTP requires a MAVLink connection' };
    }
    // Ask user where to save the file before doing any FC work.
    const defaultName = fcPath.split('/').filter(Boolean).pop() ?? 'download.bin';
    const dlg = await dialog.showSaveDialog(mainWindow, {
      title: t('main:ipc.saveFileTitle', { path: fcPath }),
      defaultPath: defaultName,
    });
    if (dlg.canceled || !dlg.filePath) {
      return { success: false, error: 'Cancelled' };
    }
    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      const bytes = await client.downloadFile(fcPath);
      if (bytes === null) {
        return { success: false, error: `FTP download of ${fcPath} failed` };
      }
      const fs = await import('fs/promises');
      await fs.writeFile(dlg.filePath, bytes);
      sendLog(mainWindow, 'info', `FTP downloaded ${fcPath} (${bytes.length} B) → ${dlg.filePath}`);
      return { success: true, savedTo: dlg.filePath, bytes: bytes.length };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    } finally {
      ftpClient = previous;
    }
  });

  // AP_Periph parameter docs, shared by every DroneCAN node that runs it.
  // Same 7-day disk cache as the vehicle metadata; stale cache beats nothing offline.
  let periphMetadata: ParameterMetadataStore | null = null;
  ipcMain.handle(IPC_CHANNELS.PERIPH_PARAM_METADATA, async () => {
    if (periphMetadata) return { success: true as const, data: periphMetadata };
    const cacheDir = join(app.getPath('userData'), 'param-metadata-cache');
    const cacheFile = join(cacheDir, 'ap_periph.json');
    let stale: ParameterMetadataStore | null = null;
    try {
      const { stat } = await import('node:fs/promises');
      const fresh = Date.now() - (await stat(cacheFile)).mtimeMs < 7 * 24 * 60 * 60 * 1000;
      const cached = JSON.parse(await readFile(cacheFile, 'utf-8')) as ParameterMetadataStore;
      if (fresh) {
        periphMetadata = cached;
        return { success: true as const, data: cached };
      }
      stale = cached;
    } catch {
      // No disk cache yet
    }
    try {
      const response = await fetch(AP_PERIPH_METADATA_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      periphMetadata = parsePeriphMetadata(await response.json());
      try {
        const { mkdir } = await import('node:fs/promises');
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFile, JSON.stringify(periphMetadata));
      } catch {
        // Non-critical
      }
      return { success: true as const, data: periphMetadata };
    } catch (err) {
      if (stale) {
        periphMetadata = stale;
        return { success: true as const, data: stale };
      }
      return { success: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.CAN_BUS_STATS, async (_, iface: number) => {
    const focus = focusedVehicle();
    if (!focus || (focus.isPrimaryVehicle && !isMavlinkFocus(focus))) {
      return { success: false as const, error: 'notConnected' };
    }
    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      const bytes = await client.downloadFile(`/${canStatsPath(iface)}`);
      if (!bytes) return { success: false as const, error: 'unavailable' };
      return { success: true as const, data: parseCanBusStats(new TextDecoder().decode(bytes)) };
    } catch (err) {
      return { success: false as const, error: err instanceof Error ? err.message : String(err) };
    } finally {
      ftpClient = previous;
    }
  });

  ipcMain.handle(IPC_CHANNELS.MAVLINK_FTP_UPLOAD, async (_, targetDir: string): Promise<{
    success: boolean;
    fcPath?: string;
    sourcePath?: string;
    bytes?: number;
    error?: string;
    cancelled?: boolean;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'MAVLink-FTP requires a MAVLink connection' };
    }
    const dlg = await dialog.showOpenDialog(mainWindow, {
      title: t('main:ipc.uploadToTitle', { dir: targetDir }),
      properties: ['openFile'],
    });
    if (dlg.canceled || dlg.filePaths.length === 0) {
      return { success: false, cancelled: true };
    }
    const sourcePath = dlg.filePaths[0]!;
    const fs = await import('fs/promises');
    const path = await import('path');
    const filename = path.basename(sourcePath);
    const fcPath = targetDir.endsWith('/') ? `${targetDir}${filename}` : `${targetDir}/${filename}`;

    let bytes: Uint8Array;
    try {
      const buf = await fs.readFile(sourcePath);
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (err) {
      return { success: false, error: `Could not read ${sourcePath}: ${err instanceof Error ? err.message : String(err)}` };
    }

    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      // Best-effort pre-clean so we don't leave trailing bytes from a larger
      // existing file behind (OpenFileWO does not truncate). Errors here are
      // expected when the file doesn't exist - removeFile already maps
      // FileNotFound to ok.
      const rm = await client.removeFile(fcPath);
      if (!rm.ok) {
        sendLog(mainWindow, 'debug', `FTP pre-upload removeFile ${fcPath} -> ${rm.error ?? 'unknown'} (continuing)`);
      }
      const result = await client.uploadFile(fcPath, bytes);
      if (!result.ok) {
        return { success: false, error: result.error ?? `Upload of ${fcPath} failed` };
      }
      sendLog(mainWindow, 'info', `FTP uploaded ${sourcePath} → ${fcPath} (${bytes.length} B)`);
      return { success: true, fcPath, sourcePath, bytes: bytes.length };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    } finally {
      ftpClient = previous;
    }
  });

  ipcMain.handle(IPC_CHANNELS.MAVLINK_FTP_DELETE, async (_, fcPath: string, kind: 'file' | 'dir'): Promise<{
    success: boolean;
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'MAVLink-FTP requires a MAVLink connection' };
    }
    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      const result = kind === 'dir'
        ? await client.removeDirectory(fcPath)
        : await client.removeFile(fcPath);
      if (!result.ok) {
        return { success: false, error: result.error ?? `Delete of ${fcPath} failed` };
      }
      sendLog(mainWindow, 'info', `FTP deleted ${kind} ${fcPath}`);
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    } finally {
      ftpClient = previous;
    }
  });

  ipcMain.handle(IPC_CHANNELS.MAVLINK_FTP_RENAME, async (_, oldPath: string, newPath: string): Promise<{
    success: boolean;
    error?: string;
  }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'MAVLink-FTP requires a MAVLink connection' };
    }
    const client = buildBrowserFtpClient(focus);
    const previous = ftpClient;
    ftpClient = client;
    try {
      const result = await client.rename(oldPath, newPath);
      if (!result.ok) {
        return { success: false, error: result.error ?? `Rename ${oldPath} → ${newPath} failed` };
      }
      sendLog(mainWindow, 'info', `FTP renamed ${oldPath} → ${newPath}`);
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    } finally {
      ftpClient = previous;
    }
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_INSTALLER_UNINSTALL, async () => {
    const adapter = buildFcAdapter();
    const uid = adapter.getAutopilotUid();
    if (!uid) return;
    const bundle = getScriptBundle();
    const path = `/APM/scripts/${bundle.manifest.filename}`;
    // TODO: implement FTP delete in MavlinkFtpClient. For now, mark uninstalled
    // in the registry but warn the user the file remains until they remove it
    // manually (via SD card or another GCS).
    sendLog(mainWindow, 'warn', `Uninstall: registry cleared for ${uid}; file at ${path} must be removed manually until FTP delete is implemented.`);
    scriptRegistry.appendAudit(uid, 'uninstall', `Cleared registry entry; file ${path} remains on FC.`);
    scriptRegistry.remove(uid);
    void adapter; // suppress unused
  });

  // PX4 motor test: MAV_CMD_ACTUATOR_TEST (310). param1 = value (motors 0..1),
  // param2 = timeout seconds (<= 0 releases control = stop, PX4 clamps to 3 s
  // max per command), param5 = output function (ACTUATOR_OUTPUT_FUNCTION:
  // MOTOR1 = 1). Denied by PX4 when armed or when COM_MOT_TEST_EN != 1.
  const sendPx4ActuatorTest = async (fn: number, value: number, timeoutS: number): Promise<void> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) return;
    const payload = serializeCommandLong({
      targetSystem: connectionState.systemId ?? 1,
      targetComponent: 1,
      command: 310, // MAV_CMD_ACTUATOR_TEST
      confirmation: 0,
      param1: value,
      param2: timeoutS,
      param3: 0,
      param4: 0,
      param5: fn,
      param6: 0,
      param7: 0,
    });
    const packet = await sendMavlinkPacket(COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
    await currentTransport.write(packet);
    connectionState.packetsSent++;
  };

  // Chain re-sends so a duration beyond PX4's 3 s per-command cap keeps running.
  const schedulePx4MotorRun = (fn: number, durationS: number, startDelayMs: number): void => {
    for (let offset = 0; offset < durationS; offset += 1) {
      const timeoutS = Math.min(durationS - offset, 3);
      const t = setTimeout(() => {
        void sendPx4ActuatorTest(fn, px4MotorTestValue, timeoutS).catch(() => { /* transport churn mid-test */ });
      }, startDelayMs + offset * 1000);
      px4MotorTestTimers.push(t);
    }
  };
  let px4MotorTestValue = 0;

  // Motor Test via MAV_CMD_DO_MOTOR_TEST (command 209)
  // Spins a single motor (or sequences through N motors) at the requested throttle.
  // ArduPilot refuses the command if the vehicle is armed.
  ipcMain.handle(IPC_CHANNELS.MOTOR_TEST_START, async (_, request: MotorTestStartRequest): Promise<MotorTestResponse> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: t('main:ipc.motorTestNeedsMavlink') };
    }

    if (focus.firmware === 'px4') {
      try {
        px4MotorTestValue = Math.max(0, Math.min(1, request.throttle / 100));
        if (request.motorCount && request.motorCount > 1) {
          // PX4 has no FC-side sequence mode: chain the motors here.
          for (let i = 0; i < request.motorCount; i++) {
            schedulePx4MotorRun(i + 1, request.duration, i * request.duration * 1000);
          }
        } else {
          // First segment sent immediately so transport errors surface to the UI
          await sendPx4ActuatorTest(request.motor, px4MotorTestValue, Math.min(request.duration, 3));
          if (request.duration > 3) {
            for (let offset = 3; offset < request.duration; offset += 1) {
              const timeoutS = Math.min(request.duration - offset, 3);
              const t = setTimeout(() => {
                void sendPx4ActuatorTest(request.motor, px4MotorTestValue, timeoutS).catch(() => { /* transport churn */ });
              }, offset * 1000);
              px4MotorTestTimers.push(t);
            }
          }
        }
        sendLog(mainWindow, 'info',
          `Actuator test: motor ${request.motorCount && request.motorCount > 1 ? `1-${request.motorCount} sequence` : request.motor}, ${request.throttle}%, ${request.duration}s`);
        return { success: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common:unknownError');
        sendLog(mainWindow, 'error', 'Failed to send actuator test command', message);
        return { success: false, error: message };
      }
    }

    try {
      // MOTOR_TEST_THROTTLE_TYPE: 0=PERCENT, 1=PWM
      const throttleType = request.throttleType === 'pwm' ? 1 : 0;

      const payload = serializeCommandLong({
        targetSystem: focus.sysid,
        targetComponent: 1,
        command: 209, // MAV_CMD_DO_MOTOR_TEST
        confirmation: 0,
        param1: request.motor,             // Motor number (1-based)
        param2: throttleType,              // Throttle type
        param3: request.throttle,          // Throttle value (% or PWM)
        param4: request.duration,          // Duration (seconds)
        param5: request.motorCount ?? 0,   // Motor count for sequence (0 = single motor)
        param6: 0,                         // Test order (0 = default)
        param7: 0,
      });

      await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);

      sendLog(mainWindow, 'info',
        `Motor test: motor ${request.motor}, ${request.throttle}${request.throttleType === 'pwm' ? ' PWM' : '%'}, ${request.duration}s${request.motorCount ? ` (seq ${request.motorCount})` : ''}`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send motor test command', message);
      return { success: false, error: message };
    }
  });

  // Servo Test via MAV_CMD_DO_SET_SERVO (command 183)
  // Drives a single output channel to a specific PWM. Used by the Servo Output
  // tab's per-row test buttons. ArduPilot accepts this even when armed for
  // ground testing; user is responsible for safety (props off, etc.).
  ipcMain.handle(IPC_CHANNELS.SERVO_TEST_PULSE, async (_, request: { channel: number; pwm: number }) => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: t('main:ipc.servoTestNeedsMavlink') };
    }
    try {
      const payload = serializeCommandLong({
        targetSystem: focus.sysid,
        targetComponent: 1,
        command: 183, // MAV_CMD_DO_SET_SERVO
        confirmation: 0,
        param1: request.channel,
        param2: request.pwm,
        param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
      });
      await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
      sendLog(mainWindow, 'info', `Servo test: ch ${request.channel} -> ${request.pwm}us`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send servo test', message);
      return { success: false, error: message };
    }
  });

  // RC Override stick test — drives RC1..RC4 with synthetic stick positions.
  // Unlike DO_SET_SERVO, this goes through the autopilot's mixer so it works
  // for outputs assigned to mixer functions (Aileron/Elevator/Throttle/etc).
  // Sticks land on the vehicle's RCMAP_* channels, not RC1..4.
  ipcMain.handle(IPC_CHANNELS.RC_OVERRIDE_SET, async (_, request: { roll: number; pitch: number; throttle: number; yaw: number; modeChannel?: number; modePwm?: number }) => {
    if (isTrainerSessionActive()) {
      return { success: false, error: 'Trainer session active - the Trainer owns the sticks' };
    }
    if (joystickWatchdog) {
      return { success: false, error: t('main:ipc.joystickOwnsSticks') };
    }
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'RC override requires MAVLink connection' };
    }
    try {
      // Aux channels default to UINT16_MAX = "ignore" per MAVLink spec, so we
      // don't accidentally hijack FLTMODE_CH or other RCx_OPTION-driven aux
      // functions with stale values. If the caller asks us to pin a specific
      // channel (typically FLTMODE_CH so the test stays in MANUAL while RX is
      // detached) we override that single aux slot.
      const pins: Record<number, number> = {};
      if (request.modeChannel && request.modePwm && request.modeChannel >= 5 && request.modeChannel <= 18) {
        pins[request.modeChannel] = request.modePwm;
      }
      // Without the real RCMAP a stick value could land on the throttle channel, so refuse.
      // SITL runs on the default layout and is exempt.
      if (isPrimaryVehicleFocused() && vehicleStillUnknown()) {
        return { success: false, error: t('main:ipc.stickWaitVehicle') };
      }
      let map = knownStickMapFor(focus.sysid) ?? (ardupilotSitlProcess.isRunning ? DEFAULT_STICK_MAP : null);
      if (isInavFocus()) {
        const gate = inavSticks!.gate(request);
        if (!gate.ok) return { success: false, error: inavGateError(gate.reason) };
        map = gate.map;
      }
      if (!map) {
        return { success: false, error: t('main:ipc.rcMapUnknown') };
      }
      const sticks = applyReversal({ roll: request.roll, pitch: request.pitch, throttle: request.throttle, yaw: request.yaw }, reversedAxesFor(map));
      const payload = serializeRcChannelsOverride({
        targetSystem: focus.sysid,
        targetComponent: 1,
        ...overrideFields(overrideChannels(sticks, map, pins)),
      });
      await sendToFocusedVehicle(focus, RC_CHANNELS_OVERRIDE_ID, payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  // Release RC override: 0 on ch1-8 and UINT16_MAX-1 on ch9-18 hand control back to the radio.
  const sendOverrideReleaseFrame = async (): Promise<{ success: boolean; error?: string }> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'RC override requires MAVLink connection' };
    }
    // iNav ignores release values but counts the frame as live input, which holds back its failsafe
    if ((connectionState.paramsUnsupported || vehicleStillUnknown()) && isPrimaryVehicleFocused()) return { success: true };
    try {
      const payload = serializeRcChannelsOverride({
        targetSystem: focus.sysid,
        targetComponent: 1,
        ...overrideFields(releaseChannels()),
      });
      await sendToFocusedVehicle(focus, RC_CHANNELS_OVERRIDE_ID, payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA);
      sendLog(mainWindow, 'info', 'RC override released');
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  };

  inavSticks = new InavStickOrder({
    link: () => currentTransport,
    readback: () => rcInputBySysid.get(connectionState.systemId ?? 1) ?? null,
    armed: () => lastReportedArmed,
    send: async (channels) => {
      const focus = focusedVehicle();
      if (!focus) return;
      const payload = serializeRcChannelsOverride({ targetSystem: focus.sysid, targetComponent: 1, ...overrideFields(channels) });
      await sendToFocusedVehicle(focus, RC_CHANNELS_OVERRIDE_ID, payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA);
    },
    notify: (event) => safeSend(mainWindow, IPC_CHANNELS.INAV_STICK_EVENT, event),
  });
  const isInavFocus = (): boolean => connectionState.paramsUnsupported === true && isPrimaryVehicleFocused();
  const inavGateError = (reason: 'order' | 'throttle'): string =>
    reason === 'order' ? t('main:ipc.inavStickOrderNeeded') : t('main:ipc.inavThrottleHigh');

  ipcMain.handle(IPC_CHANNELS.INAV_STICK_CHECK, async (_, map: StickChannelMap) =>
    isInavFocus() ? inavSticks!.check(map) : { ok: false, reason: 'silent' });

  // Stalled joystick frames must not leave the vehicle holding stale sticks.
  let joystickWatchdog: NodeJS.Timeout | null = null;
  // Fixed-rate resend from main, so the link rate does not follow a busy renderer.
  const JOYSTICK_RESEND_MS = 40;
  let joystickResend: NodeJS.Timeout | null = null;
  let joystickLastFrame: { focus: FocusedVehicle; payload: Uint8Array } | null = null;
  const stopJoystickResend = (): void => {
    if (joystickResend) clearInterval(joystickResend);
    joystickResend = null;
    joystickLastFrame = null;
  };
  const disarmJoystickWatchdog = (): void => {
    stopJoystickResend();
    inavSticks?.setStreaming(false);
    if (joystickWatchdog) {
      clearTimeout(joystickWatchdog);
      joystickWatchdog = null;
    }
  };
  const armJoystickWatchdog = (): void => {
    if (joystickWatchdog) clearTimeout(joystickWatchdog);
    joystickWatchdog = setTimeout(() => {
      joystickWatchdog = null;
      stopJoystickResend();
      inavSticks?.setStreaming(false);
      sendLog(mainWindow, 'warn', 'Joystick override frames stalled - releasing RC override');
      void sendOverrideReleaseFrame();
    }, 700);
  };

  // Full-channel override for the joystick path: pwm per channel, 65535 = ignore.
  ipcMain.handle(IPC_CHANNELS.RC_OVERRIDE_SET_CHANNELS, async (_, channels: number[]) => {
    if (isTrainerSessionActive()) {
      return { success: false, error: 'Trainer session active - the Trainer owns the sticks' };
    }
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: 'RC override requires MAVLink connection' };
    }
    try {
      const IGNORE = 65535;
      const ch = (i: number): number => {
        const v = channels[i];
        if (v === undefined || v === IGNORE) return IGNORE;
        return Math.max(800, Math.min(2200, Math.round(v)));
      };
      if (isPrimaryVehicleFocused() && vehicleStillUnknown()) {
        return { success: false, error: t('main:ipc.stickWaitVehicle') };
      }
      let order = [0, 1, 2, 3];
      const inav = isInavFocus();
      if (inav) {
        // The renderer packs AETR; move each stick to the channel this board reads it from
        const gate = inavSticks!.gate({ roll: ch(0), pitch: ch(1), throttle: ch(2), yaw: ch(3) });
        if (!gate.ok) return { success: false, error: inavGateError(gate.reason) };
        const { roll, pitch, throttle, yaw } = gate.map;
        const from = [roll, pitch, throttle, yaw];
        order = [0, 1, 2, 3].map((out) => from.indexOf(out + 1));
      }
      channels = channels.map((v, i) => (i < 4 ? channels[order[i]!]! : v));
      if (inav) {
        inavSticks!.setStreaming(true);
        channels = inavSticks!.withHeld(Array.from({ length: 18 }, (_, i) => channels[i] ?? IGNORE));
      }
      const payload = serializeRcChannelsOverride({
        targetSystem: focus.sysid,
        targetComponent: 1,
        chan1Raw: ch(0), chan2Raw: ch(1), chan3Raw: ch(2), chan4Raw: ch(3),
        chan5Raw: ch(4), chan6Raw: ch(5), chan7Raw: ch(6), chan8Raw: ch(7),
        chan9Raw: ch(8), chan10Raw: ch(9), chan11Raw: ch(10), chan12Raw: ch(11),
        chan13Raw: ch(12), chan14Raw: ch(13), chan15Raw: ch(14), chan16Raw: ch(15),
        chan17Raw: ch(16), chan18Raw: ch(17),
      });
      await sendToFocusedVehicle(focus, RC_CHANNELS_OVERRIDE_ID, payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA);
      joystickLastFrame = { focus, payload };
      if (!joystickResend) {
        joystickResend = setInterval(() => {
          const f = joystickLastFrame;
          if (!f || isTrainerSessionActive()) return;
          void sendToFocusedVehicle(f.focus, RC_CHANNELS_OVERRIDE_ID, f.payload, RC_CHANNELS_OVERRIDE_CRC_EXTRA).catch(() => {});
        }, JOYSTICK_RESEND_MS);
      }
      armJoystickWatchdog();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.RC_OVERRIDE_RELEASE, async (_, source?: string) => {
    // Only the joystick may end its own stream; a stray release from another screen would hand the vehicle back mid-flight.
    if (joystickWatchdog && source !== 'joystick') {
      sendLog(mainWindow, 'warn', 'RC override release from another screen ignored: the joystick has the sticks');
      return { success: true };
    }
    disarmJoystickWatchdog();
    return sendOverrideReleaseFrame();
  });

  // Releases an override set by SERVO_TEST_PULSE. ArduPilot interprets PWM=0
  // on DO_SET_SERVO as "stop overriding this channel" and returns it to the
  // autopilot's normal control.
  ipcMain.handle(IPC_CHANNELS.SERVO_TEST_RELEASE, async (_, request: { channel: number }) => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (!isMavlinkFocus(focus)) {
      return { success: false, error: t('main:ipc.servoTestNeedsMavlink') };
    }
    try {
      const payload = serializeCommandLong({
        targetSystem: focus.sysid,
        targetComponent: 1,
        command: 183,
        confirmation: 0,
        param1: request.channel,
        param2: 0,
        param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
      });
      await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
      sendLog(mainWindow, 'info', `Servo test release: ch ${request.channel}`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to send servo release', message);
      return { success: false, error: message };
    }
  });

  // Stop all motors by sending DO_MOTOR_TEST with throttle=0 to every motor.
  // ArduPilot's motor test auto-stops on its duration timer, but this gives
  // a user-triggered immediate stop.
  ipcMain.handle(IPC_CHANNELS.MOTOR_TEST_STOP, async (_, motorCount: number): Promise<MotorTestResponse> => {
    const focus = focusedVehicle();
    if (!focus) {
      return { success: false, error: t('main:ipc.notConnected') };
    }

    if (focus.firmware === 'px4') {
      try {
        clearPx4MotorTestTimers();
        // timeout <= 0 = ACTION_RELEASE_CONTROL: hands the output back to the
        // (disarmed) allocator, which stops the motor.
        for (let motor = 1; motor <= motorCount; motor++) {
          await sendPx4ActuatorTest(motor, 0, 0);
        }
        sendLog(mainWindow, 'info', `Actuator test STOP sent to ${motorCount} motors`);
        return { success: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common:unknownError');
        sendLog(mainWindow, 'error', 'Failed to stop motors', message);
        return { success: false, error: message };
      }
    }

    try {
      for (let motor = 1; motor <= motorCount; motor++) {
        const payload = serializeCommandLong({
          targetSystem: focus.sysid,
          targetComponent: 1,
          command: 209, // MAV_CMD_DO_MOTOR_TEST
          confirmation: 0,
          param1: motor,
          param2: 0, // percent
          param3: 0, // 0% throttle
          param4: 0, // 0 seconds
          param5: 0,
          param6: 0,
          param7: 0,
        });
        await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
      }
      sendLog(mainWindow, 'info', `Motor test STOP sent to ${motorCount} motors`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to stop motors', message);
      return { success: false, error: message };
    }
  });

  // Save parameters to file
  ipcMain.handle(IPC_CHANNELS.PARAM_SAVE_FILE, async (_, params: ParamFileEntry[], vehicleType?: string): Promise<{ success: boolean; error?: string; filePath?: string }> => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveParametersTitle'),
        defaultPath: 'parameters.param',
        filters: [
          { name: t('main:fileFilters.parameterFiles'), extensions: ['param'] },
          { name: t('main:fileFilters.qgcParameterFiles'), extensions: ['params'] },
          { name: t('main:fileFilters.textFiles'), extensions: ['txt'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' };
      }

      const focus = focusedVehicle();
      const content = formatParamFile(params, { format: formatFromPath(result.filePath), vehicleType, sysid: focus?.sysid, compid: 1 });
      const fs = await import('fs/promises');
      await fs.writeFile(result.filePath, content, 'utf-8');

      sendLog(mainWindow, 'info', `Saved ${params.length} parameters to ${result.filePath}`);
      return { success: true, filePath: result.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save parameters', message);
      return { success: false, error: message };
    }
  });

  // Load parameters from file
  ipcMain.handle(IPC_CHANNELS.DIALOG_PICK_FOLDER, async (event, title?: string): Promise<string | null> => {
    const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    const result = await dialog.showOpenDialog(parentWindow, {
      title: title || t('main:ipc.pickFolderTitle'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  // A document a cargo composed (a quote, a report) saved as PDF. The page is untrusted markup:
  // it renders in a throwaway session with scripts off and every request but its own file refused.
  ipcMain.handle(IPC_CHANNELS.DIALOG_SAVE_HTML_AS_PDF, async (event, req: { defaultName?: string; html?: string; landscape?: boolean; pageSize?: 'A4' | 'Letter' }): Promise<string | null> => {
    if (!req || typeof req.html !== 'string' || req.html.length === 0 || req.html.length > 20_000_000) return null;
    const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    const base = fileNameFromTitle(String(req.defaultName ?? '').replace(/\.pdf$/i, ''), 'document');
    const picked = await dialog.showSaveDialog(parentWindow, {
      defaultPath: `${base}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (picked.canceled || !picked.filePath) return null;

    const fsp = await import('fs/promises');
    const os = await import('os');
    const dir = await fsp.mkdtemp(join(os.tmpdir(), 'ardudeck-pdf-'));
    const pagePath = join(dir, 'page.html');
    const { session: electronSession } = await import('electron');
    const { pathToFileURL } = await import('url');
    const pageUrl = pathToFileURL(pagePath).toString();
    const pdfSession = electronSession.fromPartition(`pdf-${Date.now()}`, { cache: false });
    pdfSession.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !(details.url === pageUrl || details.url.startsWith('data:')) }));
    const win = new BrowserWindow({
      show: false,
      webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, session: pdfSession },
    });
    try {
      await fsp.writeFile(pagePath, req.html, 'utf-8');
      await win.loadFile(pagePath);
      const pdf = await win.webContents.printToPDF({
        pageSize: req.pageSize === 'Letter' ? 'Letter' : 'A4',
        landscape: req.landscape === true,
        printBackground: true,
        preferCSSPageSize: true,
      });
      await fsp.writeFile(picked.filePath, pdf);
      return picked.filePath;
    } finally {
      if (!win.isDestroyed()) win.destroy();
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  ipcMain.handle(IPC_CHANNELS.GUIDES_IMPORT_FILE, async (event) => {
    try {
      const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
      const result = await dialog.showOpenDialog(parentWindow, {
        title: t('main:ipc.importGuidesTitle'),
        filters: [
          { name: t('main:fileFilters.guideFiles'), extensions: ['kml', 'kmz', 'geojson', 'json', 'gpx', 'csv', 'tsv', 'txt', 'shp', 'zip'] },
          { name: t('main:fileFilters.kmlKmz'), extensions: ['kml', 'kmz'] },
          { name: 'GeoJSON', extensions: ['geojson', 'json'] },
          { name: 'GPX', extensions: ['gpx'] },
          { name: 'CSV', extensions: ['csv', 'tsv', 'txt'] },
          { name: 'Shapefile', extensions: ['shp', 'zip'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) return { success: false, error: 'Cancelled' };
      return await readGisFile(result.filePaths[0]!, gisReadMessages());
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.GUIDES_EXPORT_FILE, async (event, req: { defaultName?: unknown; format?: unknown; content?: unknown }) => {
    const format = req?.format;
    if (format !== 'kml' && format !== 'kmz' && format !== 'geojson' && format !== 'gpx' && format !== 'csv') return { success: false, error: 'Unknown format' };
    if (typeof req.content !== 'string' || req.content.length > 64 * 1024 * 1024) return { success: false, error: 'Invalid content' };
    const safeName = (typeof req.defaultName === 'string' ? req.defaultName : '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120) || 'guides';
    const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    const filterName: Record<string, string> = { kml: 'KML', kmz: 'KMZ', geojson: 'GeoJSON', gpx: 'GPX', csv: 'CSV' };
    const picked = await dialog.showSaveDialog(parentWindow, {
      title: t('main:ipc.exportGuidesTitle'),
      defaultPath: `${safeName}.${format}`,
      filters: [{ name: filterName[format]!, extensions: [format] }],
    });
    if (picked.canceled || !picked.filePath) return { success: false, error: 'Cancelled' };
    try {
      const fsp = await import('fs/promises');
      if (format === 'kmz') {
        const AdmZip = (await import('adm-zip')).default;
        const zip = new AdmZip();
        zip.addFile('doc.kml', Buffer.from(req.content, 'utf-8'));
        await fsp.writeFile(picked.filePath, zip.toBuffer());
      } else {
        // A byte order mark lets spreadsheet apps read the CSV as UTF-8.
        await fsp.writeFile(picked.filePath, format === 'csv' ? `\uFEFF${req.content}` : req.content, 'utf-8');
      }
      return { success: true, filePath: picked.filePath };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.MISSION_IMPORT_AREA, async (event): Promise<{ success: boolean; error?: string; format?: 'kml' | 'geojson'; content?: string; fileName?: string }> => {
    try {
      // Parent the dialog to the window that invoked it (the Area Editor is a
      // separate window) so focus returns there, not to the main window.
      const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
      const result = await dialog.showOpenDialog(parentWindow, {
        title: t('main:ipc.importSurveyAreaTitle'),
        filters: [
          { name: t('main:fileFilters.boundaryFiles'), extensions: ['kml', 'kmz', 'geojson', 'json', 'shp', 'zip'] },
          { name: t('main:fileFilters.kmlKmz'), extensions: ['kml', 'kmz'] },
          { name: 'GeoJSON', extensions: ['geojson', 'json'] },
          { name: 'Shapefile', extensions: ['shp', 'zip'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const read = await readGisFile(result.filePaths[0]!, gisReadMessages());
      if (!read.success) return read;
      if (read.format !== 'kml' && read.format !== 'geojson') return { success: false, error: t('main:ipc.notABoundaryFile') };
      return { success: true, format: read.format, content: read.content, fileName: read.fileName };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PARAM_LOAD_FILE, async (): Promise<{ success: boolean; error?: string; params?: Array<{ id: string; value: number }>; vehicleType?: string; filePath?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.loadParametersTitle'),
        filters: [
          { name: t('main:fileFilters.allParameterFiles'), extensions: ['param', 'params', 'txt'] },
          { name: t('main:fileFilters.parameterFiles'), extensions: ['param'] },
          { name: t('main:fileFilters.qgcParameterFiles'), extensions: ['params'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const filePath = result.filePaths[0]!;
      const fs = await import('fs/promises');
      const content = await fs.readFile(filePath, 'utf-8');

      // Mission Planner and QGroundControl files both load; QGC rows carry sysid/compid in front of the name.
      const { params, vehicleType } = parseParamFile(content);

      sendLog(mainWindow, 'info', `Loaded ${params.length} parameters from ${filePath}${vehicleType ? ` (${vehicleType})` : ''}`);
      return { success: true, params, vehicleType, filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to load parameters', message);
      return { success: false, error: message };
    }
  });

  // Save parameters to a specific file path (offline mode - Save)
  ipcMain.handle(IPC_CHANNELS.PARAM_SAVE_TO_PATH, async (_, params: ParamFileEntry[], filePath: string, vehicleType?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const content = formatParamFile(params, { format: formatFromPath(filePath), vehicleType, sysid: focusedVehicle()?.sysid, compid: 1 });

      const fs = await import('fs/promises');
      await fs.writeFile(filePath, content, 'utf-8');

      sendLog(mainWindow, 'info', `Saved ${params.length} parameters to ${filePath}`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save parameters', message);
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // Parameter History (Version Control)
  // ============================================================================

  ipcMain.handle(IPC_CHANNELS.PARAM_HISTORY_SAVE, async (
    _,
    boardUid: string,
    boardName: string,
    changes: ParamChange[],
    vehicleType?: string
  ): Promise<{ success: boolean; checkpointId?: string }> => {
    try {
      const { randomUUID } = await import('crypto');
      const checkpoint: ParamCheckpoint = {
        id: randomUUID(),
        timestamp: Date.now(),
        changes,
        vehicleType,
      };

      const boards = paramHistoryStore.get('boards');
      const existing = boards[boardUid];
      if (existing) {
        existing.checkpoints.unshift(checkpoint);
        // Keep max 100 checkpoints per board
        if (existing.checkpoints.length > 100) {
          existing.checkpoints = existing.checkpoints.slice(0, 100);
        }
        existing.boardName = boardName;
      } else {
        boards[boardUid] = {
          boardUid,
          boardName,
          checkpoints: [checkpoint],
        };
      }
      paramHistoryStore.set('boards', boards);
      sendLog(mainWindow, 'info', `Param checkpoint saved: ${changes.length} change(s) for board ${boardUid}`);
      return { success: true, checkpointId: checkpoint.id };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save param checkpoint', message);
      return { success: false };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PARAM_HISTORY_LIST, async (
    _,
    boardUid: string
  ): Promise<ParamCheckpoint[]> => {
    const boards = paramHistoryStore.get('boards');
    return boards[boardUid]?.checkpoints ?? [];
  });

  ipcMain.handle(IPC_CHANNELS.PARAM_HISTORY_RESTORE, async (
    _,
    boardUid: string,
    checkpointId: string
  ): Promise<{ success: boolean; changes?: ParamChange[] }> => {
    const boards = paramHistoryStore.get('boards');
    const board = boards[boardUid];
    if (!board) return { success: false };
    const checkpoint = board.checkpoints.find(c => c.id === checkpointId);
    if (!checkpoint) return { success: false };
    return { success: true, changes: checkpoint.changes };
  });

  ipcMain.handle(IPC_CHANNELS.PARAM_HISTORY_DELETE, async (
    _,
    boardUid: string,
    checkpointId: string
  ): Promise<{ success: boolean }> => {
    const boards = paramHistoryStore.get('boards');
    const board = boards[boardUid];
    if (!board) return { success: false };
    board.checkpoints = board.checkpoints.filter(c => c.id !== checkpointId);
    paramHistoryStore.set('boards', boards);
    return { success: true };
  });

  // Focus the main window and navigate it to a view. Used by secondary
  // windows (area editor) whose UI links back into the main app.
  ipcMain.handle(IPC_CHANNELS.NAV_OPEN_VIEW, async (_, view: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    safeSend(mainWindow, IPC_CHANNELS.NAV_DEEP_LINK_OPEN, { view });
  });

  // ============================================================================
  // Fleet vault (local git repo + GitHub sync)
  // ============================================================================
  // isomorphic-git is imported lazily so app startup doesn't pay for it.

  const vault = () => import('./fleet-repo/fleet-repo-manager');

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_STATUS, async () => (await vault()).status());

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SNAPSHOT_PARAMS, async (
    _,
    uid: string,
    boardName: string,
    params: Array<{ id: string; value: number }>,
    vehicleType?: string,
    note?: string,
    sitl?: boolean,
  ) => {
    try {
      // The stack is taken from the live link rather than passed in: these are
      // the connected vehicle's parameters, and main is the only place that
      // knows which flight stack produced them.
      const result = await (await vault()).snapshotParams(
        uid, boardName, params, vehicleType, note, sitl, connectionState.firmware,
      );
      if (result.changed) sendLog(mainWindow, 'info', `Vault: snapshot of ${params.length} params for ${boardName}`);
      return { success: true, ...result };
    } catch (err) {
      const message = err instanceof Error ? err.message : t('main:ipc.snapshotFailed');
      sendLog(mainWindow, 'error', 'Vault: param snapshot failed', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SNAPSHOT_MISSION, async (
    _,
    site: string,
    missionName: string,
    items: MissionItem[],
  ) => {
    try {
      const result = await (await vault()).snapshotMission(site, missionName, formatWaypointsFile(items));
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.snapshotFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SNAPSHOT_AREA, async (
    _,
    site: string,
    kmlContent: string,
  ) => {
    try {
      const result = await (await vault()).snapshotArea(site, kmlContent);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.snapshotFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SNAPSHOT_SURVEY_AREA, async (
    _,
    site: string,
    doc: SurveyDocument,
  ) => {
    try {
      if (!isSurveyDocument(doc)) return { success: false, error: t('main:ipc.notSurveyDocument') };
      const result = await (await vault()).snapshotSurveyArea(site, doc);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.snapshotFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_LIST_SURVEY_AREAS, async (_, site?: string) => {
    try {
      return await (await vault()).listSurveyAreas(site);
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_READ_SURVEY_AREA, async (_, path: string) => {
    try {
      return await (await vault()).readSurveyArea(path);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SNAPSHOT_MISSION_DOC, async (
    _,
    site: string,
    mission: StoredMission,
  ) => {
    try {
      if (!isStoredMission(mission)) return { success: false, error: t('main:ipc.notMissionDocument') };
      const result = await (await vault()).snapshotMissionDocument(site, mission);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.snapshotFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_LIST_MISSION_DOCS, async (_, site?: string) => {
    try {
      return await (await vault()).listVaultMissions(site);
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_READ_MISSION_DOC, async (_, path: string) => {
    try {
      return await (await vault()).readVaultMission(path);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_HISTORY, async (_, limit?: number) => {
    try {
      return await (await vault()).history(limit);
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_READ_FILE, async (
    _,
    filepath: string,
    oid?: string,
  ) => {
    const v = await vault();
    return oid ? v.readFileAtCommit(oid, filepath) : v.readWorkingFile(filepath);
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_LIST_UNITS, async () => (await vault()).listUnits());
  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_LIST_SITES, async () => (await vault()).listSites());
  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_OPEN_DIR, async () => (await vault()).openRepoDir());

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_DEVICE_START, async () => {
    try {
      return { success: true, ...(await (await vault()).githubDeviceStart()) };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.deviceFlowFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_DEVICE_POLL, async (_, deviceCode: string) =>
    (await vault()).githubDevicePoll(deviceCode));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_SET_TOKEN, async (_, token: string) =>
    (await vault()).githubSetToken(token));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_DISCONNECT, async () => {
    (await vault()).githubDisconnect();
    return { success: true };
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_CREATE_REPO, async (_, repoName: string) =>
    (await vault()).githubCreateRepo(repoName));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SET_CUSTOM_REMOTE, async (
    _,
    url: string,
    token: string,
    username?: string,
  ) => (await vault()).setCustomRemote(url, token, username));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_RENAME_UNIT, async (_, uid: string, name: string) =>
    (await vault()).renameUnit(uid, name));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_DELETE_UNIT, async (_, uid: string) =>
    (await vault()).deleteUnit(uid));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_LINK_UNIT, async (_, unitUid: string, aliasUid: string) =>
    (await vault()).linkUnit(unitUid, aliasUid));

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SET_AUTO_SYNC, async (_, enabled: boolean) => {
    (await vault()).setAutoSync(enabled);
    return { success: true };
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_LIST_REPOS, async () =>
    (await vault()).githubListRepos());

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_USE_EXISTING, async (_, fullName: string) =>
    (await vault()).githubUseExistingRepo(fullName));


  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SHARE_IDENTITY, async () => (await vault()).shareIdentity());

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_SHARE_MISSION, async (_, site: string, pkg: unknown) => {
    if (!isMissionPackage(pkg)) return { success: false, error: t('main:missionShare.invalidPackage') };
    try {
      const result = await (await vault()).shareMission(site, pkg);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_PENDING_SHARES, async () => {
    try {
      return await (await vault()).pendingShares();
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_DISMISS_SHARE, async (_, path: string, sharedAt: number) =>
    (await vault()).dismissShare(path, sharedAt));

  ipcMain.handle(IPC_CHANNELS.MISSION_PACKAGE_SAVE, async (_, pkg: unknown): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    if (!isMissionPackage(pkg)) return { success: false, error: t('main:missionShare.invalidPackage') };
    const result = await dialog.showSaveDialog(mainWindow, {
      title: t('main:missionShare.saveTitle'),
      defaultPath: `${fileNameFromTitle(pkg.name, 'mission')}.${MISSION_PACKAGE_EXT}`,
      filters: [{ name: t('main:missionShare.fileFilter'), extensions: [MISSION_PACKAGE_EXT] }],
    });
    if (result.canceled || !result.filePath) return { success: false, error: 'Cancelled' };
    try {
      const fsp = await import('fs/promises');
      await fsp.writeFile(result.filePath, JSON.stringify(pkg, null, 2), 'utf-8');
      return { success: true, filePath: result.filePath };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  const hazardStore = new HazardStore(join(app.getPath('userData'), 'hazards'));
  const hazardsChanged = () => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(IPC_CHANNELS.HAZARDS_CHANGED);
    }
  };
  void vault().then((v) => v.onSynced(() => safeSend(mainWindow, IPC_CHANNELS.FLEET_REPO_SYNCED, null)));

  const changed = (result: HazardResult): HazardResult => {
    if (result.success) hazardsChanged();
    return result;
  };
  ipcMain.handle(IPC_CHANNELS.HAZARDS_LIST, () => hazardStore.list());
  ipcMain.handle(IPC_CHANNELS.HAZARDS_STATUS, () => hazardStore.status());
  ipcMain.handle(IPC_CHANNELS.HAZARDS_SET_PIN, async (_, pin: unknown) => changed(await hazardStore.setPin(pin)));
  ipcMain.handle(IPC_CHANNELS.HAZARDS_UNLOCK, async (_, pin: unknown) => changed(await hazardStore.unlock(pin)));
  ipcMain.handle(IPC_CHANNELS.HAZARDS_RELOCK, () => {
    hazardStore.relock();
    hazardsChanged();
  });
  ipcMain.handle(IPC_CHANNELS.HAZARDS_ADD, async (_, hazard: unknown) => changed(await hazardStore.add(hazard)));
  ipcMain.handle(IPC_CHANNELS.HAZARDS_REMOVE, async (_, id: string) => changed(await hazardStore.remove(id)));
  ipcMain.handle(IPC_CHANNELS.HAZARDS_OVERRIDE, (_, entry: { hazardIds: string[]; mission: string }) => hazardStore.logOverride(entry));
  ipcMain.handle(IPC_CHANNELS.HAZARDS_EXPORT, async () => {
    const result = await dialog.showSaveDialog({
      title: 'Export hazards',
      defaultPath: 'hazards.ardudeck-hazards',
      filters: [{ name: 'ArduDeck hazards', extensions: [HAZARDS_FILE_EXTENSION] }],
    });
    if (result.canceled || !result.filePath) return { success: false, error: 'Cancelled' };
    const done = await hazardStore.exportTo(result.filePath);
    return done.success ? { success: true, filePath: result.filePath } : { success: false, error: done.error };
  });
  ipcMain.handle(IPC_CHANNELS.HAZARDS_IMPORT, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import hazards',
      filters: [{ name: 'ArduDeck hazards', extensions: [HAZARDS_FILE_EXTENSION] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return { success: false, error: 'Cancelled' };
    const done = changed(await hazardStore.importFrom(result.filePaths[0]));
    return done.success ? { success: true } : { success: false, error: done.error };
  });

  ipcMain.handle(IPC_CHANNELS.FLEET_REPO_GH_SYNC, async () => {
    const result = await (await vault()).githubSync();
    if (result.success) sendLog(mainWindow, 'info', 'Vault: synced with GitHub');
    else sendLog(mainWindow, 'warn', 'Vault: sync failed', result.error);
    return result;
  });

  registerProductionIpc(mainWindow, {
    send: (channel, data) => safeSend(mainWindow, channel, data),
    // Ports the main connection and fleet links hold: a bay must never steal them.
    portsInUse: () => [
      ...(connectionState.isConnected && lastConnectOptions?.type === 'serial' && lastConnectOptions.port ? [lastConnectOptions.port] : []),
      ...connectionRegistry.listTransports().map((e) => e.config.port).filter((p): p is string => typeof p === 'string'),
    ],
    endpointsInUse: () => [
      ...(connectionState.isConnected && lastConnectOptions?.type === 'tcp' && lastConnectOptions.host && lastConnectOptions.tcpPort
        ? [`${lastConnectOptions.host}:${lastConnectOptions.tcpPort}`] : []),
      ...connectionRegistry.listTransports()
        .filter((e) => e.config.type === 'tcp' && e.config.host && e.config.tcpPort)
        .map((e) => `${e.config.host}:${e.config.tcpPort}`),
    ],
    log: (level, message) => sendLog(mainWindow, level, message),
  });

  // ============================================================================
  // Mission Planning handlers
  // ============================================================================

  // Download mission from flight controller
  ipcMain.handle(IPC_CHANNELS.MISSION_DOWNLOAD, async (): Promise<{ success: boolean; error?: string }> => {
    if (lastConnectOptions?.protocol === 'crsf') {
      return { success: false, error: 'CRSF telemetry is read-only: missions need a MAVLink link' };
    }
    // Download from the ACTIVE/selected vehicle. In single-vehicle this resolves to
    // the primary connection (unchanged); in fleet mode it resolves the selected
    // fleet vehicle's background transport + virtual sysid, and its responses are
    // routed in from the background-link handler.
    const target = resolveVehicleTarget(connectionRegistry.getActiveVehicleKey());
    if (!target) {
      return { success: false, error: t('main:ipc.vehicleNotReachable') };
    }

    // Initialize download state (carry the target so responses + per-item requests
    // + the closing ACK all go to the right vehicle).
    missionDownloadState = {
      expected: 0,
      received: new Map(),
      timeout: null,
      retries: 0,
      target: { transport: target.transport, sysid: target.sysid },
    };

    try {
      const sendList = async (): Promise<void> => {
        // Send MISSION_REQUEST_LIST to start download
        // v1: target_system(1), target_component(1) = 2 bytes
        // v2: target_system(1), target_component(1), mission_type(1) = 3 bytes
        let packet: Uint8Array;
        const targetSystem = target.sysid;

        if (detectedMavlinkVersion === 2) {
          const payload = serializeMissionRequestList({
            targetSystem,
            targetComponent: 1,
            missionType: MAV_MISSION_TYPE.MISSION,
          });
          packet = await sendMavlinkPacket(MISSION_REQUEST_LIST_ID, payload, MISSION_REQUEST_LIST_CRC_EXTRA, { link: target.transport });
        } else {
          // MAVLink v1: manual payload (no mission_type)
          // v1 path: manual payload without mission_type extension
          const payload = new Uint8Array(2);
          payload[0] = targetSystem & 0xff;
          payload[1] = 1; // target_component
          packet = serializeV1(MISSION_REQUEST_LIST_ID, payload, MISSION_REQUEST_LIST_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(target.transport) });
        }

        await target.transport.write(packet);
        connectionState.packetsSent++;
      };
      missionDownloadState.resendList = sendList;
      await sendList();

      sendLog(mainWindow, 'info', `Requesting mission from flight controller (MAVLink v${detectedMavlinkVersion})...`);

      armDownloadRetry(mainWindow);

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to request mission', message);
      missionDownloadState = null;
      return { success: false, error: message };
    }
  });

  // Upload mission to flight controller
  ipcMain.handle(IPC_CHANNELS.MISSION_UPLOAD, async (_, items: MissionItem[]): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }

    if (items.length === 0) {
      return { success: false, error: t('main:ipc.noMissionItems') };
    }

    cancelClear(MAV_MISSION_TYPE.MISSION);
    // An upload this one replaces must not keep sending its queued items.
    missionUploadState?.controller.abort();
    const upload: MissionUploadState = {
      items,
      currentSeq: 0,
      controller: new AbortController(),
      timeout: null,
      retries: 0,
      started: false,
    };
    missionUploadState = upload;

    try {
      const sendCount = async (): Promise<void> => {
        const tx = currentTransport;
        if (!tx?.isOpen) throw new Error(t('main:ipc.notConnected'));
        const targetSystem = connectionState.systemId ?? 1;
        let packet: Uint8Array;
        if (detectedMavlinkVersion === 2) {
          const payload = serializeMissionCount({
            targetSystem,
            targetComponent: 1,
            count: items.length,
            missionType: MAV_MISSION_TYPE.MISSION,
          });
          packet = await sendMavlinkPacket(MISSION_COUNT_ID, payload, MISSION_COUNT_CRC_EXTRA);
        } else {
          // ArduPilot reads the v2 (size-sorted) order even in v1 frames: count(2), target_system, target_component.
          const payload = new Uint8Array(4);
          payload[0] = items.length & 0xff;
          payload[1] = (items.length >> 8) & 0xff;
          payload[2] = targetSystem & 0xff;
          payload[3] = 1;
          packet = serializeV1(MISSION_COUNT_ID, payload, MISSION_COUNT_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(tx) });
        }
        await tx.write(packet);
        connectionState.packetsSent++;
      };
      upload.resendCount = sendCount;
      await sendCount();

      sendLog(mainWindow, 'info', `Uploading ${items.length} mission items (MAVLink v${detectedMavlinkVersion})...`);

      if (missionUploadState === upload) armUploadRetry(mainWindow);

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to upload mission', message);
      if (missionUploadState === upload) {
        if (upload.timeout) clearTimeout(upload.timeout);
        upload.controller.abort();
        missionUploadState = null;
      }
      return { success: false, error: message };
    }
  });

  // Upload a mission to a specific vehicle (survey / multi-vehicle). Reuses the
  // proven upload engine via a per-vehicle target override and resolves when the
  // FC ACKs. Sequential: one vehicle at a time (callers await before the next).
  ipcMain.handle(IPC_CHANNELS.MISSION_UPLOAD_TO_VEHICLE, async (_, vehicleKey: string, items: MissionItem[]): Promise<{ success: boolean; error?: string }> => {
    if (items.length === 0) return { success: false, error: t('main:ipc.noMissionItems') };
    const target = resolveVehicleTarget(vehicleKey);
    if (!target) return { success: false, error: t('main:ipc.vehicleNotReachable') };
    // Mission protocol (REQUEST/ACK) is routed to this upload from whichever link
    // it arrives on - primary or background - via handleMissionRequestForUpload,
    // so the target may be on any connected link. Uploads are sequential: one at
    // a time (the singleton missionUploadState carries the active target).
    if (missionUploadState) {
      return { success: false, error: t('main:ipc.missionUploadInProgress') };
    }

    const total = items.length;
    const progress = (state: MissionVehicleProgress['state'], sent: number, error?: string): void => {
      safeSend(mainWindow, IPC_CHANNELS.MISSION_VEHICLE_PROGRESS, { vehicleKey, sent, total, state, error } satisfies MissionVehicleProgress);
    };
    progress('uploading', 0);

    cancelClear(MAV_MISSION_TYPE.MISSION);
    const result = await new Promise<{ success: boolean; error?: string }>((resolve) => {
      const upload: MissionUploadState = {
        items,
        currentSeq: 0,
        controller: new AbortController(),
        timeout: null,
        retries: 0,
        started: false,
        target: { transport: target.transport, sysid: target.sysid },
        onComplete: (ok, error) => resolve({ success: ok, error }),
      };
      const sendCount = async (): Promise<void> => {
        let packet: Uint8Array;
        if (detectedMavlinkVersion === 2) {
          const payload = serializeMissionCount({
            targetSystem: target.sysid,
            targetComponent: 1,
            count: total,
            missionType: MAV_MISSION_TYPE.MISSION,
          });
          packet = await sendMavlinkPacket(MISSION_COUNT_ID, payload, MISSION_COUNT_CRC_EXTRA, { link: target.transport });
        } else {
          const payload = new Uint8Array(4);
          payload[0] = total & 0xff;
          payload[1] = (total >> 8) & 0xff;
          payload[2] = target.sysid & 0xff;
          payload[3] = 1;
          packet = serializeV1(MISSION_COUNT_ID, payload, MISSION_COUNT_CRC_EXTRA_V1, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(target.transport) });
        }
        await target.transport.write(packet);
        connectionState.packetsSent++;
      };
      upload.resendCount = sendCount;
      missionUploadState = upload;

      void (async () => {
        try {
          await sendCount();
          if (missionUploadState === upload) armUploadRetry(mainWindow);
        } catch (error) {
          const message = error instanceof Error ? error.message : t('common:unknownError');
          if (missionUploadState === upload) settleMissionUpload(mainWindow, false, message);
        }
      })();
    });

    progress(result.success ? 'complete' : 'error', result.success ? total : 0, result.error);
    return result;
  });

  // Clear mission from flight controller
  ipcMain.handle(IPC_CHANNELS.MISSION_CLEAR, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    try {
      sendLog(mainWindow, 'info', `Clearing mission from flight controller (MAVLink v${detectedMavlinkVersion})...`);
      await startClear(mainWindow, MAV_MISSION_TYPE.MISSION);
      return { success: true };
    } catch (error) {
      cancelClear(MAV_MISSION_TYPE.MISSION);
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to clear mission', message);
      return { success: false, error: message };
    }
  });

  // Set current waypoint
  ipcMain.handle(IPC_CHANNELS.MISSION_SET_CURRENT, async (_, seq: number): Promise<{ success: boolean; error?: string }> => {
    // Jump-to-waypoint on the ACTIVE/selected vehicle (single-vehicle resolves to
    // the primary; fleet resolves the selected vehicle). One-shot: the FC reports
    // back via MISSION_CURRENT telemetry, no ACK handshake to route.
    const target = resolveVehicleTarget(connectionRegistry.getActiveVehicleKey());
    if (!target) {
      return { success: false, error: t('main:ipc.vehicleNotReachable') };
    }
    if (inavDropsCommand(mainWindow, target.transport, target.sysid)) return { success: false, error: t('main:ipc.inavNoCommand') };

    try {
      // v1 wire order: target_system(1), target_component(1), seq(2)
      // v2 wire order: seq(2), target_system(1), target_component(1)
      let packet: Uint8Array;
      const targetSystem = target.sysid;

      if (detectedMavlinkVersion === 2) {
        const payload = serializeMissionSetCurrent({
          targetSystem,
          targetComponent: 1,
          seq,
        });
        packet = await sendMavlinkPacket(MISSION_SET_CURRENT_ID, payload, MISSION_SET_CURRENT_CRC_EXTRA, { link: target.transport });
      } else {
        // MAVLink v1 packet but use v2 byte order (size-sorted) for payload!
        // ArduPilot uses v2 byte order internally regardless of packet format.
        // v2 order: seq(2), target_system(1), target_component(1)
        const payload = new Uint8Array(4);
        payload[0] = seq & 0xff;              // seq low byte
        payload[1] = (seq >> 8) & 0xff;       // seq high byte
        payload[2] = targetSystem & 0xff;     // target_system
        payload[3] = 1;                       // target_component
        packet = serializeV1(MISSION_SET_CURRENT_ID, payload, MISSION_SET_CURRENT_CRC_EXTRA, { sysid: gcsSysid, compid: 190, sequence: nextTxSeq(target.transport) });
      }

      await target.transport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', `Setting current waypoint to ${seq} (MAVLink v${detectedMavlinkVersion})`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to set current waypoint', message);
      return { success: false, error: message };
    }
  });

  // Save mission to file
  ipcMain.handle(IPC_CHANNELS.MISSION_SAVE_FILE, async (_, items: MissionItem[], format?: 'waypoints' | 'plan' | 'kmz', baseName?: string): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      // When the caller picked a format explicitly (Export dropdown), default
      // the filename + filter to it so the saved file is unambiguous; otherwise
      // offer all and decide by the chosen extension.
      const allFilters = {
        waypoints: { name: t('main:fileFilters.waypoints'), extensions: ['waypoints', 'txt'] },
        plan: { name: 'QGC Plan', extensions: ['plan'] },
        kmz: { name: 'DJI KMZ', extensions: ['kmz'] },
      };
      const first = format && format in allFilters ? format : 'waypoints';
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveMissionTitle'),
        defaultPath: `${fileNameFromTitle(typeof baseName === 'string' ? baseName : '', 'mission')}.${first === 'waypoints' ? 'waypoints' : first === 'plan' ? 'plan' : 'kmz'}`,
        filters: [
          allFilters[first],
          ...(['waypoints', 'plan', 'kmz'] as const).filter((f) => f !== first).map((f) => allFilters[f]),
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' };
      }

      const fs = await import('fs/promises');
      const path = await import('path');
      const ext = path.extname(result.filePath).toLowerCase();

      if (ext === '.kmz' || (ext === '' && format === 'kmz')) {
        // DJI WPML mission (issue #121): zip with wpmz/template.kml + waylines.wpml
        const { templateKml, waylinesWpml, waypointCount } = buildDjiWpml(items, Date.now());
        if (waypointCount === 0) {
          return { success: false, error: t('main:ipc.noExportableWaypoints') };
        }
        const AdmZip = (await import('adm-zip')).default;
        const zip = new AdmZip();
        zip.addFile('wpmz/template.kml', Buffer.from(templateKml, 'utf-8'));
        zip.addFile('wpmz/waylines.wpml', Buffer.from(waylinesWpml, 'utf-8'));
        await fs.writeFile(result.filePath, zip.toBuffer());
        sendLog(mainWindow, 'info', `Saved DJI KMZ mission (${waypointCount} waypoints) to ${result.filePath}`);
        return { success: true, filePath: result.filePath };
      }

      let content: string;
      if (ext === '.plan' || (ext === '' && format === 'plan')) {
        // QGC Plan format (JSON)
        content = formatQgcPlan(items);
      } else {
        // QGC WPL format (default)
        content = formatWaypointsFile(items);
      }

      await fs.writeFile(result.filePath, content, 'utf-8');

      sendLog(mainWindow, 'info', `Saved mission (${items.length} items) to ${result.filePath}`);
      return { success: true, filePath: result.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save mission', message);
      return { success: false, error: message };
    }
  });

  // Load mission from file
  ipcMain.handle(IPC_CHANNELS.MISSION_LOAD_FILE, async (): Promise<{ success: boolean; items?: MissionItem[]; filePath?: string; pkg?: MissionPackage; error?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.loadMissionTitle'),
        filters: [
          { name: t('main:fileFilters.missionFiles'), extensions: ['waypoints', 'txt', 'plan', 'kmz', MISSION_PACKAGE_EXT] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const filePath = result.filePaths[0]!;
      const fs = await import('fs/promises');
      const path = await import('path');
      const ext = path.extname(filePath).toLowerCase();

      if (ext === `.${MISSION_PACKAGE_EXT}`) {
        try {
          const raw: unknown = JSON.parse(await fs.readFile(filePath, 'utf-8'));
          if (isMissionPackage(raw)) return { success: true, pkg: raw };
        } catch {
          // reported below
        }
        return { success: false, error: t('main:missionShare.invalidPackage') };
      }

      let items: MissionItem[];
      if (ext === '.kmz') {
        // DJI WPML mission (issue #121): waylines.wpml inside the zip holds the waypoints
        const AdmZip = (await import('adm-zip')).default;
        const zip = new AdmZip(filePath);
        const entry = zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith('waylines.wpml'));
        if (!entry) {
          return { success: false, error: 'Not a DJI waypoint mission: no waylines.wpml inside the .kmz' };
        }
        items = parseDjiWpml(entry.getData().toString('utf-8'));
        if (items.length === 0) {
          return { success: false, error: t('main:ipc.noDjiWaypoints') };
        }
      } else {
        const content = await fs.readFile(filePath, 'utf-8');
        if (ext === '.plan') {
          items = parseQgcPlan(content);
        } else {
          items = parseWaypointsFile(content);
        }
      }

      sendLog(mainWindow, 'info', `Loaded mission (${items.length} items) from ${filePath}`);
      return { success: true, items, filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to load mission', message);
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // Geofencing handlers (mission_type = FENCE)
  // ============================================================================

  ipcMain.handle(IPC_CHANNELS.FENCE_DOWNLOAD, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    try {
      sendLog(mainWindow, 'info', `Requesting fence items from flight controller (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.fence.type);
      if (unusable) return { success: false, error: unusable };
      await startAuxDownload(mainWindow, 'fence');
      return { success: true };
    } catch (error) {
      stopTimer(auxDownload.fence);
      auxDownload.fence = null;
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to request fence items', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FENCE_UPLOAD, async (_, items: AuxItem[]): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (items.length === 0) {
      return { success: false, error: t('main:ipc.noFenceItems') };
    }
    try {
      sendLog(mainWindow, 'info', `Uploading ${items.length} fence items (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.fence.type);
      if (unusable) return { success: false, error: unusable };
      await startAuxUpload(mainWindow, 'fence', items);
      return { success: true };
    } catch (error) {
      stopTimer(auxUpload.fence);
      auxUpload.fence = null;
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to upload fence items', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FENCE_CLEAR, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    try {
      sendLog(mainWindow, 'info', `Clearing fence items from flight controller (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.fence.type);
      if (unusable) return { success: false, error: unusable };
      await startClear(mainWindow, AUX.fence.type);
      return { success: true };
    } catch (error) {
      cancelClear(AUX.fence.type);
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to clear fence items', message);
      return { success: false, error: message };
    }
  });

  // Save fence to file
  ipcMain.handle(IPC_CHANNELS.FENCE_SAVE_FILE, async (_, items: FenceItem[]): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveFenceTitle'),
        defaultPath: 'fence.txt',
        filters: [
          { name: t('main:fileFilters.fenceFiles'), extensions: ['txt', 'fence'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' };
      }

      const fs = await import('fs/promises');
      const content = formatFenceFile(items);
      await fs.writeFile(result.filePath, content, 'utf-8');

      sendLog(mainWindow, 'info', `Saved fence (${items.length} items) to ${result.filePath}`);
      return { success: true, filePath: result.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save fence', message);
      return { success: false, error: message };
    }
  });

  // Load fence from file
  ipcMain.handle(IPC_CHANNELS.FENCE_LOAD_FILE, async (): Promise<{ success: boolean; items?: FenceItem[]; error?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.loadFenceTitle'),
        filters: [
          { name: t('main:fileFilters.fenceFiles'), extensions: ['txt', 'fence'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const filePath = result.filePaths[0]!;
      const fs = await import('fs/promises');
      const content = await fs.readFile(filePath, 'utf-8');
      const items = parseFenceFile(content);

      sendLog(mainWindow, 'info', `Loaded fence (${items.length} items) from ${filePath}`);
      return { success: true, items };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to load fence', message);
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // Rally Points handlers (mission_type = RALLY)
  // ============================================================================

  ipcMain.handle(IPC_CHANNELS.RALLY_DOWNLOAD, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    try {
      sendLog(mainWindow, 'info', `Requesting rally items from flight controller (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.rally.type);
      if (unusable) return { success: false, error: unusable };
      await startAuxDownload(mainWindow, 'rally');
      return { success: true };
    } catch (error) {
      stopTimer(auxDownload.rally);
      auxDownload.rally = null;
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to request rally items', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.RALLY_UPLOAD, async (_, items: AuxItem[]): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    if (items.length === 0) {
      return { success: false, error: t('main:ipc.noRallyPoints') };
    }
    try {
      sendLog(mainWindow, 'info', `Uploading ${items.length} rally items (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.rally.type);
      if (unusable) return { success: false, error: unusable };
      await startAuxUpload(mainWindow, 'rally', items);
      return { success: true };
    } catch (error) {
      stopTimer(auxUpload.rally);
      auxUpload.rally = null;
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to upload rally items', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.RALLY_CLEAR, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnected') };
    }
    try {
      sendLog(mainWindow, 'info', `Clearing rally items from flight controller (MAVLink v${detectedMavlinkVersion})...`);
      const unusable = await auxListError(AUX.rally.type);
      if (unusable) return { success: false, error: unusable };
      await startClear(mainWindow, AUX.rally.type);
      return { success: true };
    } catch (error) {
      cancelClear(AUX.rally.type);
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to clear rally items', message);
      return { success: false, error: message };
    }
  });

  // Save rally points to file
  ipcMain.handle(IPC_CHANNELS.RALLY_SAVE_FILE, async (_, items: RallyItem[]): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveRallyTitle'),
        defaultPath: 'rally.txt',
        filters: [
          { name: t('main:fileFilters.rallyFiles'), extensions: ['txt', 'rally'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' };
      }

      const fs = await import('fs/promises');
      const content = formatRallyFile(items);
      await fs.writeFile(result.filePath, content, 'utf-8');

      sendLog(mainWindow, 'info', `Saved rally points (${items.length} items) to ${result.filePath}`);
      return { success: true, filePath: result.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to save rally points', message);
      return { success: false, error: message };
    }
  });

  // Load rally points from file
  ipcMain.handle(IPC_CHANNELS.RALLY_LOAD_FILE, async (): Promise<{ success: boolean; items?: RallyItem[]; error?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.loadRallyTitle'),
        filters: [
          { name: t('main:fileFilters.rallyFiles'), extensions: ['txt', 'rally'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const filePath = result.filePaths[0]!;
      const fs = await import('fs/promises');
      const content = await fs.readFile(filePath, 'utf-8');
      const items = parseRallyFile(content);

      sendLog(mainWindow, 'info', `Loaded rally points (${items.length} items) from ${filePath}`);
      return { success: true, items };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to load rally points', message);
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // Firmware Flash Handlers
  // ============================================================================

  // Detect connected boards
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_DETECT_BOARD, async (): Promise<{ success: boolean; boards?: DetectedBoard[]; error?: string }> => {
    try {
      const boards = await detectBoards();
      sendLog(mainWindow, 'info', `Detected ${boards.length} ${boards.length === 1 ? 'board' : 'boards'}`);
      return { success: true, boards };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Board detection failed', message);
      return { success: false, error: message };
    }
  });

  // Fetch firmware manifest
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_FETCH_MANIFEST, async (
    _,
    source: FirmwareSource,
    vehicleType: FirmwareVehicleType,
    boardId: string
  ): Promise<{ success: boolean; manifest?: FirmwareManifest; error?: string }> => {
    try {
      sendLog(mainWindow, 'info', `Fetching ${source} firmware manifest for ${vehicleType}/${boardId}...`);
      const manifest = await fetchFirmwareVersions(source, vehicleType, boardId);
      sendLog(mainWindow, 'info', `Found ${manifest.versions.length} firmware versions`);
      return { success: true, manifest };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to fetch firmware manifest', message);
      return { success: false, error: message };
    }
  });

  // Fetch available boards for a firmware source/vehicle type
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_FETCH_BOARDS, async (
    _,
    source: FirmwareSource,
    vehicleType: FirmwareVehicleType
  ): Promise<{ success: boolean; boards?: BoardInfo[]; error?: string }> => {
    try {
      sendLog(mainWindow, 'info', `Fetching ${source} boards for ${vehicleType}...`);

      if (source === 'ardupilot') {
        const boards = await getArduPilotBoards(vehicleType);
        sendLog(mainWindow, 'info', `Found ${boards.length} ${vehicleType} boards`);
        return { success: true, boards };
      }

      if (source === 'betaflight') {
        const boards = await getBetaflightBoards();
        sendLog(mainWindow, 'info', `Found ${boards.length} Betaflight boards`);
        return { success: true, boards };
      }

      if (source === 'inav') {
        const boards = await getInavBoards();
        sendLog(mainWindow, 'info', `Found ${boards.length} iNav boards`);
        return { success: true, boards };
      }

      // For other sources (px4, custom), return empty (they use detected board only)
      return { success: true, boards: [] };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to fetch boards', message);
      return { success: false, error: message };
    }
  });

  // Fetch version groups for a board
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_FETCH_VERSIONS, async (
    _,
    source: FirmwareSource,
    vehicleType: FirmwareVehicleType,
    boardId: string
  ): Promise<{ success: boolean; groups?: VersionGroup[]; error?: string }> => {
    try {
      sendLog(mainWindow, 'info', `Fetching ${source} versions for ${vehicleType}/${boardId}...`);

      if (source === 'ardupilot') {
        const groups = await getArduPilotVersions(vehicleType, boardId);
        const totalVersions = groups.reduce((sum, g) => sum + g.versions.length, 0);
        sendLog(mainWindow, 'info', `Found ${groups.length} version groups (${totalVersions} total versions)`);
        return { success: true, groups };
      }

      // For BF/iNav, use dedicated version fetchers; others use flat list
      let versions: FirmwareVersion[];
      if (source === 'betaflight') {
        versions = await getBetaflightVersions(boardId);
      } else if (source === 'inav') {
        versions = await getInavVersions(vehicleType, boardId);
      } else {
        const manifest = await fetchFirmwareVersions(source, vehicleType, boardId);
        versions = manifest.versions;
      }
      const groups: VersionGroup[] = [{
        major: 'all',
        label: t('main:ipc.allVersions'),
        versions,
        isLatest: true,
      }];
      return { success: true, groups };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to fetch versions', message);
      return { success: false, error: message };
    }
  });

  // Download firmware
  // --- EdgeTX radio SD-card packages -------------------------------------

  /**
   * Compute the ArduDeck HUD widget config from the connected vehicle's
   * param cache. Values the vehicle can't provide are omitted so the widget
   * keeps its own defaults.
   */
  function computeHudConfig(): Record<string, string | number> {
    const num = (name: string): number | null => {
      const p = receivedParams.get(name);
      return p ? p.paramValue : null;
    };
    const cfg: Record<string, string | number> = {};
    const vehicleName = connectionState.boardId || connectionState.vehicleType;
    if (vehicleName) cfg.name = vehicleName;

    if (connectionState.firmware === 'px4') {
      // PX4 names AND means something different here, so this is not a rename:
      //   BAT1_N_CELLS    cell count outright (no dividing a pack voltage)
      //   BAT1_V_CHARGED  full CELL voltage      BAT1_V_EMPTY  empty CELL voltage
      //   BAT_LOW_THR / BAT_CRIT_THR   fractions of remaining capacity (0..0.5,
      //                                units "norm"), NOT voltages
      // The widget wants per-cell warning voltages, so map the thresholds back
      // through PX4's own linear voltage model: a threshold of t sits at
      // v_empty + t * (v_charged - v_empty). Taking BAT_LOW_THR as a voltage
      // would put the warning at 0.15 V per cell.
      const cells = num('BAT1_N_CELLS');
      if (cells && cells > 0) cfg.cells = Math.round(cells);

      const vFull = num('BAT1_V_CHARGED');
      const vEmpty = num('BAT1_V_EMPTY');
      const low = num('BAT_LOW_THR');
      const crit = num('BAT_CRIT_THR');
      if (vFull !== null && vEmpty !== null) {
        const lowCell = low === null ? null : px4CellVoltageAtThreshold(vEmpty, vFull, low);
        const critCell = crit === null ? null : px4CellVoltageAtThreshold(vEmpty, vFull, crit);
        if (lowCell !== null) cfg.low_cell = lowCell;
        if (critCell !== null) cfg.crit_cell = critCell;
      }

      // PX4 ships BAT1_CAPACITY as -1 when the user has not set it.
      const px4Cap = num('BAT1_CAPACITY');
      if (px4Cap && px4Cap > 0) cfg.capacity = Math.round(px4Cap);
      return cfg;
    }

    const vmax = num('MOT_BAT_VOLT_MAX');
    const cells = vmax && vmax > 0 ? Math.round(vmax / 4.2) : 0;
    if (cells > 0) {
      cfg.cells = cells;
      const low = num('BATT_LOW_VOLT');
      const crt = num('BATT_CRT_VOLT');
      if (low && low > 0) cfg.low_cell = Number((low / cells).toFixed(2));
      if (crt && crt > 0) cfg.crit_cell = Number((crt / cells).toFixed(2));
    }
    const cap = num('BATT_CAPACITY');
    if (cap && cap > 0) cfg.capacity = Math.round(cap);
    return cfg;
  }

  async function writeHudCfgFile(
    win: BrowserWindow,
    volumePath: string,
    cfg: Record<string, string | number>,
    modelName?: string,
  ): Promise<{ ok: boolean; cfg?: Record<string, string | number>; error?: string }> {
    const lines = [`# generated by ArduDeck ${new Date().toISOString()}`];
    for (const [k, v] of Object.entries(cfg)) {
      if (v !== '' && v !== null && v !== undefined) lines.push(`${k}=${v}`);
    }
    try {
      // Same sanitising as the widget's cfgFileName, or it looks for a name
      // this never wrote.
      const target = modelName
        ? join(volumePath, 'WIDGETS', 'ardudeck', 'models', `${modelName.replace(/[^\w\-\s]/g, '_')}.cfg`)
        : join(volumePath, 'WIDGETS', 'ardudeck', 'hud.cfg');
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, lines.join('\n') + '\n', 'utf8');
      sendLog(win, 'info', `ArduDeck HUD config written (${Object.keys(cfg).length} values)`);
      return { ok: true, cfg };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendLog(win, 'warn', 'Could not write HUD config', message);
      return { ok: false, error: message };
    }
  }

  async function generateHudConfig(
    win: BrowserWindow,
    volumePath: string,
  ): Promise<{ ok: boolean; cfg?: Record<string, string | number>; error?: string }> {
    return writeHudCfgFile(win, volumePath, computeHudConfig());
  }

  ipcMain.handle(IPC_CHANNELS.EDGETX_HUD_CONFIG_SUGGEST, async (): Promise<{ connected: boolean; cfg: Record<string, string | number> }> => {
    return { connected: connectionState.isConnected, cfg: computeHudConfig() };
  });

  // Echogram on the radio: the sonar script takes the Ping's serial port; its parameters change only after a good upload.
  ipcMain.handle(IPC_CHANNELS.RADIO_HUD_SONAR_INSTALL, async (event, changes: Array<[string, number]>) => {
    const safe = Array.isArray(changes)
      ? changes.filter((c): c is [string, number] => Array.isArray(c) && /^(SERIAL\d_PROTOCOL|RNGFND\d_(TYPE|ORIENT))$/.test(String(c[0])) && Number.isFinite(c[1]))
      : [];
    return installScript(
      { filename: 'ardudeck_sonar.lua', source: sonarLuaSource, minHeap: 65536 },
      (progress) => { if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.RADIO_HUD_SONAR_PROGRESS, progress); },
      safe,
    );
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_HUD_CONFIG_WRITE, async (
    _,
    volumePath: string,
    cfg: Record<string, string | number>,
    modelName?: string,
  ) => {
    if (!mainWindow) return { ok: false, error: 'no window' };
    return writeHudCfgFile(mainWindow, volumePath, cfg, modelName);
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_MODELS_LIST, async (_, volumePath: string) => {
    return listModels(volumePath);
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_HUD_CONFIG_GET, async (
    _,
    volumePath: string,
    modelName?: string,
  ): Promise<Record<string, string> | null> => {
    try {
      const file = modelName
        ? join(volumePath, 'WIDGETS', 'ardudeck', 'models', `${modelName.replace(/[^\w\-\s]/g, '_')}.cfg`)
        : join(volumePath, 'WIDGETS', 'ardudeck', 'hud.cfg');
      const raw = await readFile(file, 'utf8');
      const cfg: Record<string, string> = {};
      for (const line of raw.split('\n')) {
        const m = line.match(/^(\w+)=(.+)$/);
        if (m) cfg[m[1]!] = m[2]!.trim();
      }
      return cfg;
    } catch {
      return null;
    }
  });

  // Voice announcer phrases: same 16kHz wav set the EdgeTX widget ships,
  // served from the bundled resources so the renderer never touches disk.
  ipcMain.handle(IPC_CHANNELS.VOICE_GET_WAV, async (_, name: string): Promise<Uint8Array | null> => {
    if (!/^[a-z0-9_]+$/.test(name)) return null;
    try {
      return await readFile(join(
        app.getAppPath(), 'resources', 'edgetx', 'ardudeck-hud',
        'SD', 'WIDGETS', 'ardudeck', 'snd', `${name}.wav`,
      ));
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_HUD_CONFIG_REGEN, async (_, volumePath: string) => {
    if (!mainWindow) return { ok: false, error: 'no window' };
    if (!connectionState.isConnected) {
      return { ok: false, error: 'Connect the vehicle first - config values come from its parameters' };
    }
    return generateHudConfig(mainWindow, volumePath);
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_HUD_MAPS_WRITE, async (
    _,
    volumePath: string,
    maps: Array<{ name: string; base64: string; lat: number; lon: number; mpp: number; w: number; h: number }>,
    mission?: Array<{ seq: number; lat: number; lon: number }>,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const card = await probeEdgeTxVolume(volumePath);
      if (!card) return { ok: false, error: 'SD card is no longer mounted' };
      const mapsDir = join(volumePath, 'WIDGETS', 'ardudeck', 'maps');
      const { mkdir } = await import('node:fs/promises');
      await mkdir(mapsDir, { recursive: true });
      if (maps.length > 0) {
        const lines = [`# generated by ArduDeck ${new Date().toISOString()}`];
        for (let i = 0; i < maps.length; i++) {
          const m = maps[i]!;
          const file = `${m.name}.png`;
          await writeFile(join(mapsDir, file), Buffer.from(m.base64, 'base64'));
          lines.push(`map${i + 1}=${m.lat.toFixed(6)},${m.lon.toFixed(6)},${m.mpp.toFixed(3)},${m.w},${m.h},${file}`);
        }
        await writeFile(join(mapsDir, 'maps.cfg'), lines.join('\n') + '\n', 'utf8');
        sendLog(mainWindow, 'info', `Field maps written (${maps.length} zoom levels)`);
      }
      if (mission) {
        // mission overlay for the map tile; written on every apply so the
        // route on the radio tracks the planner
        const wpLines = mission.map((wp, i) => `wp${i + 1}=${wp.seq},${wp.lat.toFixed(6)},${wp.lon.toFixed(6)}`);
        await writeFile(join(mapsDir, 'mission.cfg'), wpLines.join('\n') + '\n', 'utf8');
        sendLog(mainWindow, 'info', `Mission overlay written (${mission.length} waypoints)`);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_EJECT, async (_, volumePath: string): Promise<{ ok: boolean; error?: string }> => {
    // Only eject volumes we identified as EdgeTX cards - never arbitrary paths.
    const card = await probeEdgeTxVolume(volumePath);
    if (!card) return { ok: false, error: t('main:ipc.notEdgetxCard') };
    const execFile = promisify(execFileCb);
    try {
      if (process.platform === 'darwin') {
        await execFile('diskutil', ['eject', volumePath]);
      } else if (process.platform === 'win32') {
        const letter = volumePath.slice(0, 2); // "E:"
        await execFile('powershell', ['-NoProfile', '-Command',
          `(New-Object -comObject Shell.Application).Namespace(17).ParseName('${letter}').InvokeVerb('Eject')`]);
      } else {
        await execFile('umount', [volumePath]);
      }
      sendLog(mainWindow, 'info', `Ejected ${volumePath}`);
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_SCAN, async (): Promise<EdgeTxScanResult> => {
    const cards = await scanForEdgeTxCards();
    const installed: EdgeTxScanResult['installed'] = {};
    for (const card of cards) {
      installed[card.volumePath] = (await readEdgeTxManifest(card.volumePath)).packages;
    }
    return { cards, catalog: edgeTxCatalogInfo(), installed };
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_INSTALL, async (
    _,
    volumePath: string,
    packageId: string,
    variantId: string,
  ): Promise<{ success: boolean; record?: InstalledPackageRecord; screens?: TelemetryScreenSummary; error?: string }> => {
    const pkg = getEdgeTxPackage(packageId);
    if (!pkg) return { success: false, error: `Unknown package: ${packageId}` };
    const card = await probeEdgeTxVolume(volumePath);
    if (!card) return { success: false, error: 'SD card is no longer mounted or is not an EdgeTX card' };
    try {
      sendLog(mainWindow, 'info', `Installing ${pkg.name} (${variantId}) to ${card.volumeName}`);
      const record = await installEdgeTxPackage(volumePath, pkg, variantId, card.freeBytes, (p) => {
        safeSend(mainWindow, IPC_CHANNELS.EDGETX_PROGRESS, { packageId, ...p });
      });
      // ArduDeck HUD: generate widget config from the connected vehicle so the
      // radio side needs zero setup. First install only: every Apply reinstalls
      // the widget files, and regenerating here would wipe the tile layout out
      // of the shared config, which is the one every model without its own
      // reads.
      let screens: TelemetryScreenSummary | undefined;
      if (packageId === 'ardudeck-hud') {
        const hudCfgPath = join(volumePath, 'WIDGETS', 'ardudeck', 'hud.cfg');
        const hudCfgExists = await readFile(hudCfgPath, 'utf8').then(() => true).catch(() => false);
        if (!hudCfgExists) await generateHudConfig(mainWindow, volumePath);
        // Monochrome radios have no widgets: point every model's telemetry
        // screen at the script here so nothing has to be set up on the radio.
        if (variantId.startsWith('bw')) {
          const results = await addTelemetryScreen(volumePath, ARDUDECK_BW_SCRIPT);
          screens = {
            added: results.filter((r) => r.status === 'added').length,
            already: results.filter((r) => r.status === 'already').length,
            full: results.filter((r) => r.status === 'full').map((r) => r.name || r.file),
          };
          sendLog(mainWindow, 'info',
            `Telemetry screen set on ${screens.added} model(s)` +
            (screens.already ? `, ${screens.already} already had it` : '') +
            (screens.full.length ? `, no free screen on ${screens.full.join(', ')}` : ''));
        }
      }
      sendLog(mainWindow, 'info', `${pkg.name} ${record.version} installed (${record.files.length} files)`);
      return { success: true, record, screens };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendLog(mainWindow, 'error', `EdgeTX package install failed`, message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.EDGETX_REMOVE, async (
    _,
    volumePath: string,
    packageId: string,
    dropSettings?: boolean,
  ): Promise<{ success: boolean; error?: string }> => {
    if (!(await probeEdgeTxVolume(volumePath))) return { success: false, error: t('main:ipc.notEdgetxCard') };
    try {
      await removeEdgeTxPackage(volumePath, packageId, {
        dropSettings: dropSettings === true,
        onProgress: (p) => safeSend(mainWindow, IPC_CHANNELS.EDGETX_PROGRESS, { packageId, ...p }),
      });
      if (packageId === 'ardudeck-hud') {
        // take the telemetry screens back out of the models we wrote them to
        await removeTelemetryScreen(volumePath, ARDUDECK_BW_SCRIPT);
      }
      sendLog(mainWindow, 'info', `EdgeTX package ${packageId} removed`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendLog(mainWindow, 'error', `EdgeTX package removal failed`, message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FIRMWARE_DOWNLOAD, async (
    _,
    version: FirmwareVersion
  ): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      // Resolve Betaflight cloud build URLs before downloading
      if (version.downloadUrl.includes('build.betaflight.com/api/builds/')) {
        sendLog(mainWindow, 'info', `Resolving Betaflight firmware URL for ${version.boardId} @ ${version.version}...`);
        version = { ...version, downloadUrl: await resolveBetaflightDownloadUrl(version.downloadUrl) };
      }
      sendLog(mainWindow, 'info', `Downloading firmware ${version.version}...`);
      const filePath = await downloadFirmware(version, mainWindow);
      sendLog(mainWindow, 'info', `Firmware downloaded to ${filePath}`);
      return { success: true, filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Firmware download failed', message);
      return { success: false, error: message };
    }
  });

  // Flash firmware
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_FLASH, async (
    _,
    firmwarePath: string,
    board: DetectedBoard,
    options?: FlashOptions
  ): Promise<{ success: boolean; result?: FlashResult; error?: string }> => trackFlash(async () => {
    try {
      await stopMotorTest(1500);
      sendLog(mainWindow, 'info', `Flashing firmware to ${board.name}...`);
      sendLog(mainWindow, 'info', `Flasher type: ${board.flasher}, path: ${firmwarePath}`);
      sendLog(mainWindow, 'info', `Board: ${JSON.stringify({ name: board.name, boardId: board.boardId, port: board.port, detectionMethod: board.detectionMethod })}`);
      if (options?.noRebootSequence) {
        sendLog(mainWindow, 'info', 'No reboot sequence - assuming board is already in bootloader mode');
      }

      // A production bay holding this board lets go so the Firmware screen can flash it.
      if (board.port) await releaseProductionPort(board.port);

      // Create new abort controller for this flash operation
      firmwareAbortController = new AbortController();

      let result: FlashResult;

      const route = flashRoute(board, firmwarePath);
      sendLog(mainWindow, 'info', `Routing decision: ${route}, hasPort=${!!board.port}, vid=${board.usbVid?.toString(16) ?? 'none'}`);
      if (options?.fullChipErase && route === 'ardupilot') {
        sendLog(mainWindow, 'warn', 'Full chip erase is not possible over the ArduPilot bootloader; parameters are kept');
      }

      if (route === 'ardupilot') {
        sendLog(mainWindow, 'info', 'Using ArduPilot bootloader flasher...');
        result = await flashWithArduPilotBootloader(firmwarePath, board, mainWindow, firmwareAbortController, options);
      } else if (route === 'dfu') {
        if (board.detectionMethod === 'msp' && board.usbVid === 0x0483) {
          // MSP board with native USB: CLI 'dfu' reboots into DFU mode (USB DFU device).
          sendLog(mainWindow, 'info', 'MSP board with native USB - using DFU via CLI reboot...');
        } else {
          sendLog(mainWindow, 'info', 'Using DFU flasher...');
        }
        result = await flashWithDfu(firmwarePath, board, mainWindow, firmwareAbortController, options);
      } else if (route === 'serial') {
        // The STM32 ROM bootloader mass-erases on every flash, so fullChipErase is always true here.
        const viaBootloader = board.detectionMethod === 'bootloader';
        const flashOptions = viaBootloader ? { ...options, noRebootSequence: true } : options;
        if (!flashOptions?.noRebootSequence && board.detectionMethod === 'msp') {
          sendLog(mainWindow, 'info', 'Will send MSP reboot to bootloader first...');
        }
        const viaMspOrBootloader = board.detectionMethod === 'msp' || viaBootloader;
        if (!viaMspOrBootloader && !options?.noRebootSequence) {
          sendLog(mainWindow, 'warn', 'Serial bootloader may require BOOT pads to be shorted!');
        }
        sendLog(mainWindow, 'info', 'Using STM32 serial bootloader...');
        try {
          result = await flashWithSerialBootloader(firmwarePath, board, mainWindow, firmwareAbortController, flashOptions);
        } catch (flashError) {
          const errMsg = flashError instanceof Error ? flashError.message : String(flashError);
          sendLog(mainWindow, 'error', `Serial flasher error: ${errMsg}`);
          return { success: false, error: `Serial flash failed: ${errMsg}` };
        }
      } else if (route === 'avrdude') {
        sendLog(mainWindow, 'info', 'Using AVRdude flasher...');
        result = await flashWithAvrdude(firmwarePath, board, mainWindow, firmwareAbortController);
      } else {
        return { success: false, error: `Unsupported flasher type: ${board.flasher}` };
      }

      // Clear abort controller
      firmwareAbortController = null;

      if (result.success) {
        sendLog(mainWindow, 'info', `Firmware flash complete in ${(result.duration || 0) / 1000}s`);
        safeSend(mainWindow, IPC_CHANNELS.FIRMWARE_COMPLETE, result);
      } else {
        sendLog(mainWindow, 'error', 'Firmware flash failed', result.error || t('common:unknownError'));
        safeSend(mainWindow, IPC_CHANNELS.FIRMWARE_ERROR, result.error || t('common:unknownError'));
      }

      return { success: result.success, result, error: result.error };
    } catch (error) {
      firmwareAbortController = null;
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Firmware flash failed', message);
      safeSend(mainWindow, IPC_CHANNELS.FIRMWARE_ERROR, message);
      return { success: false, error: message };
    }
  }));

  // Abort flash operation
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_ABORT, async (): Promise<{ success: boolean }> => {
    if (firmwareAbortController) {
      firmwareAbortController.abort();
      firmwareAbortController = null;
      sendLog(mainWindow, 'info', 'Firmware flash aborted');
    }
    return { success: true };
  });

  // Select custom firmware file
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_SELECT_FILE, async (): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.selectFirmwareTitle'),
        filters: [
          { name: t('main:fileFilters.firmwareFiles'), extensions: ['apj', 'bin', 'hex', 'px4'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, error: 'Cancelled' };
      }

      const filePath = result.filePaths[0]!;
      sendLog(mainWindow, 'info', `Selected firmware file: ${filePath}`);

      // Copy to cache directory
      const cachedPath = await copyCustomFirmware(filePath);
      return { success: true, filePath: cachedPath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to select firmware file', message);
      return { success: false, error: message };
    }
  });

  // ArduPilot Custom Firmware Builder (custom.ardupilot.org)
  ipcMain.handle(IPC_CHANNELS.CUSTOM_BUILD_VERSIONS, async (_, vehicleId: string) => {
    return fetchCustomBuildVersions(vehicleId);
  });

  ipcMain.handle(IPC_CHANNELS.CUSTOM_BUILD_BOARDS, async (_, vehicleId: string, versionId: string) => {
    return fetchCustomBuildBoards(vehicleId, versionId);
  });

  ipcMain.handle(
    IPC_CHANNELS.CUSTOM_BUILD_FEATURES,
    async (_, vehicleId: string, versionId: string, boardId: string) => {
      return fetchCustomBuildFeatures(vehicleId, versionId, boardId);
    }
  );

  ipcMain.handle(IPC_CHANNELS.CUSTOM_BUILD_SUBMIT, async (_, req: CustomBuildSubmitRequest) => {
    sendLog(
      mainWindow,
      'info',
      `Submitting custom firmware build to custom.ardupilot.org (${req.vehicleId} / ${req.boardId}, ${req.selectedFeatures.length} features)`
    );
    const result = await submitCustomBuild(req);
    if (result.success) {
      sendLog(mainWindow, 'info', `Custom build submitted: ${result.buildId}`);
    } else {
      sendLog(mainWindow, 'error', 'Custom build submission failed', result.error || 'Unknown error');
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.CUSTOM_BUILD_STATUS, async (_, buildId: string) => {
    return getCustomBuildStatus(buildId);
  });

  ipcMain.handle(IPC_CHANNELS.CUSTOM_BUILD_LOGS, async (_, buildId: string, tail?: number) => {
    return getCustomBuildLogs(buildId, tail);
  });

  ipcMain.handle(
    IPC_CHANNELS.CUSTOM_BUILD_DOWNLOAD,
    async (_, buildId: string, boardId: string, vehicleId: string) => {
      sendLog(mainWindow, 'info', `Downloading custom firmware artifact for build ${buildId}...`);
      const result = await downloadCustomBuildArtifact(buildId, boardId, vehicleId);
      if (result.success) {
        sendLog(mainWindow, 'info', `Custom firmware ready: ${result.fileName}`);
      } else {
        sendLog(mainWindow, 'error', 'Custom firmware download failed', result.error || 'Unknown error');
      }
      return result;
    }
  );

  // Enter bootloader mode via MAVLink
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_ENTER_BOOTLOADER, async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentTransport?.isOpen || !connectionState.isConnected || !isPrimaryVehicleFocused()) {
      return { success: false, error: t('main:ipc.notConnectedToFc') };
    }

    try {
      // Send MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN with param1=3 (bootloader mode)
      const payload = serializeCommandLong({
        targetSystem: connectionState.systemId ?? 1,
        targetComponent: 1,
        command: 246, // MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN
        confirmation: 0,
        param1: 3, // 3 = reboot into bootloader
        param2: 0,
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });

      const packet = await sendMavlinkPacket(COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);

      await currentTransport.write(packet);
      connectionState.packetsSent++;

      sendLog(mainWindow, 'info', 'Sent bootloader reboot command');

      // Disconnect since FC will reboot
      if (currentTransport?.isOpen) {
        await currentTransport.close();
      }
      currentTransport = null;
      mavlinkParser = null;
      connectionState = {
        isConnected: false,
        packetsReceived: 0,
        packetsSent: 0,
      };
      sendConnectionState(mainWindow);

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to enter bootloader', message);
      return { success: false, error: message };
    }
  });

  // List available serial ports
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_LIST_PORTS, async (): Promise<{
    success: boolean;
    ports?: Array<{ path: string; manufacturer?: string; vendorId?: string; productId?: string; friendlyName?: string }>;
    error?: string;
  }> => {
    try {
      const { listSerialPorts } = await import('@ardudeck/comms');
      const ports = await listSerialPorts();
      return {
        success: true,
        ports: ports.map(p => ({
          path: p.path,
          manufacturer: p.manufacturer,
          vendorId: p.vendorId,
          productId: p.productId,
          friendlyName: p.friendlyName,
        })),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'error', 'Failed to list serial ports', message);
      return { success: false, error: message };
    }
  });

  // Probe STM32 bootloader on a specific port
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_PROBE_STM32, async (
    _event,
    port: string
  ): Promise<{
    success: boolean;
    chipId?: number;
    mcu?: string;
    family?: string;
    error?: string;
  }> => {
    try {
      const { detectSTM32Chip } = await import('./firmware/stm32-bootloader.js');
      const result = await detectSTM32Chip(port);

      if (result) {
        sendLog(mainWindow, 'info', `Detected STM32 chip on ${port}: ${result.chipInfo?.mcu || 'Unknown'}`);
        return {
          success: true,
          chipId: result.chipId,
          mcu: result.chipInfo?.mcu,
          family: result.chipInfo?.family,
        };
      }

      return { success: false, error: 'No STM32 bootloader detected' };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'warn', `STM32 probe failed on ${port}`, message);
      return { success: false, error: message };
    }
  });

  // Query board info via MAVLink (when firmware is running)
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_QUERY_MAVLINK, async (
    _event,
    port: string,
    baudRate: number = 115200
  ): Promise<{
    success: boolean;
    boardName?: string;
    boardId?: number;
    vehicleType?: string;
    firmwareVersion?: string;
    error?: string;
  }> => {
    const { SerialTransport } = await import('@ardudeck/comms');
    const {
      MAVLinkParser,
      serializeV1,
      serializeV2,
      AUTOPILOT_VERSION_ID,
      deserializeAutopilotVersion,
      COMMAND_LONG_ID,
      COMMAND_LONG_CRC_EXTRA,
      serializeCommandLong,
    } = await import('@ardudeck/mavlink-ts');
    const { getBoardInfoFromVersion } = await import('../shared/board-ids.js');

    const MAV_CMD_REQUEST_MESSAGE = 512;
    let transport: InstanceType<typeof SerialTransport> | null = null;
    let timeoutId: NodeJS.Timeout | null = null;
    let dataHandler: ((data: Uint8Array) => void) | null = null;

    try {
      sendLog(mainWindow, 'info', `Querying MAVLink on ${port}...`);

      transport = new SerialTransport(port, { baudRate });
      await transport.open();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parser: any = new MAVLinkParser();
      parser.registerMessages(getAllMessageInfos());
      let targetSystem = 1;
      let targetComponent = 1;
      let mavlinkVersion: 1 | 2 = 1;
      let vehicleTypeName = 'Unknown';

      // Wait for heartbeat first to get system/component IDs
      const heartbeatResult = await new Promise<{ targetSystem: number; targetComponent: number; mavlinkVersion: 1 | 2; vehicleTypeName: string }>((resolve, reject) => {
        timeoutId = setTimeout(() => {
          sendLog(mainWindow, 'warn', 'No heartbeat received (timeout 3s) - is firmware running?');
          reject(new Error('No heartbeat received (timeout 3s)'));
        }, 3000);

        dataHandler = (data: Uint8Array) => {
          parser.feed(data);
          let packet: any;
          while ((packet = parser.parseNext()) !== null) {
            if (packet.msgid === 0) { // HEARTBEAT
              const payload = packet.payload;
              const vehicleType = payload.length > 4 ? payload[4] : 0;
              const vTypeName = VEHICLE_NAMES[vehicleType] || `Type ${vehicleType}`;

              const autopilotType = payload.length > 5 ? payload[5]! : 0;

              // Skip non-vehicle heartbeats (companion computers, cameras, radios, etc.)
              if (!isFromVehicle(vehicleType ?? 0, autopilotType, packet)) {
                sendLog(mainWindow, 'debug', `Skipping non-vehicle heartbeat: ${vTypeName}`);
                return;
              }
              const autopilotName = AUTOPILOT_NAMES[autopilotType] || `Autopilot ${autopilotType}`;

              sendLog(mainWindow, 'info', `Heartbeat received: ${autopilotName}, ${vTypeName}`);
              sendLog(mainWindow, 'debug', `  system: ${packet.sysid}, component: ${packet.compid}, MAVLink v${packet.header === 0xFD ? 2 : 1}`);

              if (timeoutId) clearTimeout(timeoutId);
              resolve({
                targetSystem: packet.sysid,
                targetComponent: packet.compid,
                mavlinkVersion: packet.header === 0xFD ? 2 : 1,
                vehicleTypeName: vTypeName,
              });
            }
          }
        };

        transport!.on('data', dataHandler);
      });

      targetSystem = heartbeatResult.targetSystem;
      targetComponent = heartbeatResult.targetComponent;
      mavlinkVersion = heartbeatResult.mavlinkVersion;
      vehicleTypeName = heartbeatResult.vehicleTypeName;

      // Request AUTOPILOT_VERSION message
      const cmdPayload = serializeCommandLong({
        targetSystem,
        targetComponent,
        command: MAV_CMD_REQUEST_MESSAGE,
        confirmation: 0,
        param1: AUTOPILOT_VERSION_ID, // Message ID to request
        param2: 0,
        param3: 0,
        param4: 0,
        param5: 0,
        param6: 0,
        param7: 0,
      });

      const packet = mavlinkVersion === 2
        ? serializeV2(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { sysid: gcsSysid, compid: 190, sequence: 0 })
        : serializeV1(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { sysid: gcsSysid, compid: 190, sequence: 0 });

      await transport.write(packet);
      sendLog(mainWindow, 'debug', 'Sent MAV_CMD_REQUEST_MESSAGE for AUTOPILOT_VERSION');

      // Wait for AUTOPILOT_VERSION response
      const result = await new Promise<{ boardName?: string; boardId?: number; boardTypeId?: number; firmwareVersion?: string }>((resolve, reject) => {
        timeoutId = setTimeout(() => {
          sendLog(mainWindow, 'warn', 'AUTOPILOT_VERSION timeout (2s) - board may not support this message');
          reject(new Error('No AUTOPILOT_VERSION response (timeout 2s)'));
        }, 2000);

        // Remove old handler and add new one
        if (dataHandler) transport!.off('data', dataHandler);

        dataHandler = (data: Uint8Array) => {
          parser.feed(data);
          let pkt;
          while ((pkt = parser.parseNext()) !== null) {
            if (pkt.msgid === AUTOPILOT_VERSION_ID) {
              const version = deserializeAutopilotVersion(pkt.payload);

              // Extract board type ID (upper 16 bits of boardVersion)
              const boardTypeId = (version.boardVersion >> 16) & 0xFFFF;
              const boardInfo = getBoardInfoFromVersion(version.boardVersion);

              // Parse firmware version (4 bytes: major.minor.patch.type)
              const fwMajor = (version.flightSwVersion >> 24) & 0xFF;
              const fwMinor = (version.flightSwVersion >> 16) & 0xFF;
              const fwPatch = (version.flightSwVersion >> 8) & 0xFF;
              const firmwareVersion = `${fwMajor}.${fwMinor}.${fwPatch}`;

              // Log detailed info
              sendLog(mainWindow, 'info', `AUTOPILOT_VERSION received:`);
              sendLog(mainWindow, 'info', `  boardVersion: 0x${version.boardVersion.toString(16)} (raw: ${version.boardVersion})`);
              sendLog(mainWindow, 'info', `  boardTypeId: ${boardTypeId} (0x${boardTypeId.toString(16)})`);
              sendLog(mainWindow, 'info', `  firmware: v${firmwareVersion}`);
              sendLog(mainWindow, 'info', `  vendorId: 0x${version.vendorId.toString(16)}, productId: 0x${version.productId.toString(16)}`);

              if (boardInfo) {
                sendLog(mainWindow, 'info', `  Matched board: ${boardInfo.name} (${boardInfo.displayName})`);
              } else {
                sendLog(mainWindow, 'warn', `  Board ID ${boardTypeId} not in database - please report this!`);
              }

              if (timeoutId) clearTimeout(timeoutId);
              resolve({
                boardName: boardInfo?.name,
                boardId: version.boardVersion,
                boardTypeId,
                firmwareVersion,
              });
            }
          }
        };

        transport!.on('data', dataHandler);
      });

      sendLog(mainWindow, 'info', `Board detection complete: ${result.boardName || 'Unknown (ID: ' + result.boardTypeId + ')'}`);
      if (!result.boardName) {
        sendLog(mainWindow, 'warn', `Add board ID ${result.boardTypeId} to board-ids.ts to support this board`);
      }

      return {
        success: true,
        boardName: result.boardName,
        boardId: result.boardId,
        vehicleType: vehicleTypeName,
        firmwareVersion: result.firmwareVersion,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'warn', `MAVLink query failed on ${port}`, message);
      return { success: false, error: message };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (dataHandler && transport) {
        transport.off('data', dataHandler);
      }
      if (transport) {
        try {
          await transport.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  });

  // Query board info via MSP (Betaflight/iNav)
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_QUERY_MSP, async (
    _event,
    port: string,
    baudRate: number = 115200
  ): Promise<{
    success: boolean;
    firmware?: string;
    firmwareVersion?: string;
    boardId?: string;
    boardName?: string;
    error?: string;
  }> => {
    try {
      sendLog(mainWindow, 'info', `Querying MSP on ${port}...`);
      const { queryMSPBoard, getFirmwareTypeName, mapMspBoardToArduPilot } = await import('./firmware/msp-detector.js');

      const result = await queryMSPBoard(port, baudRate);

      if (result && (result.fcVariant || result.boardId)) {
        const firmwareName = getFirmwareTypeName(result.fcVariant);
        const mappedBoard = mapMspBoardToArduPilot(result.boardId);

        sendLog(mainWindow, 'info', `MSP detected: ${firmwareName} v${result.fcVersion}`);
        sendLog(mainWindow, 'info', `  Board: ${result.boardId} (${result.boardName || 'unknown'})`);
        if (mappedBoard) {
          sendLog(mainWindow, 'info', `  Mapped to ArduPilot board: ${mappedBoard}`);
        }

        return {
          success: true,
          firmware: firmwareName,
          firmwareVersion: result.fcVersion,
          boardId: result.boardId,
          boardName: mappedBoard || result.boardId,
        };
      }

      sendLog(mainWindow, 'debug', t('main:ipc.noMspResponse'));
      return { success: false, error: t('main:ipc.noMspResponse') };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      sendLog(mainWindow, 'warn', `MSP query failed on ${port}`, message);
      return { success: false, error: message };
    }
  });

  // Comprehensive auto-detect: tries all protocols
  ipcMain.handle(IPC_CHANNELS.FIRMWARE_AUTO_DETECT, async (
    _event,
    port: string
  ): Promise<{
    success: boolean;
    protocol?: 'mavlink' | 'msp' | 'dfu' | 'usb' | 'bootloader';
    boardName?: string;
    boardId?: string;
    targetName?: string;
    fcVariant?: string;
    firmware?: string;
    firmwareVersion?: string;
    mcuType?: string;
    inBootloader?: boolean;
    error?: string;
  }> => {
    sendLog(mainWindow, 'info', `Auto-detecting board on ${port}...`);

    // Try MAVLink first (ArduPilot/PX4)
    try {
      sendLog(mainWindow, 'debug', 'Trying MAVLink...');
      const { SerialTransport } = await import('@ardudeck/comms');
      const {
        MAVLinkParser,
        serializeV1,
        serializeV2,
        AUTOPILOT_VERSION_ID,
        deserializeAutopilotVersion,
        COMMAND_LONG_ID,
        COMMAND_LONG_CRC_EXTRA,
        serializeCommandLong,
      } = await import('@ardudeck/mavlink-ts');
      const { getBoardInfoFromVersion } = await import('../shared/board-ids.js');

      const transport = new SerialTransport(port, { baudRate: 115200 });
      await transport.open();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parser: any = new MAVLinkParser();
      parser.registerMessages(getAllMessageInfos());
      let gotHeartbeat = false;

      // Quick heartbeat check (1.5s timeout)
      const heartbeatResult = await Promise.race([
        new Promise<{ systemId: number; componentId: number; mavVersion: 1 | 2; vehicleType: number } | null>((resolve) => {
          const handler = (data: Uint8Array) => {
            parser.feed(data);
            let pkt;
            while ((pkt = parser.parseNext()) !== null) {
              if (pkt.msgid === 0) { // HEARTBEAT
                const vType = pkt.payload.length > 4 ? pkt.payload[4]! : 0;
                const vAutopilot = pkt.payload.length > 5 ? pkt.payload[5]! : 0;
                // Skip non-vehicle heartbeats (companion computers, cameras, radios, etc.)
                if (!isFromVehicle(vType, vAutopilot, pkt)) continue;
                gotHeartbeat = true;
                transport.off('data', handler);
                resolve({
                  systemId: pkt.sysid,
                  componentId: pkt.compid,
                  mavVersion: pkt.header === 0xFD ? 2 : 1,
                  vehicleType: vType,
                });
              }
            }
          };
          transport.on('data', handler);
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);

      if (heartbeatResult) {
        sendLog(mainWindow, 'info', `MAVLink heartbeat received (${VEHICLE_NAMES[heartbeatResult.vehicleType] || 'Unknown'})`);

        // Request AUTOPILOT_VERSION
        const cmdPayload = serializeCommandLong({
          targetSystem: heartbeatResult.systemId,
          targetComponent: heartbeatResult.componentId,
          command: 512, // MAV_CMD_REQUEST_MESSAGE
          confirmation: 0,
          param1: AUTOPILOT_VERSION_ID,
          param2: 0, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0,
        });

        const packet = heartbeatResult.mavVersion === 2
          ? serializeV2(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { sysid: gcsSysid, compid: 190, sequence: 0 })
          : serializeV1(COMMAND_LONG_ID, cmdPayload, COMMAND_LONG_CRC_EXTRA, { sysid: gcsSysid, compid: 190, sequence: 0 });

        await transport.write(packet);

        // Wait for AUTOPILOT_VERSION (2.5s timeout — H7 boards can be slow to respond)
        const versionResult = await Promise.race([
          new Promise<{ boardName?: string; firmwareVersion?: string } | null>((resolve) => {
            const handler = (data: Uint8Array) => {
              parser.feed(data);
              let pkt;
              while ((pkt = parser.parseNext()) !== null) {
                if (pkt.msgid === AUTOPILOT_VERSION_ID) {
                  const version = deserializeAutopilotVersion(pkt.payload);
                  const boardInfo = getBoardInfoFromVersion(version.boardVersion);
                  const fwMajor = (version.flightSwVersion >> 24) & 0xFF;
                  const fwMinor = (version.flightSwVersion >> 16) & 0xFF;
                  const fwPatch = (version.flightSwVersion >> 8) & 0xFF;

                  transport.off('data', handler);
                  resolve({
                    boardName: boardInfo?.name,
                    firmwareVersion: `${fwMajor}.${fwMinor}.${fwPatch}`,
                  });
                }
              }
            };
            transport.on('data', handler);
          }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);

        await transport.close();

        if (versionResult?.boardName) {
          sendLog(mainWindow, 'info', `Detected: ${versionResult.boardName} (ArduPilot v${versionResult.firmwareVersion})`);
          return {
            success: true,
            protocol: 'mavlink',
            boardName: versionResult.boardName,
            boardId: versionResult.boardName.toLowerCase(),
            firmware: 'ArduPilot',
            firmwareVersion: versionResult.firmwareVersion,
          };
        }

        // Got heartbeat but no board info - still ArduPilot
        return {
          success: true,
          protocol: 'mavlink',
          firmware: 'ArduPilot',
          boardName: VEHICLE_NAMES[heartbeatResult.vehicleType] || 'Unknown ArduPilot',
        };
      }

      await transport.close();
    } catch (e) {
      // MAVLink failed, continue to MSP
      sendLog(mainWindow, 'debug', 'MAVLink detection failed, trying MSP...');
    }

    // Try MSP (Betaflight/iNav)
    try {
      const { queryMSPBoard, getFirmwareTypeName, mapMspBoardToArduPilot } = await import('./firmware/msp-detector.js');
      const mspResult = await queryMSPBoard(port, 115200);

      if (mspResult && (mspResult.fcVariant || mspResult.boardId)) {
        const firmwareName = getFirmwareTypeName(mspResult.fcVariant);
        // Use targetName (full build target like "JHEF405PRO") when available
        const target = mspResult.targetName || mspResult.boardId;

        sendLog(mainWindow, 'info', `Detected: ${firmwareName} v${mspResult.fcVersion} on ${target} (short: ${mspResult.boardId})`);

        return {
          success: true,
          protocol: 'msp',
          boardName: target,
          boardId: target,
          targetName: mspResult.targetName,
          fcVariant: mspResult.fcVariant,
          firmware: firmwareName,
          firmwareVersion: mspResult.fcVersion,
        };
      }
    } catch (e) {
      sendLog(mainWindow, 'debug', 'MSP detection failed, trying STM32 bootloader...');
    }

    // Try STM32 bootloader
    try {
      const { detectSTM32Chip } = await import('./firmware/stm32-bootloader.js');
      const stm32Result = await detectSTM32Chip(port);

      if (stm32Result) {
        const mcuType = stm32Result.chipInfo?.mcu || 'Unknown MCU';
        sendLog(mainWindow, 'info', `STM32 bootloader detected: ${mcuType}`);
        return {
          success: true,
          protocol: 'bootloader',  // Use 'bootloader' so UI shows suggested boards
          mcuType,
          boardName: `${mcuType} (in bootloader)`,
          inBootloader: true,
        };
      }
    } catch (e) {
      sendLog(mainWindow, 'debug', 'STM32 bootloader detection failed');
    }

    sendLog(mainWindow, 'warn', `Could not identify board on ${port}`);
    return { success: false, error: t('main:ipc.noCompatibleFirmware') };
  });

  // ESP32 flashing via esptool
  ipcMain.handle(IPC_CHANNELS.ESP32_CHECK_ESPTOOL, async () => {
    const { isEsptoolAvailable } = await import('./firmware/esp32-flasher.js');
    return isEsptoolAvailable();
  });

  ipcMain.handle(IPC_CHANNELS.ESP32_DOWNLOAD_ESPTOOL, async () => {
    const { downloadEsptool } = await import('./firmware/esp32-flasher.js');
    await downloadEsptool();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.ESP32_DETECT, async (_event, port: string, pauseFeed?: boolean) => {
    const { hasUsbFeed, isUsbFeedPaused, withFeedPaused } = await import('./instrument-display/display-link.js');
    const { detectEsp32Chip } = await import('./firmware/esp32-flasher.js');
    if (isUsbFeedPaused(port) || (!pauseFeed && hasUsbFeed(port))) return null;
    // Also without a feed: one that starts while esptool is loading would take the port from it.
    return (await withFeedPaused(port, () => detectEsp32Chip(port))).result;
  });

  ipcMain.handle(IPC_CHANNELS.ESP32_FLASH, async (
    _event,
    options: { port: string; chip: string; firmwarePath: string; flashOffset?: string; baudRate?: number; eraseAll?: boolean; displaySettings?: 'keep' | 'restore'; mac?: string },
  ) => {
    const { flashEsp32 } = await import('./firmware/esp32-flasher.js');
    const { withFeedPaused } = await import('./instrument-display/display-link.js');
    const abort = new AbortController();
    firmwareAbortController = abort;
    return trackFlash(async () => (await withFeedPaused(options.port, () => flashEsp32(options, mainWindow, abort))).result);
  });

  ipcMain.handle(IPC_CHANNELS.ESP32_FLASH_TEMPLATE, async (
    _event,
    options: { templateId: string; port: string; detectedChip?: string; eraseAll?: boolean; saveDisplay?: boolean },
  ) => {
    const { flashTemplate } = await import('./firmware/esp32-flasher.js');
    const { setUsbFeed, withFeedPaused } = await import('./instrument-display/display-link.js');
    const abort = new AbortController();
    firmwareAbortController = abort;
    return trackFlash(async () => {
      const { result } = await withFeedPaused(options.port, async () => {
        const flashed = await flashTemplate(options, mainWindow, abort);
        // The board no longer is an instrument display, so it gets no telemetry on USB.
        if (flashed.success) await setUsbFeed(options.port, false);
        return flashed;
      });
      return result;
    });
  });

  ipcMain.handle(IPC_CHANNELS.FLASH_QUIT_ANYWAY, () => {
    allowQuitDuringFlash();
    app.quit();
  });

  void import('./instrument-display/display-link.js').then(({ setPageListener }) =>
    setPageListener((port, page) => safeSend(mainWindow, IPC_CHANNELS.INSTRUMENT_DISPLAY_PAGE, { port, page })));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_FIRMWARE, async (_event, firmware?: string) => {
    const { displayFirmwarePath } = await import('./instrument-display/display-link.js');
    return displayFirmwarePath(firmware);
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_HOUSINGS, async () => {
    const { readHousingCatalog } = await import('./instrument-display/housings.js');
    return readHousingCatalog();
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_HOUSING_FILE, async (_event, rel: string) => {
    const { readHousingFile } = await import('./instrument-display/housings.js');
    return readHousingFile(rel);
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_HOUSING_SAVE, async (event, id: string, what: 'stl' | 'cutout') => {
    const { saveHousingFiles } = await import('./instrument-display/housings.js');
    return saveHousingFiles(BrowserWindow.fromWebContents(event.sender), id, what);
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_HELLO, async (_event, target: DisplayTarget) => {
    const { displayHello, NO_OPEN_FEED } = await import('./instrument-display/display-link.js');
    // Not a fault: the caller only wanted an answer over a port that is open already.
    return displayHello(target).catch((e: unknown) => { if (e instanceof Error && e.message === NO_OPEN_FEED) return undefined; throw e; });
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_SET, async (_event, target: DisplayTarget, config: DisplayConfig) => {
    const { displaySet } = await import('./instrument-display/display-link.js');
    return displaySet(target, config);
  });
  ipcMain.handle(IPC_CHANNELS.USB_WATCH_START, async () => {
    const { onUsbDevicesChanged, usbEventsAvailable } = await import('./usb-events.js');
    if (!usbEventsAvailable()) return false;
    if (!usbForwarding) {
      usbForwarding = true;
      onUsbDevicesChanged(() => safeSend(mainWindow, IPC_CHANNELS.USB_DEVICE_CHANGED, 'changed'));
    }
    return true;
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_SCAN_WIFI, async (_event, target: DisplayTarget) =>
    (await import('./instrument-display/display-link.js')).displayScanWifi(target));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_WIFI_TEST, async (_event, target: DisplayTarget, ssid: string, pass: string) =>
    (await import('./instrument-display/display-link.js')).displayWifiTest(target, ssid, pass));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_SHOW, async (_event, target: DisplayTarget, page: string) =>
    (await import('./instrument-display/display-link.js')).displayShow(target, page));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_TEST, async (_event, target: DisplayTarget) =>
    (await import('./instrument-display/display-link.js')).displayColourTest(target));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_IDENTIFY, async (_event, target: DisplayTarget) => {
    const { displayIdentify } = await import('./instrument-display/display-link.js');
    return displayIdentify(target);
  });
  ipcMain.handle(IPC_CHANNELS.COCKPIT_HELLO, async (_event, port: string, how?: CockpitAsk) =>
    (await import('./instrument-display/cockpit-link.js')).cockpitHello(port, how));
  ipcMain.handle(IPC_CHANNELS.COCKPIT_SET, async (_event, port: string, config: Partial<CockpitConfig>) =>
    (await import('./instrument-display/cockpit-link.js')).cockpitSet(port, config));
  ipcMain.handle(IPC_CHANNELS.BOARD_FIRMWARE, async (_event, port: string) =>
    (await import('./instrument-display/display-link.js')).otherAnswers.get(port) ?? null);
  ipcMain.handle(IPC_CHANNELS.COCKPIT_PAIR, async (_event, port: string) =>
    (await import('./instrument-display/cockpit-link.js')).cockpitPair(port));
  ipcMain.handle(IPC_CHANNELS.COCKPIT_IDENTIFY, async (_event, port: string) =>
    (await import('./instrument-display/cockpit-link.js')).cockpitIdentify(port));
  ipcMain.handle(IPC_CHANNELS.DOOM_FIRMWARE, async () => (await import('./doom/doom.js')).doomFirmwarePath() !== null);
  ipcMain.handle(IPC_CHANNELS.DOOM_GAME_DATA, async () => (await import('./doom/doom.js')).doomGameData());
  ipcMain.handle(IPC_CHANNELS.DOOM_PREPARE, async (event, source: 'file' | 'shareware') =>
    (await import('./doom/doom.js')).doomPrepare(BrowserWindow.fromWebContents(event.sender), source));
  ipcMain.handle(IPC_CHANNELS.DOOM_FLASH, async (event, port: string, part: 'firmware' | 'data', chip?: string) => {
    const { doomFlash } = await import('./doom/doom.js');
    firmwareAbortController = new AbortController();
    const abort = firmwareAbortController;
    return trackFlash(() => doomFlash(BrowserWindow.fromWebContents(event.sender), port, part, abort, chip));
  });
  ipcMain.handle(IPC_CHANNELS.DOOM_WAD, async () => (await import('./doom/doom.js')).doomWadBytes());
  ipcMain.handle(IPC_CHANNELS.DOOM_OPEN, async (event, port: string) =>
    (await import('./doom/doom.js')).doomOpen(BrowserWindow.fromWebContents(event.sender), port));
  ipcMain.handle(IPC_CHANNELS.DOOM_SEND, async (_event, body: string) => (await import('./doom/doom.js')).doomSend(body));
  ipcMain.handle(IPC_CHANNELS.DOOM_CLOSE, async () => { await (await import('./doom/doom.js')).doomClose(); });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_USB_FEED, async (_event, port: string, on: boolean) => {
    const { setUsbFeed } = await import('./instrument-display/display-link.js');
    return setUsbFeed(port, on);
  });
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_ROI, (_event, target: { lat: number; lon: number } | null) => setFeedRoi(target));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_MISSION, (_event, points: CockpitWaypoint[]) => setFeedMission(points));
  ipcMain.handle(IPC_CHANNELS.INSTRUMENT_DISPLAY_ALERT, async (_event, target: DisplayTarget, word: string, detail: string) => {
    const { displayAlert } = await import('./instrument-display/display-link.js');
    return displayAlert(target, word, detail);
  });

  // Register MSP handlers for Betaflight/iNav/Cleanflight support
  registerMspHandlers(mainWindow);

  // Register Calibration handlers with MAVLink deps for ArduPilot calibration support
  const mavlinkCalibrationDeps: MavlinkCalibrationDeps = {
    sendCommandLong: async (command, params) => {
      const focus = focusedVehicle();
      if (!focus) return false;
      try {
        const payload = serializeCommandLong({
          targetSystem: focus.sysid,
          targetComponent: 1,
          command,
          confirmation: 0,
          ...params,
        });
        await sendToFocusedVehicle(focus, COMMAND_LONG_ID, payload, COMMAND_LONG_CRC_EXTRA);
        return true;
      } catch {
        return false;
      }
    },
    sendCommandAck: async (command, result) => {
      const focus = focusedVehicle();
      if (!focus) return false;
      try {
        const payload = serializeCommandAck({
          command,
          result,
          progress: 0,
          resultParam2: 0,
          targetSystem: focus.sysid,
          targetComponent: 1,
        });
        await sendToFocusedVehicle(focus, COMMAND_ACK_ID, payload, COMMAND_ACK_CRC_EXTRA);
        return true;
      } catch {
        return false;
      }
    },
    sendLog: (level, message, details) => sendLog(mainWindow, level, `[Calibration] ${message}`, details),
    sendProgress: (event) => safeSend(mainWindow, IPC_CHANNELS.CALIBRATION_PROGRESS, event),
    sendComplete: (event) => safeSend(mainWindow, IPC_CHANNELS.CALIBRATION_COMPLETE, event),
  };
  initCalibrationHandlers(mainWindow, mavlinkCalibrationDeps);

  // Register Mission Library handlers
  initMissionLibraryHandlers();
  initUserModelsHandlers();

  // ============================================================================
  // Driver utilities
  // ============================================================================

  ipcMain.handle(IPC_CHANNELS.DRIVER_OPEN_BUNDLED, async (_event, driverName: string): Promise<{ success: boolean; error?: string }> => {
    try {
      // Get the resources path (works in both dev and production)
      const resourcesPath = app.isPackaged
        ? join(app.getAppPath() + '.unpacked', 'resources', 'drivers')
        : join(app.getAppPath(), 'resources', 'drivers');

      const driverPath = join(resourcesPath, driverName);

      // Check if file exists
      if (!existsSync(driverPath)) {
        console.error('Driver file not found:', driverPath);
        return { success: false, error: `Driver file not found: ${driverName}` };
      }

      // Open the file with default system application
      const result = await shell.openPath(driverPath);
      if (result) {
        // shell.openPath returns empty string on success, error message on failure
        return { success: false, error: result };
      }
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  // ============================================================================
  // SITL (Software-In-The-Loop Simulation)
  // ============================================================================

  // Set main window for SITL process to forward output
  sitlProcess.setMainWindow(mainWindow);

  // Start SITL process
  ipcMain.handle(IPC_CHANNELS.SITL_START, async (_event, config: SitlConfig): Promise<{ success: boolean; command?: string; error?: string }> => {
    try {
      // Reset auto-config flag for new SITL session
      resetSitlAutoConfig();
      const command = await sitlProcess.start(config);
      return { success: true, command };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[SITL] Failed to start:', message);
      return { success: false, error: message };
    }
  });

  // Stop SITL process
  ipcMain.handle(IPC_CHANNELS.SITL_STOP, async (): Promise<{ success: boolean }> => {
    try {
      sitlProcess.stop();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[SITL] Failed to stop:', message);
      return { success: false };
    }
  });

  // Get SITL status
  ipcMain.handle(IPC_CHANNELS.SITL_STATUS, async (): Promise<SitlStatus> => {
    return {
      isRunning: sitlProcess.isRunning,
    };
  });

  // Delete SITL EEPROM file
  ipcMain.handle(IPC_CHANNELS.SITL_DELETE_EEPROM, async (_event, filename: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await sitlProcess.deleteEeprom(filename);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  // =============================================================================
  // ArduPilot SITL Handlers
  // =============================================================================

  // Set main window for ArduPilot SITL process
  ardupilotSitlProcess.setMainWindow(mainWindow);
  swarmSitlProcess.setMainWindow(mainWindow);
  orchestratorProcess.setMainWindow(mainWindow);
  ardupilotSitlDownloader.setMainWindow(mainWindow);
  px4SitlProcess.setMainWindow(mainWindow);
  px4SitlDownloader.setMainWindow(mainWindow);

  // Sweep stale macOS SITL caches: legacy per-track layout (pre tag-keyed
  // paths) + old tag-keyed dirs that aren't the current SITL_RELEASE_TAG.
  // Best-effort; doesn't block IPC handler registration.
  void ardupilotSitlDownloader.cleanupLegacyMacBinaries().catch(err => {
    console.warn('[SITL] legacy mac cache cleanup failed:', err);
  });

  // Start ArduPilot SITL process
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_START, async (_event, config: ArduPilotSitlConfig): Promise<{ success: boolean; command?: string; error?: string }> => {
    const result = await ardupilotSitlProcess.start(config);
    // Do NOT auto-start the RC sender here.
    //
    // It streams roll/pitch/yaw = 1500 and throttle = 1000 at 50 Hz to 127.0.0.1:5501, which is
    // the SAME port a real RC source uses. Starting SITL therefore silently HIJACKED any external
    // transmitter: measured in a dataflash log, roll/pitch/yaw sat at exactly 1500 for ~93% of a
    // flight and throttle snapped by >300 PWM between consecutive samples 46% of the time, because
    // two senders were alternating. Rudder arming became impossible (yaw never held full deflection
    // long enough) and the aircraft was barely controllable.
    //
    // Arming without a transmitter still works: the arm handler starts the sender on demand, and
    // the Start RC button starts it explicitly.
    return result;
  });

  // Stop ArduPilot SITL process
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_STOP, async (): Promise<{ success: boolean }> => {
    try {
      ardupilotSitlProcess.stop();
      ardupilotRcSender.stop();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[ArduPilot SITL] Failed to stop:', message);
      return { success: false };
    }
  });

  // Get ArduPilot SITL status
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_STATUS, async (): Promise<ArduPilotSitlStatus> => {
    return ardupilotSitlProcess.getStatus();
  });

  // ---- Swarm SITL (multiple instances → fleet) ----------------------------
  // A swarm and the single SITL both want base port 5760, so they are mutually
  // exclusive: starting a swarm tears down any single instance + its RC sender.
  ipcMain.handle(IPC_CHANNELS.SWARM_SITL_START, async (_event, config: SwarmSitlConfig): Promise<{ success: boolean; error?: string; instances?: SwarmSitlStatus['instances'] }> => {
    if (isOsManaged()) {
      const result = await startOsSimSwarm(config);
      if (result.status) safeSend(mainWindow, IPC_CHANNELS.SWARM_SITL_STATE, result.status);
      return { success: result.success, error: result.error, instances: result.status?.instances };
    }
    if (ardupilotSitlProcess.isRunning) {
      ardupilotRcSender.stop();
      await ardupilotSitlProcess.stopAndWait(5000);
      // Let the OS fully release port 5760 before the swarm rebinds it.
      await new Promise<void>((r) => setTimeout(r, 1000));
    }
    return swarmSitlProcess.start(config);
  });

  ipcMain.handle(IPC_CHANNELS.SWARM_SITL_STOP, async (): Promise<{ success: boolean; error?: string }> => {
    if (isOsManaged()) {
      const result = await stopOsSimSwarm();
      safeSend(mainWindow, IPC_CHANNELS.SWARM_SITL_STATE, await getOsSimStatus());
      return result;
    }
    try {
      swarmSitlProcess.stop();
      return { success: true };
    } catch (error) {
      console.error('[Swarm SITL] Failed to stop:', error instanceof Error ? error.message : error);
      return { success: false };
    }
  });

  ipcMain.handle(IPC_CHANNELS.SWARM_SITL_STATUS, async (): Promise<SwarmSitlStatus> => {
    if (isOsManaged()) return getOsSimStatus();
    return swarmSitlProcess.getStatus();
  });

  // Download ArduPilot SITL binary
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_DOWNLOAD, async (
    _event,
    vehicleType: ArduPilotSitlBuild,
    releaseTrack: ArduPilotReleaseTrack
  ): Promise<{ success: boolean; path?: string; error?: string }> => {
    // Download Cygwin DLLs first on Windows
    if (process.platform === 'win32') {
      const cygwinResult = await ardupilotSitlDownloader.downloadCygwin();
      if (!cygwinResult.success) {
        return { success: false, error: `Failed to download Cygwin DLLs: ${cygwinResult.error}` };
      }
    }

    return ardupilotSitlDownloader.download(vehicleType, releaseTrack);
  });

  // Check if ArduPilot SITL binary exists
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CHECK_BINARY, async (
    _event,
    vehicleType: ArduPilotSitlBuild,
    releaseTrack: ArduPilotReleaseTrack
  ): Promise<ArduPilotSitlBinaryInfo> => {
    return ardupilotSitlDownloader.checkBinary(vehicleType, releaseTrack);
  });

  // Check if platform supports ArduPilot SITL
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CHECK_PLATFORM, async (): Promise<{ supported: boolean; useDocker: boolean; error?: string }> => {
    return ardupilotSitlProcess.isPlatformSupported();
  });

  // ---- PX4 SITL (mirror of ArduPilot SITL: download a bundle, spawn, connect UDP 14550) ----
  ipcMain.handle(IPC_CHANNELS.PX4_SITL_START, async (_event, config: Px4SitlConfig): Promise<{ success: boolean; command?: string; error?: string }> => {
    return px4SitlProcess.start(config);
  });

  ipcMain.handle(IPC_CHANNELS.PX4_SITL_STOP, async (): Promise<{ success: boolean }> => {
    try {
      px4SitlProcess.stop();
      return { success: true };
    } catch (error) {
      console.error('[PX4 SITL] Failed to stop:', error instanceof Error ? error.message : error);
      return { success: false };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PX4_SITL_STATUS, async (): Promise<Px4SitlStatus> => {
    return px4SitlProcess.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.PX4_SITL_DOWNLOAD, async (
    _event,
    releaseTrack: Px4ReleaseTrack
  ): Promise<{ success: boolean; path?: string; error?: string }> => {
    return px4SitlDownloader.download(releaseTrack);
  });

  ipcMain.handle(IPC_CHANNELS.PX4_SITL_CHECK_BINARY, async (
    _event,
    releaseTrack: Px4ReleaseTrack
  ): Promise<Px4SitlBinaryInfo> => {
    return px4SitlDownloader.checkBinary(releaseTrack);
  });

  ipcMain.handle(IPC_CHANNELS.PX4_SITL_CHECK_PLATFORM, async (): Promise<{ supported: boolean; needsJava: boolean; error?: string }> => {
    return px4SitlDownloader.checkPlatform();
  });

  // ArduPilot SITL RC control - send RC values
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_RC_SEND, async (_event, state: Partial<VirtualRCState>): Promise<void> => {
    // The Trainer reads the gamepad itself; ArduDeck frames would fight it.
    if (isTrainerSessionActive()) return;
    ardupilotRcSender.setState(state);
    // Flag a live external source so arming does not clobber it with an override.
    ardupilotRcSender.noteExternalSource();
    ardupilotRcSender.sendOnce();
  });

  // Start ArduPilot RC sender (continuous 50Hz)
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_RC_START, async (): Promise<{ success: boolean }> => {
    ardupilotRcSender.start();
    return { success: true };
  });

  // Stop ArduPilot RC sender
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_RC_STOP, async (): Promise<{ success: boolean }> => {
    ardupilotRcSender.stop();
    // A later arm auto-start must not replay the last stick frame, which may be full throttle.
    ardupilotRcSender.reset();
    return { success: true };
  });

  // List frame catalog (cached upstream vehicleinfo.py)
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_LIST_FRAMES, async () => {
    const { listFrames } = await import('./sitl/frame-config.js');
    return listFrames();
  });

  // Force-refresh the frame catalog from upstream
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_REFRESH_FRAMES, async () => {
    const { listFrames } = await import('./sitl/frame-config.js');
    return listFrames({ force: true });
  });

  // SITL custom frames (user-authored JSON physics models) ----------------
  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_LIST, async () => {
    const { listCustomFrames } = await import('./sitl/custom-frame-storage.js');
    return listCustomFrames();
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_LOAD, async (_e, id: string) => {
    const { loadCustomFrame } = await import('./sitl/custom-frame-storage.js');
    return loadCustomFrame(id);
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_SAVE, async (_e, payload: { name: string; frame: import('../shared/sitl-custom-frame.js').SitlCustomFrame; existingId?: string }) => {
    const { saveCustomFrame } = await import('./sitl/custom-frame-storage.js');
    return saveCustomFrame(payload.name, payload.frame, payload.existingId);
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_DELETE, async (_e, id: string) => {
    const { deleteCustomFrame } = await import('./sitl/custom-frame-storage.js');
    return deleteCustomFrame(id);
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_IMPORT, async () => {
    const { importCustomFrame } = await import('./sitl/custom-frame-storage.js');
    return importCustomFrame();
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_SITL_CUSTOM_FRAME_EXPORT, async (_e, id: string) => {
    const { exportCustomFrame } = await import('./sitl/custom-frame-storage.js');
    return exportCustomFrame(id);
  });

  // =============================================================================
  // Simulator Handlers (FlightGear, X-Plane integration)
  // =============================================================================

  // Detect installed simulators
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_DETECT, async (_event, customFlightGearPath?: string, customXPlanePath?: string): Promise<SimulatorInfo[]> => {
    return detectSimulators(customFlightGearPath, customXPlanePath);
  });

  // Browse for FlightGear executable
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_BROWSE_FG, async (): Promise<{ success: boolean; path?: string; error?: string }> => {
    try {
      const platform = process.platform;
      let filters: { name: string; extensions: string[] }[];
      let title: string;

      if (platform === 'win32') {
        filters = [
          { name: t('main:fileFilters.flightgearExecutable'), extensions: ['exe'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectFgExe');
      } else if (platform === 'darwin') {
        filters = [
          { name: t('main:fileFilters.applications'), extensions: ['app'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectFgApp');
      } else {
        filters = [
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectFgBin');
      }

      const result = await dialog.showOpenDialog(mainWindow, {
        title,
        filters,
        properties: platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false };
      }

      const selectedPath = result.filePaths[0];
      return { success: true, path: selectedPath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[Simulator] Browse for FlightGear failed:', message);
      return { success: false, error: message };
    }
  });

  // Launch FlightGear
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_LAUNCH_FG, async (_event, config: FlightGearConfig, customPath?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const result = await flightGearLauncher.launch(config, customPath);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[Simulator] Failed to launch FlightGear:', message);
      return { success: false, error: message };
    }
  });

  // Stop FlightGear
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_STOP_FG, async (): Promise<{ success: boolean }> => {
    try {
      await flightGearLauncher.stop();
      return { success: true };
    } catch (error) {
      console.error('[Simulator] Failed to stop FlightGear:', error);
      return { success: false };
    }
  });

  // Get FlightGear status
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_FG_STATUS, async (): Promise<{ running: boolean; pid?: number }> => {
    const status = flightGearLauncher.getStatus();
    return { running: status.running, pid: status.pid ?? undefined };
  });

  // -------------------------------------------------------------------------
  // ArduPilot SITL -> FlightGear viewer (external-FDM, no bridge)
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_FG_DETECT, async (_event, customPath?: string): Promise<{ installed: boolean; path: string | null; version: string | null }> => {
    const info = await detectFlightGear(customPath);
    return { installed: info.installed, path: info.path, version: info.version };
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_FG_BROWSE, async (): Promise<{ success: boolean; path?: string; error?: string }> => {
    try {
      const platform = process.platform;
      let filters: { name: string; extensions: string[] }[];
      let title: string;

      if (platform === 'win32') {
        filters = [
          { name: t('main:fileFilters.flightgearExecutable'), extensions: ['exe'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectFgExe');
      } else if (platform === 'darwin') {
        filters = [
          { name: t('main:fileFilters.applications'), extensions: ['app'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectFgApp');
      } else {
        filters = [{ name: t('main:fileFilters.allFiles'), extensions: ['*'] }];
        title = t('main:ipc.selectFgBin');
      }

      const result = await dialog.showOpenDialog(mainWindow, {
        title,
        filters,
        properties: platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false };
      }
      return { success: true, path: result.filePaths[0] };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[ArduPilot FlightGear] Browse failed:', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_FG_LAUNCH, async (_event, config: ArduPilotFlightGearConfig, customPath?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      return await ardupilotFlightGear.launch(config, customPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[ArduPilot FlightGear] Failed to launch:', message);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_FG_STOP, async (): Promise<{ success: boolean }> => {
    try {
      await ardupilotFlightGear.stop();
      return { success: true };
    } catch (error) {
      console.error('[ArduPilot FlightGear] Failed to stop:', error);
      return { success: false };
    }
  });

  ipcMain.handle(IPC_CHANNELS.ARDUPILOT_FG_STATUS, async (): Promise<{ running: boolean; pid: number | null; aircraft: string | null }> => {
    return ardupilotFlightGear.getStatus();
  });

  // Browse for X-Plane executable
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_BROWSE_XP, async (): Promise<{ success: boolean; path?: string; error?: string }> => {
    try {
      const platform = process.platform;
      let filters: { name: string; extensions: string[] }[];
      let title: string;

      if (platform === 'win32') {
        filters = [
          { name: t('main:fileFilters.xplaneExecutable'), extensions: ['exe'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectXplaneExe');
      } else if (platform === 'darwin') {
        filters = [
          { name: t('main:fileFilters.applications'), extensions: ['app'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectXplaneApp');
      } else {
        filters = [
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ];
        title = t('main:ipc.selectXplaneBin');
      }

      const result = await dialog.showOpenDialog(mainWindow, {
        title,
        filters,
        properties: platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false };
      }

      const selectedPath = result.filePaths[0];

      return { success: true, path: selectedPath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[Simulator] Browse for X-Plane failed:', message);
      return { success: false, error: message };
    }
  });

  // Launch X-Plane
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_LAUNCH_XP, async (_event, config: XPlaneConfig, customPath?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const result = await xplaneLauncher.launch(config, customPath);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[Simulator] Failed to launch X-Plane:', message);
      return { success: false, error: message };
    }
  });

  // Stop X-Plane
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_STOP_XP, async (): Promise<{ success: boolean }> => {
    try {
      await xplaneLauncher.stop();
      return { success: true };
    } catch (error) {
      console.error('[Simulator] Failed to stop X-Plane:', error);
      return { success: false };
    }
  });

  // Get X-Plane status
  ipcMain.handle(IPC_CHANNELS.SIMULATOR_XP_STATUS, async (): Promise<{ running: boolean; pid?: number }> => {
    const status = xplaneLauncher.getStatus();
    return { running: status.running, pid: status.pid ?? undefined };
  });

  // Start protocol bridge (FlightGear <-> X-Plane format for iNav SITL)
  ipcMain.handle(IPC_CHANNELS.BRIDGE_START, async (_event, config?: BridgeConfig): Promise<{ success: boolean; error?: string }> => {
    try {
      const result = await protocolBridge.start(config);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[Simulator] Failed to start bridge:', message);
      return { success: false, error: message };
    }
  });

  // Stop protocol bridge
  ipcMain.handle(IPC_CHANNELS.BRIDGE_STOP, async (): Promise<{ success: boolean }> => {
    try {
      await protocolBridge.stop();
      return { success: true };
    } catch (error) {
      console.error('[Simulator] Failed to stop bridge:', error);
      return { success: false };
    }
  });

  // Get bridge status
  ipcMain.handle(IPC_CHANNELS.BRIDGE_STATUS, async (): Promise<{ running: boolean }> => {
    return { running: protocolBridge.isRunning() };
  });

  // =============================================================================
  // Virtual RC Control (for SITL testing)
  // =============================================================================

  // Set virtual RC values
  ipcMain.handle(IPC_CHANNELS.VIRTUAL_RC_SET, async (_, state: Partial<VirtualRCState>): Promise<void> => {
    setVirtualRC(state);
  });

  // Get virtual RC values
  ipcMain.handle(IPC_CHANNELS.VIRTUAL_RC_GET, async (): Promise<VirtualRCState> => {
    return getVirtualRC();
  });

  // Reset virtual RC to defaults
  ipcMain.handle(IPC_CHANNELS.VIRTUAL_RC_RESET, async (): Promise<void> => {
    resetVirtualRC();
  });

  initUnifiedLogger(mainWindow);

  // ============================================================================
  // App Version & Updates
  // ============================================================================

  ipcMain.handle(IPC_CHANNELS.OS_GET_INTEGRATION, () => probeArduDeckOs());
  ipcMain.handle(IPC_CHANNELS.OS_GET_LINKS, () => getOsLinks());
  ipcMain.handle(IPC_CHANNELS.OS_SET_ACTIVE_LINK, (_e, id: string) => setOsActiveLink(String(id)));
  ipcMain.handle(IPC_CHANNELS.OS_CONNECT_DISCOVERED, (_e, connection: OsDiscoveredVehicle['connection'], join?: boolean) =>
    connectOsDiscovered(connection, join === true));
  ipcMain.handle(IPC_CHANNELS.OS_OPEN_LINK_SETTINGS, () => openOsLinkSettings());

  ipcMain.handle(IPC_CHANNELS.LOGS_EXPORT_JSON, async (_event, req: LogExportRequest, fileName: string): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: t('main:ipc.exportLogTitle'),
      defaultPath: typeof fileName === 'string' && /^[\w.-]+\.json$/.test(fileName) ? fileName : 'ardudeck-log.json',
      filters: [{ name: t('main:fileFilters.json'), extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePath) return { success: false, error: t('main:ipc.saveCanceled') };
    try {
      const file = {
        format: LOG_EXPORT_FORMAT,
        version: LOG_EXPORT_VERSION,
        exportedAt: new Date().toISOString(),
        app: { name: 'ArduDeck', version: app.getVersion(), platform: process.platform },
        vehicle: req.vehicle ?? null,
        source: req.source,
        entries: Array.isArray(req.entries) ? req.entries : [],
      };
      await writeFile(picked.filePath, JSON.stringify(file, null, 2), 'utf-8');
      return { success: true, filePath: picked.filePath };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : t('common:unknownError') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.APP_GET_VERSION, (): string => {
    return app.getVersion();
  });

  ipcMain.handle(IPC_CHANNELS.APP_CHECK_UPDATE, (): void => {
    checkForUpdates();
  });

  ipcMain.handle(IPC_CHANNELS.APP_DOWNLOAD_UPDATE, (): void => {
    downloadUpdate();
  });

  ipcMain.handle(IPC_CHANNELS.APP_INSTALL_UPDATE, (): void => {
    installUpdate();
  });

  ipcMain.handle(IPC_CHANNELS.APP_RELAUNCH, (): void => {
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle(IPC_CHANNELS.APP_OPEN_EXTERNAL, (_event, url: string): void => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      shell.openExternal(url);
    }
  });

  // ==================== LUA GRAPH EDITOR ====================

  ipcMain.handle(IPC_CHANNELS.LUA_GRAPH_SAVE, async (_event, graph: unknown): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.saveLuaGraphTitle'),
        defaultPath: `${(graph as any)?.name || 'untitled'}.adgraph`,
        filters: [
          { name: t('main:fileFilters.ardudeckGraph'), extensions: ['adgraph'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) return { success: false };
      const fs = await import('fs/promises');
      await fs.writeFile(result.filePath, JSON.stringify(graph, null, 2), 'utf-8');
      return { success: true, filePath: result.filePath };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.saveFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.LUA_GRAPH_OPEN, async (): Promise<{ success: boolean; data?: unknown; filePath?: string; error?: string }> => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t('main:ipc.openLuaGraphTitle'),
        filters: [
          { name: t('main:fileFilters.ardudeckGraph'), extensions: ['adgraph'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) return { success: false };
      const filePath = result.filePaths[0]!;
      const fs = await import('fs/promises');
      const content = await fs.readFile(filePath, 'utf-8');
      const data = JSON.parse(content);
      return { success: true, data, filePath };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.openFailed') };
    }
  });

  ipcMain.handle(IPC_CHANNELS.LUA_GRAPH_EXPORT_LUA, async (_event, code: string, name: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const safeName = (name || 'script').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.exportLuaScriptTitle'),
        defaultPath: `${safeName}.lua`,
        filters: [
          { name: t('main:fileFilters.luaScript'), extensions: ['lua'] },
          { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) return { success: false };
      const fs = await import('fs/promises');
      await fs.writeFile(result.filePath, code, 'utf-8');
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t('main:ipc.exportFailed') };
    }
  });

  // Initialize auto-updater (handles auto-check on its own schedule)
  // The desktop surface is a second instance of the same build; only the app updates.
  if (process.env['ARDUDECK_DESKTOP_SURFACE'] !== '1') initAutoUpdater(mainWindow);

  // Companion computer (agent WebSocket)
  registerCompanionIpcHandlers(mainWindow);

  // DroneBridge ESP32 (REST API)
  registerDroneBridgeIpcHandlers(mainWindow);
  registerElrsIpcHandlers(mainWindow);

  // Camera settings over SSH (RunCam WiFiLink)
  registerCameraSettingsIpcHandlers();

  // MAVLink forwarding tee (mobile second-screen / secondary GCS). The
  // injector reads currentTransport at call time so it survives reconnects.
  const injectIntoLink = (bytes: Uint8Array): void => {
    currentTransport?.write(markForeign(bytes)).catch(() => {
      // Link down mid-forward; the phone will retry with its own heartbeat.
    });
  };
  mavlinkTee.setInjector(injectIntoLink);
  phoneRelay.setInjector(injectIntoLink);
  ipcMain.handle(IPC_CHANNELS.MAVLINK_FORWARD_START, async (_e, opts: { listenPort?: number; endpoints?: { host: string; port: number }[] }) => {
    const status = await mavlinkTee.start(opts ?? {});
    sendLog(mainWindow, 'info', 'MAVLink forward started', `listen :${status.listenPort}, ${status.endpoints.length} endpoint(s)`);
    return status;
  });
  ipcMain.handle(IPC_CHANNELS.MAVLINK_FORWARD_STOP, async () => {
    await mavlinkTee.stop();
    sendLog(mainWindow, 'info', 'MAVLink forward stopped');
  });
  ipcMain.handle(IPC_CHANNELS.MAVLINK_FORWARD_STATUS, () => mavlinkTee.status());

  // ArduDeck app pairing: its own relay, token-gated, read-only by default, announced by the link beacon.
  const phonePairStatus = (): PhonePairStatus => {
    const s = phoneRelay.status();
    const running = s.running && s.pairToken !== null;
    return {
      running,
      port: PHONE_PAIR_PORT,
      token: running ? (s.pairToken ?? '') : '',
      addresses: running ? lanAddresses() : [],
      hostname: stationName(),
      allowCommands: s.allowCommands,
      devices: running ? s.learned : [],
      pending: running ? s.pending.map(({ host, port, name, requestedAt, code }) => ({ host, port, name, requestedAt, code })) : [],
      outdatedHost: running ? (s.outdated?.host ?? null) : null,
      announcing: running && linkBeacon.announcing,
    };
  };
  const pushPhonePairStatus = (): void => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.PHONE_PAIR_STATUS_CHANGED, phonePairStatus());
  };
  phoneRelay.onChange(pushPhonePairStatus);
  linkBeacon.onStationsChange(() => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.LINK_NEARBY_CHANGED, linkBeacon.list());
  });
  const beaconVehicle = (): LinkBeaconVehicle | null =>
    connectionState.isConnected && connectionState.protocol !== 'msp' && connectionState.systemId !== undefined
      ? { sysid: connectionState.systemId, type: connectionState.vehicleType ?? '', autopilot: connectionState.autopilot ?? '' }
      : null;
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_START, async () => {
    await phoneRelay.start({ listenPort: PHONE_PAIR_PORT, pairToken: randomBytes(LINK_SECRET_BYTES).toString('base64url'), allowCommands: false });
    linkBeacon.startAnnouncing(() => ({ name: stationName(), port: PHONE_PAIR_PORT, vehicle: beaconVehicle() }));
    sendLog(mainWindow, 'info', 'Phone pairing started', `listen :${PHONE_PAIR_PORT}`);
    pushPhonePairStatus();
    return phonePairStatus();
  });
  let guidesSkipped = 0;
  ipcMain.on(IPC_CHANNELS.PHONE_PAIR_GUIDES, (_e, guides: unknown) => {
    const snapshot = buildGuideSnapshot(sanitizeGuides(guides));
    phoneRelay.setGuides(snapshot);
    if (snapshot.skipped !== guidesSkipped) {
      guidesSkipped = snapshot.skipped;
      if (guidesSkipped > 0) sendLog(mainWindow, 'warn', 'Link: the biggest guides are not sent to phones', `${guidesSkipped} left out, the list is too large`);
    }
  });
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_STOP, async () => {
    linkBeacon.stopAnnouncing();
    await phoneRelay.stop();
    sendLog(mainWindow, 'info', 'Phone pairing stopped');
    pushPhonePairStatus();
    return phonePairStatus();
  });
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_STATUS, () => phonePairStatus());
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_SET_COMMANDS, (_e, allow: boolean) => {
    phoneRelay.setAllowCommands(allow === true);
    sendLog(mainWindow, 'info', allow ? 'Paired phones may send commands' : 'Paired phones are read-only'); // i18n-exempt: dev log
    pushPhonePairStatus();
    return phonePairStatus();
  });
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_KICK, (_e, host: string, port: number) => {
    phoneRelay.kick(host, port);
    return phonePairStatus();
  });
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_APPROVE, (_e, host: string, port: number, code: string) => {
    const joined = phoneRelay.approve(host, port, code).learned.some((d) => d.host === host && d.port === port);
    if (joined) sendLog(mainWindow, 'info', 'Device allowed to join', `${host}:${port}`);
    return phonePairStatus();
  });
  ipcMain.handle(IPC_CHANNELS.PHONE_PAIR_DENY, (_e, host: string, port: number) => {
    phoneRelay.deny(host, port);
    return phonePairStatus();
  });
  ipcMain.handle(IPC_CHANNELS.LINK_NEARBY_WATCH, () => {
    linkBeacon.listen();
    return linkBeacon.list();
  });
  ipcMain.handle(IPC_CHANNELS.LINK_NEARBY_UNWATCH, () => {
    linkBeacon.unlisten();
  });
  linkClient.onChange((s) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.LINK_CLIENT_CHANGED, s);
  });
  ipcMain.handle(IPC_CHANNELS.LINK_JOIN, async (_e, target: LinkStationTarget) => {
    try {
      await linkClient.join(target, stationName());
      sendLog(mainWindow, 'info', 'Joined station', `${target.name} ${target.host}:${target.port}`);
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(IPC_CHANNELS.LINK_JOIN_CANCEL, () => linkClient.cancelJoin());
  ipcMain.handle(IPC_CHANNELS.LINK_JOIN_CONFIRM, (_e, code: string) => linkClient.confirmCode(code));
  ipcMain.handle(IPC_CHANNELS.LINK_CLIENT_STATUS, () => linkClient.getStatus());

  // Map overlays (RainViewer radar, OpenAIP airspace/airports)
  setupOverlayHandlers();

  // Traffic overlays (ADS-B + glider/OGN)
  setupTrafficHandlers(mainWindow);

  // Loopback control endpoint that lets the ArduDeck Trainer game borrow this
  // app's flight controller and physics engine. See sim-handover-server.ts.
  void startSimHandoverServer({
    userDataPath: app.getPath('userData'),
    isVehicleArmed: () => lastReportedArmed === true,
    setParam: (paramId, value) => buildFcAdapter().setParam(paramId, value),
    setRcExternallyOwned: (owned) => ardupilotRcSender.setExternalOwner(owned),
    reconnectVehicle: async (reason, timeoutSec) => {
      scheduleReconnect({
        reason,
        delayMs: 4000,
        timeoutMs: timeoutSec * 1000,
        maxAttempts: 20,
      });
      const deadline = Date.now() + timeoutSec * 1000;
      while (Date.now() < deadline) {
        if (connectionState.isConnected && !connectionState.isReconnecting) {
          // Let the first heartbeat land so subsequent reads have a systemId.
          await new Promise((r) => setTimeout(r, 500));
          return true;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    },
    log: (level, message) => sendLog(mainWindow, level, message),
  }).catch((err) => {
    console.warn('[sim-handover] endpoint failed to start:', err);
  });

  // Fly what is planned here, in the Trainer. Unlike the endpoint above, ArduDeck is the one
  // SPAWNING the simulator on this path, so there is nothing to negotiate: it keeps the flight
  // controller by construction and the Trainer is told so.
  setupTrainerHandlers(mainWindow, {
    home: () => {
      const at = ardupilotSitlProcess.currentConfig?.homeLocation ?? null;
      // `lng` here, `lon` on the wire. One rename, at the boundary, rather than two spellings
      // travelling together for the rest of the journey.
      return at ? { lat: at.lat, lon: at.lng, altM: at.alt, headingDeg: at.heading } : null;
    },
    frame: () => ({
      frameClass: ardupilotSitlProcess.simFrame?.frameClass ?? null,
      frameType: ardupilotSitlProcess.simFrame?.frameType ?? null,
      framePath: ardupilotSitlProcess.simFramePath ?? null,
    }),
    releasePhysics: async () => {
      if (lastReportedArmed === true) return false;
      // A cargo's simulator (Gazebo) already owns UDP 9002: nothing to hand over.
      if (ardupilotSitlProcess.externalPhysics) return false;
      // Marked externally owned BEFORE stopping, so nothing in the SITL lifecycle can race in
      // and respawn the engine onto UDP 9002. Same order as the hand over, for the same reason.
      ardupilotSitlProcess.setEngineManaged(false);
      simEngineProcess.stop();
      ardupilotRcSender.setExternalOwner(true);
      return true;
    },
    // The mirror of the release, and in the mirror order: RC first, then the engine, then the
    // SITL lifecycle is told it owns the engine again. Without this the flight controller keeps
    // running with no flight model after the Trainer closes, so the vehicle never comes back
    // and the only way out is restarting the app.
    reclaimPhysics: async () => {
      ardupilotRcSender.setExternalOwner(false);
      const back = await simEngineProcess.restartLast();
      if (!back.success) return false;
      ardupilotSitlProcess.setEngineManaged(true);
      return true;
    },
    log: (level, message) => sendLog(mainWindow, level, message),
  });

  // ArduPilot SITL flown in the browser Trainer.
  trainerLink.setup({
    physicsPort: EXTERNAL_PHYSICS_PORT,
    blocked: () => {
      if (isTrainerSessionActive()) return t('trainer:link.otherTrainer');
      const real = connectionState.isConnected && !ardupilotSitlProcess.isRunning;
      if (real) return t('trainer:link.vehicleConnected');
      return lastReportedArmed === true ? t('trainer:link.armed') : null;
    },
    handOver: (toTrainer) => {
      setTrainerSession(toTrainer);
      ardupilotRcSender.setExternalOwner(toTrainer);
      if (toTrainer) simEngineProcess.stop();
    },
    sitlRunning: () => ardupilotSitlProcess.isRunning,
    restartSitl: async () => {
      const home = ardupilotSitlProcess.currentConfig?.homeLocation;
      if (!home) return { ok: false, error: t('trainer:link.sitlStopped') };
      const res = await ardupilotSitlProcess.relaunchWithHome(home);
      if (res.success) scheduleReconnect({ reason: 'trainer restart', delayMs: 1500, timeoutMs: 45_000, maxAttempts: 25 });
      return { ok: res.success, error: res.error };
    },
  });
  ipcMain.handle(IPC_CHANNELS.TRAINER_LINK_OPEN, () => trainerLink.open());
  ipcMain.handle(IPC_CHANNELS.TRAINER_LINK_CLOSE, () => trainerLink.close());
  ipcMain.handle(IPC_CHANNELS.TRAINER_LINK_GET, () => trainerLink.current());
  ipcMain.handle(IPC_CHANNELS.TRAINER_LINK_SITL_STARTED, (_e, result: { success: boolean; error?: string }) => trainerLink.sitlStarted(result));

  // The SITL swarm shown in the browser Trainer.
  trainerSwarm.setup(() => {
    const swarm = swarmSitlProcess.formation();
    return swarm && {
      home: swarm.home,
      speedup: swarm.speedup,
      drones: swarm.instances.map((i) => ({ id: i.sysid, name: t('trainer:swarm.drone', { n: i.sysid }).slice(0, 16), tcpPort: i.tcpPort })),
    };
  });
  swarmSitlProcess.onChange(() => trainerSwarm.changed());
  ipcMain.handle(IPC_CHANNELS.TRAINER_SWARM_OPEN, () => trainerSwarm.open());
  ipcMain.handle(IPC_CHANNELS.TRAINER_SWARM_CLOSE, () => trainerSwarm.close());
  ipcMain.handle(IPC_CHANNELS.TRAINER_SWARM_GET, () => trainerSwarm.current());
  ipcMain.handle(IPC_CHANNELS.TRAINER_SWARM_FOLLOW, (_e, cmd: 'follow' | 'form', shape: string, spacing: number) => trainerSwarm.follow(cmd, shape, spacing));
  ipcMain.handle(IPC_CHANNELS.TRAINER_SWARM_STOP_FOLLOW, () => trainerSwarm.stopFollow());

  // NTRIP client for RTK corrections (issue #60)
  setupNtripHandlers(mainWindow, {
    sendGpsRtcm: async (fragment) => {
      if (!currentTransport?.isOpen || !connectionState.isConnected) return false;
      const payload = serializeGpsRtcmData(fragment);
      const pkt = await sendMavlinkPacket(GPS_RTCM_DATA_ID, payload, GPS_RTCM_DATA_CRC_EXTRA);
      await currentTransport.write(pkt);
      connectionState.packetsSent++;
      return true;
    },
    getGgaPosition: () => {
      if (!lastGpsRawForNtrip) return null;
      // A stale fix means the vehicle link is down; stop telling the caster
      // we're still at the last known point.
      if (Date.now() - lastGpsRawForNtrip.atMs > 10000) return null;
      return lastGpsRawForNtrip.gps;
    },
    listAvailableSerialPorts: async () => {
      const ports = await listSerialPorts();
      const busyPath = currentTransport?.isOpen ? currentTransport.portName : null;
      return busyPath ? ports.filter((p) => p.path !== busyPath) : ports;
    },
  });

  // === Log Download & Diagnostics ===

  /** The focused vehicle's log manager; a focus change to another vehicle builds a new one. */
  let logManagerVehicle: string | null = null;
  const logManagerFor = (focus: FocusedVehicle): LogDownloadManager => {
    const vehicle = focusIdentity(focus);
    if (!logDownloadManager || logManagerVehicle !== vehicle) {
      logDownloadManager = new LogDownloadManager(
        (msgid, payload, crcExtra) => sendMavlinkPacket(msgid, payload, crcExtra, { link: focus.transport }),
        (data) => focus.transport.write(data),
        (level, msg) => mainWindow && sendLog(mainWindow, level as ConsoleLogEntry['level'], msg),
        focus.sysid,
        1,
      );
      logManagerVehicle = vehicle;
    }
    return logDownloadManager;
  };

  ipcMain.handle(IPC_CHANNELS.LOG_LIST_REQUEST, async (): Promise<LogListEntry[]> => {
    const focus = focusedVehicle();
    if (!focus) return [];
    logDownloadManager = null;
    return logManagerFor(focus).requestLogList();
  });

  // A SITL started by ArduDeck writes its logs next to its binary: read the file instead of
  // streaming it over MAVLink. Same id and same size (or the log still being written) means
  // the same log; anything else falls back to the MAVLink download.
  const readLocalSitlLog = async (logId: number, logSize: number): Promise<Uint8Array | null> => {
    const dir = ardupilotSitlProcess.logsDir;
    if (!dir || logSize <= 0) return null;
    try {
      const file = join(dir, `${String(logId).padStart(8, '0')}.BIN`);
      const { size } = await stat(file);
      const last = Number((await readFile(join(dir, 'LASTLOG.TXT'), 'utf8').catch(() => '')).trim());
      if (size !== logSize && !(logId === last && size > logSize)) return null;
      const buf = await readFile(file);
      return new Uint8Array(buf.buffer, buf.byteOffset, logSize);
    } catch {
      return null;
    }
  };

  const fetchFcLog = async (manager: LogDownloadManager, logId: number, logSize: number): Promise<FcLogDownload> => {
    const local = await readLocalSitlLog(logId, logSize);
    if (local) {
      safeSend(mainWindow, IPC_CHANNELS.LOG_DOWNLOAD_PROGRESS, { logId, received: local.length, total: logSize });
      return { data: local, source: 'sitl-file' };
    }
    // Throttle progress to 4Hz: the manager reports per 90-byte chunk, and at
    // full USB rate that is thousands of IPC sends + renderer re-renders per
    // second, enough to starve the renderer for the whole download.
    let lastProgressSent = 0;
    const data = await manager.downloadLog(logId, logSize, (received, total) => {
      const now = Date.now();
      if (now - lastProgressSent < 250 && received < total) return;
      lastProgressSent = now;
      safeSend(mainWindow, IPC_CHANNELS.LOG_DOWNLOAD_PROGRESS, { logId, received, total });
    });
    return { data, source: 'mavlink' };
  };

  setFcLogBridge({
    list: async () => {
      const focus = focusedVehicle();
      if (!focus) throw new Error('No vehicle connected'); // i18n-exempt: MCP tool error
      logDownloadManager = null;
      return logManagerFor(focus).requestLogList();
    },
    download: async (logId, logSize) => {
      const focus = focusedVehicle();
      if (!focus) throw new Error('No vehicle connected'); // i18n-exempt: MCP tool error
      return fetchFcLog(logManagerFor(focus), logId, logSize);
    },
  });

  ipcMain.handle(IPC_CHANNELS.LOG_DOWNLOAD, async (_, logId: number, logSize: number, timeUtc?: number): Promise<string | null> => {
    const focus = focusedVehicle();
    if (!focus || !logDownloadManager || !mainWindow) return null;

    // PX4 logs are ULog (.ulg), ArduPilot logs are DataFlash (.bin). ArduDeck
    // itself sniffs the format from the magic bytes either way, but the
    // extension has to be right for the file to be usable elsewhere: Flight
    // Review and PlotJuggler reject a ULog named .bin.
    const isUlog = focus.firmware === 'px4';
    const logExt = isUlog ? 'ulg' : 'bin';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: t('main:ipc.saveFlightLogTitle'),
      defaultPath: `log_${logId}.${logExt}`,
      filters: [
        { name: isUlog ? 'PX4 ULog' : 'ArduPilot Flight Logs', extensions: [logExt] },
        { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
      ],
    });

    if (result.canceled || !result.filePath) return null;

    const { data } = await fetchFcLog(logDownloadManager, logId, logSize);

    if (!data) {
      safeSend(mainWindow, IPC_CHANNELS.LOG_DOWNLOAD_ERROR, { logId, error: t('main:ipc.downloadFailed') });
      return null;
    }

    await writeFile(result.filePath, data);
    if (data.length < logSize) {
      safeSend(mainWindow, IPC_CHANNELS.LOG_DOWNLOAD_ERROR, {
        logId,
        error: t('main:ipc.downloadPartial', { got: Math.round(data.length / 1000), total: Math.round(logSize / 1000), path: result.filePath }),
      });
      return null;
    }
    // Record the download in recents immediately (not only when the file is
    // later opened) and stamp the FC identity so the list badge matches this
    // exact log, not whatever log happens to carry the same id next flight.
    {
      rememberRecentLog({
        path: result.filePath,
        name: basename(result.filePath),
        size: data.length,
        openedAt: Date.now(),
        fcLogId: logId,
        fcTimeUtc: timeUtc,
        fcSizeBytes: logSize,
      });
    }
    safeSend(mainWindow, IPC_CHANNELS.LOG_DOWNLOAD_COMPLETE, { logId, path: result.filePath, size: data.length });
    return result.filePath;
  });

  ipcMain.handle(IPC_CHANNELS.LOG_DOWNLOAD_CANCEL, async () => {
    logDownloadManager?.cancel();
  });

  ipcMain.handle(IPC_CHANNELS.LOG_ERASE_ALL, async (): Promise<boolean> => {
    const focus = focusedVehicle();
    if (!focus) return false;
    await logManagerFor(focus).eraseAllLogs();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LOG_STORAGE_INFO, async (): Promise<{ totalBytes: number; usedBytes: number; availableBytes: number } | null> => {
    const focus = focusedVehicle();
    if (!focus) return null;
    return logManagerFor(focus).requestStorageInfo();
  });

  ipcMain.handle(IPC_CHANNELS.LOG_FORMAT_SD, async (): Promise<boolean> => {
    const focus = focusedVehicle();
    if (!focus) return false;
    await logManagerFor(focus).formatStorage();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LOG_OPEN_DIALOG, async (): Promise<{ path: string } | null> => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: t('main:ipc.openFlightLogTitle'),
      filters: [
        { name: t('main:fileFilters.flightLogs'), extensions: ['bin', 'log', 'ulg', 'txt', 'bbl', 'bfl'] },
        { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return { path: result.filePaths[0] };
  });

  // Read + parse a .bin in chunks on the main process and emit progress while
  // the parser is actually working. Doing this on main avoids the previous
  // model where the renderer received the file as `number[]` (100M JS Numbers
  // for a 100MB log) and then sent it back to main for parsing — that
  // double-IPC-marshal was the multi-minute "frozen UI" symptom users saw.
  /**
   * Decode a log file in a worker thread. Parsing a 200 MB dataflash file takes
   * many seconds; on the main thread that freezes every window, the IPC queue
   * and the MAVLink link with it, so nothing in main decodes logs itself.
   */
  const LOG_WORKER_HEAP_MB = 3072;

  async function parseLogInWorker(
    filePath: string,
    fileName: string,
    onProgress?: (bytesConsumed: number, totalBytes: number) => void,
  ): Promise<{ log: unknown; healthResults: unknown; summary: unknown }> {
    const { Worker } = await import('node:worker_threads');
    const totalBytes = statSync(filePath).size;
    return new Promise((resolve, reject) => {
      let settled = false;
      // import.meta.dirname (what __dirname compiles to) is Node 20.11+; this works on any runtime
      const worker = new Worker(join(dirname(fileURLToPath(import.meta.url)), 'log-worker.js'), {
        workerData: { type: 'parse', filePath, fileName },
        // Below V8's 4 GB pointer-compression cap: past the cap a big log is a fatal
        // OOM that can take the app down; under it the worker fails cleanly.
        resourceLimits: { maxOldGenerationSizeMb: LOG_WORKER_HEAP_MB },
      });
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        void worker.terminate();
        fn();
      };
      worker.on('message', (msg: { type: string; [k: string]: unknown }) => {
        if (msg.type === 'progress') {
          onProgress?.((msg.bytesConsumed as number) ?? 0, (msg.totalBytes as number) || totalBytes);
          return;
        }
        if (msg.type === 'complete') {
          finish(() => resolve({ log: msg.log, healthResults: msg.healthResults, summary: msg.summary }));
          return;
        }
        if (msg.type === 'error') finish(() => reject(new Error(String(msg.error))));
      });
      worker.on('error', (err: Error & { code?: string }) => finish(() => reject(new Error(
        err.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? `Log parse ran out of memory (${fileName} is ${Math.round(totalBytes / 1e6)} MB)`
          : `Log parse failed: ${err.message}`,
      ))));
      worker.on('exit', (code) => {
        // Code 1 with no message is how an out-of-memory worker dies.
        finish(() => reject(new Error(
          code === 0
            ? 'Log parse ended without a result'
            : `Log parse ran out of memory (${fileName} is ${Math.round(totalBytes / 1e6)} MB)`,
        )));
      });
    });
  }

  ipcMain.handle(IPC_CHANNELS.LOG_PARSE_FILE, async (_, filePath: string): Promise<unknown> => {
    if (!existsSync(filePath)) {
      // Stale recent — clean it up so the user doesn't keep seeing it.
      const logs = recentLogsStore.get('logs').filter((l) => l.path !== filePath);
      recentLogsStore.set('logs', logs);
      throw new Error(`File no longer exists: ${filePath}`);
    }

    const name = filePath.split(/[\\/]/).pop() ?? filePath;
    const totalBytes = statSync(filePath).size;
    rememberRecentLog({ path: filePath, name, size: totalBytes, openedAt: Date.now() });

    const parsed = await parseLogInWorker(filePath, name, (bytesConsumed, total) => {
      mainWindow?.webContents.send(IPC_CHANNELS.LOG_PARSE_PROGRESS, { bytesConsumed, totalBytes: total });
    });
    if (parsed.summary) {
      try {
        recordFlight(parsed.summary as Parameters<typeof recordFlight>[0]);
      } catch (err) {
        console.warn('[fleet-log] failed to record flight summary:', err);
      }
    }
    return { log: parsed.log, healthResults: parsed.healthResults, path: filePath };
  });

  // ─── AI Flight Log Analysis ─────────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.LOG_AI_ANALYZE, async (_, args: {
    provider: 'claude' | 'openai' | 'gemini';
    messages: { role: 'user' | 'assistant'; content: string }[];
    systemContext: string;
  }): Promise<{ success: boolean; response?: string; error?: string }> => {
    const { provider, messages, systemContext } = args;

    const apiKey = provider === 'claude' ? await claudeApiKey() : getApiKey(`ai-${provider}`);
    if (!apiKey) {
      return { success: false, error: provider === 'claude' ? t('main:ipc.noClaudeKey') : `No API key configured for ${provider}. Add it in Settings.` };
    }

    try {
      const response = await callAiProvider(provider, apiKey, systemContext, messages);
      return { success: true, response };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  });

  // Claude tool-use loop proxy. The renderer owns the loop (it holds the parsed
  // log and executes tools locally); this handler just forwards one Messages
  // call with the API key attached and returns the raw content + stop_reason.
  ipcMain.handle(IPC_CHANNELS.LOG_AI_CLAUDE_TOOL, async (_, args: {
    system: string;
    messages: unknown[];
    tools: unknown[];
  }): Promise<{ success: boolean; content?: unknown[]; stop_reason?: string; error?: string }> => {
    const apiKey = await claudeApiKey();
    if (!apiKey) {
      return { success: false, error: t('main:ipc.noClaudeKey') };
    }
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-5-5',
          max_tokens: 4096,
          system: args.system,
          tools: args.tools,
          messages: args.messages,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        return { success: false, error: `Claude API error ${res.status}: ${body}` };
      }
      const json = await res.json() as { content: unknown[]; stop_reason: string };
      return { success: true, content: json.content, stop_reason: json.stop_reason };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  });

  // ─── AI Chat Persistence ────────────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.LOG_CHAT_SAVE, (_, args: {
    logPath: string;
    messages: { role: string; content: string }[];
    insightCards: unknown[];
  }) => {
    const conversations = chatStore.get('conversations');
    conversations[args.logPath] = { messages: args.messages, insightCards: args.insightCards };
    chatStore.set('conversations', conversations);
  });

  ipcMain.handle(IPC_CHANNELS.LOG_CHAT_LOAD, (_, logPath: string) => {
    const conversations = chatStore.get('conversations');
    return conversations[logPath] ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.LOG_RECENT_GET, () => {
    return recentLogsStore.get('logs');
  });

  ipcMain.handle(IPC_CHANNELS.LOG_RECENT_ADD, (_, entry: { path: string; name: string; size: number }) => {
    rememberRecentLog({ ...entry, openedAt: Date.now() });
  });

  // Remove a single entry from the recent-logs list. Does NOT touch the .bin
  // on disk — the user can always re-open the file via "Open .bin File".
  ipcMain.handle(IPC_CHANNELS.LOG_RECENT_REMOVE, (_, filePath: string) => {
    const logs = recentLogsStore.get('logs').filter((l) => l.path !== filePath);
    recentLogsStore.set('logs', logs);
  });

  // Wipe the entire recent-logs list. Same scope as the per-row remove —
  // .bin files on disk are untouched.
  ipcMain.handle(IPC_CHANNELS.LOG_RECENT_CLEAR, () => {
    recentLogsStore.set('logs', []);
  });

  // Fleet Forensics: cross-vehicle flight-summary history (built up as logs are
  // opened). Returns vehicles with their flights newest-first.
  ipcMain.handle(IPC_CHANNELS.FLEET_LOG_HISTORY_GET, () => {
    return getFleetHistory();
  });
  ipcMain.handle(IPC_CHANNELS.FLEET_LOG_HISTORY_CLEAR, () => {
    clearFleetHistory();
  });

  // Area Editor window
  ipcMain.handle(IPC_CHANNELS.AREA_EDITOR_OPEN, () => {
    openAreaEditorWindow();
  });

  // Windows report whether they hold any live onPacket subscription; raw
  // frames are only batched/sent while at least one window does.
  ipcMain.on(IPC_CHANNELS.MAVLINK_PACKET_STREAM_SET, (event, active: boolean) => {
    const id = event.sender.id;
    if (active) {
      if (!packetStreamWindows.has(id)) {
        packetStreamWindows.add(id);
        event.sender.once('destroyed', () => packetStreamWindows.delete(id));
      }
    } else {
      packetStreamWindows.delete(id);
    }
  });

  // Main window reports its current map viewport so the Area Editor can open on
  // the same location (fire-and-forget on every camera move).
  ipcMain.on(IPC_CHANNELS.MAP_VIEWPORT_REPORT, (_event, v: { lat: number; lng: number; zoom: number }) => {
    if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)) setMainMapViewport(v);
  });

  // Area Editor commit: editor window sends finished polygon; main delivers it
  // to the main window so it can activate the survey workflow.
  ipcMain.handle(IPC_CHANNELS.AREA_EDITOR_COMMIT, (_event, payload: { polygon: Array<{ lat: number; lng: number }> }) => {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || main.webContents.isDestroyed()) return;
    main.webContents.send(IPC_CHANNELS.AREA_EDITOR_AREA_RECEIVED, payload);
  });

  // Area Editor multi-area commit: editor window sends multiple polygons (each
  // with optional holes); main delivers them to the main window in one go.
  ipcMain.handle(IPC_CHANNELS.AREA_EDITOR_COMMIT_AREAS, (_event, payload: { areas: Array<{ polygon: Array<{ lat: number; lng: number }>; holes?: Array<Array<{ lat: number; lng: number }>>; name?: string; kind?: 'area' | 'corridor'; corridorWidth?: number; corridorBranches?: Array<Array<{ lat: number; lng: number }>>; config?: Record<string, unknown> }> }) => {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || main.webContents.isDestroyed()) return;
    main.webContents.send(IPC_CHANNELS.AREA_EDITOR_AREAS_RECEIVED, payload);
    // Bring the main window forward so the user sees the survey land in the planner.
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
  });

  // KML / KMZ area export
  ipcMain.handle(IPC_CHANNELS.EXPORT_AREAS_KML, async (_, { areas, format }: { areas: ExportArea[]; format: 'kml' | 'kmz' }): Promise<{ success: boolean; filePath?: string; error?: string }> => {
    try {
      const isKmz = format === 'kmz';
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t('main:ipc.exportAreasTitle'),
        defaultPath: isKmz ? 'areas.kmz' : 'areas.kml',
        filters: isKmz
          ? [
              { name: t('main:fileFilters.kmzArchive'), extensions: ['kmz'] },
              { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
            ]
          : [
              { name: t('main:fileFilters.kmlFile'), extensions: ['kml'] },
              { name: t('main:fileFilters.allFiles'), extensions: ['*'] },
            ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' };
      }

      const kmlString = areasToKml(areas);
      const fs = await import('fs/promises');

      if (isKmz) {
        const AdmZip = (await import('adm-zip')).default;
        const zip = new AdmZip();
        zip.addFile('doc.kml', Buffer.from(kmlString, 'utf-8'));
        await fs.writeFile(result.filePath, zip.toBuffer());
      } else {
        await fs.writeFile(result.filePath, kmlString, 'utf-8');
      }

      return { success: true, filePath: result.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      return { success: false, error: message };
    }
  });

  // ─── Procedural frame generator (ardudeck-frame crate) ──────────────────
  // Shells out to a release-built Rust binary rather than reimplementing the
  // motor-factor tables in TS/WASM, so the 3D sim frame and the crate's SITL
  // physics model can never drift apart.
  ipcMain.handle(IPC_CHANNELS.FRAME_GENERATE_BLUEPRINT, async (_event, args: FrameBlueprintRequest): Promise<FrameBlueprintResult> => {
    console.log('[frame-blueprint] request', { frameClass: args.frameClass, frameType: args.frameType, customFramePath: args.customFramePath, hasProfile: !!args.profile });
    const binaryPath = findFrameBlueprintBinary();
    console.log('[frame-blueprint] resolved binary:', binaryPath ?? '(not found)');
    if (!binaryPath) {
      return { error: 'frame_blueprint binary not built' };
    }

    // Build the crate's snake_case BuildInput from the real launched frame +
    // vehicle profile when either is present. With neither, fall back to the
    // preset invocation (<class> <type>).
    const spec = buildFrameSpecInput(args);
    const cliArgs = spec ? ['--spec', JSON.stringify(spec)] : [args.frameClass, args.frameType];

    try {
      const execFile = promisify(execFileCb);
      const { stdout } = await execFile(binaryPath, cliArgs, { maxBuffer: 4 * 1024 * 1024 });
      const parsed = JSON.parse(stdout.trim()) as FrameBlueprintResult;
      const partCount = parsed && 'blueprint' in parsed && (parsed.blueprint as { parts?: unknown[] })?.parts?.length;
      console.log('[frame-blueprint] ok:', 'error' in parsed ? parsed.error : `${partCount} parts (${spec ? 'real build' : 'preset'})`);
      return parsed;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common:unknownError');
      console.error('[frame-blueprint] invocation failed:', message);
      return { error: `frame_blueprint invocation failed: ${message}` };
    }
  });

}

/**
 * Assemble the crate's snake_case `BuildInput` from a blueprint request. Reads
 * the launched SITL custom frame off disk (for real mass / disc area / motor
 * count) and folds in the vehicle-profile subset. Returns null when neither
 * source is available, signalling the caller to use the preset invocation.
 */
function buildFrameSpecInput(args: FrameBlueprintRequest): Record<string, unknown> | null {
  let sitl: Record<string, number> | undefined;
  if (args.customFramePath && existsSync(args.customFramePath)) {
    try {
      const raw = JSON.parse(readFileSync(args.customFramePath, 'utf8')) as Record<string, unknown>;
      const mass = Number(raw.mass);
      const diagonal = Number(raw.diagonal_size);
      const disc = Number(raw.disc_area);
      const motors = Number(raw.num_motors);
      if (Number.isFinite(mass) && Number.isFinite(diagonal) && Number.isFinite(disc) && Number.isFinite(motors)) {
        sitl = { mass, diagonal_size: diagonal, disc_area: disc, num_motors: Math.round(motors) };
      }
    } catch (e) {
      console.warn('[frame-blueprint] could not read custom frame file:', e instanceof Error ? e.message : e);
    }
  }

  let profile: Record<string, unknown> | undefined;
  if (args.profile) {
    const p = args.profile;
    profile = {
      weight_g: p.weightG,
      frame_size_mm: p.frameSizeMm ?? null,
      motor_count: p.motorCount != null ? Math.round(p.motorCount) : null,
      motor_kv: p.motorKv ?? null,
      prop_diameter_mm: p.propDiameterMm ?? null,
      esc_rating_a: p.escRatingA ?? null,
      battery_cells: Math.round(p.batteryCells),
      cog_offset_mm: p.cogOffsetMm ?? null,
    };
  }

  if (!sitl && !profile) return null;
  return { sitl: sitl ?? null, profile: profile ?? null, class: args.frameClass, frame_type: args.frameType };
}

/**
 * Locate the `frame_blueprint` binary (ardudeck-frame crate), checking in order:
 *   1. the packaged copy under Resources/frame-blueprint (electron-builder
 *      extraResources: frame-bin -> frame-blueprint),
 *   2. the CI/dev staging dir at apps/desktop/frame-bin (written by stage-frame.mjs),
 *   3. a locally built cargo target, found by walking up to the repo root (the dir
 *      holding `crates/`) since `app.getAppPath()` isn't reliable in dev.
 * Returns null when no binary is present (dev builds without the generator staged).
 */
function findFrameBlueprintBinary(): string | null {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const exe = `frame_blueprint${ext}`;

  // 1. Production: bundled under Resources/frame-blueprint.
  const packaged = join(process.resourcesPath, 'frame-blueprint', exe);
  if (existsSync(packaged)) return packaged;

  const here = dirname(fileURLToPath(import.meta.url));

  // 2. CI/dev staging dir. This file compiles into out/main, so frame-bin is two
  //    levels up (out/main -> out -> desktop).
  const staged = join(here, '..', '..', 'frame-bin', exe);
  if (existsSync(staged)) return staged;

  // 3. Dev fallback: a locally built cargo target under the repo root.
  let dir = here;
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, 'crates'))) {
      const binPath = join(dir, 'crates', 'ardudeck-frame', 'target', 'release', exe);
      return existsSync(binPath) ? binPath : null;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** The Claude Advisor cargo's key powers the post-flight analysis too, so the pilot enters it once. */
async function claudeApiKey(): Promise<string | null> {
  const own = getApiKey('ai-claude');
  if (own) return own;
  try {
    const { createMainHostApi } = await import('./modules/module-host-main.js');
    const key = await createMainHostApi({ slug: 'ardudeck.advisor', name: 'Claude Advisor' } as Parameters<typeof createMainHostApi>[0]).secureRead('apiKey');
    return key || null;
  } catch {
    return null;
  }
}

async function callAiProvider(
  provider: 'claude' | 'openai' | 'gemini',
  apiKey: string,
  system: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
): Promise<string> {
  if (provider === 'claude') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        max_tokens: 2048,
        system,
        messages,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Claude API error ${res.status}: ${body}`);
    }
    const json = await res.json() as { content: { type: string; text: string }[] };
    return json.content.map((c) => c.text).join('');
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        max_tokens: 2048,
        messages: [{ role: 'system', content: system }, ...messages],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`OpenAI API error ${res.status}: ${body}`);
    }
    const json = await res.json() as { choices: { message: { content: string } }[] };
    return json.choices[0]?.message?.content ?? '';
  }

  if (provider === 'gemini') {
    // Gemini: system instruction + conversation history
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: 2048 },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Gemini API error ${res.status}: ${body}`);
    }
    const json = await res.json() as { candidates: { content: { parts: { text: string }[] } }[] };
    return json.candidates[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
  }

  throw new Error(`Unknown provider: ${provider}`);
}

/**
 * Parse ArduPilot apm.pdef.xml into metadata store
 */
function parseParameterXml(xml: string): ParameterMetadataStore {
  const metadata: ParameterMetadataStore = {};

  // apm.pdef.xml format:
  // <param humanName="..." name="ArduPlane:PARAM_NAME" documentation="...">
  //   <field name="Range">min max</field>
  //   <field name="Units">unit</field>
  //   <values><value code="0">Disabled</value><value code="1">Enabled</value></values>
  //   <bitmask><bit code="0">BitName</bit></bitmask>
  // </param>

  // Match param elements - attributes can be in any order
  const paramRegex = /<param\s+([^>]+)>([\s\S]*?)<\/param>/g;
  const attrRegex = /(\w+)="([^"]*)"/g;
  const fieldRegex = /<field\s+name="([^"]*)">([\s\S]*?)<\/field>/g;
  const valueRegex = /<value\s+code="(-?\d+)"[^>]*>([^<]*)<\/value>/g;
  const bitRegex = /<bit\s+code="(\d+)"[^>]*>([^<]*)<\/bit>/g;

  let match;
  while ((match = paramRegex.exec(xml)) !== null) {
    const attrString = match[1]!;
    const content = match[2]!;

    // Parse attributes
    const attrs: Record<string, string> = {};
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrString)) !== null) {
      attrs[attrMatch[1]!] = attrMatch[2]!;
    }

    // Extract param name - strip vehicle prefix (e.g., "ArduPlane:PARAM" -> "PARAM")
    let paramName = attrs.name || '';
    const colonIndex = paramName.indexOf(':');
    if (colonIndex !== -1) {
      paramName = paramName.substring(colonIndex + 1);
    }

    if (!paramName) continue;

    const param: ParameterMetadata = {
      name: paramName,
      humanName: attrs.humanName || paramName,
      description: attrs.documentation || '',
    };

    // Parse field elements
    let fieldMatch;
    while ((fieldMatch = fieldRegex.exec(content)) !== null) {
      const fieldName = fieldMatch[1]!;
      const fieldValue = fieldMatch[2]!;
      const value = fieldValue.trim();

      switch (fieldName) {
        case 'Range': {
          const parts = value.split(/\s+/);
          if (parts.length >= 2) {
            param.range = {
              min: parseFloat(parts[0]!),
              max: parseFloat(parts[1]!),
            };
          }
          break;
        }
        case 'Units':
          param.units = value;
          break;
        case 'Increment':
          param.increment = parseFloat(value);
          break;
        case 'RebootRequired':
          param.rebootRequired = value.toLowerCase() === 'true';
          break;
        case 'ReadOnly':
          param.readOnly = value.toLowerCase() === 'true';
          break;
      }
    }

    // Parse <values> element
    let valueMatch;
    while ((valueMatch = valueRegex.exec(content)) !== null) {
      if (!param.values) param.values = {};
      param.values[parseInt(valueMatch[1]!, 10)] = valueMatch[2]!.trim();
    }

    // Parse <bitmask> element
    let bitMatch;
    while ((bitMatch = bitRegex.exec(content)) !== null) {
      if (!param.bitmask) param.bitmask = {};
      param.bitmask[parseInt(bitMatch[1]!, 10)] = bitMatch[2]!.trim();
    }

    metadata[paramName] = param;
  }

  return metadata;
}

/** Serial never states a protocol when connecting, so a re-dial uses the one the link turned out to speak. */
let lastLinkProtocol: 'msp' | 'mavlink' | undefined;

function sendConnectionState(mainWindow: BrowserWindow): void {
  if (connectionState.isConnected && (connectionState.protocol === 'msp' || connectionState.protocol === 'mavlink')) {
    lastLinkProtocol = connectionState.protocol;
  }
  safeSend(mainWindow, IPC_CHANNELS.CONNECTION_STATE, connectionStateForRenderer());
}

// ============================================================================
// Mission File Format Helpers
// ============================================================================

/**
 * Format mission items to QGC WPL 110 format (.waypoints)
 * Format: seq current frame cmd p1 p2 p3 p4 lat lon alt autocontinue
 */
function formatWaypointsFile(items: MissionItem[]): string {
  const lines = ['QGC WPL 110'];

  for (const item of items) {
    const line = [
      item.seq,
      item.current ? 1 : 0,
      item.frame,
      item.command,
      item.param1,
      item.param2,
      item.param3,
      item.param4,
      item.latitude.toFixed(8),
      item.longitude.toFixed(8),
      item.altitude.toFixed(6),
      item.autocontinue ? 1 : 0,
    ].join('\t');
    lines.push(line);
  }

  return lines.join('\n');
}

/**
 * Parse QGC WPL 110 format (.waypoints) to mission items
 */
function parseWaypointsFile(content: string): MissionItem[] {
  const items: MissionItem[] = [];
  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip header and empty lines
    if (!trimmed || trimmed.startsWith('QGC WPL')) continue;

    // Split by tabs or spaces
    const parts = trimmed.split(/\s+/);
    if (parts.length < 12) continue;

    const item: MissionItem = {
      seq: parseInt(parts[0]!, 10),
      current: parts[1] === '1',
      frame: parseInt(parts[2]!, 10) as MavFrame,
      command: parseInt(parts[3]!, 10),
      param1: parseFloat(parts[4]!),
      param2: parseFloat(parts[5]!),
      param3: parseFloat(parts[6]!),
      param4: parseFloat(parts[7]!),
      latitude: parseFloat(parts[8]!),
      longitude: parseFloat(parts[9]!),
      altitude: parseFloat(parts[10]!),
      autocontinue: parts[11] === '1',
    };

    items.push(item);
  }

  return items;
}

/**
 * Format mission items to QGC Plan format (JSON)
 */
function formatQgcPlan(items: MissionItem[]): string {
  const plan = {
    fileType: 'Plan',
    geoFence: { circles: [], polygons: [], version: 2 },
    groundStation: 'ArduDeck',
    mission: {
      cruiseSpeed: 15,
      firmwareType: 3, // ArduPilot
      globalPlanAltitudeMode: 1,
      hoverSpeed: 5,
      items: items.map(item => ({
        AMSLAltAboveTerrain: null,
        Altitude: item.altitude,
        AltitudeMode: 1, // Relative
        autoContinue: item.autocontinue,
        command: item.command,
        doJumpId: item.seq + 1,
        frame: item.frame,
        params: [item.param1, item.param2, item.param3, item.param4, item.latitude, item.longitude, item.altitude],
        type: 'SimpleItem',
      })),
      plannedHomePosition: items.length > 0 ? [items[0]!.latitude, items[0]!.longitude, items[0]!.altitude] : [0, 0, 0],
      vehicleType: 2,
      version: 2,
    },
    rallyPoints: { points: [], version: 2 },
    version: 1,
  };

  return JSON.stringify(plan, null, 2);
}

/**
 * Parse QGC Plan format (JSON) to mission items
 */
function parseQgcPlan(content: string): MissionItem[] {
  const items: MissionItem[] = [];

  try {
    const plan = JSON.parse(content);

    if (plan.mission?.items) {
      let seq = 0;
      for (const planItem of plan.mission.items) {
        if (planItem.type !== 'SimpleItem') continue;

        const params = planItem.params || [];
        const item: MissionItem = {
          seq: seq++,
          current: false,
          frame: planItem.frame ?? 3, // Default to GLOBAL_RELATIVE_ALT
          command: planItem.command ?? 16,
          param1: params[0] ?? 0,
          param2: params[1] ?? 0,
          param3: params[2] ?? 0,
          param4: params[3] ?? 0,
          latitude: params[4] ?? planItem.coordinate?.[0] ?? 0,
          longitude: params[5] ?? planItem.coordinate?.[1] ?? 0,
          altitude: params[6] ?? planItem.coordinate?.[2] ?? planItem.Altitude ?? 0,
          autocontinue: planItem.autoContinue ?? true,
        };

        items.push(item);
      }
    }
  } catch {
    // Invalid JSON
  }

  return items;
}

// ============================================================================
// Fence File Format Helpers
// ============================================================================

/**
 * Format fence items to simple text format
 * Format: seq cmd frame p1 p2 p3 p4 lat lon alt
 */
function formatFenceFile(items: FenceItem[]): string {
  const lines = ['# ArduDeck Fence File v1'];
  lines.push('# seq cmd frame p1 p2 p3 p4 lat lon alt');

  for (const item of items) {
    const line = [
      item.seq,
      item.command,
      item.frame,
      item.param1,
      item.param2,
      item.param3,
      item.param4,
      item.latitude.toFixed(8),
      item.longitude.toFixed(8),
      item.altitude.toFixed(6),
    ].join('\t');
    lines.push(line);
  }

  return lines.join('\n');
}

/**
 * Parse fence file format
 */
function parseFenceFile(content: string): FenceItem[] {
  const items: FenceItem[] = [];
  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip comments and empty lines
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Split by tabs or spaces
    const parts = trimmed.split(/\s+/);
    if (parts.length < 10) continue;

    const item: FenceItem = {
      seq: parseInt(parts[0]!, 10),
      command: parseInt(parts[1]!, 10),
      frame: parseInt(parts[2]!, 10),
      param1: parseFloat(parts[3]!),
      param2: parseFloat(parts[4]!),
      param3: parseFloat(parts[5]!),
      param4: parseFloat(parts[6]!),
      latitude: parseFloat(parts[7]!),
      longitude: parseFloat(parts[8]!),
      altitude: parseFloat(parts[9]!),
    };

    items.push(item);
  }

  return items;
}

// ============================================================================
// Rally File Format Helpers
// ============================================================================

/**
 * Format rally items to simple text format
 * Format: seq cmd frame p1 p2 p3 p4 lat lon alt
 */
function formatRallyFile(items: RallyItem[]): string {
  const lines = ['# ArduDeck Rally Points File v1'];
  lines.push('# seq cmd frame p1 p2 p3 p4 lat lon alt');

  for (const item of items) {
    const line = [
      item.seq,
      item.command,
      item.frame,
      item.param1,
      item.param2,
      item.param3,
      item.param4,
      item.latitude.toFixed(8),
      item.longitude.toFixed(8),
      item.altitude.toFixed(6),
    ].join('\t');
    lines.push(line);
  }

  return lines.join('\n');
}

/**
 * Parse rally file format
 */
function parseRallyFile(content: string): RallyItem[] {
  const items: RallyItem[] = [];
  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip comments and empty lines
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Split by tabs or spaces
    const parts = trimmed.split(/\s+/);
    if (parts.length < 10) continue;

    const item: RallyItem = {
      seq: parseInt(parts[0]!, 10),
      command: parseInt(parts[1]!, 10),
      frame: parseInt(parts[2]!, 10),
      param1: parseFloat(parts[3]!),
      param2: parseFloat(parts[4]!),
      param3: parseFloat(parts[5]!),
      param4: parseFloat(parts[6]!),
      latitude: parseFloat(parts[7]!),
      longitude: parseFloat(parts[8]!),
      altitude: parseFloat(parts[9]!),
    };

    items.push(item);
  }

  return items;
}

/** A shutdown step that never settles must not hold the whole quit open. */
/**
 * False once a shutdown has left a native handle open, in which case running
 * Node's environment teardown would abort rather than exit.
 */
let transportClosedCleanly = true;

export function isCleanExitSafe(): boolean {
  return transportClosedCleanly;
}

async function withDeadline(label: string, ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work.catch((err) => { console.warn(`[Shutdown] ${label} failed:`, err); }),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`[Shutdown] ${label} did not finish in ${ms} ms, moving on`);
        resolve();
      }, ms);
    }),
  ]);
  if (timer) clearTimeout(timer);
}

/**
 * Cleanup function for app shutdown
 * CRITICAL: Must be called on app quit to properly release USB/serial resources
 * Without this, Windows USB drivers (CH340, CP210x, FTDI) may not release properly,
 * causing issues on next connection or potential BSOD.
 */
export async function cleanupOnShutdown(): Promise<void> {
  await stopMotorTest(1500);

  try {
    await withDeadline('closing telemetry log', 1500, tlogRecorder.end());
  } catch (err) {
    console.warn('[Shutdown] Error closing telemetry log:', err);
  }

  try {
    // Production bays hold USB serial ports open
    await withDeadline('closing production bays', 2000, shutdownProduction());
  } catch (err) {
    console.warn('[Shutdown] Error closing production bays:', err);
  }

  try {
    // Drop the NTRIP caster connection so it doesn't linger past the app
    cleanupNtrip();
  } catch (err) {
    console.warn('[Shutdown] Error stopping NTRIP client:', err);
  }

  try {
    // Stop Remote Deck HTTP/WebSocket server so phones drop cleanly on quit.
    await withDeadline('stopping remote deck server', 1000, remoteDeckServer.stop());
  } catch (err) {
    console.warn('[Shutdown] Error stopping remote deck server:', err);
  }

  try {
    // Close the sim handover endpoint and remove its discovery file, so the
    // Trainer game never dials a port that died with this app.
    console.log('[Shutdown] stopping sim handover endpoint');
    trainerLink.close();
    trainerSwarm.close();
    await withDeadline('stopping sim handover endpoint', 1500, stopSimHandoverServer());
  } catch (err) {
    console.warn('[Shutdown] Error stopping sim handover endpoint:', err);
  }

  try {
    // Stop SITL process if running
    sitlProcess.stop();
  } catch (err) {
    console.warn('[Shutdown] Error stopping SITL:', err);
  }

  try {
    // Same reaping duty for the ArduPilot, swarm and PX4 SITL children.
    // These were never stopped on quit: closing the app orphaned a running
    // px4, whose single-instance lock then failed every future launch with
    // "PX4 server already running for instance 0" (exit 255) until the
    // orphan was hunted down by hand.
    ardupilotSitlProcess.stop();
    swarmSitlProcess.stop();
    px4SitlProcess.stop();
    stopPx4ManualControlStream();
    clearPx4MotorTestTimers();
  } catch (err) {
    console.warn('[Shutdown] Error stopping firmware SITLs:', err);
  }

  try {
    // Stop the flight model. It is a SEPARATE child process, and it was the one thing spawned
    // here that shutdown never reaped: closing the window left `ardudeck-sim-engine` running
    // and holding UDP 9002 forever.
    //
    // That port is the physics link, and exactly one process can own it. So an orphan from a
    // closed ArduDeck silently blocks the Trainer from starting its own flight controller, and
    // the only symptom is the Trainer refusing to launch while saying a flight controller is
    // already running - which is true, and useless, because the application it belongs to is
    // not on screen. Found after it blocked three separate launches in one session.
    console.log('[Shutdown] stopping the sim engine');
    await withDeadline('stopping the sim engine', 2000, simEngineProcess.stopAndWait());
  } catch (err) {
    console.warn('[Shutdown] Error stopping the sim engine:', err);
  }

  try {
    // Tear down the media engine (MediaMTX hub + any ffmpeg ingest/record).
    await withDeadline('finishing recordings', 4000, mediaEngine.finishRecordings());
    mediaEngine.shutdown();
  } catch (err) {
    console.warn('[Shutdown] Error stopping media engine:', err);
  }

  try {
    // Stop the multi-vehicle engine so it doesn't outlive the desktop and squat its ports
    // (a stale engine is what makes the next launch fail with "exited (code 1)").
    orchestratorProcess.stop();
  } catch (err) {
    console.warn('[Shutdown] Error stopping orchestrator engine:', err);
  }

  try {
    // Full cleanup of MSP connection (stops telemetry AND clears transport)
    cleanupMspConnection();
  } catch (err) {
    console.warn('[Shutdown] Error cleaning up MSP:', err);
  }

  try {
    // Clean up transport listeners
    cleanupTransportListeners();
  } catch (err) {
    console.warn('[Shutdown] Error cleaning transport listeners:', err);
  }

  try {
    // The serial poll handle has to be gone before Node tears the environment
    // down. Left registered, Poller::onData fires on the closing fd during
    // CleanupHandles and throws where nothing can catch it, which aborts the
    // process ("Electron quit unexpectedly") instead of exiting. Awaiting is
    // bounded because the native close can block; if it does, the caller exits
    // by signal rather than letting Node run that teardown.
    if (currentTransport?.isOpen) {
      console.log('[Shutdown] closing the vehicle link');
      await withDeadline('vehicle link close', 1500, Promise.resolve(currentTransport.close()));
      transportClosedCleanly = currentTransport?.isOpen !== true;
      if (!transportClosedCleanly) {
        console.warn('[Shutdown] vehicle link still open; exiting by signal to skip native teardown');
      }
    }
  } catch (err) {
    console.warn('[Shutdown] Error closing transport:', err);
    transportClosedCleanly = false;
  }

  // Clear heartbeat timeout
  if (heartbeatTimeout) {
    clearTimeout(heartbeatTimeout);
    heartbeatTimeout = null;
  }

  // Clear the link liveness watchdog
  if (linkLivenessTimer) {
    clearInterval(linkLivenessTimer);
    linkLivenessTimer = null;
  }

  // Reset state
  currentTransport = null;
  mavlinkParser = null;

  console.log('[Shutdown] cleanup complete');

  try {
    // Last, so a step that hangs is still on record in the session log.
    shutdownLogger();
  } catch (err) {
    console.warn('[Shutdown] Error shutting down logger:', err);
  }
}
