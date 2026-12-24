import { BEARINGS, type BearingId } from './flight';
import type { CockpitConfig } from '../../../shared/cockpit-types';
import { mounted, moduleOf } from './display-modules';
import { boardColors, type Colors } from './schemes';
import { SPLITS, isRing, ringSide, unadjusted, type Area, type SplitId } from './areas';
import { fitOf, fits, surfaceOf } from './face-fit';
import { areasOf, asDisc, baseOf, spotOf, type ArcId, type FaceId, type HudId, type SingleId } from './faces';

export const FACES: FaceId[] = ['fighter', 'glass', 'heli', 'map', 'radar', 'systems', 'sixpack'];
export const SINGLES: SingleId[] = ['adi', 'asi', 'alt', 'hsi', 'vsi', 'turn', 'gauge-batt', 'gauge-curr', 'gauge-thr', 'gauge-rc', 'boxes'];
export const ARCS: ArcId[] = ['arc-batt', 'arc-thr', 'arc-curr', 'arc-rc'];
export const isArc = (f: FaceId): boolean => f.startsWith('arc-');
/** A gauge follows the rim at the side of a round display, and is a dial anywhere else. */
const rimOf = (f: FaceId): FaceId => ARCS.find((a) => a.slice(4) === f.slice(6)) ?? f;
const dialOf = (f: FaceId): FaceId => (isArc(f) ? SINGLES.find((s) => s === `gauge-${f.slice(4)}`) ?? f : f);
const isSide = (areas: Area[] | undefined, i: number): boolean => i < 2 && !!areas && isRing(areas);
/** Every instrument, in the form it takes in this area. */
export const facesFor = (areas: Area[] | undefined, i: number): FaceId[] => [...FACES, ...SINGLES].map(isSide(areas, i) ? rimOf : dialOf);
/** This area with another instrument in it, at its automatic size. */
export const withFace = (areas: Area[], i: number, face: FaceId): Area => ({ ...unadjusted(areas[i]!), ...(isSide(areas, i) ? ringSide(i, isArc(face)) : {}), face });
export const HUDS: HudId[] = ['fighterHud', 'heliHud'];

/** The aircraft a cockpit is after; also its look, see looks.ts. */
export type CabinId = 'fighter' | 'cessna' | 'warbird' | 'apache';
/** `rot`: quarter turns clockwise; without it the display sits the usual way. */
/** One hole of a printed bezel over the screen, in screen pixels as mounted: the part an instrument may fill, and `window`, the real edge of the plastic. */
export interface BezelHole { face: FaceId; x: number; y: number; w: number; h: number; round?: boolean; window?: { x: number; y: number; w: number; h: number } }
/** The areas that put each instrument in its bezel hole, as parts of a screen w by h pixels. */
export const areasOfBezel = (holes: readonly BezelHole[], w: number, h: number): Area[] => holes.map((b) => ({ face: b.face, x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h }));
export interface PanelScreen { /** The printed bezel this screen sits behind; drawn over the face so the instruments can be lined up with its holes. */ bezel?: BezelHole[]; type: string; face: FaceId; /** Several instruments, one in each; `face` then only counts for a board that cannot divide its screen. */ areas?: Area[]; rot?: number; /** Centre of the visible area on the panel, mm. */ x?: number; y?: number }
export interface Cockpit { cabin: CabinId; screens: PanelScreen[]; hud: { style: HudId; flipX: boolean; flipY: boolean } | null; source: 'fc' | 'bridge' | 'usb' | 'wifi'; /** How it reaches the bridge in the aircraft. */ via?: 'espnow' | 'wifi'; /** Size of the panel, mm. */ panel?: { w: number; h: number }; /** Pointers on every compass; left out, all of them. */ bearings?: readonly BearingId[]; /** Left out, the colours of the style. */ colors?: Colors }
export const bearingsOf = (kit: Cockpit): readonly BearingId[] => kit.bearings ?? BEARINGS;
export const toggleBearing = (kit: Cockpit, id: BearingId): Cockpit => ({ ...kit, bearings: BEARINGS.filter((b) => (b === id) !== bearingsOf(kit).includes(b)) });

