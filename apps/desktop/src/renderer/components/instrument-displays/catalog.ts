import type { CockpitGauge, CockpitStyle, DisplayAlertId, DisplayConfig, DisplayInputId, DisplayPageId } from '../../../shared/instrument-display-types';

export type BoardShape = 'round' | 'square' | 'wide' | 'tall';
export type BoardKind = 'devkit' | 'allInOne' | 'own';

export interface DisplayBoard {
  /** Also the housing folder in hardware/esp32-display/housings. */
  id: string;
  kind: BoardKind;
  shape: BoardShape;
  /** Brand or part name, shown as is. */
  name: string;
  driver: string;
  res: string;
  /** Chips the firmware build runs on. */
  chips: string[];
  /** Firmware build: dist/ardudeck-display-<firmware>.bin. */
  firmware: string;
  /** Locale key for the one-line description under the name. */
  noteKey: string;
  /** Screen wires, ESP32 to display. */
  wiring?: { pin: string; gpio: string; color: string }[];
  /** ESP32 pins to a 3.3 V CAN transceiver, for DroneCAN. */
  can: { tx: string; rx: string };
  /** Page button pin, wired to GND; null means the board's own BOOT button. */
  button: string | null;
}

const WIRE_COLORS = { VCC: '#ef4444', GND: '#6b7280', SCL: '#f59e0b', SDA: '#eab308', CS: '#22c55e', DC: '#3b82f6', RST: '#a855f7' } as const;
export const CAN_COLORS = { tx: '#0ea5e9', rx: '#14b8a6' } as const;

function wiring(pins: [keyof typeof WIRE_COLORS, string][]): DisplayBoard['wiring'] {
  return pins.map(([pin, gpio]) => ({ pin, gpio, color: WIRE_COLORS[pin] }));
}

export const DISPLAY_BOARDS: DisplayBoard[] = [
  {
    id: 'devkitc38', kind: 'devkit', shape: 'round', name: 'ESP32 DevKitC 38-pin', driver: 'GC9A01', res: '240 × 240', chips: ['esp32'], firmware: 'esp32', noteKey: 'displays:board.note.driverRes',
    wiring: wiring([['VCC', '3V3'], ['GND', 'GND'], ['SCL', 'GPIO 18'], ['SDA', 'GPIO 23'], ['CS', 'GPIO 15'], ['DC', 'GPIO 2'], ['RST', 'GPIO 4']]),
    can: { tx: 'GPIO 21', rx: 'GPIO 22' },
    button: null,
  },
  {
    id: 'c3-supermini', kind: 'devkit', shape: 'round', name: 'ESP32-C3 SuperMini', driver: 'GC9A01', res: '240 × 240', chips: ['esp32c3'], firmware: 'c3-supermini', noteKey: 'displays:board.note.driverRes',
    wiring: wiring([['VCC', '3V3'], ['GND', 'GND'], ['SCL', 'GPIO 4'], ['SDA', 'GPIO 6'], ['CS', 'GPIO 7'], ['DC', 'GPIO 5'], ['RST', 'GPIO 3']]),
    can: { tx: 'GPIO 1', rx: 'GPIO 0' },
    button: 'GPIO 10',
  },
  {
    id: 'xiao-s3', kind: 'devkit', shape: 'round', name: 'Seeed XIAO ESP32-S3', driver: 'GC9A01', res: '240 × 240', chips: ['esp32s3'], firmware: 'xiao-s3', noteKey: 'displays:board.note.driverRes', // i18n-exempt: board name
    wiring: wiring([['VCC', '3V3'], ['GND', 'GND'], ['SCL', 'D8 (GPIO 7)'], ['SDA', 'D10 (GPIO 9)'], ['CS', 'D1 (GPIO 2)'], ['DC', 'D2 (GPIO 3)'], ['RST', 'D3 (GPIO 4)']]),
    can: { tx: 'D4 (GPIO 5)', rx: 'D5 (GPIO 6)' },
    button: 'D0 (GPIO 1)',
  },
];

/** Board ids from before the housing boards, kept so saved displays still find their board. */
const LEGACY_BOARDS: Record<string, string> = { gc9a01: 'devkitc38', st7789: 'devkitc38', ili9341: 'devkitc38' };

export function findBoard(id: string | undefined): DisplayBoard | undefined {
  const real = id ? LEGACY_BOARDS[id] ?? id : id;
  return DISPLAY_BOARDS.find((b) => b.id === real);
}

export function boardFits(board: DisplayBoard, chip: string | undefined): boolean {
  if (!chip || board.chips.length === 0) return true;
  return board.chips.includes(chip);
}

