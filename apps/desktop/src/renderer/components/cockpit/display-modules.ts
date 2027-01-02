import type { CockpitScreenConfig } from '../../../shared/cockpit-types';

/** Millimetres from the top left of the board, seen from the front with the picture upright. */
export interface Box { x: number; y: number; w: number; h: number }
export interface DisplayModule {
  id: string; chip: CockpitScreenConfig['chip']; inch: string;
  /** The product these sizes come from; boards sold under the same name can differ a little. */
  sku: string;
  /** What tells it from another with the same size and chip, as printed on its back or in the shop. */
  mark?: string;
  w: number; h: number; px: { w: number; h: number };
  glass: Box; active: Box; round?: boolean;
  /** A round board on a narrow foot this wide. */
  foot?: number;
  holes: [number, number][]; holeD: number;
  pins: string[]; /** Centre of the first pin; the row runs to the right, 2.54 mm apart. */ pin: [number, number];
  /** Pins after those that many versions have as well and that stay empty: read-back and touch. */
  spare?: string[];
  /** Spare pins that get a wire with a capacitive touch sensor, and the wire. Its reset shares the display's. */
  touch?: Record<string, string>;
  /** Its touch sensor is a resistive one, which the firmware cannot read. */
  resistive?: true;
  /** The maker asks for 5 V on VCC; its board makes 3.3 V from it and takes 3.3 V signals. Without it, VCC takes 3.3 V. */
  vcc?: '5V';
  /** Its glass shows a negative with the chip's usual setting (IPS); the maker's start-up code inverts too. */
  invert?: true;
  /** It listens to everything on its wires, so it cannot share them with another screen. */
  noCs?: boolean;
  /** How it usually sits in a panel, in quarter turns. */
  rot: 0 | 1;
}
export const PIN_PITCH = 2.54;
const corners = (w: number, y1: number, y2: number, x: number): [number, number][] => [[x, y1], [w - x, y1], [x, y2], [w - x, y2]];
const SMALL = ['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BLK'];
const TOUCH = ['MISO', 'T_CLK', 'T_CS', 'T_DIN', 'T_DO', 'T_IRQ'];
const LARGE = ['VCC', 'GND', 'CS', 'RESET', 'DC', 'MOSI', 'SCK', 'LED'];