export const PRESETS: { id: CabinId; cockpit: Cockpit }[] = [
  { id: 'fighter', cockpit: { cabin: 'fighter', screens: [{ type: 'st7789-154', face: 'radar' }, { type: 'st7789-20', face: 'fighter' }, { type: 'st7789-154', face: 'systems' }], hud: { style: 'fighterHud', flipX: false, flipY: true }, source: 'fc' } },
  { id: 'cessna', cockpit: { cabin: 'cessna', screens: [{ type: 'ili9341-28', face: 'glass' }, { type: 'ili9341-28', face: 'map' }], hud: null, source: 'fc' } },
  { id: 'warbird', cockpit: { cabin: 'warbird', screens: [{ type: 'st7796-35', face: 'sixpack' }], hud: null, source: 'fc' } },
  { id: 'apache', cockpit: { cabin: 'apache', screens: [{ type: 'st7789-20', face: 'map' }, { type: 'st7789-20', face: 'heli' }, { type: 'st7789-20', face: 'systems' }], hud: null, source: 'fc' } },
];

export const MAX_SCREENS = 3;
/** Several screens: one main instrument on each, left to right, as on a real panel. */
const EACH: Record<CabinId, [FaceId[], FaceId[]]> = {
  fighter: [['fighter', 'radar'], ['radar', 'fighter', 'systems']], cessna: [['glass', 'map'], ['glass', 'map', 'systems']],
  warbird: [['asi', 'adi'], ['asi', 'adi', 'alt']], apache: [['heli', 'map'], ['map', 'heli', 'systems']],
};
type Fill = [SplitId, ...FaceId[]];
/** One screen: several instruments on it, and the one it shows alone when they would get too small. */
const ALONE: Record<CabinId, { round: Fill; tall: Fill | null; wide: Fill | null; one: FaceId }> = {
  fighter: { round: ['stack', 'fighter', 'radar'], tall: ['three', 'fighter', 'radar', 'systems'], wide: ['three', 'fighter', 'radar', 'systems'], one: 'fighter' },
  cessna: { round: ['stack', 'glass', 'map'], tall: ['stack', 'glass', 'map'], wide: ['side', 'glass', 'map'], one: 'glass' },
  warbird: { round: ['three', 'adi', 'hsi', 'asi'], tall: null, wide: null, one: 'sixpack' },
  apache: { round: ['ring', 'arc-batt', 'arc-thr', 'heli'], tall: ['three', 'heli', 'map', 'systems'], wide: ['three', 'heli', 'map', 'systems'], one: 'heli' },
};
const HUD_OF: Partial<Record<CabinId, HudId>> = { fighter: 'fighterHud', apache: 'heliHud' };
/** The wanted layout, or the first one that reads well on this display. Only for what ArduDeck picks by itself. */
export const faceThatFits = (want: FaceId, s: { type: string; rot?: number }): FaceId => [want, 'fighter' as const, ...FACES].find((f) => fits(f, s)) ?? want;
/** The wanted instrument for an area, or the first that fits and is not shown yet. */
function areaFace(want: FaceId[], on: ReturnType<typeof mounted>, a: Omit<Area, 'face'>, used: FaceId[]): FaceId {
  const ok = [...want, ...FACES, ...SINGLES].filter((f) => fitOf(f, surfaceOf(on, { ...a, face: f })).level !== 'tiny');
  return ok.find((f) => !used.includes(f)) ?? ok[0] ?? want[0] ?? 'adi';
}
/** Good company for whatever is on the screen already. */
const FILL: FaceId[] = ['map', 'boxes', 'gauge-batt', 'hsi', 'asi', 'alt'];
export function divide(s: PanelScreen, split: SplitId): PanelScreen {
  const on = mounted(s); const was = s.areas?.map((a) => a.face) ?? [s.face]; const used: FaceId[] = [];
  const main = was.filter((f) => !isArc(f)); const shown = [...main, ...was.filter(isArc).map(dialOf)];
  if (split === 'ring') {
    const sides = [...was.map(rimOf).filter(isArc), ...ARCS].filter((f, i, all) => all.indexOf(f) === i); const boxes = SPLITS.ring(false);
    const middle = main.find((f) => !isArc(rimOf(f))) ?? areaFace(['adi', ...FILL], on, boxes[2]!, []);
    return { ...s, areas: boxes.map((b, i) => ({ ...b, face: i < 2 ? sides[i]! : middle })) };
  }
  const areas = SPLITS[split](on.w > on.h).map((b, i) => { const old = shown[i]; const face = old && !used.includes(old) ? old : areaFace(FILL, on, b, used); used.push(face); return { ...b, face }; });
  return { ...s, areas };
}
export const nextFace = (s: PanelScreen, a: Omit<Area, 'face'>): FaceId => areaFace(FILL, mounted(s), a, s.areas?.map((x) => x.face) ?? [s.face]);
function filled(s: PanelScreen, cabin: CabinId): PanelScreen {
  const on = mounted(s); const { one, ...by } = ALONE[cabin]; const fill = on.round ? by.round : on.w > on.h ? by.wide : by.tall; const { areas: _was, ...bare } = s;
  if (fill) { const [split, ...faces] = fill; const areas = SPLITS[split](on.w > on.h).map((b, i) => ({ ...b, face: faces[i]! })); if (areas.every((a) => isArc(a.face) || fitOf(a.face, surfaceOf(on, a)).level !== 'tiny')) return { ...bare, face: faces.find((f) => !isArc(f))!, areas }; }
  return { ...bare, face: faceThatFits(one, s) };
}
/** Fills the user's displays the way this aircraft does and takes on its look. Displays, their places and whether there is a HUD stay. */
export const withStyle = (kit: Cockpit, cabin: CabinId): Cockpit => ({
  ...kit, cabin, hud: kit.hud && { ...kit.hud, style: HUD_OF[cabin] ?? kit.hud.style },
  screens: kit.screens.length === 1 ? [filled(kit.screens[0]!, cabin)] : kit.screens.map(({ areas: _was, ...s }, i) => ({ ...s, face: EACH[cabin][kit.screens.length === 2 ? 0 : 1][i] ?? 'systems' })),
});
/** The cockpit is this style, unchanged. */
export const styled = (kit: Cockpit, cabin: CabinId): boolean => { const of = (k: Cockpit) => JSON.stringify([k.cabin, k.hud?.style, k.screens.map((s) => [s.face, s.areas?.map((a) => [a.x, a.y, a.w, a.h, a.face, a.fill, a.zoom, a.dx, a.dy])])]); return of(kit) === of(withStyle(kit, cabin)); };
export function addScreen(kit: Cockpit, type: string): Cockpit {
  const want = EACH[kit.cabin][kit.screens.length === 1 ? 0 : 1].find((f) => !kit.screens.some((s) => s.face === f) && fits(f, { type })) ?? 'systems';
  return { ...kit, screens: [...kit.screens, { type, face: faceThatFits(want, { type }) }] };
}
/** A display without a CS pin takes every picture on its wires for its own. */
export const sharesWithoutCs = (kit: Cockpit, hudOnSameWires = false): boolean => outputsOf(kit) - (kit.hud && !hudOnSameWires ? 1 : 0) > 1 && kit.screens.some((s) => moduleOf(s.type).noCs);

