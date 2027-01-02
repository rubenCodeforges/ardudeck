import type { HousingCatalog, HousingItem, HousingPart, HousingScreen, HousingUse, PrintLevel } from '../../../shared/instrument-display-types';
import { ARCS, COCKPIT_BOARDS, FACES, SINGLES, areasOfBezel, faceThatFits, type BezelHole, type CabinId, type Cockpit, type CockpitBoard, type PanelScreen } from '../cockpit/cockpit-model';
import { moduleOf, mounted, type Rot } from '../cockpit/display-modules';
import { FORM_FACES, type FaceId } from '../cockpit/faces';
import { DIALS, DIAL_STYLES, dialsOf } from '../cockpit/dials';
import { MIN_AREA_PX, type Area } from '../cockpit/areas';
import type { CockpitLink } from '../../../shared/cockpit-types';
import type { SetupScreen } from '../../../shared/cockpit-setup';

/** Board ids the housings are drawn for, with their printed names. */
export const HOUSING_BOARDS: { id: string; name: string; chip: string }[] = [
  { id: 'c3-supermini', name: 'ESP32-C3 SuperMini', chip: 'ESP32-C3' }, // i18n-exempt: board name
  { id: 'xiao-s3', name: 'XIAO ESP32-S3', chip: 'ESP32-S3' }, // i18n-exempt: board name
  { id: 'devkitc38', name: 'ESP32 DevKitC 38-pin', chip: 'ESP32' }, // i18n-exempt: board name
];
export const boardName = (id: string): string => HOUSING_BOARDS.find((b) => b.id === id)?.name ?? id;
export const cockpitBoardFor = (boardId: string): CockpitBoard => COCKPIT_BOARDS.find((b) => b.boards.includes(boardId)) ?? COCKPIT_BOARDS[0]!;

export const USES: HousingUse[] = ['desk', 'panel', 'panel57', 'cockpit'];
/** Cabin of the cockpit style each printed cockpit was drawn for. */
export const CABIN_OF: Record<string, CabinId> = { fighter: 'fighter', cessna: 'cessna', heli: 'apache', micro: 'fighter' };

/** Displays and boards the user has set up, and the cockpit on the Cockpit page. */
export interface Mine { modules: Set<string>; boards: Set<string>; cockpit: Cockpit | null; displayPage: string | null }

/** Quarter turns that make the picture as wide as the hole it sits in. */
export function rotFor(s: HousingScreen): Rot {
  const m = moduleOf(s.module);
  return (s.w > s.h + 0.5) !== (m.px.w > m.px.h) && !m.round ? 1 : 0;
}

/** How well an item fits what the user has; 0 is no match. */
export function score(item: HousingItem, mine: Mine): number {
  let n = 0;
  const types = new Set(item.screens.map((s) => s.module));
  for (const t of types) if (mine.modules.has(t)) n += 3;
  if (item.boards.some((b) => mine.boards.has(b))) n += 2;
  if (item.kind === 'cockpit' && item.slug && mine.cockpit && CABIN_OF[item.slug] === mine.cockpit.cabin) n += 2;
  return n;
}

/** Best fit first; among equals the desk stand, which needs no panel to go into, and a cockpit with as many screens as the user's. */
export function ranked(list: HousingItem[], mine: Mine): HousingItem[] {
  const screens = mine.cockpit?.screens.length; const off = (i: HousingItem) => (screens ? Math.abs(i.screens.length - screens) : 0);
  return [...list].sort((a, b) => score(b, mine) - score(a, mine) || off(a) - off(b) || USES.indexOf(a.use) - USES.indexOf(b.use));
}

export interface Shown { /** This opening of the cockpit has no display. */ empty?: true; face: FaceId; areas?: Area[]; rot: Rot }

