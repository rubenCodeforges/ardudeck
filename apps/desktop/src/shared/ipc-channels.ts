/**
 * IPC Channel definitions for main<->renderer communication
 */

import type { UserUnitPreferences } from './user-units.js';
import type { FirmwareSource } from './firmware-types.js';

export const IPC_CHANNELS = {
  // Port management
  COMMS_LIST_PORTS: 'comms:list-ports',
  COMMS_SCAN_PORTS: 'comms:scan-ports',
  COMMS_CONNECT: 'comms:connect',
  COMMS_DISCONNECT: 'comms:disconnect',
  COMMS_NEW_PORT: 'comms:new-port',
  COMMS_START_PORT_WATCH: 'comms:start-port-watch',
  COMMS_STOP_PORT_WATCH: 'comms:stop-port-watch',

  // Link Doctor: identify what a serial port is actually speaking, and
  // configure ELRS TX modules over USB (CRSF parameter protocol).
  /** Renderer → main: sample a port at a baud rate and classify the stream. */
  LINKDOCTOR_PROBE: 'linkdoctor:probe',
  /** Renderer → main: listen briefly on a UDP port for a broadcasting radio (ELRS TX Backpack). */
  LINKDOCTOR_PROBE_UDP: 'linkdoctor:probe-udp',
  /** Main → renderer: stream diagnosis attached to a failed connect. */
  CONNECTION_DIAGNOSIS: 'connection:diagnosis',
  /** Renderer → main: detect an ELRS TX module on a port. */
  ELRS_DETECT: 'elrs:detect',
  /** Renderer → main: change the module's Link Mode (retries until it sticks). */
  ELRS_SET_LINK_MODE: 'elrs:set-link-mode',
  /** Renderer → main: cancel an in-flight link mode change. */
  ELRS_CANCEL: 'elrs:cancel',
  /** Main → renderer: progress events while changing link mode. */
  ELRS_PROGRESS: 'elrs:progress',

  // wfb-ng dongle receiver (OpenIPC / RunCam WiFiLink direct reception)
  /** Renderer → main: dongle / receiver / gs.key / running status snapshot. */
  WFBNG_STATUS: 'wfbng:status',
  /** Renderer → main: pick a gs.key file via dialog and import it. */
  WFBNG_IMPORT_KEY: 'wfbng:import-key',
  /** Renderer → main: set receiver channel / bandwidth. */
  WFBNG_SET_OPTIONS: 'wfbng:set-options',
  /** Renderer → main: download the receiver component from release assets. */
  WFBNG_INSTALL: 'wfbng:install',
  /** Renderer → main: this machine's LAN IPs (for the PC-forward instructions). */
  WFBNG_LOCAL_IPS: 'wfbng:local-ips',

  // Multi-vehicle connection registry (transports x vehicles)
  COMMS_LIST_TRANSPORTS: 'comms:list-transports',
  COMMS_LIST_VEHICLES: 'comms:list-vehicles',
  COMMS_SET_ACTIVE: 'comms:set-active',
  /** Main → renderer: the active vehicle changed (broadcast so every window,
      e.g. the 3D world pop-out, follows the same selection as the main view). */
  COMMS_ACTIVE_CHANGED: 'comms:active-changed',
  /** Renderer → main: the fleet formations map changed; main relays it to every
      window so the fleet strip and the 3D world pop-out show the same groups. */
  COMMS_SET_FORMATIONS: 'comms:set-formations',
  /** Main → renderer: the fleet formations map changed (broadcast to all windows). */
  COMMS_FORMATIONS_CHANGED: 'comms:formations-changed',
  /** Renderer → main: fetch the last-known formations map (hydrates a late window). */
  COMMS_GET_FORMATIONS: 'comms:get-formations',
  /** Renderer → main: attach an extra background MAVLink transport. */
  COMMS_ADD_TRANSPORT: 'comms:add-transport',
  /** Renderer → main: detach a background transport (refuses the primary). */
  COMMS_REMOVE_TRANSPORT: 'comms:remove-transport',
  /** Renderer → main: connect to an orchestration server (MAVLink passthrough). */
  COMMS_ADD_ORCHESTRATION_LINK: 'comms:add-orchestration-link',
  /** Renderer → main: submit a group intent to an orchestration link. */
  COMMS_SUBMIT_INTENT: 'comms:submit-intent',
  /** Main → renderer: orchestration server welcome / control-plane updates. */
  COMMS_ORCHESTRATION_STATUS: 'comms:orchestration-status',
  /** Renderer → main: send a command to a specific vehicle (by vehicleKey). */
  MAVLINK_VEHICLE_COMMAND: 'mavlink:vehicle-command',
  /** Renderer → main: upload a mission to a specific vehicle (by vehicleKey). */
  MISSION_UPLOAD_TO_VEHICLE: 'mission:upload-to-vehicle',
  /** Main → renderer: per-vehicle mission upload progress. */
  MISSION_VEHICLE_PROGRESS: 'mission:vehicle-progress',
  /** Main → renderer: a new (sysid, compid) was seen on a transport. */
  COMMS_VEHICLE_DISCOVERED: 'comms:vehicle-discovered',
  /** A vehicle using the ArduDeck Vehicle SDK describing what it is and can do. */
  COMMS_VEHICLE_PROFILE: 'comms:vehicle-profile',
  /** Start, accept, cancel or save a calibration the vehicle declared. */
  VEHICLE_CAL_CONTROL: 'vehicle:cal-control',
  VEHICLE_CAL_PROGRESS: 'vehicle:cal-progress',
  VEHICLE_CAL_RESULT: 'vehicle:cal-result',
  /** Main → renderer: a vehicle/transport is going away (session cleared). */
  COMMS_VEHICLE_LOST: 'comms:vehicle-lost',

  // MAVLink messages
  MAVLINK_PACKET: 'mavlink:packet',
  MAVLINK_PACKET_STREAM_SET: 'mavlink:packet-stream-set',
  MAVLINK_SEND: 'mavlink:send',

  // MAVLink Commands
  MAVLINK_REBOOT: 'mavlink:reboot',
  MAVLINK_RESET_PARAMS: 'mavlink:reset-params',
  MAVLINK_ARM_DISARM: 'mavlink:arm-disarm',
  MAVLINK_SET_MODE: 'mavlink:set-mode',
  MAVLINK_COMMAND_TAKEOFF: 'mavlink:command-takeoff',
  MAVLINK_CHANGE_SPEED: 'mavlink:change-speed',
  MAVLINK_CHANGE_ALTITUDE: 'mavlink:change-altitude',
  MAVLINK_COMMAND_VTOL_TAKEOFF: 'mavlink:command-vtol-takeoff',
  MAVLINK_GOTO: 'mavlink:goto',
  MAVLINK_ORBIT: 'mavlink:orbit',
  MAVLINK_ORBIT_STOP: 'mavlink:orbit-stop',
  MAVLINK_LAND: 'mavlink:land',
  /**
   * Send MAV_CMD_USER_1..5 (commands 31010..31014) via COMMAND_INT, with
   * arbitrary float params + global coordinates. Invokes handlers registered
   * by FC-side Lua scripts (e.g. ArduDeck's orbit script).
   */
  MAVLINK_USER_COMMAND: 'mavlink:user-command',

  // Script installer (FC-side Lua scripts)
  SCRIPT_INSTALLER_GET_MANIFEST: 'script-installer:get-manifest',
  SCRIPT_INSTALLER_GET_SOURCE: 'script-installer:get-source',
  SCRIPT_INSTALLER_RUN_PREFLIGHT: 'script-installer:run-preflight',
  SCRIPT_INSTALLER_BEGIN: 'script-installer:begin',
  SCRIPT_INSTALLER_GRANT_CONSENT: 'script-installer:grant-consent',
  SCRIPT_INSTALLER_APPLY_FIX: 'script-installer:apply-fix',
  SCRIPT_INSTALLER_CANCEL: 'script-installer:cancel',
  SCRIPT_INSTALLER_GET_REGISTRY: 'script-installer:get-registry',
  SCRIPT_INSTALLER_GET_ALL_REGISTRY: 'script-installer:get-all-registry',
  SCRIPT_INSTALLER_UNINSTALL: 'script-installer:uninstall',
  /** Push channel: main → renderer install state updates */
  SCRIPT_INSTALLER_STATE: 'script-installer:state',
  /** Push channel: main → renderer script health changes */
  SCRIPT_HEALTH_CHANGED: 'script-installer:health-changed',
  /** Save the bundled Lua source to a user-chosen path (manual install fallback) */
  SCRIPT_INSTALLER_SAVE_TO_DISK: 'script-installer:save-to-disk',

  // MAVLink-FTP file browser
  /** List a directory on the FC. Returns DirectoryEntry[] or null on failure. */
  MAVLINK_FTP_LIST: 'mavlink-ftp:list',
  /** Download a file from the FC to a user-chosen save path. */
  MAVLINK_FTP_DOWNLOAD: 'mavlink-ftp:download',
  /** Pick a local file via dialog and upload it into a target FC directory. */
  MAVLINK_FTP_UPLOAD: 'mavlink-ftp:upload',
  /** Delete a file or empty directory on the FC. */
  MAVLINK_FTP_DELETE: 'mavlink-ftp:delete',
  /** Rename/move a file or directory on the FC. */
  MAVLINK_FTP_RENAME: 'mavlink-ftp:rename',

  // MAVLink Signing
  MAVLINK_SIGNING_SET_KEY: 'mavlink:signing-set-key',
  MAVLINK_SIGNING_ENABLE: 'mavlink:signing-enable',
  MAVLINK_SIGNING_DISABLE: 'mavlink:signing-disable',
  MAVLINK_SIGNING_GET_STATUS: 'mavlink:signing-get-status',
  MAVLINK_SIGNING_SEND_TO_FC: 'mavlink:signing-send-to-fc',
  MAVLINK_SIGNING_REMOVE_KEY: 'mavlink:signing-remove-key',
  MAVLINK_SIGNING_STATUS: 'mavlink:signing-status',
  // Secure-link compliance: tamper-evident audit log + exportable evidence pack
  MAVLINK_SIGNING_AUDIT_GET: 'mavlink:signing-audit-get',
  MAVLINK_SIGNING_EVIDENCE_EXPORT: 'mavlink:signing-evidence-export',

  // Connection state
  CONNECTION_STATE: 'connection:state',
  CONNECTION_GET_STATE: 'connection:get-state',

  // Console/debug
  CONSOLE_LOG: 'console:log',

  // Telemetry
  TELEMETRY_UPDATE: 'telemetry:update',
  TELEMETRY_BATCH: 'telemetry:batch', // Batched telemetry update for performance
  TELEMETRY_SET_STREAM_RATE: 'telemetry:set-stream-rate', // Change MAVLink stream rate preset
  TELEMETRY_SET_MESSAGE_RATES: 'telemetry:set-message-rates', // Session-only per-message rates (no param writes)
  MSP_PACKET_COUNTS: 'msp:packet-counts', // MSP RX/TX packet counters for toolbar

  // MAVLink Status Messages (STATUSTEXT)
  MAVLINK_STATUSTEXT: 'mavlink:statustext',
  // CAMERA_FEEDBACK (180): one push per photo, never merged into a telemetry batch
  CAMERA_FEEDBACK: 'mavlink:camera-feedback',
  // COMMAND_ACK refusal for an operator-issued nav command (goto/orbit/land):
  // lets the map drop the optimistic target overlay instead of drawing a
  // destination the vehicle refused.
  MAVLINK_COMMAND_REJECTED: 'mavlink:command-rejected',
  // TERRAIN_REPORT (136) per vehicle: whether the FC actually holds terrain
  // data. Gates terrain-relative commands in the UI before they get refused.
  MAVLINK_TERRAIN_STATUS: 'mavlink:terrain-status',

  // Layout management
  LAYOUT_GET_ALL: 'layout:get-all',
  LAYOUT_GET: 'layout:get',
  LAYOUT_SAVE: 'layout:save',
  LAYOUT_DELETE: 'layout:delete',
  LAYOUT_SET_ACTIVE: 'layout:set-active',
  LAYOUT_GET_ACTIVE: 'layout:get-active',
  LAYOUT_EXPORT_FILE: 'layout:export-file',
  LAYOUT_SHARE: 'layout:share',

  // Parameters
  PARAM_REQUEST_ALL: 'param:request-all',
  PARAM_SET: 'param:set',
  PARAM_SET_BATCH: 'param:set-batch',
  PARAM_SET_BATCH_PROGRESS: 'param:set-batch-progress',
  FLEET_PARAMS_READ: 'fleet-params:read',
  FLEET_PARAMS_WRITE: 'fleet-params:write',
  FLEET_PARAMS_PROGRESS: 'fleet-params:progress',
  PARAM_READ_BATCH: 'param:read-batch',
  PARAM_VALUE: 'param:value',
  PARAM_BULK_LOAD: 'param:bulk-load', // FTP fast path: all params in one event
  PARAM_PROGRESS: 'param:progress',
  PARAM_COMPLETE: 'param:complete',
  PARAM_ERROR: 'param:error',
  PARAM_WRITE_FLASH: 'param:write-flash',
  PARAM_SAVE_FILE: 'param:save-file',
  PARAM_LOAD_FILE: 'param:load-file',
  PARAM_SAVE_TO_PATH: 'param:save-to-path',  // Save params to a specific file path (offline mode)
  PARAM_SAVE_AS_FILE: 'param:save-as-file',  // Save params via Save As dialog (offline mode)

  // Parameter history (version control)
  PARAM_HISTORY_SAVE: 'param:history-save',
  PARAM_HISTORY_LIST: 'param:history-list',
  PARAM_HISTORY_RESTORE: 'param:history-restore',
  PARAM_HISTORY_DELETE: 'param:history-delete',

  // Parameter metadata
  PARAM_METADATA_FETCH: 'param:metadata-fetch',
  PARAM_METADATA_RESULT: 'param:metadata-result',

  // Fleet vault (local git repo + GitHub sync)
  FLEET_REPO_STATUS: 'fleet-repo:status',
  FLEET_REPO_SNAPSHOT_PARAMS: 'fleet-repo:snapshot-params',
  FLEET_REPO_SNAPSHOT_MISSION: 'fleet-repo:snapshot-mission',
  FLEET_REPO_SNAPSHOT_AREA: 'fleet-repo:snapshot-area',
  FLEET_REPO_SNAPSHOT_SURVEY_AREA: 'fleet-repo:snapshot-survey-area',
  FLEET_REPO_LIST_SURVEY_AREAS: 'fleet-repo:list-survey-areas',
  FLEET_REPO_READ_SURVEY_AREA: 'fleet-repo:read-survey-area',
  FLEET_REPO_SNAPSHOT_MISSION_DOC: 'fleet-repo:snapshot-mission-doc',
  FLEET_REPO_LIST_MISSION_DOCS: 'fleet-repo:list-mission-docs',
  FLEET_REPO_READ_MISSION_DOC: 'fleet-repo:read-mission-doc',
  FLEET_REPO_HISTORY: 'fleet-repo:history',
  FLEET_REPO_READ_FILE: 'fleet-repo:read-file',
  FLEET_REPO_LIST_UNITS: 'fleet-repo:list-units',
  FLEET_REPO_LIST_SITES: 'fleet-repo:list-sites',
  FLEET_REPO_OPEN_DIR: 'fleet-repo:open-dir',
  FLEET_REPO_GH_DEVICE_START: 'fleet-repo:gh-device-start',
  FLEET_REPO_GH_DEVICE_POLL: 'fleet-repo:gh-device-poll',
  FLEET_REPO_GH_SET_TOKEN: 'fleet-repo:gh-set-token',
  FLEET_REPO_GH_DISCONNECT: 'fleet-repo:gh-disconnect',
  FLEET_REPO_GH_CREATE_REPO: 'fleet-repo:gh-create-repo',
  FLEET_REPO_GH_SYNC: 'fleet-repo:gh-sync',
  FLEET_REPO_SET_CUSTOM_REMOTE: 'fleet-repo:set-custom-remote',
  FLEET_REPO_SET_AUTO_SYNC: 'fleet-repo:set-auto-sync',
  FLEET_REPO_RENAME_UNIT: 'fleet-repo:rename-unit',
  FLEET_REPO_DELETE_UNIT: 'fleet-repo:delete-unit',
  FLEET_REPO_LINK_UNIT: 'fleet-repo:link-unit',
  FLEET_REPO_GH_LIST_REPOS: 'fleet-repo:gh-list-repos',
  FLEET_REPO_GH_USE_EXISTING: 'fleet-repo:gh-use-existing',
  FLEET_REPO_SHARE_MISSION: 'fleet-repo:share-mission',
  FLEET_REPO_PENDING_SHARES: 'fleet-repo:pending-shares',
  FLEET_REPO_DISMISS_SHARE: 'fleet-repo:dismiss-share',
  FLEET_REPO_SHARE_IDENTITY: 'fleet-repo:share-identity',
  FLEET_REPO_SYNCED: 'fleet-repo:synced',
  MISSION_PACKAGE_SAVE: 'mission-package:save',
  HAZARDS_LIST: 'hazards:list',
  HAZARDS_STATUS: 'hazards:status',
  HAZARDS_SET_PIN: 'hazards:set-pin',
  HAZARDS_UNLOCK: 'hazards:unlock',
  HAZARDS_RELOCK: 'hazards:relock',
  HAZARDS_ADD: 'hazards:add',
  HAZARDS_REMOVE: 'hazards:remove',
  HAZARDS_OVERRIDE: 'hazards:override',
  HAZARDS_EXPORT: 'hazards:export',
  HAZARDS_IMPORT: 'hazards:import',
  HAZARDS_CHANGED: 'hazards:changed',
  // Production line (golden models, bays, QA runs, birth certificates)
  PRODUCTION_LIST_MODELS: 'production:list-models',
  PRODUCTION_SAVE_MODEL: 'production:save-model',
  PRODUCTION_UPDATE_RULES: 'production:update-rules',
  PRODUCTION_DELETE_MODEL: 'production:delete-model',
  PRODUCTION_ATTACH_FIRMWARE: 'production:attach-firmware',
  PRODUCTION_CAPTURE_FILE: 'production:capture-file',
  PRODUCTION_CAPTURE_VAULT: 'production:capture-vault',
  PRODUCTION_LIST_RUNS: 'production:list-runs',
  PRODUCTION_GET_STATION: 'production:get-station',
  PRODUCTION_SET_STATION: 'production:set-station',
  PRODUCTION_VAULT_CHANGED: 'production:vault-changed', // Event from main
  PRODUCTION_BAYS_START: 'production:bays-start',
  PRODUCTION_BAYS_STOP: 'production:bays-stop',
  PRODUCTION_BAYS_LIST: 'production:bays-list',
  PRODUCTION_BAYS_STATE: 'production:bays-state', // Event from main
  PRODUCTION_BAY_ADD_TCP: 'production:bay-add-tcp',
  PRODUCTION_BAY_REMOVE: 'production:bay-remove',
  PRODUCTION_UNIGNORE_PORTS: 'production:unignore-ports',
  PRODUCTION_BAY_SET_MODEL: 'production:bay-set-model',
  PRODUCTION_BAY_SET_MODEL_ALL: 'production:bay-set-model-all',
  PRODUCTION_BAY_PREVIEW: 'production:bay-preview',
  PRODUCTION_GRANT_CONSENT: 'production:grant-consent',
  PRODUCTION_BAY_PREPARE: 'production:bay-prepare',
  PRODUCTION_BAY_FLASH: 'production:bay-flash',
  PRODUCTION_BAY_RESET: 'production:bay-reset',
  PRODUCTION_BAY_REBOOT: 'production:bay-reboot',
  PRODUCTION_BAY_CAL_START: 'production:bay-cal-start',
  PRODUCTION_BAY_CAL_CONFIRM: 'production:bay-cal-confirm',
  PRODUCTION_BAY_CAL_CANCEL: 'production:bay-cal-cancel',
  PRODUCTION_BAY_QA: 'production:bay-qa',
  PRODUCTION_BAY_SUBMIT: 'production:bay-submit',
  PRODUCTION_BAY_CAPTURE: 'production:bay-capture',

  // Mission planning
  MISSION_DOWNLOAD: 'mission:download',
  MISSION_UPLOAD: 'mission:upload',
  MISSION_CLEAR: 'mission:clear',
  MISSION_SET_CURRENT: 'mission:set-current',
  MISSION_ITEM: 'mission:item',
  MISSION_PROGRESS: 'mission:progress',
  MISSION_COMPLETE: 'mission:complete',
  MISSION_UPLOAD_COMPLETE: 'mission:upload-complete',
  MISSION_CLEAR_COMPLETE: 'mission:clear-complete',
  MISSION_ERROR: 'mission:error',
  MISSION_NO_SPACE: 'mission:no-space',
  MISSION_CURRENT: 'mission:current',
  MISSION_REACHED: 'mission:reached',
  MISSION_SAVE_FILE: 'mission:save-file',
  MISSION_LOAD_FILE: 'mission:load-file',
  MISSION_IMPORT_AREA: 'mission:import-area',
  GUIDES_IMPORT_FILE: 'guides:import-file',
  GUIDES_EXPORT_FILE: 'guides:export-file',
  /** Renderer -> main: folder picker for cargos (host.files.pickFolder). */
  DIALOG_PICK_FOLDER: 'dialog:pick-folder',
  DIALOG_SAVE_HTML_AS_PDF: 'dialog:save-html-as-pdf',
  /**
   * Cross-window mission mirror. The primary (main) window publishes a full
   * snapshot of its mission store (items + groups + home + fcSeqOffset) on this
   * channel; main caches the latest and re-broadcasts it to every DETACHED
   * window so pop-outs (map, 3D world) render locally-authored / file-loaded /
   * survey missions, not just FC downloads.
   */
  MISSION_MIRROR: 'mission:mirror',
  /** Detached → main invoke: fetch the last cached mission mirror on mount. */
  MISSION_MIRROR_REQUEST: 'mission:mirror-request',
  /** Markers, guides and camera photos (primary window -> main -> Remote Deck). */
  MAP_OVERLAYS_MIRROR: 'map-overlays:mirror',
  MAP_OVERLAYS_MIRROR_REQUEST: 'map-overlays:mirror-request',
  /**
   * Live view-settings mirror (primary window → main → remote phones & other windows).
   * Publishes SVT/HUD camera-store settings, Fighter HUD config, map instrument
   * display preferences, and theme/unit display preferences whenever they change.
   */
  VIEW_SETTINGS_MIRROR: 'view-settings:mirror',
  /** Pull the latest cached view-settings mirror on mount / reconnect. */
  VIEW_SETTINGS_MIRROR_REQUEST: 'view-settings:mirror-request',

  // Geofencing (mission_type = FENCE)
  FENCE_DOWNLOAD: 'fence:download',
  FENCE_UPLOAD: 'fence:upload',
  FENCE_CLEAR: 'fence:clear',
  FENCE_ITEM: 'fence:item',
  FENCE_PROGRESS: 'fence:progress',
  FENCE_COMPLETE: 'fence:complete',
  FENCE_UPLOAD_COMPLETE: 'fence:upload-complete',
  FENCE_CLEAR_COMPLETE: 'fence:clear-complete',
  FENCE_ERROR: 'fence:error',
  FENCE_STATUS: 'fence:status',
  FENCE_SAVE_FILE: 'fence:save-file',
  FENCE_LOAD_FILE: 'fence:load-file',

  // Rally points (mission_type = RALLY)
  RALLY_DOWNLOAD: 'rally:download',
  RALLY_UPLOAD: 'rally:upload',
  RALLY_CLEAR: 'rally:clear',
  RALLY_ITEM: 'rally:item',
  RALLY_PROGRESS: 'rally:progress',
  RALLY_COMPLETE: 'rally:complete',
  RALLY_UPLOAD_COMPLETE: 'rally:upload-complete',
  RALLY_CLEAR_COMPLETE: 'rally:clear-complete',
  RALLY_ERROR: 'rally:error',
  RALLY_SAVE_FILE: 'rally:save-file',
  RALLY_LOAD_FILE: 'rally:load-file',

  I18N_GET_LANGUAGE: 'i18n:get-language',
  I18N_SET_LANGUAGE: 'i18n:set-language',
  I18N_LANGUAGE_CHANGED: 'i18n:language-changed',

  // Settings/Vehicle profiles
  SETTINGS_GET: 'settings:get',
  REMOTE_DECK_START: 'remote-deck:start',
  REMOTE_DECK_STOP: 'remote-deck:stop',
  REMOTE_DECK_STATUS: 'remote-deck:status',
  REMOTE_DECK_KICK: 'remote-deck:kick',
  REMOTE_DECK_STATUS_CHANGED: 'remote-deck:status-changed',
  REMOTE_DECK_LAYOUT: 'remote-deck:layout',
  REMOTE_DECK_LAYOUT_GET: 'remote-deck:layout-get',
  SETTINGS_SAVE: 'settings:save',

  // Simulator authored obstacles (persisted per test site)
  SIM_OBSTACLES_GET: 'sim-obstacles:get',
  SIM_OBSTACLES_SAVE: 'sim-obstacles:save',

  // Firmware flash
  EDGETX_SCAN: 'edgetx:scan',
  EDGETX_INSTALL: 'edgetx:install',
  EDGETX_REMOVE: 'edgetx:remove',
  EDGETX_PROGRESS: 'edgetx:progress',
  EDGETX_HUD_CONFIG_GET: 'edgetx:hud-config-get',
  EDGETX_HUD_CONFIG_REGEN: 'edgetx:hud-config-regen',
  EDGETX_HUD_CONFIG_SUGGEST: 'edgetx:hud-config-suggest',
  RADIO_HUD_SONAR_INSTALL: 'radio-hud:sonar-install',
  RADIO_HUD_SONAR_PROGRESS: 'radio-hud:sonar-progress',
  EDGETX_HUD_CONFIG_WRITE: 'edgetx:hud-config-write',
  EDGETX_EJECT: 'edgetx:eject',
  EDGETX_HUD_MAPS_WRITE: 'edgetx:hud-maps-write',
  EDGETX_MODELS_LIST: 'edgetx:models-list',
  EDGETX_FW_CHECK: 'edgetx:fw-check',
  EDGETX_FW_PREPARE: 'edgetx:fw-prepare',
  EDGETX_FW_WRITE: 'edgetx:fw-write',
  EDGETX_FW_SDCARD: 'edgetx:fw-sdcard',
  EDGETX_FW_CANCEL: 'edgetx:fw-cancel',
  EDGETX_FW_PROGRESS: 'edgetx:fw-progress',

  // ExpressLRS updater
  ELRS_CATALOG: 'elrs-update:catalog',
  ELRS_FETCH_FIRMWARE: 'elrs-update:fetch-firmware',
  ELRS_FIND_WIFI: 'elrs-update:find-wifi',
  ELRS_READ_USB: 'elrs-update:read-usb',
  ELRS_UPDATE: 'elrs-update:update',
  ELRS_FC_LEFT_OVER: 'elrs-update:fc-left-over',
  ELRS_FC_PUT_BACK: 'elrs-update:fc-put-back',
  ELRS_SAVE_FILE: 'elrs-update:save-file',
  ELRS_UPDATE_CANCEL: 'elrs-update:cancel',
  ELRS_UPDATE_PROGRESS: 'elrs-update:progress',

  // Voice announcer (desktop): pre-generated phrase wavs shared with the
  // EdgeTX widget bundle
  VOICE_GET_WAV: 'voice:get-wav',
  FIRMWARE_DETECT_BOARD: 'firmware:detect-board',
  FIRMWARE_FETCH_MANIFEST: 'firmware:fetch-manifest',
  FIRMWARE_FETCH_BOARDS: 'firmware:fetch-boards',
  FIRMWARE_FETCH_VERSIONS: 'firmware:fetch-versions',
  FIRMWARE_DOWNLOAD: 'firmware:download',
  FIRMWARE_FLASH: 'firmware:flash',
  FIRMWARE_ABORT: 'firmware:abort',
  FIRMWARE_PROGRESS: 'firmware:progress',
  FIRMWARE_COMPLETE: 'firmware:complete',
  FIRMWARE_ERROR: 'firmware:error',
  FIRMWARE_SELECT_FILE: 'firmware:select-file',
  FIRMWARE_ENTER_BOOTLOADER: 'firmware:enter-bootloader',
  FIRMWARE_LIST_PORTS: 'firmware:list-ports',
  FIRMWARE_PROBE_STM32: 'firmware:probe-stm32',
  FIRMWARE_QUERY_MAVLINK: 'firmware:query-mavlink',
  FIRMWARE_QUERY_MSP: 'firmware:query-msp',
  FIRMWARE_AUTO_DETECT: 'firmware:auto-detect',

  // ArduPilot Custom Firmware Builder (custom.ardupilot.org)
  CUSTOM_BUILD_VERSIONS: 'custom-build:versions',
  CUSTOM_BUILD_BOARDS: 'custom-build:boards',
  CUSTOM_BUILD_FEATURES: 'custom-build:features',
  CUSTOM_BUILD_SUBMIT: 'custom-build:submit',
  CUSTOM_BUILD_STATUS: 'custom-build:status',
  CUSTOM_BUILD_LOGS: 'custom-build:logs',
  CUSTOM_BUILD_DOWNLOAD: 'custom-build:download',

  // ESP32 flashing
  ESP32_DETECT: 'esp32:detect',
  ESP32_FLASH: 'esp32:flash',
  ESP32_FLASH_TEMPLATE: 'esp32:flash-template',
  ESP32_CHECK_ESPTOOL: 'esp32:check-esptool',
  ESP32_DOWNLOAD_ESPTOOL: 'esp32:download-esptool',
  FLASH_CLOSE_HELD: 'flash:close-held',
  FLASH_QUIT_ANYWAY: 'flash:quit-anyway',

  // ArduDeck instrument displays (hardware/esp32-display)
  COCKPIT_HELLO: 'cockpit:hello',
  COCKPIT_SET: 'cockpit:set',
  COCKPIT_IDENTIFY: 'cockpit:identify',
  COCKPIT_PAIR: 'cockpit:pair',
  BOARD_FIRMWARE: 'board:firmware',
  INSTRUMENT_DISPLAY_HELLO: 'instrument-display:hello',
  INSTRUMENT_DISPLAY_SET: 'instrument-display:set',
  INSTRUMENT_DISPLAY_IDENTIFY: 'instrument-display:identify',
  INSTRUMENT_DISPLAY_TEST: 'instrument-display:test',
  INSTRUMENT_DISPLAY_SCAN_WIFI: 'instrument-display:scan-wifi',
  INSTRUMENT_DISPLAY_WIFI_TEST: 'instrument-display:wifi-test',
  INSTRUMENT_DISPLAY_SHOW: 'instrument-display:show',
  INSTRUMENT_DISPLAY_PAGE: 'instrument-display:page',
  USB_DEVICE_CHANGED: 'usb:device-changed',
  USB_WATCH_START: 'usb:watch-start',
  INSTRUMENT_DISPLAY_ALERT: 'instrument-display:alert',
  INSTRUMENT_DISPLAY_FIRMWARE: 'instrument-display:firmware',
  INSTRUMENT_DISPLAY_HOUSINGS: 'instrument-display:housings',
  INSTRUMENT_DISPLAY_HOUSING_FILE: 'instrument-display:housing-file',
  INSTRUMENT_DISPLAY_HOUSING_SAVE: 'instrument-display:housing-save',
  INSTRUMENT_DISPLAY_USB_FEED: 'instrument-display:usb-feed',
  FC_OSD_START: 'fc-osd:start',
  FC_OSD_STOP: 'fc-osd:stop',
  FC_OSD_STATUS: 'fc-osd:status',
  FC_OSD_FRAME: 'fc-osd:frame',
  FC_OSD_CHANGED: 'fc-osd:changed',
  INSTRUMENT_DISPLAY_ROI: 'instrument-display:roi',
  INSTRUMENT_DISPLAY_MISSION: 'instrument-display:mission',
  DOOM_FIRMWARE: 'doom:firmware',
  DOOM_GAME_DATA: 'doom:game-data',
  DOOM_PREPARE: 'doom:prepare',
  DOOM_PROGRESS: 'doom:progress',
  DOOM_FLASH: 'doom:flash',
  DOOM_WAD: 'doom:wad',
  DOOM_OPEN: 'doom:open',
  DOOM_SEND: 'doom:send',
  DOOM_CLOSE: 'doom:close',
  DOOM_FRAME: 'doom:frame',

  // DroneBridge ESP32
  DRONEBRIDGE_DETECT: 'dronebridge:detect',
  DRONEBRIDGE_DETECTED: 'dronebridge:detected',
  DRONEBRIDGE_DIAGNOSE: 'dronebridge:diagnose',
  DRONEBRIDGE_GET_INFO: 'dronebridge:get-info',
  DRONEBRIDGE_GET_STATS: 'dronebridge:get-stats',
  DRONEBRIDGE_GET_SETTINGS: 'dronebridge:get-settings',
  DRONEBRIDGE_UPDATE_SETTINGS: 'dronebridge:update-settings',
  // Camera settings over SSH (RunCam WiFiLink)
  CAMERA_SETTINGS_DISCOVER: 'camera-settings:discover',
  CAMERA_SETTINGS_CONNECT: 'camera-settings:connect',
  CAMERA_SETTINGS_REFRESH: 'camera-settings:refresh',
  CAMERA_SETTINGS_APPLY: 'camera-settings:apply',
  CAMERA_SETTINGS_DISCONNECT: 'camera-settings:disconnect',
  DRONEBRIDGE_GET_CLIENTS: 'dronebridge:get-clients',
  DRONEBRIDGE_ADD_UDP_CLIENT: 'dronebridge:add-udp-client',
  DRONEBRIDGE_CLEAR_UDP_CLIENTS: 'dronebridge:clear-udp-clients',
  DRONEBRIDGE_READ_SERIAL: 'dronebridge:read-serial',
  DRONEBRIDGE_READ_SERIAL_RESET: 'dronebridge:read-serial-reset',

  // MAVLink forwarding tee (mobile second-screen / secondary GCS)
  MAVLINK_FORWARD_START: 'mavlink-forward:start',
  MAVLINK_FORWARD_STOP: 'mavlink-forward:stop',
  MAVLINK_FORWARD_STATUS: 'mavlink-forward:status',
  PHONE_PAIR_START: 'phone-pair:start',
  PHONE_PAIR_STOP: 'phone-pair:stop',
  PHONE_PAIR_STATUS: 'phone-pair:status',
  PHONE_PAIR_SET_COMMANDS: 'phone-pair:set-commands',
  PHONE_PAIR_KICK: 'phone-pair:kick',
  PHONE_PAIR_APPROVE: 'phone-pair:approve',
  PHONE_PAIR_DENY: 'phone-pair:deny',
  /** Renderer -> main (send): the markers and guides paired phones should show. */
  PHONE_PAIR_GUIDES: 'phone-pair:guides',
  PHONE_PAIR_STATUS_CHANGED: 'phone-pair:status-changed',
  LINK_NEARBY_WATCH: 'link-nearby:watch',
  LINK_NEARBY_UNWATCH: 'link-nearby:unwatch',
  LINK_NEARBY_CHANGED: 'link-nearby:changed',
  LINK_JOIN: 'link:join',
  LINK_JOIN_CANCEL: 'link:join-cancel',
  LINK_JOIN_CONFIRM: 'link:join-confirm',
  LINK_CLIENT_STATUS: 'link:client-status',
  LINK_CLIENT_CHANGED: 'link:client-changed',
  // One vehicle over several links (SiK, mLRS, LTE): status pushes, switch events, manual primary
  LINK_BOND_STATUS: 'link-bond:status',
  LINK_BOND_CHANGED: 'link-bond:changed',
  LINK_BOND_EVENT: 'link-bond:event',
  LINK_BOND_PIN: 'link-bond:pin',

  // Rendered 3D views (sim world, synthetic vision) published over RTSP for external readers
  CANVAS_STREAM_START: 'canvas-stream:start',
  CANVAS_STREAM_STOP: 'canvas-stream:stop',
  CANVAS_STREAM_STATUS: 'canvas-stream:status',
  // The Vision stream renders in its own hidden window, so nothing drawn over a panel reaches it
  VISION_STREAM_OPEN: 'vision-stream:open',
  VISION_STREAM_CLOSE: 'vision-stream:close',
  VISION_STREAM_REPORT: 'vision-stream:report',
  VISION_STREAM_GET: 'vision-stream:get',
  VISION_STREAM_CHANGED: 'vision-stream:changed',

  // MSP Connection (Betaflight/iNav/Cleanflight)
  MSP_CONNECT: 'msp:connect',
  MSP_DISCONNECT: 'msp:disconnect',
  MSP_CONNECTION_STATE: 'msp:connection-state',

  // MSP Telemetry
  MSP_TELEMETRY_UPDATE: 'msp:telemetry-update',
  MSP_START_TELEMETRY: 'msp:start-telemetry',
  MSP_STOP_TELEMETRY: 'msp:stop-telemetry',
  MSP_START_GPS_SENDER: 'msp:start-gps-sender',
  MSP_STOP_GPS_SENDER: 'msp:stop-gps-sender',

  // MSP Configuration
  MSP_GET_STATUS: 'msp:get-status',
  MSP_GET_ATTITUDE: 'msp:get-attitude',
  MSP_GET_ANALOG: 'msp:get-analog',
  MSP_GET_RC: 'msp:get-rc',
  MSP_GET_MOTOR: 'msp:get-motor',
  MSP_GET_GPS: 'msp:get-gps',
  MSP_GET_PID: 'msp:get-pid',
  MSP_SET_PID: 'msp:set-pid',
  MSP_GET_RC_TUNING: 'msp:get-rc-tuning',
  MSP_SET_RC_TUNING: 'msp:set-rc-tuning',
  MSP_GET_MODE_RANGES: 'msp:get-mode-ranges',
  MSP_SET_MODE_RANGE: 'msp:set-mode-range',
  MSP_GET_FEATURES: 'msp:get-features',
  MSP_SET_FEATURES: 'msp:set-features',
  MSP_GET_MIXER_CONFIG: 'msp:get-mixer-config',
  MSP_SET_MIXER_CONFIG: 'msp:set-mixer-config',
  // iNav-specific mixer config (proper MSP2 commands for platform type)
  MSP_GET_INAV_MIXER_CONFIG: 'msp:get-inav-mixer-config',
  MSP_SET_INAV_PLATFORM_TYPE: 'msp:set-inav-platform-type',
  MSP_CONFIG_UPDATE: 'msp:config-update',

  // MSP Servo Configuration (iNav)
  MSP_GET_SERVO_CONFIGS: 'msp:get-servo-configs',
  MSP_SET_SERVO_CONFIG: 'msp:set-servo-config',
  MSP_SAVE_SERVO_CLI: 'msp:save-servo-cli', // CLI fallback for old iNav
  MSP_GET_SERVO_VALUES: 'msp:get-servo-values',
  MSP_GET_SERVO_MIXER: 'msp:get-servo-mixer',
  MSP_SET_SERVO_MIXER: 'msp:set-servo-mixer',
  MSP_SET_SERVO_MIXER_ALL: 'msp:set-servo-mixer-all',
  MSP_GET_SERVO_CONFIG_MODE: 'msp:get-servo-config-mode', // Check if using CLI fallback + valid ranges
  MSP_GET_MOTOR_MIXER: 'msp:get-motor-mixer', // MSP motor mixer (modern boards)
  MSP_SET_MOTOR_MIXER: 'msp:set-motor-mixer', // MSP motor mixer (modern boards)
  MSP_SET_MOTOR_MIXER_CLI: 'msp:set-motor-mixer-cli', // CLI mmix for legacy iNav boards
  MSP_SET_SERVO_MIXER_CLI: 'msp:set-servo-mixer-cli', // CLI smix for legacy iNav boards
  MSP_READ_SMIX_CLI: 'msp:read-smix-cli', // Read smix via CLI for preset detection
  MSP_READ_MMIX_CLI: 'msp:read-mmix-cli', // Read mmix via CLI for verification

  // MSP Waypoint/Mission (iNav)
  MSP_GET_WAYPOINTS: 'msp:get-waypoints',       // Read all waypoints from FC
  MSP_SET_WAYPOINT: 'msp:set-waypoint',         // Write single waypoint to FC
  MSP_SAVE_WAYPOINTS: 'msp:save-waypoints',     // Save mission to EEPROM
  MSP_CLEAR_WAYPOINTS: 'msp:clear-waypoints',   // Clear all waypoints
  MSP_GET_MISSION_INFO: 'msp:get-mission-info', // Get mission info (count, validity)

  // MSP Navigation Settings (iNav)
  MSP_GET_NAV_CONFIG: 'msp:get-nav-config',
  MSP_SET_NAV_CONFIG: 'msp:set-nav-config',
  MSP_GET_GPS_CONFIG: 'msp:get-gps-config',
  MSP_SET_GPS_CONFIG: 'msp:set-gps-config',

  // MSP Failsafe Configuration
  MSP_GET_FAILSAFE_CONFIG: 'msp:get-failsafe-config',
  MSP_SET_FAILSAFE_CONFIG: 'msp:set-failsafe-config',

  // MSP GPS Rescue Configuration (Betaflight)
  MSP_GET_GPS_RESCUE: 'msp:get-gps-rescue',
  MSP_SET_GPS_RESCUE: 'msp:set-gps-rescue',
  MSP_GET_GPS_RESCUE_PIDS: 'msp:get-gps-rescue-pids',
  MSP_SET_GPS_RESCUE_PIDS: 'msp:set-gps-rescue-pids',

  // MSP Filter Configuration (Betaflight)
  MSP_GET_FILTER_CONFIG: 'msp:get-filter-config',
  MSP_SET_FILTER_CONFIG: 'msp:set-filter-config',

  // MSP VTX Configuration
  MSP_GET_VTX_CONFIG: 'msp:get-vtx-config',
  MSP_SET_VTX_CONFIG: 'msp:set-vtx-config',

  // MSP OSD Configuration
  MSP_GET_OSD_CONFIG: 'msp:get-osd-config',
  MSP_SET_OSD_CONFIG: 'msp:set-osd-config',
  MSP_UPLOAD_OSD_FONT: 'msp:upload-osd-font',

  // MSP RX Configuration
  MSP_GET_RX_CONFIG: 'msp:get-rx-config',
  MSP_SET_RX_CONFIG: 'msp:set-rx-config',

  // MSP Serial Port Configuration
  MSP_GET_SERIAL_CONFIG: 'msp:get-serial-config',
  MSP_SET_SERIAL_CONFIG: 'msp:set-serial-config',

  // MSP RX Map (channel mapping)
  MSP_GET_RX_MAP: 'msp:get-rx-map',
  MSP_SET_RX_MAP: 'msp:set-rx-map',

  // MSP RC Deadband
  MSP_GET_RC_DEADBAND: 'msp:get-rc-deadband',
  MSP_SET_RC_DEADBAND: 'msp:set-rc-deadband',

  // MSP Generic Settings API (read/write any CLI setting via MSP)
  MSP_GET_SETTING: 'msp:get-setting',
  MSP_SET_SETTING: 'msp:set-setting',
  MSP_GET_SETTINGS: 'msp:get-settings',
  MSP_SET_SETTINGS: 'msp:set-settings',
  MSP_LAST_WRITE_ERROR: 'msp:last-write-error',
  MSP_GET_SETTING_RANGES: 'msp:get-setting-ranges',

  // MSP Commands
  MSP_SAVE_EEPROM: 'msp:save-eeprom',
  MSP_CALIBRATE_ACC: 'msp:calibrate-acc',
  MSP_CALIBRATE_MAG: 'msp:calibrate-mag',
  MSP_REBOOT: 'msp:reboot',

  // MSP RC Control (GCS arm/disarm, mode switching)
  MSP_SET_RAW_RC: 'msp:set-raw-rc',       // Send RC channel values to FC
  MSP_GET_ACTIVE_BOXES: 'msp:get-active-boxes', // Get active mode boxes (bitmask)
  MSP_GET_BOX_NAMES: 'msp:get-box-names',       // Get mode names (dynamic, from FC)
  MSP_GET_BOX_IDS: 'msp:get-box-ids',           // Get permanent box IDs (dynamic, from FC)

  // Reconnection control (for expected reboots)
  RECONNECT_CANCEL: 'reconnect:cancel',

  // MSP Progress/Status
  MSP_PROGRESS: 'msp:progress',
  MSP_ERROR: 'msp:error',

  // CLI Terminal (iNav/Betaflight raw CLI access)
  CLI_ENTER_MODE: 'cli:enter-mode',
  CLI_EXIT_MODE: 'cli:exit-mode',
  CLI_SEND_COMMAND: 'cli:send-command',
  CLI_SEND_RAW: 'cli:send-raw',
  CLI_DATA_RECEIVED: 'cli:data-received',
  CLI_GET_DUMP: 'cli:get-dump',
  CLI_BACKUP: 'cli:backup',
  MSP_MOTOR_TEST: 'msp:motor-test',
  MSP_READ_SETTING_SET: 'msp:read-setting-set',
  MSP_MOTOR_TEST_STATE: 'msp:motor-test-state',
  CLI_RESTORE: 'cli:restore',
  CLI_SAVE_OUTPUT: 'cli:save-output',
  CLI_SAVE_OUTPUT_JSON: 'cli:save-output-json',
  CLI_RESET_ALL_FLAGS: 'cli:reset-all-flags', // Reset ALL CLI mode flags (both cli-handlers and msp-handlers)

  // Driver utilities
  DRIVER_OPEN_BUNDLED: 'driver:open-bundled',

  // SITL Simulator (iNav)
  SITL_START: 'sitl:start',
  SITL_STOP: 'sitl:stop',
  SITL_STATUS: 'sitl:status',
  SITL_DELETE_EEPROM: 'sitl:delete-eeprom',
  SITL_STDOUT: 'sitl:stdout',
  SITL_STDERR: 'sitl:stderr',
  SITL_ERROR: 'sitl:error',
  SITL_EXIT: 'sitl:exit',

  // ArduPilot SITL
  ARDUPILOT_SITL_START: 'ardupilot-sitl:start',
  ARDUPILOT_SITL_STOP: 'ardupilot-sitl:stop',
  ARDUPILOT_SITL_STATUS: 'ardupilot-sitl:status',
  ARDUPILOT_SITL_DOWNLOAD: 'ardupilot-sitl:download',
  ARDUPILOT_SITL_DOWNLOAD_PROGRESS: 'ardupilot-sitl:download-progress',
  ARDUPILOT_SITL_CHECK_BINARY: 'ardupilot-sitl:check-binary',
  ARDUPILOT_SITL_CHECK_PLATFORM: 'ardupilot-sitl:check-platform',
  ARDUPILOT_SITL_STDOUT: 'ardupilot-sitl:stdout',
  ARDUPILOT_SITL_STDERR: 'ardupilot-sitl:stderr',
  ARDUPILOT_SITL_ERROR: 'ardupilot-sitl:error',
  ARDUPILOT_SITL_EXIT: 'ardupilot-sitl:exit',
  /**
   * Authoritative "SITL is up, with this config" push, sent on every successful
   * spawn. The renderer cannot derive this on its own: SITL can be started or
   * relaunched by the main process alone (the sim handover endpoint moves the
   * take-off point that way), and without this push the renderer keeps showing
   * the config it last sent rather than the one SITL is actually running.
   */
  ARDUPILOT_SITL_STARTED: 'ardupilot-sitl:started',
  ARDUPILOT_SITL_RC_SEND: 'ardupilot-sitl:rc-send',
  ARDUPILOT_SITL_RC_START: 'ardupilot-sitl:rc-start',
  ARDUPILOT_SITL_RC_STOP: 'ardupilot-sitl:rc-stop',

  // PX4 SITL (mirrors the ArduPilot SITL flow: download a prebuilt bundle, spawn, connect)
  PX4_SITL_START: 'px4-sitl:start',
  PX4_SITL_STOP: 'px4-sitl:stop',
  PX4_SITL_STATUS: 'px4-sitl:status',
  PX4_SITL_DOWNLOAD: 'px4-sitl:download',
  PX4_SITL_DOWNLOAD_PROGRESS: 'px4-sitl:download-progress',
  PX4_SITL_CHECK_BINARY: 'px4-sitl:check-binary',
  PX4_SITL_CHECK_PLATFORM: 'px4-sitl:check-platform',
  PX4_SITL_STDOUT: 'px4-sitl:stdout',
  PX4_SITL_STDERR: 'px4-sitl:stderr',
  PX4_SITL_ERROR: 'px4-sitl:error',
  PX4_SITL_EXIT: 'px4-sitl:exit',
  /** Authoritative "PX4 SITL is up, with this config" push, sent on every successful spawn. */
  PX4_SITL_STARTED: 'px4-sitl:started',

  // ArduPilot SITL swarm (multiple instances → fleet)
  SWARM_SITL_START: 'swarm-sitl:start',
  SWARM_SITL_STOP: 'swarm-sitl:stop',
  SWARM_SITL_STATUS: 'swarm-sitl:status',
  /** Per-instance lifecycle push (spawned / ready / exited) for auto-connect. */
  SWARM_SITL_INSTANCE: 'swarm-sitl:instance',
  /** Combined swarm status push (running flag + instance list). */
  SWARM_SITL_STATE: 'swarm-sitl:state',
  /** Aggregated stdout/stderr line tagged with the originating instance. */
  SWARM_SITL_LOG: 'swarm-sitl:log',
  // Local orchestrator (the invisible multi-vehicle engine: a localhost child
  // process the desktop spawns, like SITL, that manages every link and is reached
  // over one WebSocket).
  ORCHESTRATOR_START: 'orchestrator:start',
  ORCHESTRATOR_STOP: 'orchestrator:stop',
  ORCHESTRATOR_STATUS: 'orchestrator:status',
  /** Replace the source list and restart the engine to apply it. */
  ORCHESTRATOR_SET_SOURCES: 'orchestrator:set-sources',
  /** Combined orchestrator status push (running flag + sources). */
  ORCHESTRATOR_STATE: 'orchestrator:state',
  /** Orchestrator stdout/stderr line. */
  ORCHESTRATOR_LOG: 'orchestrator:log',
  ARDUPILOT_SITL_LIST_FRAMES: 'ardupilot-sitl:list-frames',
  ARDUPILOT_SITL_REFRESH_FRAMES: 'ardupilot-sitl:refresh-frames',

  // SITL custom frames (user-authored JSON physics models)
  ARDUPILOT_SITL_CUSTOM_FRAME_LIST: 'ardupilot-sitl:custom-frame-list',
  ARDUPILOT_SITL_CUSTOM_FRAME_LOAD: 'ardupilot-sitl:custom-frame-load',
  ARDUPILOT_SITL_CUSTOM_FRAME_SAVE: 'ardupilot-sitl:custom-frame-save',
  ARDUPILOT_SITL_CUSTOM_FRAME_DELETE: 'ardupilot-sitl:custom-frame-delete',
  ARDUPILOT_SITL_CUSTOM_FRAME_IMPORT: 'ardupilot-sitl:custom-frame-import',
  ARDUPILOT_SITL_CUSTOM_FRAME_EXPORT: 'ardupilot-sitl:custom-frame-export',

  // Visual Simulators (FlightGear, X-Plane)
  SIMULATOR_DETECT: 'simulator:detect',
  SIMULATOR_BROWSE_FG: 'simulator:browse-fg',
  SIMULATOR_BROWSE_XP: 'simulator:browse-xp',
  SIMULATOR_LAUNCH_FG: 'simulator:launch-fg',
  SIMULATOR_STOP_FG: 'simulator:stop-fg',
  SIMULATOR_FG_STATUS: 'simulator:fg-status',
  SIMULATOR_LAUNCH_XP: 'simulator:launch-xp',
  SIMULATOR_STOP_XP: 'simulator:stop-xp',
  SIMULATOR_XP_STATUS: 'simulator:xp-status',
  // ArduPilot SITL -> FlightGear viewer (external-FDM, no bridge)
  ARDUPILOT_FG_DETECT: 'ardupilot-fg:detect',
  ARDUPILOT_FG_BROWSE: 'ardupilot-fg:browse',
  ARDUPILOT_FG_LAUNCH: 'ardupilot-fg:launch',
  ARDUPILOT_FG_STOP: 'ardupilot-fg:stop',
  ARDUPILOT_FG_STATUS: 'ardupilot-fg:status',
  BRIDGE_START: 'bridge:start',
  BRIDGE_STOP: 'bridge:stop',
  BRIDGE_STATUS: 'bridge:status',

  // Virtual RC Control (for SITL testing)
  VIRTUAL_RC_SET: 'virtual-rc:set',
  VIRTUAL_RC_GET: 'virtual-rc:get',
  VIRTUAL_RC_RESET: 'virtual-rc:reset',

  // Calibration
  // Legacy stream-rate consent. ArduPlane SAVES REQUEST_DATA_STREAM rates into
  // its SR*_ parameters (see shared/stream-rates.ts), so when the modern
  // per-message path yields no telemetry on such a vehicle the pilot is asked
  // before the app changes their configuration.
  TELEMETRY_LEGACY_STREAM_CONSENT_REQUEST: 'telemetry:legacy-stream-consent-request',
  TELEMETRY_LEGACY_STREAM_CONSENT: 'telemetry:legacy-stream-consent',
  CALIBRATION_GET_SENSOR_CONFIG: 'calibration:get-sensor-config',
  CALIBRATION_GET_DATA: 'calibration:get-data',
  CALIBRATION_SET_DATA: 'calibration:set-data',
  CALIBRATION_START: 'calibration:start',
  CALIBRATION_CONFIRM_POSITION: 'calibration:confirm-position',
  CALIBRATION_CANCEL: 'calibration:cancel',
  CALIBRATION_SAVE_PERSISTENT: 'calibration:save-persistent', // Save to bootloader persistent storage (INAV only)
  CALIBRATION_LARGE_VEHICLE_MAGCAL: 'calibration:large-vehicle-magcal', // ArduPilot MAV_CMD_FIXED_MAG_CAL_YAW (42006)
  CALIBRATION_COMPASSMOT_START: 'calibration:compassmot-start', // ArduPilot compass/motor cal (PREFLIGHT_CALIBRATION param6=1)
  CALIBRATION_COMPASSMOT_STOP: 'calibration:compassmot-stop', // Finish compassmot (COMMAND_ACK for PREFLIGHT_CALIBRATION)
  // Per-frame magnetometer coverage for the calibration sphere: which of
  // ArduPilot's 80 geodesic sections have samples yet.
  CALIBRATION_MAG_COVERAGE: 'calibration:mag-coverage',
  CALIBRATION_PROGRESS: 'calibration:progress', // Event from main
  CALIBRATION_COMPLETE: 'calibration:complete', // Event from main
  // Per-board calibration records, kept so a calibration can be proven after
  // the FC reboot instead of assumed.
  CALIBRATION_RECORD_SAVE: 'calibration:record-save',
  CALIBRATION_RECORD_LIST: 'calibration:record-list',
  CALIBRATION_RECORD_VERIFY: 'calibration:record-verify',

  // Motor Test
  MOTOR_TEST_START: 'motor-test:start',
  MOTOR_TEST_STOP: 'motor-test:stop',

  // Servo Test (per-channel pulse via MAV_CMD_DO_SET_SERVO)
  SERVO_TEST_PULSE: 'servo-test:pulse',
  SERVO_TEST_RELEASE: 'servo-test:release',

  // RC Override (synthetic stick input via RC_CHANNELS_OVERRIDE for bench testing)
  RC_OVERRIDE_SET: 'rc-override:set',
  RC_OVERRIDE_RELEASE: 'rc-override:release',
  RC_OVERRIDE_SET_CHANNELS: 'rc-override:set-channels',
  INAV_STICK_CHECK: 'inav-stick:check',
  INAV_STICK_EVENT: 'inav-stick:event',
  JOYSTICK_KEEP_AWAKE: 'joystick:keep-awake',
  APP_IN_FRONT: 'app:in-front',
  APP_IN_FRONT_GET: 'app:in-front-get',

  // Mission Library (offline storage)
  MISSION_LIBRARY_LIST: 'mission-library:list',
  MISSION_LIBRARY_GET: 'mission-library:get',
  MISSION_LIBRARY_SAVE: 'mission-library:save',
  MISSION_LIBRARY_DELETE: 'mission-library:delete',
  MISSION_LIBRARY_DUPLICATE: 'mission-library:duplicate',
  MISSION_LIBRARY_GET_TAGS: 'mission-library:get-tags',
  MISSION_LIBRARY_FLIGHT_LOGS: 'mission-library:flight-logs',
  MISSION_LIBRARY_ADD_LOG: 'mission-library:add-log',
  MISSION_LIBRARY_UPDATE_LOG: 'mission-library:update-log',
  MISSION_LIBRARY_DELETE_LOG: 'mission-library:delete-log',
  MISSION_LIBRARY_EXPORT_FILE: 'mission-library:export-file',
  MISSION_LIBRARY_IMPORT_FILE: 'mission-library:import-file',
  MISSION_LIBRARY_IMPORT_DOC: 'mission-library:import-doc',

  // Saved survey areas: the polygon and generator settings, without waypoints
  SURVEY_AREA_LIST: 'survey-area:list',
  SURVEY_AREA_GET: 'survey-area:get',
  SURVEY_AREA_SAVE: 'survey-area:save',
  SURVEY_AREA_DELETE: 'survey-area:delete',
  SURVEY_AREA_DUPLICATE: 'survey-area:duplicate',
  SURVEY_AREA_GET_TAGS: 'survey-area:get-tags',
  SURVEY_AREA_IMPORT_DOC: 'survey-area:import-doc',
  SURVEY_AREA_EXPORT_FILE: 'survey-area:export-file',
  SURVEY_AREA_IMPORT_FILE: 'survey-area:import-file',

  // Lua Graph Editor
  LUA_GRAPH_SAVE: 'lua-graph:save',
  LUA_GRAPH_OPEN: 'lua-graph:open',
  LUA_GRAPH_EXPORT_LUA: 'lua-graph:export-lua',

  // Module Manager
  MODULE_ACTIVATE: 'module:activate',
  MODULE_LIST: 'module:list',
  MODULE_REMOVE: 'module:remove',
  MODULE_CHECK_UPDATES: 'module:check-updates',
  MODULE_UPDATE: 'module:update',
  MODULE_SET_ENABLED: 'module:set-enabled',
  MODULE_PROGRESS: 'module:progress',
  MODULE_CATALOG_LIST: 'module:catalog-list',
  MODULE_CATALOG_DETAIL: 'module:catalog-detail',
  MODULE_INSTALL_FREE: 'module:install-free',
  MODULE_DEEP_LINK_INSTALL: 'module:deep-link-install',
  MODULE_DEV_AVAILABLE: 'module:dev-available',
  MODULE_DEV_LIST: 'module:dev-list',
  MODULE_DEV_LOAD: 'module:dev-load',
  MODULE_DEV_UNLOAD: 'module:dev-unload',
  MODULE_DEV_CHANGED: 'module:dev-changed',

  // Hangar APPS: native programs the Hangar delivers, distinct from cargo modules.
  APP_CATALOG_LIST: 'app:catalog-list',
  APP_LIST: 'app:list',
  APP_INSTALL: 'app:install',
  APP_UNINSTALL: 'app:uninstall',
  APP_COMPANION: 'app:companion',
  APP_LAUNCH: 'app:launch',
  APP_PROGRESS: 'app:progress',
  // ardudeck://open?view=<id> -> navigate the renderer to a built-in view
  NAV_DEEP_LINK_OPEN: 'nav:deep-link-open',
  // ardudeck://params?set=NAME:VALUE,...&source=<label> -> parameter review dialog (never writes on its own)
  PARAM_DEEP_LINK: 'param:deep-link',
  // Any ardudeck:// link: main asks with an id, the renderer calls back with it only when no vehicle is (or might be) armed
  EXTERNAL_LINK_ASK: 'external-link:ask',
  EXTERNAL_LINK_ALLOW: 'external-link:allow',
  // ardudeck://cockpit?c=<cockpit>&s=<instrument>,... -> show that printed cockpit on the Housings page
  COCKPIT_DEEP_LINK: 'cockpit:deep-link',
  NAV_OPEN_VIEW: 'nav:open-view',  // renderer (any window) -> main: focus main window + navigate it to a view

  // Module Host (runtime API exposed to loaded modules)
  MODULE_HOST_LIST_LOADED: 'module-host:list-loaded',
  MODULE_HOST_PTY_CREATE: 'module-host:pty-create',
  MODULE_HOST_PTY_WRITE: 'module-host:pty-write',
  MODULE_HOST_PTY_DATA: 'module-host:pty-data',
  MODULE_HOST_PTY_EXIT: 'module-host:pty-exit',
  MODULE_HOST_PTY_KILL: 'module-host:pty-kill',
  MODULE_HOST_PTY_RESIZE: 'module-host:pty-resize',

  // Tile Cache (offline maps)
  TILE_CACHE_GET_TILE: 'tile-cache:get-tile',
  BUILDINGS_GET_TILE: 'buildings:get-tile',
  BUILDINGS_COUNT_TILES: 'buildings:count-tiles',
  BUILDINGS_BAKE: 'buildings:bake',
  BUILDINGS_CANCEL_BAKE: 'buildings:cancel-bake',
  BUILDINGS_CANCEL_VIEW: 'buildings:cancel-view',
  BUILDINGS_BAKE_PROGRESS: 'buildings:bake-progress',
  TILE_CACHE_GET_STATS: 'tile-cache:get-stats',
  TILE_CACHE_CLEAR: 'tile-cache:clear',
  TILE_CACHE_DOWNLOAD_REGION: 'tile-cache:download-region',
  TILE_CACHE_CANCEL_DOWNLOAD: 'tile-cache:cancel-download',
  TILE_CACHE_DOWNLOAD_PROGRESS: 'tile-cache:download-progress',
  TILE_CACHE_GET_SETTINGS: 'tile-cache:get-settings',
  TILE_CACHE_SET_SETTINGS: 'tile-cache:set-settings',
  TILE_CACHE_CALCULATE_TILES: 'tile-cache:calculate-tiles',
  TILE_CACHE_GET_REGIONS: 'tile-cache:get-regions',
  TILE_CACHE_DELETE_REGION: 'tile-cache:delete-region',

  // App / Updates
  LOGS_EXPORT_JSON: 'logs:export-json',
  APP_GET_VERSION: 'app:get-version',
  OS_GET_INTEGRATION: 'os:get-integration',
  OS_GET_LINKS: 'os:get-links',
  OS_SET_ACTIVE_LINK: 'os:set-active-link',
  OS_CONNECT_DISCOVERED: 'os:connect-discovered',
  OS_OPEN_LINK_SETTINGS: 'os:open-link-settings',
  APP_GET_GRAPHICS_INFO: 'app:get-graphics-info',
  APP_SET_GRAPHICS_MODE: 'app:set-graphics-mode',
  APP_CHECK_UPDATE: 'app:check-update',
  APP_DOWNLOAD_UPDATE: 'app:download-update',
  APP_INSTALL_UPDATE: 'app:install-update',
  APP_UPDATE_STATUS: 'app:update-status',
  APP_OPEN_EXTERNAL: 'app:open-external',
  APP_RELAUNCH: 'app:relaunch',

  // =========================================================================
  // Companion Computer (Agent WebSocket + MAVLink Layer 1)
  // =========================================================================

  // Connection management
  COMPANION_CONNECT: 'companion:connect',
  COMPANION_DISCONNECT: 'companion:disconnect',
  COMPANION_CONNECTION_STATE: 'companion:connection-state',

  // Discovery
  COMPANION_DISCOVER: 'companion:discover',
  COMPANION_DISCOVER_RESULT: 'companion:discover-result',
  COMPANION_MESH_SETTINGS: 'companion:mesh-settings',
  COMPANION_MESH_SCAN: 'companion:mesh-scan',
  COMPANION_MESH_CONNECT: 'companion:mesh-connect',
  COMPANION_MESH_INFO: 'companion:mesh-info',
  COMPANION_MESH_SET_NODE: 'companion:mesh-set-node',
  COMPANION_MESH_SIGNING_PASSPHRASE: 'companion:mesh-signing-passphrase',
  COMPANION_MESH_TOPOLOGY: 'companion:mesh-topology',

  // Layer 1 (MAVLink heartbeat)
  COMPANION_HEARTBEAT: 'companion:heartbeat',
  COMPANION_STATUSTEXT: 'companion:statustext',

  // Layer 2 (Agent — real-time streams via WebSocket)
  COMPANION_METRICS: 'companion:metrics',
  COMPANION_PROCESSES: 'companion:processes',
  COMPANION_PROCESS_KILL: 'companion:process-kill',
  COMPANION_LOGS: 'companion:logs',
  COMPANION_SERVICES: 'companion:services',
  COMPANION_SERVICE_ACTION: 'companion:service-action',
  COMPANION_FILES_LIST: 'companion:files-list',
  COMPANION_FILE_READ: 'companion:file-read',
  COMPANION_FILE_WRITE: 'companion:file-write',
  COMPANION_TERMINAL_SEND: 'companion:terminal-send',       // renderer -> main (keystrokes)
  COMPANION_TERMINAL_DATA: 'companion:terminal-data',       // main -> renderer (output)
  COMPANION_TERMINAL_RESIZE: 'companion:terminal-resize',
  COMPANION_NETWORK: 'companion:network',
  COMPANION_INFO: 'companion:info',

  // Layer 3 (Docker / BlueOS)
  COMPANION_CONTAINERS: 'companion:containers',
  COMPANION_CONTAINER_ACTION: 'companion:container-action',
  COMPANION_CONTAINER_LOGS: 'companion:container-logs',
  COMPANION_EXTENSIONS: 'companion:extensions',
  COMPANION_EXTENSION_INSTALL: 'companion:extension-install',
  COMPANION_EXTENSION_REMOVE: 'companion:extension-remove',

  // Detachable Windows (pop-out)
  /** Open a detached BrowserWindow rendering one of the registered components. */
  WINDOW_OPEN_DETACHED: 'window:open-detached',
  /** Close a previously-opened detached window by id. */
  WINDOW_CLOSE_DETACHED: 'window:close-detached',
  /** Get current snapshot of all detached windows (id, componentId, bounds, title). */
  WINDOW_GET_DETACHED: 'window:get-detached',
  /** Focus the main window (used when the user wants to re-dock from a detached window). */
  WINDOW_FOCUS_MAIN: 'window:focus-main',
  /** Push event: detached window opened (so the main window can update its UI badge). */
  WINDOW_DETACHED_OPENED: 'window:detached-opened',
  /** Push event: detached window closed. */
  WINDOW_DETACHED_CLOSED: 'window:detached-closed',
  /** Toggle "always on top" for the calling window (uses event.sender). */
  WINDOW_SET_ALWAYS_ON_TOP_SELF: 'window:set-always-on-top-self',
  /** Query current "always on top" state for the calling window. */
  WINDOW_GET_ALWAYS_ON_TOP_SELF: 'window:get-always-on-top-self',

  /**
   * Cross-window inspector state sync. Each Electron window has its own
   * renderer / Zustand store, so user toggles (pause, clear) have to round-
   * trip through main to reach every window. The renderer invokes with a
   * payload, main re-broadcasts to every window on the same channel.
   */
  INSPECTOR_BROADCAST: 'inspector:broadcast',

  // ArduDeck Trainer: fly what is planned here, in the simulator, without leaving the app.
  TRAINER_STATUS: 'trainer:status',
  TRAINER_CATALOGUE: 'trainer:catalogue',
  TRAINER_BAKE: 'trainer:bake',
  TRAINER_BAKE_PROGRESS: 'trainer:bake-progress',
  TRAINER_BAKE_CANCEL: 'trainer:bake-cancel',
  TRAINER_DELETE_REGION: 'trainer:delete-region',
  TRAINER_LAUNCH: 'trainer:launch',
  TRAINER_LOG: 'trainer:log',
  TRAINER_SESSION: 'trainer:session',
  TRAINER_SESSION_ACTIVE: 'trainer:session-active',
  /** Renderer -> main: a Trainer started on its own, flying its own SITL, or null. */
  TRAINER_LIVE: 'trainer:live',
  /** ArduPilot SITL flown in the browser Trainer. */
  TRAINER_LINK_OPEN: 'trainer:link-open',
  TRAINER_LINK_CLOSE: 'trainer:link-close',
  TRAINER_LINK_GET: 'trainer:link-get',
  TRAINER_LINK_STATE: 'trainer:link-state',
  TRAINER_LINK_SITL_STARTED: 'trainer:link-sitl-started',
  /** The running SITL swarm, shown in the browser Trainer. */
  TRAINER_SWARM_OPEN: 'trainer:swarm-open',
  TRAINER_SWARM_CLOSE: 'trainer:swarm-close',
  TRAINER_SWARM_GET: 'trainer:swarm-get',
  TRAINER_SWARM_FOLLOW: 'trainer:swarm-follow',
  TRAINER_SWARM_STOP_FOLLOW: 'trainer:swarm-stop-follow',
  TRAINER_SWARM_STATE: 'trainer:swarm-state',
  UDP_VEHICLE_SEEN: 'udp-vehicle:seen',
  /** Renderer -> main: Locus surveys on this machine that a region can be baked from. */
  TRAINER_LOCUS_SURVEYS: 'trainer:locus-surveys',

  // Map overlays
  OVERLAY_GET_RADAR_META: 'overlay:get-radar-meta',
  OVERLAY_GET_AIRSPACE: 'overlay:get-airspace',
  OVERLAY_GET_AIRPORTS: 'overlay:get-airports',
  OVERLAY_GET_API_KEY: 'overlay:get-api-key',
  OVERLAY_SET_API_KEY: 'overlay:set-api-key',
  OVERLAY_GET_WIND: 'overlay:get-wind',
  OVERLAY_GEOCODE: 'overlay:geocode',
  GEOID_UNDULATION: 'geoid:undulation',

  // Traffic overlays (ADS-B + glider/OGN)
  TRAFFIC_UPDATE: 'traffic:update', // main -> renderer push of a TrafficBatch
  TRAFFIC_SET_VIEWPORT: 'traffic:set-viewport',
  TRAFFIC_SET_ENABLED: 'traffic:set-enabled',
  TRAFFIC_GET_CONFIG: 'traffic:get-config',
  TRAFFIC_SET_CONFIG: 'traffic:set-config',

  // NTRIP client for RTK corrections (issue #60)
  NTRIP_GET_CONFIG: 'ntrip:get-config',
  NTRIP_SET_CONFIG: 'ntrip:set-config',
  NTRIP_CONNECT: 'ntrip:connect',
  NTRIP_DISCONNECT: 'ntrip:disconnect',
  NTRIP_GET_SOURCETABLE: 'ntrip:get-sourcetable',
  LED_CONTROL_SET: 'led:control-set',
  DRONECAN_START: 'dronecan:start',
  DRONECAN_STOP: 'dronecan:stop',
  DRONECAN_GET_STATE: 'dronecan:get-state',
  DRONECAN_STATE: 'dronecan:state',
  DRONECAN_REFRESH_NODE: 'dronecan:refresh-node',
  DRONECAN_LIST_PARAMS: 'dronecan:list-params',
  DRONECAN_PARAM_PROGRESS: 'dronecan:param-progress',
  DRONECAN_SET_PARAM: 'dronecan:set-param',
  DRONECAN_GET_PARAM: 'dronecan:get-param',
  DRONECAN_SAVE_PARAMS: 'dronecan:save-params',
  DRONECAN_RESTART_NODE: 'dronecan:restart-node',
  CAN_BUS_STATS: 'can:bus-stats',
  PERIPH_PARAM_METADATA: 'dronecan:periph-param-metadata',
  NTRIP_GET_STATUS: 'ntrip:get-status',
  NTRIP_LIST_SERIAL_PORTS: 'ntrip:list-serial-ports', // free ports for the local base picker

  NTRIP_STATUS: 'ntrip:status', // main -> renderer push of NtripStatus

  // Log download & diagnostics
  LOG_LIST_REQUEST: 'log:list-request',
  LOG_LIST_ITEM: 'log:list-item',
  LOG_LIST_COMPLETE: 'log:list-complete',
  LOG_DOWNLOAD: 'log:download',
  LOG_DOWNLOAD_PROGRESS: 'log:download-progress',
  LOG_DOWNLOAD_COMPLETE: 'log:download-complete',
  LOG_DOWNLOAD_ERROR: 'log:download-error',
  LOG_DOWNLOAD_CANCEL: 'log:download-cancel',
  LOG_ERASE_ALL: 'log:erase-all',
  TLOG_OPEN_FOLDER: 'tlog:open-folder',
  TLOG_REPLAY_PICK: 'tlog:replay-pick',
  TLOG_REPLAY_CONTROL: 'tlog:replay-control',
  TLOG_REPLAY_STATUS: 'tlog:replay-status',
  LOG_STORAGE_INFO: 'log:storage-info',
  LOG_FORMAT_SD: 'log:format-sd',
  /** Show open-file dialog only (no read). Returns just the chosen path so
   *  the renderer never has to round-trip the file bytes through IPC — that
   *  was the root cause of multi-minute freezes on 100MB+ logs. */
  LOG_OPEN_DIALOG: 'log:open-dialog',
  /** Read + parse a .bin file by path on the main process. Streams progress
   *  via LOG_PARSE_PROGRESS events and returns the serialized log + health
   *  results. Replaces the old LOG_OPEN_FILE / LOG_READ_FILE / LOG_PARSE
   *  trio which all marshalled the file as `number[]` between processes. */
  LOG_PARSE_FILE: 'log:parse-file',
  LOG_PARSE_PROGRESS: 'log:parse-progress',
  LOG_PARSE_COMPLETE: 'log:parse-complete',
  LOG_AI_ANALYZE: 'log:ai-analyze',
  /** One round-trip of the Claude tool-use loop: renderer drives the loop and
   *  executes tools against the parsed log locally; main just proxies the HTTP
   *  call so the API key never leaves the main process. */
  LOG_AI_CLAUDE_TOOL: 'log:ai-claude-tool',
  LOG_CHAT_SAVE: 'log:chat-save',
  LOG_CHAT_LOAD: 'log:chat-load',
  LOG_RECENT_GET: 'log:recent-get',
  LOG_RECENT_ADD: 'log:recent-add',
  LOG_RECENT_REMOVE: 'log:recent-remove',
  LOG_RECENT_CLEAR: 'log:recent-clear',
  // Fleet Forensics: cross-vehicle log history roll-up
  FLEET_LOG_HISTORY_GET: 'fleet-log:history-get',
  FLEET_LOG_HISTORY_CLEAR: 'fleet-log:history-clear',
  // Fleet log fetch over the orchestrator (list / download / progress events)
  FLEET_LOG_LIST_REQUEST: 'fleet-log:list-request',
  FLEET_LOG_FETCH: 'fleet-log:fetch',
  FLEET_LOG_FETCH_CANCEL: 'fleet-log:fetch-cancel',
  FLEET_LOG_JOB_EVENT: 'fleet-log:job-event',

  // Area Editor (separate window)
  AREA_EDITOR_OPEN: 'area-editor:open',
  /** Renderer (editor window) → main: commit the drawn polygon. */
  AREA_EDITOR_COMMIT: 'area-editor:commit',
  /** Main → renderer (main window): deliver the committed polygon. */
  AREA_EDITOR_AREA_RECEIVED: 'area-editor:area-received',
  /** Renderer (editor window) → main: commit multiple polygons with optional holes. */
  AREA_EDITOR_COMMIT_AREAS: 'area-editor:commit-areas',
  /** Main → renderer (main window): deliver multiple committed polygons. */
  AREA_EDITOR_AREAS_RECEIVED: 'area-editor:areas-received',
  /** Renderer (main window) → main: report the current map viewport so the
   * Area Editor opens centered on the same location. */
  MAP_VIEWPORT_REPORT: 'map:viewport-report',

  // KML / KMZ area export
  EXPORT_AREAS_KML: 'export:areas-kml',

  // ==================== Camera / video ====================
  /** Renderer → main: start a stream for a source; returns CameraStartResult. */
  CAMERA_START: 'camera:start',
  /** Renderer → main: stop a stream by source id. */
  CAMERA_STOP: 'camera:stop',
  /** Renderer → main: snapshot the live stream of a source. */
  CAMERA_SNAPSHOT: 'camera:snapshot',
  /** Renderer → main: toggle recording for a source. */
  CAMERA_RECORD_TOGGLE: 'camera:record-toggle',
  /** Renderer → main: open the folder of a snapshot or recording with the file selected. */
  CAMERA_REVEAL_MEDIA: 'camera:reveal-media',
  /** Renderer -> main: list recordings and snapshots, newest first. */
  CAMERA_MEDIA_LIST: 'camera:media-list',
  /** Renderer -> main: open the recordings or snapshots folder. */
  CAMERA_MEDIA_OPEN_FOLDER: 'camera:media-open-folder',
  /** Renderer -> main: open a gallery file in the system player or viewer. */
  CAMERA_MEDIA_OPEN: 'camera:media-open',
  /** Renderer -> main: move a gallery file to the trash. */
  CAMERA_MEDIA_TRASH: 'camera:media-trash',
  /** Renderer -> main: re-encode a recording with lost frames into a clean copy. */
  CAMERA_MEDIA_REPAIR: 'camera:media-repair',
  /** Renderer -> main (send): start an OS drag of a gallery file, to drop into mail, chat or a folder. */
  CAMERA_MEDIA_DRAG: 'camera:media-drag',
  /** Renderer → main: query MediaEngineStatus. */
  CAMERA_ENGINE_STATUS: 'camera:engine-status',
  /** Renderer → main: one pasteable block explaining a video failure. */
  CAMERA_DIAGNOSTICS: 'camera:diagnostics',
  /** Renderer → main: download the media-engine binaries on demand; returns MediaEngineStatus. */
  CAMERA_ENGINE_INSTALL: 'camera:engine-install',
  /** Main → renderer: media-engine install progress log line. */
  CAMERA_ENGINE_INSTALL_LOG: 'camera:engine-install-log',
  /** Renderer → main: gimbal command (GimbalCommand) for a vehicle. */
  CAMERA_GIMBAL_COMMAND: 'camera:gimbal-command',
  GUIDES_LOOKUP_RUNWAY: 'guides:lookup-runway',
  /** Renderer → main: camera command (zoom/focus, CameraCommand) for a vehicle. */
  CAMERA_CAMERA_COMMAND: 'camera:camera-command',
  /** Main → renderer: VIDEO_STREAM_INFORMATION discovered for a vehicle. */
  CAMERA_VIDEO_STREAM_INFO: 'camera:video-stream-info',
  /** Main → renderer: GIMBAL_DEVICE_ATTITUDE_STATUS for a vehicle. */
  CAMERA_GIMBAL_ATTITUDE: 'camera:gimbal-attitude',
  CAMERA_START_PHASE: 'camera:start-phase',
  GPS_DIAG_START: 'gps-diag:start',
  GPS_DIAG_STOP: 'gps-diag:stop',
  GPS_DIAG_BRIDGE_START: 'gps-diag:bridge-start',
  GPS_DIAG_BRIDGE_STOP: 'gps-diag:bridge-stop',
  GPS_DIAG_EVENT: 'gps-diag:event',
  /** Main → renderer: GIMBAL_MANAGER_INFORMATION for a vehicle. */
  CAMERA_GIMBAL_INFO: 'camera:gimbal-info',

  // Procedural frame generator (ardudeck-frame crate)
  /** Renderer → main: build a FrameBlueprint for a given class/type via the native crate binary. */
  FRAME_GENERATE_BLUEPRINT: 'frame:generate-blueprint',

  // Module tile sources and scene meshes (main registries, pushed to every window)
  TILE_SOURCES_LIST: 'tile-sources:list',
  TILE_SOURCES_CHANGED: 'tile-sources:changed',
  SCENE_MESHES_LIST: 'scene-meshes:list',
  USER_MODELS_LIST: 'user-models:list',
  USER_MODELS_IMPORT: 'user-models:import',
  USER_MODELS_UPDATE: 'user-models:update',
  USER_MODELS_REMOVE: 'user-models:remove',
  USER_MODELS_WATCH_LIST: 'user-models:watch-list',
  USER_MODELS_WATCH_ADD: 'user-models:watch-add',
  USER_MODELS_WATCH_REMOVE: 'user-models:watch-remove',
  USER_MODELS_CHANGED: 'user-models:changed',
  SCENE_MESHES_CHANGED: 'scene-meshes:changed',
  TERRAIN_UPLINK_STATUS: 'terrain-uplink:status',
} as const;