export interface CockpitPins { sck: number; mosi: number; dc: number; rst: number; cs: number[]; rx: number; tx: number; /** `own`: a second bus just for the HUD. */ hud: { own?: { sck: number; mosi: number; dc: number; rst: number }; cs: number } }
export interface CockpitBoard { chip: string; /** Boards with this chip that have all the pins free. */ boards: string[]; outputs: number; pins: CockpitPins }
/** Pins of hardware/esp32-cockpit, see its README. */
export const COCKPIT_BOARDS: CockpitBoard[] = [
  { chip: 'ESP32', boards: ['devkit30', 'devkitc38', 'nodemcu32s', 'd1mini32'], outputs: 4, pins: { sck: 18, mosi: 23, dc: 2, rst: 4, cs: [15, 5, 22], rx: 16, tx: 17, hud: { own: { sck: 14, mosi: 13, dc: 27, rst: 26 }, cs: 25 } } },
  { chip: 'ESP32-S3', boards: ['xiao-s3'], outputs: 4, pins: { sck: 7, mosi: 9, dc: 3, rst: 4, cs: [2, 5, 6], rx: 44, tx: 43, hud: { cs: 8 } } },
  { chip: 'ESP32-C3', boards: ['c3-supermini'], outputs: 3, pins: { sck: 4, mosi: 6, dc: 5, rst: 3, cs: [7, 10, 1], rx: 20, tx: 21, hud: { cs: 1 } } },
];
export const COCKPIT_CHIPS = COCKPIT_BOARDS.map((b) => b.chip);
/** The first of the user's own choices that has the pins. A chip cannot tell its board, so without one it stays unknown. */
export const cockpitBoardId = (b: CockpitBoard, ...choices: (string | undefined)[]): string | undefined => choices.find((id) => !!id && b.boards.includes(id));
const INPUT = { fc: 'fc', bridge: 'bridge', usb: 'usb', wifi: 'net' } as const;
export const outputsOf = (kit: Cockpit): number => kit.screens.length + (kit.hud ? 1 : 0);

