import type { CockpitSetup } from './cockpit-setup';

/** Number on the map, latitude and longitude * 1e7. */
export type CockpitWaypoint = [number, number, number];
/** The board keeps no more. */
export const COCKPIT_WAYPOINTS = 48;
/** Settings and answers of hardware/esp32-cockpit. */
export interface CockpitScreenConfig { chip: 'ili9341' | 'st7789' | 'st7796' | 'gc9a01' | 'st7735'; /** Upright size; `rot` counts quarter turns. */ w: number; h: number; rot: number; flipH: boolean; flipV: boolean; /** The panel needs its colours inverted against the chip's usual setting. */ invert?: boolean; /** Red and blue the other way round than the chip's usual setting. */ swapRB?: boolean; layout: string; /** One layout per box instead, in pixels of the picture as mounted. */ areas?: { x: number; y: number; w: number; h: number; layout: string; /** round: the simple version for round glass, in a circle. wide, tall: shaped to the clip window on round glass, tall with more to show. */ form?: 'round' | 'wide' | 'tall'; /** Per cent; the layout itself is `w / zoom` wide. */ zoom?: number; /** What is seen of it, when that is not the box itself. Sky, ground and map fill it. */ clip?: { x: number; y: number; w: number; h: number; round?: boolean } }[]; /** The module has no CS pin. */ noCs?: boolean; /** What a tap shows next, after the picture above; only on the first screen. */ pages?: Pick<CockpitScreenConfig, 'layout' | 'areas'>[] }
export interface CockpitConfig {
  name: string;
  /** Colours and letters, one for the whole board. */
  look?: string;
  /** Single colours of the look replaced, as #rrggbb, and `hud`. Null: all its own. A new `look` alone keeps them. */
  colors?: Record<string, string> | null;
  /** A touch sensor on these pins; null: none. */
  touch?: { sda: number; scl: number } | null;
  /** Pointers on every compass: next waypoint, region of interest, home. One without a known position stays away. */
  bearings?: ('wp' | 'roi' | 'home')[];
  /** 0: the first autopilot heard. */
  sysid: number;
  screens: CockpitScreenConfig[];
  hud: CockpitScreenConfig | null;
  /** Inputs, the preferred one first. */
  order: ('fc' | 'usb' | 'bridge' | 'net')[];
  /** A bridge in the aircraft, in place of `wifi`: ArduDeck's own pairs by itself, others are reached over their Wi-Fi. Keys left out stay. */
  bridge?: { via: 'espnow' | 'wifi'; ssid?: string; pass?: string; host?: string; port?: number } | null;
  /** Left out, the board keeps its password. */
  wifi?: { ssid: string; pass?: string };
}
export interface CockpitHello {
  fw: 'ardudeck-cockpit';
  touch?: { state: 'off' | 'searching' | 'ok' | 'unknown'; /** Its name, or the addresses that answered. */ chip?: string };
  ver: string;
  chip: string;
  mac: string;
  name?: string;
  live?: 'fc' | 'usb' | 'bridge' | 'net' | 'none';
  bridge?: { state: 'off' | 'looking' | 'searching' | 'connected'; name?: string; id?: string; rssi?: number };
  /** 0: no flight controller heard yet. */
  fcBaud?: number;
  attitudeHz?: number;
  fps?: number[];
  hudFps?: number;
  wifi?: 'off' | 'joining' | 'no_network' | 'wrong_password' | 'no_ip' | 'connected';
  ip?: string;
  /** Its settings, without passwords. */
  cfg?: Partial<CockpitConfig>;
  /** What `areas` can do; 2 has `zoom` and `clip`, 5 `form` and the `gauge-rc` layout, 6 the dials of the instrument displays. Older firmware leaves it out. */
  areas?: number;
  /** 1: draws `look`. */
  looks?: number;
  /** 1: draws `colors`. */
  colors?: number;
  /** 1: draws `bearings`. */
  bearings?: number;
  /** 1: takes the waypoints over USB. */
  mission?: number;
  /** A screen that could not be started. */
  error?: string;
}
/** 'heard': the answer it already gave while asked as a display. 'open': only over a port that is open, since opening resets the board. */
export type CockpitAsk = 'heard' | 'open';

/** A cockpit chosen outside ArduDeck (Trainer, website). Names are checked against the catalog where it is shown. */
export interface CockpitLink {
  /** Printed cockpit, by its name in the housings catalog. */
  cockpit: string;
  /** One instrument per opening, left to right and top to bottom. */
  faces: string[];
  look?: string;
  colors?: string;
  /** All of it: divided screens, own colours, pointers. Goes before the three above. */
  setup?: CockpitSetup;
}