export type IpcChannels = typeof IPC_CHANNELS[keyof typeof IPC_CHANNELS];

/**
 * Result of FRAME_GENERATE_BLUEPRINT. `blueprint` is the ardudeck-frame
 * crate's FrameBlueprint JSON (parts + bounds) - left as `unknown` here since
 * only the renderer's sim-frame-builder knows/needs its shape.
 */
export type FrameBlueprintResult =
  | { motorCount: number; blueprint: unknown }
  | { error: string };

/**
 * The subset of the active vehicle profile that shapes the generated frame.
 * Camel-cased here; the main process maps it to the crate's snake_case
 * BuildInput before invoking the binary.
 */
export interface FrameBlueprintProfile {
  weightG: number;
  frameSizeMm?: number;
  motorCount?: number;
  motorKv?: number;
  propDiameterMm?: number;
  escRatingA?: number;
  batteryCells: number;
  cogOffsetMm?: { x: number; y: number; z: number };
}

/**
 * Request for FRAME_GENERATE_BLUEPRINT. `frameClass`/`frameType` are always
 * sent (they seed class/type). When `customFramePath` and/or `profile` are
 * present the main process reads the real launched frame + profile so the
 * render reflects the actual build (disc area, prop size, mass); otherwise it
 * falls back to a preset for that class/type.
 */
