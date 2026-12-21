import { DRAWN } from './controllers/drawn';
import { KNOWN_STICKS, KNOWN_THROTTLES, KNOWN_WHEELS } from './controllers/known-ids';
import type { DrawnController, GenericId } from './controllers/types';

export type LayoutId = keyof typeof DRAWN | GenericId;

export interface DeviceIdentity {
  /** Where its setup is stored: the model, so two of the same model share one. */
  key: string;
  name: string;
  /** "vid:pid", or "" when the system does not say. */
  id: string;
}

export interface ControllerMatch {
  layout: LayoutId;
  name: string;
  /** Drawn as a typical model of its kind, not this exact one. */
  typical: boolean;
}

/** Usage bits a HID descriptor gives away that the Gamepad API hides. */
export interface HidUsageHints { gamepad: boolean; joystick: boolean; wheel: boolean }

export const GENERIC_IDS: ReadonlySet<string> = new Set<GenericId>(['wheel', 'flightstick', 'joystick', 'gamepad']);

const hex4 = (n: number) => n.toString(16).padStart(4, '0');
export const usbId = (vendorId: number, productId: number): string => `${hex4(vendorId)}:${hex4(productId)}`;

/** Chromium ids read "Name (Vendor: 1209 Product: 4f54)" or, on Linux, "1209-4f54-Name". */
export function identityFromGamepadId(id: string): DeviceIdentity {
  const m = /Vendor:\s*([0-9a-f]{4})\s*Product:\s*([0-9a-f]{4})/i.exec(id) ?? /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id);
  const name = id.replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || id;
  return identityOf(m ? `${m[1]}:${m[2]}`.toLowerCase() : '', name);
}

// Every EdgeTX and OpenTX radio answers with the same USB id, so the model has to come from the name.
const RADIO_IDS = new Set(['1209:4f54', '0483:5710']);

const RADIO_NAMES: Array<[LayoutId, RegExp]> = [
  ['tx', /tx-?16/], ['bx', /boxer/], ['pk', /pocket/], ['t12', /tx-?12/], ['t15', /tx-?15/], ['zo', /zorro/],
  ['tp', /t-?pro\b/], ['x9', /x9d|taranis/], ['mt', /mt-?12/], ['cr', /nb4|noble/],
];

function radioModel(name: string): LayoutId | null {
  const n = name.toLowerCase();
  return RADIO_NAMES.find(([, re]) => re.test(n))?.[0] ?? null;
}

export function identityOf(id: string, name: string): DeviceIdentity {
  if (!id) return { key: `name:${radioModel(name) ?? name}`, name, id };
  const model = RADIO_IDS.has(id) ? radioModel(name) ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-') : '';
  return { key: model ? `${id}:${model}` : id, name, id };
}

const DRAWN_IDS: Record<string, LayoutId> = {
  '044f:0402': 'ws', '044f:0404': 'wt', '044f:b10a': 'tm', '044f:b687': 'tc', '044f:b678': 'rp', '044f:b679': 'rp',
  '046d:c24f': 'g29', '046d:c266': 'g29', '046d:c215': 'e3',
  '057e:2009': 'ns', '054c:05c4': 'ds4', '054c:09cc': 'ds4', '054c:0ba0': 'ds4', '054c:0ce6': 'ds', '054c:0df2': 'ds', '28de:1205': 'sd',
};
const DRAWN_NAMES: Array<[LayoutId, RegExp]> = [
  ['wt', /warthog.*throttle|throttle.*warthog/], ['ws', /warthog/], ['tm', /t\.?16000/], ['e3', /extreme 3d/], ['tc', /twcs/], ['rp', /tfrp|t-rudder/],
  ['mo', /spacemouse|spacenav/],
];
const PAD_IDS: ReadonlySet<LayoutId> = new Set<LayoutId>(['xb', 'ds', 'ds4', 'ns', 'sd']);

const exact = (layout: keyof typeof DRAWN): ControllerMatch => ({ layout, name: DRAWN[layout].name, typical: false });

/** Which drawing and standard layout a controller gets. `standard` is Chromium's own gamepad remap. */
export function matchController(d: DeviceIdentity, standard: boolean, hints?: HidUsageHints): ControllerMatch {
  const n = d.name.toLowerCase();
  const typical = (layout: LayoutId, name = d.name): ControllerMatch => ({ layout, name, typical: true });

  const radio = standard ? null : radioModel(d.name);
  if (radio) return radio === 'cr' ? typical('cr') : exact(radio as keyof typeof DRAWN);
  if (RADIO_IDS.has(d.id)) return typical('tx');

  const byId = DRAWN_IDS[d.id];
  if (byId && (!PAD_IDS.has(byId) || standard)) return exact(byId as keyof typeof DRAWN);
  if (d.id.startsWith('256f')) return exact('mo');
  const byName = standard ? undefined : DRAWN_NAMES.find(([, re]) => re.test(n))?.[0];
  if (byName) return exact(byName as keyof typeof DRAWN);

  const wheel = KNOWN_WHEELS[d.id];
  if (wheel) return typical('wheel', wheel);
  const stick = KNOWN_STICKS[d.id];
  if (stick) return typical('flightstick', stick);
  const throttle = KNOWN_THROTTLES[d.id];
  if (throttle) return typical('joystick', throttle);

  if (standard) {
    if (d.id.startsWith('28de')) return exact('sd');
    if (/dualsense/.test(n)) return exact('ds');
    if (d.id.startsWith('054c') || /playstation|dualshock/.test(n)) return typical('ds');
    if (d.id.startsWith('045e') || /xbox|xinput/.test(n)) return { ...exact('xb'), name: /^xbox/i.test(d.name) ? d.name : DRAWN.xb.name };
    return typical('xb');
  }
  if (hints?.wheel || /wheel|racing/.test(n)) return typical('wheel');
  if (hints?.gamepad && !hints.joystick) return typical('gamepad');
  return typical(/pad|controller/.test(n) && !/stick/.test(n) ? 'gamepad' : 'joystick');
}

/** A USB device worth announcing before it has been touched: only one the tables or its name give away. */
export function matchUsbDevice(d: DeviceIdentity): ControllerMatch | null {
  const known = RADIO_IDS.has(d.id) || d.id in DRAWN_IDS || d.id in KNOWN_WHEELS || d.id in KNOWN_STICKS || d.id in KNOWN_THROTTLES || d.id.startsWith('256f');
  const named = /joystick|gamepad|game ?controller|xbox.*controller|wireless controller|racing wheel|hotas|rudder|flight stick/i.test(d.name);
  if (!known && !named) return null;
  // the five pads are always remapped to the standard layout by Chromium
  return matchController(d, PAD_IDS.has(DRAWN_IDS[d.id] ?? 'joystick') || /xbox|wireless controller/i.test(d.name));
}

export function drawnController(layout: LayoutId): DrawnController | null {
  return GENERIC_IDS.has(layout) ? null : DRAWN[layout as keyof typeof DRAWN];
}

/** Sticks, throttles and pedals fly together as one cockpit; everything else flies alone. */
const COCKPIT: ReadonlySet<LayoutId> = new Set<LayoutId>(['tm', 'e3', 'tc', 'rp', 'ws', 'wt', 'flightstick', 'joystick']);
export const isCockpitPart = (layout: LayoutId): boolean => COCKPIT.has(layout);

export const isRadio = (layout: LayoutId): boolean => drawnController(layout)?.tx === true;
export const isRoverController = (layout: LayoutId): boolean => layout === 'wheel' || drawnController(layout)?.rover === true;
