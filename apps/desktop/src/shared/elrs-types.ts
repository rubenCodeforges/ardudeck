/** Shared types for the ExpressLRS updater. */

export type ElrsKind = 'rx' | 'tx';
/** fc: over the wires of an ArduPilot flight controller, through its USB. */
export type ElrsWay = 'wifi' | 'usb' | 'etx' | 'fc';
/** EU CE needs listen-before-talk firmware; ISM is the rest of the world. */
export type ElrsRegion = 'LBT' | 'FCC';
export type ElrsRxAsTx = 'internal' | 'external';

/** options.json as the device stores it. Keys ArduDeck does not know are carried over untouched. */
export type ElrsOptions = Record<string, unknown>;

export interface ElrsTarget {
  /** vendor.group.model in ELRS's targets.json. */
  id: string;
  vendor: string;
  name: string;
  kind: ElrsKind;
  firmware: string;
  platform: string;
  minVersion: string;
  methods: string[];
  /** Flashed through the radio's own USB. */
  inRadio: boolean;
  has24: boolean;
  has900: boolean;
}

export interface ElrsCatalog {
  targets: ElrsTarget[];
  stable: string[];
  test: string[];
  /** Newest version already on this computer, null when none. */
  downloaded: string[];
  /** The server could not be reached; this is the last list it gave. */
  offline: boolean;
  /** When the server gave this list. */
  checkedAt: number;
}

export interface ElrsDevice {
  way: ElrsWay;
  /** Wi-Fi address or serial port. */
  address: string;
  kind: ElrsKind;
  product: string;
  /** Name of the firmware it runs, like UNIFIED_ESP8285_2400_RX. */
  firmware: string;
  version: string | null;
  targetId: string | null;
  region: ElrsRegion | null;
  options: ElrsOptions;
  rxAsTx: ElrsRxAsTx | null;
  /**
   * known: boundUid is what the receiver uses. loaned: bound for now, goes back to the one in its firmware.
   * own: the receiver has it in its own memory, or has none.
   */
  binding: 'known' | 'loaned' | 'own';
  boundUid: number[] | null;
  /** Models it can be, when it only gave its short name. */
  candidates?: string[];
  /** The flight controller's serial port it is on. */
  fcPort?: number;
}

/** What the user changed. A missing field stays as it is on the device. */
export interface ElrsChanges {
  /** Empty: the binding stays. */
  phrase?: string;
  ssid?: string;
  password?: string;
  domain?: number;
  wifiAfter?: number;
  serialBaud?: number;
  lockOnFirst?: boolean;
  telemetryMs?: number;
}

export interface ElrsJob {
  targetId: string;
  version: string;
  region: ElrsRegion;
  rxAsTx: ElrsRxAsTx | null;
  changes: ElrsChanges;
  /** The device as it was read; null when it could not be read or there is none. */
  device: ElrsDevice | null;
  way: ElrsWay | 'file';
  port?: string;
}

export type ElrsStage = 'read' | 'download' | 'check' | 'write' | 'finish';
export interface ElrsProgress { stage: ElrsStage; percent: number }

export type ElrsErrorCode =
  | 'offline' | 'badDownload' | 'unknownModel' | 'wrongFirmware' | 'settingsTooLong' | 'needSettings' | 'badPhrase'
  | 'noDevice' | 'notElrs' | 'portBusy' | 'noTool' | 'noConnect' | 'noCli' | 'unreadable' | 'phraseForOlder' | 'rejected' | 'readFailed' | 'writeFailed' | 'cancelled' | 'busy' | 'other'
  | 'fcSilent' | 'fcOther' | 'fcArmed' | 'fcNoReceiver' | 'fcSettings' | 'fcNoAnswer' | 'fcNotFound' | 'radioOn' | 'rxMavlink' | 'modelUnknown';

export type ElrsResult<T> = { ok: true; value: T } | { ok: false; code: ElrsErrorCode; detail?: string };

export interface ElrsWritten { savedTo?: string; restarts: 'self' | 'power' | 'none' | 'running' }

export interface EdgeTxFirmwareInfo {
  latest: string;
  sdLatest: string | null;
}

export interface EdgeTxPrepared {
  /** uf2: ArduDeck copies it to the radio's update drive. bin: it is on the card, the radio writes it. */
  kind: 'uf2' | 'bin';
  file: string;
  board: string;
  backup: string;
}

export interface EdgeTxUpdateProgress { step: 'backup' | 'download' | 'check' | 'wait' | 'write' | 'card'; percent: number }
export type EdgeTxUpdateError = 'offline' | 'badDownload' | 'noCard' | 'boardUnknown' | 'wrongBoard' | 'noSpace' | 'timeout' | 'cancelled' | 'other';
export type EdgeTxResult<T> = { ok: true; value: T } | { ok: false; code: EdgeTxUpdateError; detail?: string };