export interface FrameBlueprintRequest {
  frameClass: string;
  frameType: string;
  customFramePath?: string;
  profile?: FrameBlueprintProfile;
}

// Camera/video feature types live in their own module; re-exported here so the
// preload bridge and renderer can import them alongside the other IPC types.
export * from './camera-types';

/** Playback state of a .tlog replay connection. */
export interface ReplayStatusIpc {
  file: string;
  playing: boolean;
  speed: number;
  positionMs: number;
  durationMs: number;
  ended: boolean;
}

export type ReplayControl =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'seek'; ms: number }
  | { action: 'speed'; speed: number };

/**
 * Connection options for comms:connect
 */
export interface ConnectOptions {
  type: 'serial' | 'tcp' | 'udp' | 'replay';
  /** Replay only: the .tlog to play back. */
  replayPath?: string;
  port?: string;
  baudRate?: number;
  /** Serial only: hardware flow control (RTS/CTS), for radios such as RFD900/868 set to RTSCTS. */
  flowControl?: boolean;
  /** Serial only: hold DTR and RTS high, for devices that stay silent until DTR is up. Resets ESP32-based modules such as ELRS. */
  holdLinesHigh?: boolean;
  host?: string;
  tcpPort?: number;
  udpPort?: number;
  /** UDP mode: 'listen' binds locally, 'client' sends to remote host */
  udpMode?: 'listen' | 'client';
  udpRemoteHost?: string;
  udpRemotePort?: number;
  /**
   * Local port to bind for UDP client mode. Defaults to 14550. Must be
   * stable across reconnects — ArduPilot's UDPIN driver caches the source
   * IP+port of the first packet it sees and replies there forever, so
   * letting the OS pick an ephemeral port (0) breaks reconnect.
   */
  udpClientLocalPort?: number;
  /** UDP client to another ArduDeck station's relay: keeps the pairing alive while connected. */
  linkStation?: LinkStationTarget;
  /**
   * Force a specific protocol, skipping auto-detection. 'crsf' is the one-way
   * telemetry an ELRS TX backpack broadcasts over WiFi.
   */
  protocol?: 'mavlink' | 'msp' | 'crsf';
}