/** The board's own settings for this cockpit. */
export function boardConfig(kit: Cockpit, name: string): Omit<CockpitConfig, 'wifi'> {
  return {
    name,
    look: kit.cabin,
    colors: boardColors(kit.cabin, kit.colors),
    bearings: [...bearingsOf(kit)],
    sysid: 0,
    // The chosen input first; the others still work when it is silent.
    order: [INPUT[kit.source], ...(['fc', 'usb', 'net'] as const).filter((i) => i !== INPUT[kit.source])],
    // Null makes the board forget the bridge's network and password, so only Wi-Fi, which needs the same radio, sends it.
    ...(kit.source === 'bridge' ? { bridge: { via: kit.via ?? 'espnow' } } : kit.source === 'wifi' ? { bridge: null } : {}),
    screens: kit.screens.map((s) => {
      const { module, rot, w, h, round } = mounted(s); const areas = areasOf(s, w, h, round)?.map((a) => { const { cell, zoom: scale, arc, fitted, x, y, w: aw, h: ah } = spotOf(a, w, h, round); const zoom = arc ?? scale; const form: 'round' | 'wide' | 'tall' | undefined = fitted ? (fitted.more ? 'tall' : 'wide') : asDisc(a, w, round) ? 'round' : undefined; const same = cell.x === x && cell.y === y && cell.w === aw && cell.h === ah && !cell.round; return { x, y, w: aw, h: ah, layout: baseOf(a.face), ...(form ? { form } : {}), ...(zoom === 1 ? {} : { zoom: Math.round(zoom * 100) }), ...(same ? {} : { clip: { x: cell.x, y: cell.y, w: cell.w, h: cell.h, ...(cell.round ? { round: true } : {}) } }) }; });
      return { chip: module.chip, ...module.px, rot, flipH: false, flipV: false, layout: baseOf(s.areas?.[0]?.face ?? s.face), ...(areas ? { areas } : {}), ...(module.noCs ? { noCs: true } : {}) };
    }),
    hud: kit.hud ? { chip: 'st7789', w: 240, h: 240, rot: 0, flipH: kit.hud.flipX, flipV: kit.hud.flipY, layout: kit.hud.style } : null,
  };
}

/** The same displays on the same wires: the board can take the rest without anyone touching a cable. */
export function sameWiring(a: Pick<CockpitConfig, 'screens' | 'hud'>, b: Pick<CockpitConfig, 'screens' | 'hud'>): boolean {
  const wires = (c: typeof a) => JSON.stringify([c.screens.map((s) => [s.chip, s.w, s.h, !!s.noCs]), !!c.hud]); return wires(a) === wires(b);
}