/** A display in a housing keeps the colours of the instrument displays, whatever the cockpit looks like. */
export const HOUSING_LOOK = 'plain' as const;
/** The pages of the round display, drawn as the display draws them. */
const PAGE_DIALS = [...DIALS, ...DIAL_STYLES.flatMap(dialsOf)];
/** The cockpit instrument that draws the same thing as a page of the round display. */
const PAGE_FACE: Record<string, FaceId> = { attitude: 'adi', heading: 'hsi', speed: 'asi', altitude: 'alt', vsi: 'vsi', battery: 'gauge-batt' };
/** What a display without a plan of its own shows. */
const SAMPLE_FACE: Record<string, FaceId> = { 'gc9a01-128': 'adi', 'st7789-13': 'adi', 'st7789-154': 'hsi', 'st7735-18': 'systems', 'st7789-20': 'glass', 'ili9341-24': 'map', 'ili9341-28': 'fighter', 'st7796-35': 'sixpack', 'st7796-35-35002': 'sixpack' };
const sameHoles = (a: BezelHole[] | undefined, b: NonNullable<HousingScreen['bezel']>): boolean =>
  a?.length === b.length && a.every((h, i) => (['face', 'x', 'y', 'w', 'h'] as const).every((k) => h[k] === b[i]![k]));

/** The catalog's holes for a bezel saved with a cockpit; the saved copy may be from an older print file. */
export function currentBezel(catalog: HousingCatalog | null, type: string, saved: BezelHole[]): BezelHole[] {
  const s = catalog?.items.flatMap((i) => i.screens).find((x) => x.module === type && x.bezel?.length === saved.length);
  return (s?.bezel as BezelHole[] | undefined) ?? saved;
}

/** The picture on each screen: the user's own layout where they have one for that display, else the item's own plan. */
export function picturesFor(item: HousingItem, mine: Mine): Shown[] {
  const theirs = [...(mine.cockpit?.screens ?? [])];
  return item.screens.map((s) => {
    const rot = rotFor(s);
    /** Behind a bezel only a layout lined up with this version of it fits the holes; anything else would sit under the plastic. */
    const i = theirs.findIndex((p) => p.type === s.module && (!s.bezel || sameHoles(p.bezel, s.bezel)));
    if (i >= 0) { const p = theirs.splice(i, 1)[0]!; return { face: p.face, areas: p.areas, rot }; }
    if (s.module === 'gc9a01-128' && mine.displayPage && item.kind === 'housing') return { face: PAGE_DIALS.find((d) => d === `d-${mine.displayPage}`) ?? PAGE_FACE[mine.displayPage] ?? 'adi', rot };
    if (s.areas?.length) return { face: s.areas[0]!.face as FaceId, areas: s.areas as Area[], rot };
    const planned = (s.face as FaceId | undefined) ?? (item.kind === 'housing' ? SAMPLE_FACE[s.module] : undefined) ?? 'fighter';
    return { face: faceThatFits(planned, { type: s.module, rot }), rot };
  });
}

/** Screens each board drives, in CS order, as a cockpit for the wiring drawing. */
export function kitsFor(item: HousingItem, pictures: Shown[]): Cockpit[] {
  return Array.from({ length: item.boardCount }, (_, b) => {
    const screens: PanelScreen[] = item.screens
      .map((s, i) => ({ s, i }))
      .filter(({ s, i }) => s.board === b && !pictures[i]?.empty)
      .sort((x, y) => x.s.cs - y.s.cs)
      .map(({ s, i }) => ({ type: s.module, face: pictures[i]?.face ?? 'fighter', areas: pictures[i]?.areas, rot: pictures[i]?.rot }));
    return { cabin: item.slug ? CABIN_OF[item.slug] ?? 'fighter' : 'fighter', screens, hud: null, source: 'fc' as const };
  }).filter((kit) => kit.screens.length > 0);
}
/** The boards that drive a display. */
export const boardsOf = (item: HousingItem, pictures: Shown[]): number[] => [...new Set(item.screens.flatMap((s, i) => (pictures[i]?.empty ? [] : [s.board])))].sort((a, b) => a - b);

const LINK_FACES: FaceId[] = [...FACES, ...SINGLES, ...PAGE_DIALS];
/** A cockpit's screens in reading order, which is also the order they are wired in. */
const inOrder = (item: HousingItem) => item.screens.map((s, i) => ({ s, i })).sort((a, b) => a.s.board - b.s.board || a.s.cs - b.s.cs);