/**
 * Multi-vehicle connection registry - IPC projections.
 *
 * The main-process ConnectionRegistry owns the live transport/vehicle objects.
 * These are the serializable snapshots sent to the renderer for the vehicle
 * selector and fleet UI. Keys/ids mirror the registry exactly.
 */

/** Serializable snapshot of a transport in the registry. */
export interface TransportInfoIpc {
  id: string;
  /** Connection kind, from the original config. */
  kind: 'serial' | 'tcp' | 'udp' | 'replay';
  /** Human-readable label for display (e.g. "UDP :14550", "/dev/ttyACM0"). */
  label: string;
  packetsRx: number;
  packetsTx: number;
  lastPacketAt: number | null;
  lastError: string | null;
  /** Number of vehicles discovered on this transport. */
  vehicleCount: number;
  /** True for the legacy primary connection (cannot be removed; use disconnect). */
  isPrimary: boolean;
}

/** Serializable snapshot of a vehicle in the registry. */
export interface VehicleInfoIpc {
  /** `${transportId}:${sysid}.${compid}` */
  key: string;
  transportId: string;
  sysid: number;
  compid: number;
  /** MAV_TYPE from the latest heartbeat. */
  mavType: number;
  boardId: string | null;
  boardUid: string | null;
  lastHeartbeatAt: number;
  /** Whether this vehicle is the currently-active selection. */
  isActive: boolean;
}

