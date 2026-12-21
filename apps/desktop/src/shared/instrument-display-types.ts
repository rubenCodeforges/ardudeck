/** Gauges drawn like an aircraft panel, for screens built into a model's cockpit. */
export type CockpitStyle = 'warbird' | 'sixpack' | 'jet';
export type CockpitGauge = 'asi' | 'attitude' | 'altimeter' | 'vsi' | 'heading' | 'power' | 'fuel';
export type DisplayPageId = `${CockpitStyle}-${CockpitGauge}` | 'attitude' | 'heading' | 'speed' | 'altitude' | 'vsi' | 'battery' | 'gps' | 'home' | 'wind' | 'flight-mode' | 'link' | 'ekf'
  | 'mission' | 'flight-data' | 'flight-timer' | 'annunciator' | 'rtk' | 'messages' | 'battery-pack' | 'rangefinder' | 'proximity' | 'tilt' | 'steer' | 'xtrack' | 'survey' | `battery${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
export type DisplayInputId = 'can' | 'usb' | 'net';
export type DisplayPageMode = 'auto' | 'button' | 'rc' | 'stay';
export type DisplayAlertId = 'battery' | 'failsafe' | 'ekf' | 'fence' | 'critical' | 'terrain' | 'wrongVehicle';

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
  cfg?: Partial<DisplayConfig>;
}

/** A printable housing for one board, read from hardware/esp32-display/housings/<board>/. */
export interface DisplayHousing {
  board: string;
  readme: string;
  /** Data URL of the render image, when the folder has one. */
  render?: string;
  stls: { name: string; bytes: number }[];
}

/** One network from the board's own scan ("#AD SCAN_WIFI"). */
export interface DisplayWifiNetwork {
  ssid: string;
  rssi: number;
  channel: number;
  secured: boolean;
}