const CHIP_FAMILIES = ['esp32s3', 'esp32s2', 'esp32c3', 'esp32c6', 'esp32h2'];

/** Chip family from esptool output: "ESP32-S3 (revision v0.2)" is esp32s3, "ESP32-D0WD-V3" is esp32. */
export function chipId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const flat = raw.toLowerCase().replace(/\(.*\)/, '').replace(/[- ]/g, '').trim();
  return CHIP_FAMILIES.find((f) => flat.startsWith(f)) ?? (flat.startsWith('esp32') ? 'esp32' : flat);
}

/** Battery monitors 1 to 9, one fixed gauge each on the map. */
const PACKS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Map instruments the display can draw; the key is the telemetry map instrument id. */
export const PAGE_FOR_INSTRUMENT: Record<string, DisplayPageId> = {
  attitude: 'attitude',
  heading: 'heading',
  speed: 'speed',
  altitude: 'altitude',
  vsi: 'vsi',
  battery: 'battery',
  gps: 'gps',
  home: 'home',
  wind: 'wind',
  'flight-mode': 'flight-mode',
  link: 'link',
  ekf: 'ekf',
  mission: 'mission',
  'flight-data': 'flight-data',
  'flight-timer': 'flight-timer',
  annunciator: 'annunciator',
  rtk: 'rtk',
  messages: 'messages',
  rangefinder: 'rangefinder',
  proximity: 'proximity',
  tilt: 'tilt',
  steer: 'steer',
  xtrack: 'xtrack',
  survey: 'survey',
  // Per-pack pages wait for the multi-pack art; until then every pack instrument opens the pack page.
  ...Object.fromEntries(PACKS.map((n) => [`battery${n}`, 'battery-pack'])),
};

/** Pages every display firmware has, including builds from before HELLO listed them. */
export const FIRST_PAGES: readonly DisplayPageId[] = ['attitude', 'heading', 'speed', 'altitude', 'vsi', 'battery', 'gps'];

/** Whether a display's firmware can draw a page; an unknown display is assumed current. */
export function firmwareDraws(fwPages: string[] | undefined, page: DisplayPageId, known: boolean): boolean {
  if (fwPages) return fwPages.includes(page);
  return !known || FIRST_PAGES.includes(page);
}

export const DISPLAY_PAGES: { id: DisplayPageId; labelKey: string; labelValues?: Record<string, number>; role: 'flight' | 'nav' | 'power' | 'status' }[] = [
  { id: 'attitude', labelKey: 'map:instrumentRegistry.attitude', role: 'flight' },
  { id: 'speed', labelKey: 'map:instrumentRegistry.speed', role: 'flight' },
  { id: 'altitude', labelKey: 'map:instrumentRegistry.altitude', role: 'flight' },
  { id: 'vsi', labelKey: 'map:instrumentRegistry.vsi', role: 'flight' },
  { id: 'heading', labelKey: 'map:instrumentRegistry.heading', role: 'nav' },
  { id: 'gps', labelKey: 'map:instrumentRegistry.gps', role: 'nav' },
  { id: 'battery', labelKey: 'map:instrumentRegistry.battery', role: 'power' },
  { id: 'home', labelKey: 'map:instrumentRegistry.home', role: 'nav' },
  { id: 'wind', labelKey: 'map:instrumentRegistry.wind', role: 'nav' },
  { id: 'flight-mode', labelKey: 'map:instrumentRegistry.flightMode', role: 'status' },
  { id: 'link', labelKey: 'map:instrumentRegistry.link', role: 'status' },
  { id: 'ekf', labelKey: 'map:instrumentRegistry.ekf', role: 'status' },
  { id: 'mission', labelKey: 'map:instrumentRegistry.mission', role: 'nav' },
  { id: 'flight-data', labelKey: 'map:instrumentRegistry.flightData', role: 'flight' },
  { id: 'flight-timer', labelKey: 'map:instrumentRegistry.flightTimer', role: 'power' },
  { id: 'annunciator', labelKey: 'map:instrumentRegistry.annunciator', role: 'status' },
  { id: 'rtk', labelKey: 'map:instrumentRegistry.rtk', role: 'status' },
  { id: 'messages', labelKey: 'map:instrumentRegistry.messages', role: 'status' },
  { id: 'rangefinder', labelKey: 'map:instrumentRegistry.rangefinder', role: 'status' },
  { id: 'proximity', labelKey: 'map:instrumentRegistry.proximity', role: 'status' },
  { id: 'tilt', labelKey: 'map:instrumentRegistry.tilt', role: 'flight' },
  { id: 'steer', labelKey: 'map:instrumentRegistry.steer', role: 'nav' },
  { id: 'xtrack', labelKey: 'map:instrumentRegistry.xtrack', role: 'nav' },
  { id: 'survey', labelKey: 'map:instrumentRegistry.survey', role: 'nav' },
  { id: 'battery-pack', labelKey: 'displays:pages.primaryPack', role: 'power' },
];