/** Payload for `COMMS_SET_ACTIVE`. Either field may be null to clear. */
export interface SetActiveSelectionPayload {
  transportId: string | null;
  vehicleKey?: string | null;
}

/** A command targeted at a single vehicle (see `MAVLINK_VEHICLE_COMMAND`). */
export type VehicleCommand =
  | { kind: 'arm'; force?: boolean }
  | { kind: 'disarm'; force?: boolean }
  | { kind: 'rtl' }
  | { kind: 'takeoff'; altitude: number }
  | { kind: 'setmode'; customMode: number }
  | { kind: 'mission-start' }
  /** MAV_CMD_DO_SET_SERVO: drive one output (1-based) to a PWM value. */
  | { kind: 'set-servo'; channel: number; pwm: number }
  /** MAV_CMD_DO_SET_RELAY: switch one relay (0-based, RELAYn is n-1). */
  | { kind: 'set-relay'; relay: number; on: boolean }
  /** Any COMMAND_LONG from a pilot-made Action button: params 1-7. */
  | { kind: 'command-long'; command: number; params: number[] }
  /** Hold one RC channel (1-18) at a PWM via RC_CHANNELS_OVERRIDE until released (pwm null). Stick channels are refused. */
  | { kind: 'rc-channel'; channel: number; pwm: number | null };

