/** Gauges drawn like an aircraft panel, for screens built into a model's cockpit. */
export type CockpitStyle = 'warbird' | 'sixpack' | 'jet';
export type CockpitGauge = 'asi' | 'attitude' | 'altimeter' | 'vsi' | 'heading' | 'power' | 'fuel';
export type DisplayPageId = `${CockpitStyle}-${CockpitGauge}` | 'attitude' | 'heading' | 'speed' | 'altitude' | 'vsi' | 'battery' | 'gps' | 'home' | 'wind' | 'flight-mode' | 'link' | 'ekf'
  | 'mission' | 'flight-data' | 'flight-timer' | 'annunciator' | 'rtk' | 'messages' | 'battery-pack' | 'rangefinder' | 'proximity' | 'tilt' | 'steer' | 'xtrack' | 'survey' | `battery${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
export type DisplayInputId = 'can' | 'usb' | 'net';
export type DisplayPageMode = 'auto' | 'button' | 'rc' | 'stay';
export type DisplayAlertId = 'battery' | 'failsafe' | 'ekf' | 'fence' | 'critical' | 'terrain' | 'wrongVehicle';

/** Error of a command over Wi-Fi to a display that this computer has no key for. */
export const DISPLAY_NEEDS_USB = 'needs usb'; // i18n-exempt: internal

export interface DisplayTarget {
  /** Only ask through the running telemetry feed; never open the port for it. */
  openOnly?: boolean;
  port?: string;
  ip?: string;
}

export interface DisplayScreenConfig {
  board: string;
  rot: 0 | 1 | 2 | 3;
  swapRB: boolean;
  spi: number;
}

export interface DisplayConfig {
  name: string;
  sysid: number;
  wifi?: { ssid: string; pass: string };
  tcp?: { host: string; port: number };
  order: DisplayInputId[];
  off: DisplayInputId[];
  pages: DisplayPageId[];
  page: DisplayPageMode;
  /** RC channel (1 to 18) that turns pages in 'rc' mode: every flip to high shows the next page. */
  pageRc?: number;
  alerts: Record<DisplayAlertId, boolean>;
  screen: DisplayScreenConfig;
}

/** How the display's Wi-Fi is doing, as the firmware reports it. */
export type DisplayWifiState = 'off' | 'joining' | 'no_network' | 'wrong_password' | 'no_ip' | 'connected';

/** Reply to "#AD HELLO". */
export interface DisplayHello {
  fw: 'ardudeck-display';
  ver: string;
  chip: string;
  mac: string;
  name?: string;
  ip?: string;
  /** Input on screen now, or none. */
  live?: DisplayInputId | 'none';
  /** Missing on firmware from before this was reported. */
  wifi?: DisplayWifiState;
  /** Pages this firmware can draw; missing on firmware from before the list was sent, which has the first seven. */
  pages?: string[];
  /** Page change modes this firmware knows; missing on firmware from before 'rc'. */
  pageModes?: string[];
  /** Only over USB. */
  cfg?: Partial<DisplayConfig>;
  /** Over Wi-Fi it only takes commands sealed with the key it got over USB. */
  sealed?: number;
  /** Which key it has; empty when none. */
  keyId?: string;
  /** Page on screen now; missing on firmware from before it was reported, and while no page is shown. */
  page?: string;
}

/** A board said which page came on screen ("#AD PAGE <id>"); null while it shows none. */
export interface DisplayPageReport {
  port: string;
  page: string | null;
}

/** A printable housing for one board, read from hardware/esp32-display/housings/<board>/. */
export type HousingUse = 'desk' | 'panel' | 'panel57' | 'cockpit' | 'radio';
export type Vec3 = [number, number, number];
/** One screen in the model: the picture's centre, its right and up directions, its size in mm. */
export interface HousingScreen { module: string; center: Vec3; right: Vec3; up: Vec3; w: number; h: number; round: boolean; /** Cockpits: the instrument the Workbench planned for it. */ face?: string; /** Cockpits: the planned split of the screen into instruments, in screen pixels. */ areas?: { x: number; y: number; w: number; h: number; face: string }[]; /** Single-screen cockpits: where each instrument is clear of the printed bezel, and the real window around it, in screen pixels. */ bezel?: { face: string; x: number; y: number; w: number; h: number; round?: boolean; window?: { x: number; y: number; w: number; h: number } }[]; /** Which board drives it, and its CS line on that board. */ board: number; cs: number }
export interface HousingPart { name: string; file: string; group: string; count: number; filament: string; on: string; supports: boolean; size: Vec3; volume_mm3: number; area_mm2: number; color: string; /** The direction in the STL that goes on the bed. */ down?: Vec3; /** Phone mounts: the settings this part was checked with. */ walls?: number; infill?: number }
export interface HousingHardware { kind: 'insert' | 'screw' | 'panelScrew' | 'dockScrew' | 'siliconeWire' | 'kapton' | 'dupont' | 'velcro' | 'boltTilt' | 'boltCradle' | 'boltThumb' | 'handleScrew' | 'countersunk' | 'nut' | 'washer' | 'cord'; qty: number; size?: string }
export interface PrintLevel { layer: number; walls: number; infill: number; pattern: string }
export interface HousingItem {
  id: string; kind: 'housing' | 'cockpit' | 'mount'; dir: string; use: HousingUse; build: 'compact' | 'normal';
  /** Items of one family are options of one choice: builds of a housing, screen counts of a cockpit. */
  family: string;
  /** Board ids it is drawn for, and how many it needs. */
  boards: string[]; boardCount: number;
  screens: HousingScreen[]; size: Vec3; parts: HousingPart[];
  /** Bought parts (displays, boards), for the 3D view only. */
  models: { file: string; color: string; name: string; opacity?: number }[];
  hardware: HousingHardware[];
  cutout?: { mm: string | null; files: string[] };
  /** Data URL of the item's picture. */
  thumb: string | null;
  slug?: string; look?: string; levels?: Record<string, PrintLevel>;
  /** Cockpits: where the FPV camera sits, for the pilot's view. */
  eye?: { pos: Vec3; pitch: number };
  /** Phone mounts: the radio, how the mount holds on it and the heaviest phone, case included. */
  radio?: string; fixing?: 'handle' | 'nano' | 'jr'; phoneLimitG?: number;
  /** Phone mounts: saved with the parts but not in the assembly (fit gauges, pads for other phones). */
  spares?: HousingPart[];
  /** Phone mounts: parts to have cut from metal. */
  metal?: HousingPart[];
}
export interface HousingCatalog { nozzle: number; line: number; bed: [number, number]; levels: Record<string, PrintLevel>; filaments: Record<string, { density: number; nozzle_c: number; bed_c: number; note?: string }>; items: HousingItem[] }

/** One network from the board's own scan ("#AD SCAN_WIFI"). */
export interface DisplayWifiNetwork {
  ssid: string;
  rssi: number;
  channel: number;
  secured: boolean;
}