export const COCKPIT_STYLES: CockpitStyle[] = ['warbird', 'sixpack', 'jet'];

export const COCKPIT_GAUGES: { id: CockpitGauge; labelKey: string }[] = [
  { id: 'asi', labelKey: 'map:instrumentRegistry.speed' },
  { id: 'attitude', labelKey: 'map:instrumentRegistry.attitude' },
  { id: 'altimeter', labelKey: 'map:instrumentRegistry.altitude' },
  { id: 'vsi', labelKey: 'map:instrumentRegistry.vsi' },
  { id: 'heading', labelKey: 'map:instrumentRegistry.heading' },
  { id: 'power', labelKey: 'displays:cockpit.throttle' },
  { id: 'fuel', labelKey: 'map:instrumentRegistry.battery' },
];

export const cockpitPage = (style: CockpitStyle, gauge: CockpitGauge): DisplayPageId => `${style}-${gauge}`;

/** The style and gauge of a cockpit page, null for ArduDeck's own pages. */
export function cockpitOf(page: string): { style: CockpitStyle; gauge: (typeof COCKPIT_GAUGES)[number] } | null {
  const style = COCKPIT_STYLES.find((s) => page.startsWith(`${s}-`));
  const gauge = style && COCKPIT_GAUGES.find((g) => page === cockpitPage(style, g.id));
  return style && gauge ? { style, gauge } : null;
}

/** In the catalogue, greyed: the firmware has no page for them yet. */
/** Telemetry instruments the display firmware has no page for yet. */
export const NOT_YET_PAGES: { labelKey: string; role: 'flight' | 'nav' | 'power' | 'status' }[] = [];

/** Telemetry instruments that need touch, a mouse or a list too long for a small round screen. */
export const NOT_ON_DISPLAY: string[] = [
  'map:instrumentRegistry.controls', 'map:instrumentRegistry.sticks', 'map:instrumentRegistry.actions', 'map:instrumentRegistry.inFlightAdjust',
  'map:instrumentRegistry.vision', 'map:instrumentRegistry.mavlinkFields', 'map:instrumentRegistry.fleetMatrix', 'map:instrumentRegistry.fleetSeparation',
  'map:instrumentRegistry.fleetOps', 'map:instrumentRegistry.fleetRadar',
];

export const DISPLAY_ALERTS: { id: DisplayAlertId; source: string; word: string; detail: string }[] = [
  { id: 'battery', source: 'SYS_STATUS, BATTERY_STATUS', word: 'BATTERY', detail: 'RTL  21.0 V' }, // i18n-exempt: sample alert as the board shows it
  { id: 'failsafe', source: 'HEARTBEAT system_status', word: 'RADIO', detail: 'RTL' },
  { id: 'ekf', source: 'EKF_STATUS_REPORT', word: 'EKF', detail: 'LAND' },
  { id: 'fence', source: 'FENCE_STATUS', word: 'FENCE', detail: 'RTL' },
  { id: 'critical', source: 'STATUSTEXT', word: 'CRITICAL', detail: '' },
  { id: 'terrain', source: 'TERRAIN_REPORT', word: 'TERRAIN', detail: 'CLIMB' },
  { id: 'wrongVehicle', source: 'HEARTBEAT sysid', word: 'SYSID', detail: '' },
];

export const INPUT_IDS: DisplayInputId[] = ['net', 'usb', 'can'];

export function defaultConfig(name: string, board: string): DisplayConfig {
  return {
    name,
    sysid: 0,
    // Wi-Fi needs no wiring; DroneCAN needs a transceiver wired in, so it starts off.
    order: ['net', 'usb', 'can'],
    off: ['can'],
    pages: ['attitude', 'heading', 'speed', 'altitude', 'battery'],
    page: 'auto',
    alerts: { battery: true, failsafe: true, ekf: true, fence: true, critical: true, terrain: false, wrongVehicle: true },
    screen: { board, rot: 0, swapRB: false, spi: 40 },
  };
}

export { looksLikeEsp32Port } from '../../../shared/esp32-usb';