/** A group intent submitted to an orchestration server (see `COMMS_SUBMIT_INTENT`). */
export interface OrchestrationIntentIpc {
  /** e.g. 'survey-split', 'formation', 'pause', 'resume', 'abort'. */
  kind: string;
  /** Target vehicles by sysid (optional - server may infer a group). */
  vehicleSysids?: number[];
  /** Opaque, intent-specific payload. */
  payload?: unknown;
}

/** One vehicle in the orchestration server's fleet roster. */
export interface OrchestrationRosterEntry {
  /** Durable per-vehicle identity assigned by the orchestrator. */
  uuid: string;
  /** Unique sysid the server presents on the passthrough channel (what we demux by). */
  virtualSysid: number;
  /** The vehicle's real MAVLink sysid (server-internal; for display/diagnostics). */
  realSysid: number;
  /** Index of the server-side link this vehicle arrived on. */
  linkId: number;
  /** Transport class of that link: 'udp' | 'tcp' | 'serial' | 'other'. */
  bearer: string;
}

/**
 * One vehicle source the local orchestrator should terminate. The friendly UI maps a
 * picker choice to one of these; the engine turns each into an orchestrator link/peer arg.
 */
export type OrchestratorSource =
  /** Listen for vehicles pushing MAVLink to a local UDP port (the common default). */
  | { kind: 'udp'; port: number; label?: string }
  /** Dial a vehicle/forwarder over TCP (e.g. an LTE or Starlink endpoint). */
  | { kind: 'tcp'; host: string; port: number; label?: string }
  /** A serial radio (SiK) or ELRS backpack on a local serial port. */
  | { kind: 'serial'; path: string; baud: number; label?: string }
  /**
   * A cellular / remote vehicle that dials IN to this machine (drone-initiated). The engine
   * listens on the given port; point the drone's telemetry forwarder (mavlink-router /
   * mavproxy `udpout`, or a TCP client) at this machine's reachable address. The listening
   * socket survives signal loss and follows the drone across NAT rebinds, so a cellular link
   * recovers on its own with no reconnect step.
   */
  | { kind: 'cellular'; proto: 'udp' | 'tcp'; port: number; label?: string }
  /** Federate with another ground station's orchestrator. */
  | { kind: 'peer'; url: string; label?: string };

/** Local orchestrator status (see `ORCHESTRATOR_STATUS` / `ORCHESTRATOR_STATE`). */
export interface OrchestratorStatus {
  isRunning: boolean;
  /** The WebSocket the desktop connects to once the engine is up. */
  wsUrl: string;
  /** Sources currently configured. */
  sources: OrchestratorSource[];
  /** Set when the last start failed (e.g. binary missing). */
  error?: string;
}

/** Orchestration server status pushed to the renderer (see `COMMS_ORCHESTRATION_STATUS`). */
export interface OrchestrationStatusIpc {
  transportId: string;
  /** `closed`: the link is gone; drop the server so intents never target a dead engine. */
  kind: 'welcome' | 'control' | 'roster' | 'closed';
  /** Present on `welcome`. */
  serverName?: string;
  serverVersion?: string;
  capabilities?: string[];
  /** Present on `control` (intent.ack / intent.status / error). */
  control?: { type?: string; id?: string; state?: string; message?: string; [k: string]: unknown };
  /** Present on `roster`: the server's current fleet identity mapping. */
  roster?: OrchestrationRosterEntry[];
}

/** Per-vehicle mission upload progress (see `MISSION_VEHICLE_PROGRESS`). */
export interface MissionVehicleProgress {
  vehicleKey: string;
  /** Items confirmed sent so far. */
  sent: number;
  /** Total items in the mission. */
  total: number;
  /** Terminal state for this vehicle's upload. */
  state: 'uploading' | 'complete' | 'error';
  error?: string;
}

/**
 * Companion computer connect options
 */
export interface CompanionConnectOptions {
  host: string;
  port?: number;  // Default: 48400
  token: string;
}

/**
 * Companion connection state (sent over COMPANION_CONNECTION_STATE)
 */
export interface CompanionConnectionIpcState {
  state: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  host: string | null;
  port: number | null;
  agentVersion: string | null;
  protocolVersion: string | null;
  versionMismatch: boolean;
  reconnectAttempt: number;
}

/** ArduDeck Mesh: find node agents with the fleet key (see os/mesh-node). */
export interface MeshScanOptions {
  /** Empty: find the ground node over mDNS. */
  address: string;
  /** Omitted: reuse the stored key. */
  fleetKey?: string;
}

/** Live view-settings snapshot mirrored from the primary desktop window to Remote Deck clients. */
export interface ViewSettingsMirrorSnapshot {
  camera?: {
    svtSatellite?: boolean;
    svtImagery?: string;
    svtBuildings?: string;
    svtRoofImagery?: boolean;
    svtFacades?: boolean;
    svtQuality?: string;
    osd?: Record<string, boolean>;
    showStats?: boolean;
  };
  hud?: {
    config?: Record<string, unknown>;
  };
  instruments?: {
    visible?: Record<string, boolean>;
    scale?: Record<string, number>;
    opacity?: number;
    instrumentOpacity?: Record<string, number>;
    displayMode?: Record<string, string>;
  };
  display?: {
    theme?: string;
    unitPreferences?: Record<string, unknown>;
    coordinateFormat?: string;
    coordinatePrecision?: Record<string, number>;
  };
}

/** One phone or tablet currently connected to the Remote Deck server. */
export interface RemoteDeckClientInfo {
  id: string;
  address: string;
  view: string;
  connectedAt: number;
  device: string;
}

/** A phone running the ArduDeck app, paired to the desktop MAVLink relay. */
export interface PhonePairDevice {
  host: string;
  port: number;
  name?: string;
  connectedAt: number;
  lastSeen: number;
}

/** ArduDeck app pairing: the desktop relays its vehicle link to paired phones. */
export interface PhonePairStatus {
  running: boolean;
  port: number;
  /** QR secret the link is encrypted with; a new one on every start. Never sent in the clear. Empty while stopped. */
  token: string;
  addresses: string[];
  hostname: string;
  allowCommands: boolean;
  devices: PhonePairDevice[];
  /** Devices that found this station by its beacon and wait for the pilot to allow them. */
  pending: PhonePairRequest[];
  /** Address of a device whose ArduDeck is too old for the encrypted link, for a short while after it tried. */
  outdatedHost: string | null;
  /** This station is announcing itself on the local network. */
  announcing: boolean;
}

export interface PhonePairRequest {
  host: string;
  port: number;
  name: string;
  requestedAt: number;
  /** Six digits, shown on both screens: equal digits mean nobody sits in between. */
  code: string;
}

export interface LinkBeaconVehicle {
  sysid: number;
  type: string;
  autopilot: string;
}

export interface LinkStationTarget {
  host: string;
  port: number;
  name: string;
}

export type LinkClientState = 'idle' | 'requesting' | 'pending' | 'connecting' | 'connected' | 'denied' | 'timeout' | 'kicked' | 'ended' | 'failed';

/** This desktop joined to another station as a follower. */
/** One CAMERA_FEEDBACK (180) from the autopilot: a photo it fired or the hotshoe confirmed. */
export interface CameraFeedbackIpc {
  vehicleKey: string | null;
  /** ms, receive time */
  at: number;
  lat: number;
  lng: number;
  altMsl: number;
  altRel: number;
  roll: number;
  pitch: number;
  yaw: number;
  /** Images the autopilot triggered (img_idx). */
  imgIdx: number;
  /** Images the hotshoe confirmed (completed_captures); 0 without a feedback pin. */
  completedCaptures: number;
  /** CAMERA_FEEDBACK_FLAGS: 0 photo, 1 video, 2 bad photo, 3 open loop, 4 closed loop. */
  flags: number;
  camIdx: number;
}

export type BondLinkKind = 'serial' | 'udp' | 'tcp' | 'other';

export interface BondMemberStatus {
  id: string;
  label: string;
  kind: BondLinkKind;
  /** The connection the vehicle was first reached on. */
  isOrigin: boolean;
  active: boolean;
  alive: boolean;
  /** ms since the last packet from the vehicle on this link, null before the first one. */
  lastRxAgeMs: number | null;
  /** Vehicle packets per second over the last few seconds. */
  rxRate: number;
  /** Share of the vehicle's packets this link lost (sequence gaps), 0..1. */
  loss: number;
  /** TIMESYNC round trip on this link, null until measured. */
  rttMs: number | null;
  /** RADIO_STATUS rssi and remrssi when the radio reports them. */
  rssi: number | null;
  remRssi: number | null;
}

export interface LinkBondStatus {
  sysid: number;
  activeId: string | null;
  /** The link the pilot chose as primary, kept while it is alive. */
  pinnedId: string | null;
  members: BondMemberStatus[];
  /** Stats of the only link, no backup joined. */
  single?: boolean;
}

export type LinkBondEvent =
  | { type: 'switched'; fromId: string | null; toId: string; reason: 'lost' | 'recovered' | 'manual' }
  | { type: 'lost'; id: string }
  | { type: 'regained'; id: string }
  | { type: 'allLost' };

/** A bond event with the link names resolved, as pushed to the renderer. */
export interface LinkBondNotice {
  event: LinkBondEvent;
  fromLabel: string | null;
  toLabel: string | null;
  at: number;
}

export interface LinkClientStatus {
  state: LinkClientState;
  mode: 'ro' | 'rw' | null;
  station: LinkStationTarget | null;
  /** Digits to compare with the station's screen while it decides. */
  code: string | null;
  /** The user here said the digits are the same. */
  confirmed: boolean;
}

/** Another ArduDeck station found on the local network by its beacon. */
export interface LinkStation {
  id: string;
  name: string;
  host: string;
  port: number;
  vehicle: LinkBeaconVehicle | null;
  lastSeen: number;
}

export type RemoteDeckBackground = 'svt' | 'map' | 'none';

/** The phone screen arranged on the desktop: a background view plus a map instrument layout per orientation. */
export interface RemoteDeckLayout {
  v: 1;
  bg: RemoteDeckBackground;
  /** Instrument layout snapshots (map-instruments-store format, positions included), kept apart from the desktop map's own. */
  portrait: unknown;
  landscape: unknown;
}

/** Remote Deck: instruments served to phones and tablets on the local network. */
export interface RemoteDeckStatus {
  running: boolean;
  port: number;
  /** Per-session access token; a new one on every start. Empty while stopped. */
  token: string;
  /** This computer's IPv4 addresses on the local network. */
  addresses: string[];
  clients: number;
  maxClients: number;
  devices: RemoteDeckClientInfo[];
}

export interface MeshSettings {
  address: string;
  hasFleetKey: boolean;
}

export interface MeshNodeFound {
  node: number;
  host: string;
  port: number;
  hostname: string;
  /** False: the agent answered but rejects this fleet key. */
  paired: boolean;
  /** Babel route metric from the entry node; null for the entry node itself. */
  metric: number | null;
}

/** Mesh links joined from every node's babeld neighbours; per node, the cheapest path from the ground. */
export interface MeshTopology {
  ground: number | null;
  links: Array<{ a: number; b: number; cost: number }>;
  nodes: Record<number, { metric: number; hops: number; worstCost: number }>;
  updatedAt: number;
}

/**
 * Companion discovery result
 */
export interface CompanionDiscoveryResult {
  host: string;
  port: number;
  hostname: string;
  source: 'mdns' | 'manual' | 'mavlink-hint';
}

/**
 * Connection state
 */
export interface ConnectionState {
  isConnected: boolean;
  isWaitingForHeartbeat?: boolean;
  protocol?: 'mavlink' | 'msp' | 'crsf'; // Auto-detected protocol
  transport?: string;
  portPath?: string; // Serial port path for reconnection
  // MAVLink-specific
  systemId?: number;
  componentId?: number;
  autopilot?: string;
  /** Raw MAV_AUTOPILOT id from the HEARTBEAT (3=ArduPilot, 12=PX4, ...) */
  autopilotType?: number;
  /**
   * Detected firmware family for MAVLink connections. Lets the renderer
   * branch (e.g. PX4 vs ArduPilot) without parsing the display string.
   * Unset on MSP connections, which use fcVariant instead.
   */
  firmware?: FirmwareSource;
  /** MAVLink link answered PARAM_REQUEST_LIST with an empty PARAM_VALUE: no parameter interface (INAV). */
  paramsUnsupported?: boolean;
  /** The vehicle has returned real parameters on this link */
  paramsReal?: boolean;
  answersCommands?: boolean;
  /** ATTITUDE rates arrive in deg/s instead of rad/s (iNav 9.x) */
  gyroInDegrees?: boolean;
  vehicleType?: string;
  mavType?: number; // Raw MAV_TYPE for metadata lookup
  // MSP-specific (Betaflight/iNav)
  fcVariant?: string; // "BTFL", "INAV", "CLFL"
  fcVersion?: string; // "4.5.1"
  boardId?: string; // "SPRACINGH7"
  /** AUTOPILOT_VERSION board_version; ArduPilot puts the APJ board id in the upper 16 bits. */
  boardVersion?: number;
  /** MAVLink autopilot firmware version from AUTOPILOT_VERSION, e.g. "4.7.0". MSP uses fcVersion. */
  firmwareVersion?: string;
  apiVersion?: string;
  /**
   * Legacy board detection - TRUE for boards that only support CLI config:
   * - iNav < 2.1.0 (F3 boards like SPRacing F3)
   * - Betaflight < 4.0 (F3 boards)
   * When true, use LegacyConfigView instead of MspConfigView
   */
  isLegacyBoard?: boolean;
  /**
   * SITL connection - TRUE when connected to SITL simulator.
   * Used to disable firmware flashing UI.
   */
  isSitl?: boolean;
  /**
   * Auto-reconnect state - TRUE when reconnecting after expected reboot.
   * During reconnection, stores are NOT reset and UI stays on current screen.
   */
  isReconnecting?: boolean;
  reconnectReason?: string; // "Saving configuration", "Rebooting board"
  reconnectAttempt?: number; // Current attempt (1-based)
  reconnectMaxAttempts?: number; // Max attempts before giving up
  /**
   * Link stale - TRUE when NO frame of any kind has arrived within the soft
   * watchdog window, but the transport is still open. UI should show a "no
   * data for Ns" warning instead of tearing the connection down, since this
   * is often a transient radio/link drop (especially over TCP/WireGuard).
   * Cleared automatically when any traffic resumes.
   */
  isStale?: boolean;
  /** Timestamp (ms since epoch) when the link went stale. Used to render elapsed time. */
  staleSince?: number;
  /** Heartbeats silent while other telemetry flows: diagnostic only, never a teardown. */
  heartbeatQuiet?: boolean;
  /** Detected MAVLink protocol version (1 or 2) */
  mavlinkVersion?: number;
  /** Unique board identifier from AUTOPILOT_VERSION uid/uid2 (hex string) */
  boardUid?: string;
  /** Connection type for transport-aware logic (signing, reconnect, etc.) */
  connectionType?: 'serial' | 'tcp' | 'udp' | 'replay';
  // MAVLink signing
  signingEnabled?: boolean;
  /** True when we detect the FC is sending signed packets back */
  fcSigning?: boolean;
  /**
   * The vehicle the vehicle fields describe. `viaFleet` means the operator focused a
   * fleet vehicle other than the primary connection's own; `isConnected` is then true
   * even with no primary link, because configuration works through the fleet link.
   * `primaryLink` says whether a primary connection is open as well.
   */
  focus?: { vehicleKey: string; viaFleet: boolean; primaryLink: boolean };
  // Stats
  packetsReceived: number;
  packetsSent: number;
}

/**
 * Console log entry for debug panel
 */