/** Sizes and pins from the maker's drawings (QDtech, lcdwiki.com). */
export const MODULES: DisplayModule[] = [
  { id: 'gc9a01-128', chip: 'gc9a01', inch: '1.28', sku: 'MSP1281', w: 38.03, h: 45.8, foot: 23, px: { w: 240, h: 240 }, glass: { x: 1.22, y: 1.22, w: 35.6, h: 38.1 }, active: { x: 2.82, y: 2.82, w: 32.4, h: 32.4 }, round: true, holes: [[9.315, 39.98], [28.715, 39.98]], holeD: 2, pins: [...SMALL].reverse(), pin: [10.125, 44.33], rot: 0 },
  { id: 'st7789-13', chip: 'st7789', inch: '1.3', sku: 'MSP1308', w: 27.78, h: 39.22, px: { w: 240, h: 240 }, glass: { x: 0.81, y: 5, w: 26.16, h: 29.22 }, active: { x: 2.19, y: 6.33, w: 23.4, h: 23.4 }, holes: corners(27.78, 2.5, 36.72, 2.5), holeD: 2, pins: SMALL.filter((p) => p !== 'CS'), pin: [6.27, 1.5], noCs: true, rot: 0 },
  { id: 'st7789-154', chip: 'st7789', inch: '1.54', sku: 'MSP1541', w: 32, h: 43.72, px: { w: 240, h: 240 }, glass: { x: 0.24, y: 4.31, w: 31.52, h: 35.1 }, active: { x: 2.14, y: 6.45, w: 27.72, h: 27.72 }, holes: corners(32, 2.5, 41.22, 2.5), holeD: 2, pins: SMALL, pin: [7.11, 1.5], rot: 0 },
  { id: 'st7735-18', chip: 'st7735', inch: '1.8', sku: 'MSP1803', w: 34.5, h: 58, px: { w: 128, h: 160 }, glass: { x: 0, y: 6.03, w: 34.5, h: 46.7 }, active: { x: 3.23, y: 9.03, w: 28.03, h: 35.04 }, holes: corners(34.5, 3, 55, 3), holeD: 3.2, pins: ['VCC', 'GND', 'CS', 'RESET', 'A0', 'SDA', 'SCK', 'LED'], pin: [8.35, 55.5], rot: 0 },
  { id: 'st7789-20', chip: 'st7789', inch: '2.0', sku: 'MSP2008', w: 36.48, h: 61.12, px: { w: 240, h: 320 }, glass: { x: 0.24, y: 4.66, w: 36, h: 51.8 }, active: { x: 2.94, y: 7.46, w: 30.6, h: 40.8 }, holes: corners(36.48, 2.5, 58.62, 2.5), holeD: 2, pins: SMALL, pin: [9.35, 1.5], rot: 0 },
  { id: 'ili9341-24', chip: 'ili9341', inch: '2.4', sku: 'MSP2401', w: 42.72, h: 77.18, px: { w: 240, h: 320 }, glass: { x: 0, y: 6.51, w: 42.72, h: 60.26 }, active: { x: 3, y: 9.26, w: 36.72, h: 48.96 }, holes: corners(42.72, 3, 70.26, 3), holeD: 3.2, pins: LARGE, spare: TOUCH, resistive: true, pin: [4.85, 75.18], rot: 1 },
  { id: 'ili9341-28', chip: 'ili9341', inch: '2.8', sku: 'MSP2806', w: 50, h: 86, px: { w: 240, h: 320 }, glass: { x: 0, y: 6.4, w: 50, h: 69.2 }, active: { x: 3.4, y: 9.3, w: 43.2, h: 57.6 }, holes: corners(50, 3, 79.08, 3), holeD: 3.2, pins: LARGE, spare: TOUCH, resistive: true, pin: [8.49, 84], rot: 1 },
  { id: 'st7796-35', chip: 'st7796', inch: '3.5', sku: 'MSP3525', mark: 'MSP3525', vcc: '5V', invert: true, w: 55.5, h: 98, px: { w: 320, h: 480 }, glass: { x: 0, y: 6.54, w: 55.5, h: 84.96 }, active: { x: 3.27, y: 9.65, w: 48.96, h: 73.44 }, holes: corners(55.5, 3, 95, 3), holeD: 3.2, pins: ['VCC', 'GND', 'LCD_CS', 'LCD_RST', 'LCD_RS', 'SDI', 'SCK', 'LED'], spare: ['SDO', 'CTP_SCL', 'CTP_RST', 'CTP_SDA', 'CTP_INT', 'SD_CS'], touch: { CTP_SCL: 'TSCL', CTP_RST: 'RST', CTP_SDA: 'TSDA' }, pin: [11.24, 96], rot: 1 },
  // S219C35002A: board and picture size from its data sheet, where they sit measured from its product photo. 3.3 V at most.
  { id: 'st7796-35-35002', chip: 'st7796', inch: '3.5', sku: 'S219C35002A', mark: '35002 V1.2', invert: true, w: 56.5, h: 98, px: { w: 320, h: 480 }, glass: { x: 0, y: 6.54, w: 56.5, h: 84.95 }, active: { x: 3.77, y: 9.65, w: 48.96, h: 73.44 }, holes: corners(56.5, 3, 95, 3), holeD: 3.2, pins: ['VCC', 'GND', 'CS', 'RESET', 'DC', 'SDI', 'SCK', 'LED'], spare: ['SDO', 'T_CLK', 'T_CS', 'T_SDI', 'T_SDO', 'T_IRQ'], touch: { T_CLK: 'TSCL', T_CS: 'RST', T_SDI: 'TSDA' }, pin: [11.24, 96], rot: 1 },
];
/** The chip, and the board where two share size and chip. */
export const chipLabel = (m: DisplayModule): string => [m.chip.toUpperCase(), m.mark].filter(Boolean).join(' · ');
export const moduleOf = (id: string): DisplayModule => MODULES.find((m) => m.id === id) ?? MODULES[0]!;

/** Play around the picture, so the panel does not cover its edge. */
export const CUTOUT_PLAY_MM = 0.3;
export type Rot = 0 | 1 | 2 | 3;
/** A display as it is mounted: turned by quarter turns clockwise. */
export interface Mounted { module: DisplayModule; rot: Rot; w: number; h: number; mmW: number; mmH: number; round: boolean }
export function mounted(s: { type: string; rot?: number }): Mounted {
  const module = moduleOf(s.type); const rot = ((s.rot ?? module.rot) & 3) as Rot; const wide = rot % 2 === 1; const { px, active: a } = module;
  return { module, rot, w: wide ? px.h : px.w, h: wide ? px.w : px.h, mmW: wide ? a.h : a.w, mmH: wide ? a.w : a.h, round: !!module.round };
}
/** A box or point of the board after `rot` quarter turns clockwise, from the turned board's own top left. */
export function turnBox(m: DisplayModule, b: Box, rot: Rot): Box {
  if (rot === 1) return { x: m.h - b.y - b.h, y: b.x, w: b.h, h: b.w };
  if (rot === 2) return { x: m.w - b.x - b.w, y: m.h - b.y - b.h, w: b.w, h: b.h };
  if (rot === 3) return { x: b.y, y: m.w - b.x - b.w, w: b.h, h: b.w };
  return b;
}