const known = (name: string): FaceId | undefined => [...LINK_FACES, ...FORM_FACES, ...ARCS].find((f) => f === name);
/** The screens of a link's setup. An instrument this ArduDeck does not know keeps the cockpit's own; null when they are not for this cockpit. */
function setupPictures(item: HousingItem, screens: (SetupScreen | null)[]): Shown[] | null {
  const order = inOrder(item); if (item.kind !== 'cockpit' || screens.length !== order.length) return null;
  const out: Shown[] = [];
  order.forEach(({ s, i }, k) => {
    const wanted = screens[k]; if (!wanted) { out[i] = { empty: true, face: (s.face ?? 'fighter') as FaceId, rot: rotFor(s) }; return; }
    const { face, areas } = wanted; const bezel = s.bezel as BezelHole[] | undefined; const own = (bezel?.[0]?.face ?? s.face ?? 'fighter') as FaceId; const rot = rotFor(s);
    const on = mounted({ type: s.module, rot }); const roomy = areas?.every((a) => a.w * on.w >= MIN_AREA_PX - 1 && a.h * on.h >= MIN_AREA_PX - 1);
    out[i] = areas && roomy ? { face: known(areas[0]!.face) ?? own, areas: areas.map((a, j) => ({ ...a, face: known(a.face) ?? bezel?.[j]?.face ?? own })), rot } : { face: known(face) ?? own, rot };
  });
  return out;
}

/** The instruments of a link in the openings of this cockpit; a name it does not know, or one too small to read there, keeps the cockpit's own. Null when they are not for this cockpit. */
export function linkedPictures(item: HousingItem, link: CockpitLink): Shown[] | null {
  const whole = link.setup && setupPictures(item, link.setup.screens); if (whole) return whole;
  const openings = item.screens.reduce((n, s) => n + (s.bezel?.length ?? 1), 0);
  if (item.kind !== 'cockpit' || link.faces.length !== openings) return null;
  const names = [...link.faces]; const out: Shown[] = [];
  for (const { s, i } of inOrder(item)) {
    const rot = rotFor(s); const take = (own: FaceId): FaceId => { const name = names.shift(); return LINK_FACES.find((f) => f === name) ?? own; };
    if (s.bezel) {
      const on = mounted({ type: s.module, rot });
      const areas = areasOfBezel((s.bezel as BezelHole[]).map((h) => ({ ...h, face: take(h.face) })), on.w, on.h);
      out[i] = { face: areas[0]!.face, areas, rot };
    } else {
      const own = (s.face as FaceId | undefined) ?? 'fighter'; const want = take(own);
      out[i] = { face: faceThatFits(want, { type: s.module, rot }) === want ? want : faceThatFits(own, { type: s.module, rot }), rot };
    }
  }
  return out;
}

/** The screens of one board of this cockpit, for the Cockpit page. */
export function screensOf(item: HousingItem, pictures: Shown[], board: number): PanelScreen[] {
  return inOrder(item).filter(({ s, i }) => s.board === board && !pictures[i]!.empty).map(({ s, i }) => {
    const { face, areas, rot } = pictures[i]!; const bezel = s.bezel as BezelHole[] | undefined;
    return { type: s.module, rot, face, ...(areas ? { areas } : {}), ...(bezel ? { bezel } : {}) };
  });
}

export function levelsOf(item: HousingItem, catalog: HousingCatalog): Record<string, PrintLevel> {
  return item.levels ?? catalog.levels;
}

/** Grams of filament: walls over the surface, infill inside. A slicer gives the exact number. */
export function gramsOf(parts: HousingPart[], level: PrintLevel, line: number, density: number): number {
  let mm3 = 0;
  for (const p of parts) {
    const shell = Math.min(p.volume_mm3, p.area_mm2 * level.walls * line);
    mm3 += (shell + Math.max(0, p.volume_mm3 - shell) * (level.infill / 100)) * p.count;
  }
  return (mm3 / 1000) * density;
}

/** Locale key of a Workbench text (part name, bed face, group). */
export const textKey = (s: string): string => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