export interface ConsoleLogEntry {
  id: number;
  timestamp: number;
  level: 'info' | 'warn' | 'error' | 'debug' | 'packet';
  message: string;
  details?: string;
}

/**
 * Saved dashboard layout
 */
export interface SavedLayout {
  name: string;
  createdAt: number;
  updatedAt: number;
  data: unknown; // dockview serialized state
}

/**
 * Layout store schema
 */
export interface LayoutStoreSchema {
  activeLayout: string;
  layouts: Record<string, SavedLayout>;
}

/**
 * Vehicle type for profiles
 */
export type SettingsVehicleType = 'copter' | 'plane' | 'vtol' | 'rover' | 'boat' | 'sub';

/**
 * Board statistics from ArduPilot STAT_* parameters.
 * Updated each time a board connects and parameters are loaded.
 */
export interface BoardStats {
  totalFlightTime?: number;    // STAT_FLTTIME - seconds
  totalFlightCount?: number;   // STAT_FLTCNT
  totalRunTime?: number;       // STAT_RUNTIME - seconds
  totalDistance?: number;       // STAT_DISTFLWN - meters
  bootCount?: number;          // STAT_BOOTCNT
  lastUpdated?: string;        // ISO date of last stats update
}

/**
 * Vehicle profile for performance calculations
 */
export interface SettingsVehicleProfile {
  id: string;
  name: string;
  type: SettingsVehicleType;
  weight: number;
  batteryCells: number;
  batteryCapacity: number;
  batteryDischarge?: number;
  // Board identification
  boardUid?: string;           // Unique board identifier from AUTOPILOT_VERSION uid/uid2
  boardId?: string;            // Board type name (e.g., "fmuv3", "Pixhawk4")
  boardName?: string;          // Human-friendly display name
  lastConnected?: string;      // ISO date of last connection
  boardStats?: BoardStats;     // Flight stats from STAT_* parameters
  // Copter
  frameSize?: number;
  motorCount?: number;
  motorKv?: number;
  propSize?: string;
  escRating?: number;
  // Plane
  wingspan?: number;
  wingArea?: number;
  stallSpeed?: number;
  // VTOL
  vtolMotorCount?: number;
  transitionSpeed?: number;
  // Rover
  wheelbase?: number;
  wheelDiameter?: number;
  driveType?: 'differential' | 'ackermann' | 'skid';
  maxSpeed?: number;
  // Boat
  hullLength?: number;
  hullType?: 'displacement' | 'planing' | 'catamaran' | 'pontoon';
  propellerType?: 'prop' | 'jet' | 'paddle';
  displacement?: number;
  // Sub
  maxDepth?: number;
  thrusterCount?: number;
  buoyancy?: 'positive' | 'neutral' | 'negative';
  // Notes
  notes?: string;
}

/**
 * Mission planning defaults
 */
export interface SettingsMissionDefaults {
  safeAltitudeBuffer: number;
  defaultWaypointAltitude: number;
  defaultTakeoffAltitude: number;
}

/**
 * Flight statistics
 */
export interface SettingsFlightStats {
  totalFlightTimeSeconds: number;
  totalDistanceMeters: number;
  totalMissions: number;
  lastFlightDate: string | null;
  lastConnectionDate: string | null;
}

/**
 * Connection memory - remembers last used connection settings
 */
export interface SettingsConnectionMemory {
  lastSerialPort?: string;
  lastBaudRate?: number;
  lastTcpHost?: string;
  lastTcpPort?: number;
  lastUdpPort?: number;
  lastUdpMode?: 'listen' | 'client';
  lastUdpRemoteHost?: string;
  lastUdpRemotePort?: number;
  lastConnectionType?: 'serial' | 'tcp' | 'udp';
}

/**
 * UI visibility settings - granular control over educational UI elements
 */
export interface UiVisibilitySettings {
  showInfoCards?: boolean;
  showExplanationCards?: boolean;
  showTips?: boolean;
  showQuickPresets?: boolean;
  showSectionDescriptions?: boolean;
  defaultAdvancedViews?: boolean;
}

/**
 * A user-saved survey planner preset. Shape is duplicated loosely here to keep
 * the shared module from importing renderer-only survey types. The renderer is
 * the source of truth for the strict type (see survey-presets.ts).
 */
export interface PersistedSurveyPreset {
  id: string;
  name: string;
  description: string;
  tag: string;
  isUserDefined: true;
  config: Record<string, unknown>;
  camera?: Record<string, unknown>;
}

/**
 * Settings store schema (persisted to disk)
 */
export interface SettingsStoreSchema {
  missionDefaults: SettingsMissionDefaults;
  vehicles: SettingsVehicleProfile[];
  activeVehicleId: string | null;
  flightStats: SettingsFlightStats;
  connectionMemory?: SettingsConnectionMemory;
  telemetrySpeed?: TelemetrySpeed;
  unitPreferences?: UserUnitPreferences;
  experienceLevel?: 'beginner' | 'advanced';
  experienceLevelVersion?: string;
  uiVisibility?: UiVisibilitySettings;
  showDebugLogs?: boolean;
  /** Answer the autopilot's terrain requests from the map's DEM tiles. Default on. */
  serveTerrain?: boolean;
  /** Record every connection's telemetry to a .tlog in the app data folder. Default on. */
  recordTlog?: boolean;
  /** Voice volume 0-100 while disarmed and while armed (#165). Default 100. */
  voiceVolumeDisarmed?: number;
  /** Top-bar voice level: all callouts, important only, or off. */
  voiceAlertLevel?: 'all' | 'important' | 'off';
  voiceVolumeArmed?: number;
  aiProvider?: 'claude' | 'openai' | 'gemini' | null;
  /** User-saved survey planner presets. Built-in presets ship in code. */
  surveyPresets?: PersistedSurveyPreset[];
  /** Last-used survey preset id (built-in or user-defined). Restored on app start. */
  lastSurveyPresetId?: string;
  /**
   * Last-used survey config (camera, altitude, overlaps, pattern, etc.) so
   * planner state survives app restart. Polygon and result are NOT persisted
   * (scene-specific). Loose Record shape to keep this module free of
   * renderer-only survey types.
   */
  surveySavedConfig?: Record<string, unknown>;
  /**
   * MAVLink system id this GCS transmits as (1-255, default 255). Multiple
   * stations on one link must use distinct ids or stateful transfers (params,
   * missions, FTP) interleave. The vehicle only honors RC override / joystick
   * from, and runs GCS failsafe against, the id in SYSID_MYGCS (MAV_GCS_SYSID
   * on ArduPilot 4.6+).
   */
  gcsSysid?: number;
}

// =============================================================================
// MSP Types (Betaflight/iNav/Cleanflight)
// =============================================================================

/**
 * MSP connection options
 */
export interface MSPConnectOptions {
  port: string;
  baudRate?: number; // Default: 115200
}

/**
 * MSP connection state
 */
export interface MSPConnectionState {
  isConnected: boolean;
  port: string;
  baudRate: number;
  fcVariant: string; // "BTFL", "INAV", "CLFL"
  fcVersion: string; // "4.5.1"
  boardId: string; // "SPRACINGH7"
  apiVersion: string;
  lastError?: string;
}

/**
 * MSP telemetry data (combined from multiple MSP messages)
 */
export interface MSPTelemetryData {
  // Attitude (from MSP_ATTITUDE)
  attitude?: {
    roll: number; // degrees
    pitch: number; // degrees
    yaw: number; // degrees (heading)
  };

  // Altitude (from MSP_ALTITUDE)
  altitude?: {
    altitude: number; // meters
    vario: number; // m/s
  };

  // Analog/Battery (from MSP_ANALOG)
  analog?: {
    voltage: number; // volts
    mAhDrawn: number;
    rssi: number; // 0-100%
    current: number; // amps
  };

  // Status (from MSP_STATUS)
  status?: {
    cycleTime: number; // microseconds
    cpuLoad: number; // 0-100%
    armingFlags: number;
    flightModeFlags: number;
    isArmed: boolean;
  };

  // RC Channels (from MSP_RC)
  rc?: {
    channels: number[]; // 16 channels, 1000-2000
  };

  // Motors (from MSP_MOTOR)
  motors?: {
    values: number[]; // 4-8 motors
  };

  // GPS (from MSP_RAW_GPS)
  gps?: {
    fixType: number;
    satellites: number;
    lat: number; // decimal degrees
    lon: number; // decimal degrees
    alt: number; // meters
    speed: number; // m/s
    heading: number; // degrees
  };

  // Timestamps
  timestamp: number;
}

/**
 * MSP PID configuration
 */
export interface MSPPidConfig {
  roll: { p: number; i: number; d: number };
  pitch: { p: number; i: number; d: number };
  yaw: { p: number; i: number; d: number };
}

/**
 * MSP rates configuration
 */
export interface MSPRatesConfig {
  rcRate: number[];
  superRate: number[];
  rcExpo: number[];
  ratesType: number; // 0=Betaflight, 3=Actual, 4=Quick
}

/**
 * MSP mode range
 */
export interface MSPModeRange {
  boxId: number;
  auxChannel: number;
  rangeStart: number;
  rangeEnd: number;
}

// =============================================================================
// SITL Types (Software-In-The-Loop Simulation)
// =============================================================================

/**
 * SITL configuration for starting the simulator
 */
export interface SitlConfig {
  /** EEPROM filename for persistent config storage */
  eepromFileName: string;
  /** Simulator type: 'xp' (X-Plane) or 'rf' (RealFlight) - Phase 2 */
  simulator?: 'xp' | 'rf';
  /** Use IMU data from simulator - Phase 2 */
  useImu?: boolean;
  /** Simulator IP address - Phase 2 */
  simIp?: string;
  /** Simulator port - Phase 2 */
  simPort?: number;
  /** Channel mapping string (e.g., "M01-01,S01-02") - Phase 2 */
  channelMap?: string;
  /** Serial port for RX passthrough - Phase 2 */
  serialPort?: string;
  /** Serial baud rate - Phase 2 */
  baudRate?: number;
  /** Serial stop bits - Phase 2 */
  stopBits?: 'One' | 'Two';
  /** Serial parity - Phase 2 */
  parity?: 'None' | 'Even' | 'Odd';
  /** Serial UART number for RX - Phase 2 */
  serialUart?: number;
}

/**
 * SITL profile for saved configurations.
 *
 * A profile represents a complete SITL configuration including:
 * - EEPROM file: Stores FC config (PIDs, rates, modes, etc.) - persists across restarts
 * - Simulator settings (Phase 2): X-Plane/RealFlight integration
 *
 * Each profile gets its own EEPROM file, so you can have different configurations
 * for testing (e.g., one for airplane testing, one for quad testing).
 */
export interface SitlProfile {
  /** Profile name */
  name: string;
  /** Description explaining what this profile is for */
  description?: string;
  /** EEPROM filename (auto-generated from name) */
  eepromFileName: string;
  /** Is this a standard (non-deletable) profile */
  isStandard?: boolean;
  /** Simulator type - Phase 2 */
  simulator?: 'xp' | 'rf';
  /** Enable simulator integration - Phase 2 */
  simEnabled?: boolean;
  /** Simulator IP - Phase 2 */
  simIp?: string;
  /** Simulator port - Phase 2 */
  simPort?: number;
  /** Use IMU from simulator - Phase 2 */
  useImu?: boolean;
  /** Channel mapping - Phase 2 */
  channelMap?: number[];
}

/**
 * SITL process status
 */
export interface SitlStatus {
  isRunning: boolean;
  pid?: number;
  /** Command line used to start (for debugging) */
  command?: string;
}

/**
 * SITL exit event data
 */
export interface SitlExitData {
  code: number | null;
  signal: string | null;
}

/**
 * Virtual RC channel values for SITL testing.
 * Values are -1.0 to +1.0 (maps to 1000-2000 PWM)
 * -1 = 1000 PWM, 0 = 1500 PWM, +1 = 2000 PWM
 */
export interface VirtualRCState {
  roll: number;      // -1 to +1
  pitch: number;     // -1 to +1
  yaw: number;       // -1 to +1
  throttle: number;  // -1 to +1 (but typically 0-1 for safety)
  aux1: number;      // -1 to +1
  aux2: number;      // -1 to +1
  aux3: number;      // -1 to +1
  aux4: number;      // -1 to +1 (ARM switch is typically here)
}

// =============================================================================
// ArduPilot SITL Types
// =============================================================================

/**
 * ArduPilot vehicle types
 */
export type ArduPilotVehicleType = 'copter' | 'plane' | 'rover' | 'sub';

/** The SITL program a vehicle runs: the heli model needs ArduCopter's separate heli build. */
export type ArduPilotSitlBuild = ArduPilotVehicleType | 'heli';

export function sitlBuildFor(vehicleType: ArduPilotVehicleType, model?: string): ArduPilotSitlBuild {
  return vehicleType === 'copter' && model === 'heli' ? 'heli' : vehicleType;
}

/**
 * ArduPilot release tracks
 */
export type ArduPilotReleaseTrack = 'stable' | 'beta' | 'dev';

/**
 * ArduPilot SITL simulator type
 */
export type ArduPilotSimulatorType = 'jsbsim' | 'xplane' | 'none';

/**
 * ArduPilot SITL configuration
 */
export interface ArduPilotSitlConfig {
  /** Vehicle type (copter, plane, rover, sub) */
  vehicleType: ArduPilotVehicleType;
  /** Model/frame type (e.g., 'quad', '+', 'plane', 'quadplane') */
  model?: string;
  /** Release track (stable, beta, dev) */
  releaseTrack: ArduPilotReleaseTrack;
  /** Home location */
  homeLocation: {
    lat: number;
    lng: number;
    alt: number;
    heading: number;
  };
  /** Simulation speedup (1 = real-time, 2 = 2x, etc.) */
  speedup?: number;
  /** Wipe EEPROM on start */
  wipeOnStart?: boolean;
  /** Simulator type for physics */
  simulator?: ArduPilotSimulatorType;
  /** Simulator address (for X-Plane) */
  simAddress?: string;
  /** Default parameter file path */
  defaultsFile?: string;
  /**
   * Simulated battery resting voltage (V). Written to SIM_BATT_VOLTAGE in
   * the defaults overlay so the SITL battery model initializes correctly
   * at boot. Required because runtime PARAM_SET alone does not re-init the
   * simulated SOC. Omit to leave at firmware default (12.6V / 3S LiPo).
   */
  simBattVoltage?: number;
  /**
   * Simulated battery capacity (Ah). Written to SIM_BATT_CAP_AH alongside
   * voltage. Set 0 for unlimited (voltage never sags from drain), positive
   * for realistic decay. Omit to leave at firmware default.
   */
  simBattCapAh?: number;
  /**
   * Path to a user-authored JSON physics frame file. When set, SITL launches
   * with `--model <type>:<path>` overriding the built-in frame physics. The
   * type prefix (quad/hexa/octa) is derived from customFrameMotors.
   */
  customFramePath?: string;
  /**
   * Motor count of the custom frame. Used to pick the SITL --model type
   * prefix (4=quad, 6=hexa, 8=octa). Required when customFramePath is set.
   */
  customFrameMotors?: number;
  /**
   * Use ArduDeck's in-app simulator as SITL's external flight dynamics model.
   * When set, the headless sim-engine is spawned first (it binds the JSON FDM
   * UDP port and runs our own 6DOF physics), and SITL launches with
   * `--model JSON:127.0.0.1` instead of its built-in physics. The custom frame
   * (if any) is fed to the engine rather than to SITL.
   */
  useArduDeckSim?: boolean;
  /**
   * In-app simulator fidelity controls, forwarded to the sim-engine at launch.
   * Only meaningful when `useArduDeckSim` is set.
   */
  /** Wind intensity 0..1 (0 = calm air). */
  simWindIntensity?: number;
  /** Inject realistic IMU/GPS sensor noise. */
  simSensorNoise?: boolean;
  /** Model battery voltage sag under load. */
  simBatterySag?: boolean;
  /** Level top speed (km/h) for quadplanes with a forward motor; built-in physics only. */
  topSpeedKmh?: number;
  /**
   * Physics from an external process over ArduPilot's JSON FDM link (a cargo driving Gazebo).
   * SITL launches with `-MJSON:<host>`; the in-app engine and custom frames are left out.
   */
  externalPhysics?: { kind: 'json'; host: string; port?: number };
  /** Parameter files appended after the host's own defaults stack, later files win. */
  extraDefaultsFiles?: string[];
  /** Own folder for this SITL's saved parameters and logs, so it never mixes with the user's other vehicles. */
  storage?: 'trainer';
  /** Single parameters written on top of everything else. */
  extraParams?: Record<string, number>;
  /** Set by the launcher once the matching aero file is staged in SITL's folder. */
  topSpeedAeroFile?: string;
}

/**
 * ArduPilot SITL process status
 */
export interface ArduPilotSitlStatus {
  isRunning: boolean;
  pid?: number;
  /** Set while the running SITL takes its physics from outside. */
  externalPhysics?: { kind: 'json'; host: string; port?: number };
  /** Command line used to start */
  command?: string;
  /** Vehicle type of running instance */
  vehicleType?: ArduPilotVehicleType;
  /** Port number SITL is listening on */
  tcpPort?: number;
  /**
   * When running against ArduDeck's in-app simulator, the WebSocket port the
   * sim-engine streams vehicle state on (renderer connects here for the 3D
   * world). Undefined when using built-in/external physics.
   */
  simStateWsPort?: number;
}

/**
 * Config for viewing a running ArduPilot SITL inside FlightGear. FlightGear
 * runs as a pure external-FDM viewer of the FGNetFDM stream SITL emits on
 * 127.0.0.1:5503; the aircraft is a visual shell only (physics come from SITL).
 */
export interface ArduPilotFlightGearConfig {
  /** Visual airframe shell shown in FlightGear. */
  aircraft: string;
  /** Start location so scenery loads near SITL home before FDM packets arrive. */
  lat?: number;
  lon?: number;
  /** Initial altitude in feet (FDM overrides once packets flow). */
  altitudeFt?: number;
  /** Initial heading in degrees. */
  headingDeg?: number;
  /** FGNetFDM UDP port FlightGear listens on. Defaults to 5503. */
  fdmPort?: number;
  /** Expected input rate (Hz) for the native FDM socket. Defaults to 10. */
  updateRate?: number;
  /** Launch fullscreen instead of a window. */
  fullscreen?: boolean;
  /** Window geometry when not fullscreen. Defaults to 1280x720. */
  geometry?: string;
  /** Time of day for the scene. Defaults to noon. */
  timeOfDay?: 'dawn' | 'morning' | 'noon' | 'afternoon' | 'dusk' | 'evening' | 'midnight';
  /**
   * Stream scenery for the vehicle's location via TerraSync (default true).
   * Required for any home outside FlightGear's bundled San Francisco scenery,
   * otherwise the world renders black. Set false to use only local scenery.
   */
  terraSync?: boolean;
}

/**
 * ArduPilot SITL exit data. `wasEarlyCrash` lets the renderer offer a
 * one-click "switch to dev track and retry" recovery without re-running
 * heuristics — main process knows when the process died unnaturally
 * during init.
 */
export interface ArduPilotSitlExitData {
  code: number | null;
  signal: string | null;
  uptimeMs?: number;
  wasEarlyCrash?: boolean;
  vehicleType?: ArduPilotVehicleType;
  model?: string;
  releaseTrack?: ArduPilotReleaseTrack;
  /**
   * This exit is the first half of a deliberate relaunch, so SITL is coming
   * straight back and the renderer must not report it as stopped or offer crash
   * recovery. An `ARDUPILOT_SITL_STARTED` follows when the new process is up, or
   * an `ARDUPILOT_SITL_ERROR` if the relaunch failed. Absent or false on every
   * unexpected death, which stays a genuine stop.
   */
  relaunching?: boolean;
}

/**
 * The config SITL is actually running with, pushed after every successful spawn.
 *
 * `homeLocation` is the point that matters: a relaunch driven by the sim
 * handover endpoint moves the take-off point without the renderer asking, and
 * the renderer's own copy would otherwise stay at the old location forever.
 */
export interface ArduPilotSitlStartedData {
  homeLocation: { lat: number; lng: number; alt: number; heading: number };
  vehicleType: ArduPilotVehicleType;
  model: string;
  releaseTrack: ArduPilotReleaseTrack;
  pid?: number;
  /** Full command line, for the SITL console output pane. */
  command?: string;
  /** True when this spawn replaced a running SITL rather than starting a cold one. */
  wasRelaunch?: boolean;
}

/**
 * Spatial arrangement of swarm spawn points around the base home location.
 * `grid` packs instances into a roughly-square lattice, `line` lays them out
 * in an east-west row, `circle` spreads them evenly around a ring.
 */
export type SwarmFormation = 'grid' | 'line' | 'circle';

/**
 * Swarm SITL launch request. The per-vehicle airframe (vehicleType / model /
 * releaseTrack / speedup) and the BASE home location are taken from the same
 * fields the single-SITL config uses; the swarm-specific fields below control
 * how many instances spawn and how their spawn points are spread.
 */
export interface SwarmSitlConfig {
  vehicleType: ArduPilotVehicleType;
  model?: string;
  releaseTrack: ArduPilotReleaseTrack;
  /** Center of the formation. Each instance is offset from here. */
  homeLocation: { lat: number; lng: number; alt: number; heading: number };
  speedup?: number;
  /** Wipe each instance's EEPROM on first start. */
  wipeOnStart?: boolean;
  /** Copters only: take the exact position from the simulator, so they can arm within seconds instead of finding GPS first. */
  quickReady?: boolean;
  /** Copters only: an obstacle sensor all around, fed by the Trainer, and ArduPilot told to keep its distance. */
  obstacleSensor?: boolean;
  /** Number of vehicles to spawn (2-20). */
  count: number;
  /** Nominal distance between neighbouring spawn points, metres. */
  spacingM: number;
  /** Spawn-point arrangement around the base home. */
  formation: SwarmFormation;
}

/** Lifecycle state of one swarm instance. */
export type SwarmInstanceState = 'spawning' | 'ready' | 'exited' | 'error';

/**
 * One spawned SITL instance. `tcpPort` is the MAVLink TCP port the desktop
 * connects to (5760 + 10*index, via ArduPilot's `-I` instance offset);
 * `sysid` is the MAVLink system id written to SYSID_THISMAV so each vehicle
 * is distinct on the link.
 */
export interface SwarmInstanceStatus {
  index: number;
  sysid: number;
  tcpPort: number;
  home: { lat: number; lng: number; alt: number; heading: number };
  state: SwarmInstanceState;
  pid?: number;
  error?: string;
}

/** Aggregated swarm status. */
export interface SwarmSitlStatus {
  isRunning: boolean;
  instances: SwarmInstanceStatus[];
}

/** A single stdout/stderr line emitted by a swarm instance. */
export interface SwarmSitlLogLine {
  index: number;
  sysid: number;
  isError: boolean;
  line: string;
}

/**
 * ArduPilot SITL download progress
 */
export interface ArduPilotSitlDownloadProgress {
  vehicleType: ArduPilotSitlBuild;
  releaseTrack: ArduPilotReleaseTrack;
  progress: number;  // 0-100
  bytesDownloaded: number;
  totalBytes: number;
  status: 'downloading' | 'extracting' | 'complete' | 'error';
  error?: string;
}

/**
 * ArduPilot SITL binary info
 */
export interface ArduPilotSitlBinaryInfo {
  vehicleType: ArduPilotSitlBuild;
  releaseTrack: ArduPilotReleaseTrack;
  exists: boolean;
  path?: string;
  version?: string;
  downloadedAt?: string;
}

// ── PX4 SITL ─────────────────────────────────────────────────────────────────
// PX4 SITL mirrors the ArduPilot flow (download a prebuilt bundle from our
// releases, spawn it, connect over UDP) with two real differences: PX4 has no
// standalone single binary, so the download is a per-track BUNDLE (the `px4`
// executable + its rootfs + a physics backend) that covers every airframe via
// the PX4_SIM_MODEL env var; and physics come from a bundled simulator backend
// (jMAVSim by default) rather than ArduPilot's built-in FDM.

/** PX4 airframe classes offered in the SITL picker. Each maps to a PX4_SIM_MODEL. */
export type Px4VehicleType = 'copter' | 'plane' | 'vtol' | 'rover';

/** PX4 release tracks (mirror of ArduPilot's, resolved to PX4 branches in the downloader). */
export type Px4ReleaseTrack = 'stable' | 'beta' | 'dev';

/** Physics backend bundled with the PX4 SITL download. */
export type Px4SimulatorBackend = 'jmavsim' | 'gz' | 'none';

/**
 * PX4 SITL configuration. Shape parallels ArduPilotSitlConfig so the renderer
 * tab and store can mirror the ArduPilot ones.
 */
export interface Px4SitlConfig {
  /** Airframe class (copter, plane, vtol, rover). */
  vehicleType: Px4VehicleType;
  /** PX4_SIM_MODEL override (e.g. 'iris', 'standard_vtol', 'plane', 'rover'). Derived from vehicleType when omitted. */
  model?: string;
  /** Release track (stable, beta, dev). */
  releaseTrack: Px4ReleaseTrack;
  /** Home location, written via PX4_HOME_LAT/LON/ALT + heading. */
  homeLocation: {
    lat: number;
    lng: number;
    alt: number;
    heading: number;
  };
  /** Simulation speedup (PX4_SIM_SPEED_FACTOR). 1 = real-time. */
  speedup?: number;
  /** Wipe the SITL EEPROM/params on start. */
  wipeOnStart?: boolean;
  /** Physics backend. Defaults to 'jmavsim'. */
  simulator?: Px4SimulatorBackend;
}

/** PX4 SITL process status. */
export interface Px4SitlStatus {
  isRunning: boolean;
  pid?: number;
  /** Command line used to start. */
  command?: string;
  /** Airframe class of the running instance. */
  vehicleType?: Px4VehicleType;
  /** UDP port PX4 offers MAVLink to the GCS on (14550). */
  udpPort?: number;
}

/** PX4 SITL exit event. */
export interface Px4SitlExitData {
  code: number | null;
  signal: string | null;
  uptimeMs?: number;
  wasEarlyCrash?: boolean;
  vehicleType?: Px4VehicleType;
  model?: string;
  releaseTrack?: Px4ReleaseTrack;
  /** First half of a deliberate relaunch: a PX4_SITL_STARTED (or _ERROR) follows. */
  relaunching?: boolean;
}

/** The config PX4 SITL is actually running with, pushed after every spawn. */
export interface Px4SitlStartedData {
  homeLocation: { lat: number; lng: number; alt: number; heading: number };
  vehicleType: Px4VehicleType;
  model: string;
  releaseTrack: Px4ReleaseTrack;
  pid?: number;
  command?: string;
  wasRelaunch?: boolean;
}

/**
 * PX4 SITL download progress. Keyed by track only: one bundle per track covers
 * every airframe (unlike ArduPilot's per-vehicle binaries).
 */
export interface Px4SitlDownloadProgress {
  releaseTrack: Px4ReleaseTrack;
  progress: number;  // 0-100
  bytesDownloaded: number;
  totalBytes: number;
  status: 'downloading' | 'extracting' | 'complete' | 'error';
  error?: string;
}

/** PX4 SITL bundle info (per track). */
export interface Px4SitlBinaryInfo {
  releaseTrack: Px4ReleaseTrack;
  exists: boolean;
  /** Path to the bundle's `px4` executable. */
  path?: string;
  version?: string;
  downloadedAt?: string;
}

/**
 * UI grouping for the SITL frame picker. Mirrors the categories the main
 * process derives from frame names — kept as a string union so adding new
 * groupings doesn't require a coordinated renderer change.
 */
export type ArduPilotFrameCategory =
  | 'Multirotor' | 'Helicopter' | 'Plane' | 'Quadplane'
  | 'Tailsitter' | 'Rover' | 'Boat' | 'Sub' | 'Other';

/**
 * One frame entry returned by the main process. `defaultParamFiles` lists
 * the upstream `Tools/autotest/`-relative paths that will be stacked into
 * the binary's `--defaults` arg at launch time.
 */
export interface ArduPilotFrameInfo {
  value: string;
  label: string;
  vehicleType: ArduPilotVehicleType;
  category: ArduPilotFrameCategory;
  defaultParamFiles: string[];
}

/**
 * Result of listing frames. `source` tells the UI whether the data is fresh
 * from upstream, served from disk cache, or a hardcoded fallback when the
 * network is unreachable on first run.
 */
export interface ArduPilotFrameCatalog {
  frames: ArduPilotFrameInfo[];
  source: 'fresh' | 'cached' | 'fallback';
  fetchedAt?: string;
  error?: string;
}

// =============================================================================
// Update / Version Types
// =============================================================================

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

// =============================================================================
// MAVLink Signing Types
// =============================================================================

export interface SigningStatus {
  enabled: boolean;
  hasKey: boolean;
  sentToFc: boolean;
  /** First 6 bytes of key as hex for visual identification */
  keyFingerprint?: string;
  /** Full key as Base64 (matches Mission Planner display format) */
  keyBase64?: string;
  /** True when our key doesn't match the FC's signing key */
  keyMismatch?: boolean;
  /** All saved signing keys (fingerprint, label, associated FC system IDs) */
  savedKeys?: Array<{ fingerprint: string; label?: string; systemIds: number[] }>;
}

export interface AppUpdateInfo {
  status: AppUpdateStatus;
  currentVersion: string;
  canAutoUpdate: boolean;
  latestVersion?: string;
  releaseUrl?: string;
  releaseName?: string;
  publishedAt?: string;
  downloadProgress?: number; // 0-100
  bytesDownloaded?: number;
  totalBytes?: number;
  downloadSpeed?: number; // bytes per second
  error?: string;
}

/**
 * MAVLink STATUSTEXT severity levels (RFC-5424)
 */
export type StatusSeverity =
  | 'EMERGENCY'   // 0
  | 'ALERT'       // 1
  | 'CRITICAL'    // 2
  | 'ERROR'       // 3
  | 'WARNING'     // 4
  | 'NOTICE'      // 5
  | 'INFO'        // 6
  | 'DEBUG';      // 7

export const SEVERITY_LABELS: StatusSeverity[] = [
  'EMERGENCY', 'ALERT', 'CRITICAL', 'ERROR', 'WARNING', 'NOTICE', 'INFO', 'DEBUG',
];

/**
 * A MAVLink STATUSTEXT message received from the FC
 */
export interface StatusMessage {
  severity: number;
  severityLabel: StatusSeverity;
  text: string;
  timestamp: number;
  count: number;
}

/**
 * Telemetry stream speed preset
 * Controls MAVLink SET_MESSAGE_INTERVAL rates
 */
/**
 * 'fc' sends NO rate requests at all (Mission Planner's "-1" / MAVProxy
 * `set streamrate -1`): the FC streams at its own configured SRx_* rates.
 * Important on bandwidth-tuned links, and avoids ArduPilot persisting our
 * REQUEST_DATA_STREAM rates into the user's SRx_* parameters.
 */
export type TelemetrySpeed = 'fc' | 'eco' | 'normal' | 'max';

/**
 * A vehicle that is not streaming, and whose stream rates cannot be requested
 * without writing to its parameters. Sent to the renderer so the pilot can
 * decide, rather than the app deciding for them.
 */
export interface LegacyStreamConsentRequest {
  /** Stable identity of the link that needs it. */
  requestId: string;
  sysid: number;
  compid: number;
  mavType: number | null;
  /** Human label, e.g. "ArduPlane" or a fleet vehicle name. */
  label: string;
  /** True for a background / fleet link rather than the primary connection. */
  isFleetLink: boolean;
}

// =============================================================================
// Tile Cache Types (Offline Maps)
// =============================================================================

export interface TileCacheStats {
  totalTiles: number;
  totalSizeBytes: number;
  layers: Record<string, { tiles: number; bytes: number }>;
}

export interface TileCacheDownloadProgress {
  downloadId: string;
  totalTiles: number;
  downloadedTiles: number;
  skippedTiles: number;
  failedTiles: number;
  bytesDownloaded: number;
  status: 'downloading' | 'complete' | 'cancelled';
}

export interface TileCacheSettings {
  maxCacheSizeGB: number;
  enableAutoCache: boolean;
  maxZoomAutoCache: number;
}

export interface TileCacheDownloadRegion {
  id: string;
  bounds: { north: number; south: number; east: number; west: number };
  minZoom: number;
  maxZoom: number;
  layers: string[];
  downloadedAt: number;
  tileCount: number;
}

// ============================================================================
// Fleet vault (local git repo + GitHub sync)
// ============================================================================

export interface FleetRepoStatus {
  path: string;
  initialized: boolean;
  commitCount: number;
  /** Push automatically after every snapshot */
  autoSync: boolean;
  github: {
    connected: boolean;
    /** 'github' = app-managed repo; 'custom' = user-provided HTTPS remote */
    mode: 'github' | 'custom';
    login?: string;
    /** Repo name (github mode) or remote URL (custom mode) */
    repo?: string;
    lastSyncAt?: number;
    lastSyncError?: string;
  };
}

export interface FleetRepoHistoryEntry {
  oid: string;
  message: string;
  timestamp: number;
  /** Repo-relative paths this commit touched (vs first parent) */
  files: string[];
}

export interface FleetRepoUnit {
  uid: string;
  name: string;
  vehicleType?: string;
  sitl?: boolean;
  /** Additional board ids that map to this unit (identity scheme changes, replaced FC) */
  aliases?: string[];
  lastSnapshotAt?: number;
  paramCount?: number;
}

export interface FleetRepoSite {
  site: string;
  hasBoundary: boolean;
  missions: string[];
}

/** A mission stored in the vault in ArduDeck's own format, groups intact. */
export interface VaultMission {
  site: string;
  path: string;
  id: string;
  name: string;
  waypointCount: number;
  updatedAt: string;
}

/** A survey area document stored in the vault, as listed from the repo. */
export interface VaultSurveyArea {
  site: string;
  path: string;
  id: string;
  name: string;
  revision: number;
  generatorId: string;
  updatedAt: string;
}

export interface GithubDeviceStart {
  userCode: string;
  verificationUri: string;
  interval: number;
  deviceCode: string;
}
