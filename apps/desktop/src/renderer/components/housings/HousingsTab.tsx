import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Box, Loader2, Radio, Sparkles } from 'lucide-react';
import type { CockpitLink } from '../../../shared/cockpit-types';
import type { HousingCatalog, HousingItem, HousingUse } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useConnectionStore } from '../../stores/connection-store';
import { housingCatalog } from '../instrument-displays/display-api';
import { findBoard } from '../instrument-displays/catalog';
import { ExperimentalBadge } from '../ui/ExperimentalBadge';
import { moduleOf } from '../cockpit/display-modules';
import { PRESETS, type CabinId, type Cockpit } from '../cockpit/cockpit-model';
import { useScreenLabel } from '../cockpit/parts';
import { usePreviewIsLive, usePreviewSource } from '../cockpit/use-flight';
import { LOOKS, type LookId } from '../cockpit/looks';
import { PICKS, SCHEME_IDS, type Colors } from '../cockpit/schemes';
import { BEARINGS, type BearingId } from '../cockpit/flight';
import { CABIN_OF, HOUSING_BOARDS, HOUSING_LOOK, USES, boardName, boardsOf, linkedPictures, picturesFor, ranked, rotFor, score, screensOf, type Mine, type Shown } from './housing-model';
import { useCockpitLinkStore } from '../../stores/cockpit-link-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { areasOfBezel, type BezelHole } from '../cockpit/cockpit-model';
import { mounted } from '../cockpit/display-modules';
import type { FaceId } from '../cockpit/faces';
import { BoardPage } from '../companion/PluggedBoard';
import { Housing3D } from './Housing3D';
import { useHousingPicture } from './housing-picture';
import { HousingPrint } from './HousingPrint';
import { HousingWiring } from './HousingWiring';

const CHIP_BOARD: Record<string, string> = { esp32c3: 'c3-supermini', esp32s3: 'xiao-s3', esp32: 'devkitc38' };

/** The displays and boards the user has, from Your displays and the Cockpit page. */
function useMine(): Mine {
  const displays = useInstrumentDisplayStore((s) => s.displays);
  const kit = useCockpitStore((s) => s.kit); const board = useCockpitStore((s) => s.board);
  return useMemo(() => {
    const cockpitIsTheirs = !!board || JSON.stringify(kit) !== JSON.stringify(PRESETS[0]!.cockpit);
    const modules = new Set<string>(); const boards = new Set<string>();
    if (displays.length) modules.add('gc9a01-128');
    for (const d of displays) { const b = findBoard(d.config.screen.board); if (b) boards.add(b.id); }
    if (cockpitIsTheirs) for (const s of kit.screens) modules.add(s.type);
    const chip = board?.chip.toLowerCase().replace(/[^a-z0-9]/g, ''); if (chip && CHIP_BOARD[chip]) boards.add(CHIP_BOARD[chip]!);
    const first = displays[0];
    return { modules, boards, cockpit: cockpitIsTheirs ? kit : null, displayPage: first ? first.page ?? first.config.pages[0] ?? null : null };
  }, [displays, kit, board]);
}

export function useItemTitle(): (item: HousingItem) => string {
  const { t } = useTranslation(); const inch = useScreenLabel();
  return (item) => {
    if (item.kind === 'cockpit') return t(`housings:cockpit.${item.family}.name`);
    const m = moduleOf(item.screens[0]!.module);
    return `${inch(m)} ${m.chip.toUpperCase()}`;
  };
}

/** One option of a family: the build of a housing, the screens and boards of a cockpit. */
function useOptionLabel(): (item: HousingItem) => string {
  const { t } = useTranslation();
  return (item) => item.kind === 'cockpit'
    ? t('housings:option.screens', { count: item.screens.length, boards: t('housings:option.boards', { count: item.boardCount }) })
    : t(`housings:option.${item.build}`);
}

/** The builds and mounts a display's housings come in, as short tags. */
function housingTags(options: HousingItem[], t: (k: string) => string): string[] {
  return [...new Set(options.map((o) => o.build))].map((b) => t(`housings:option.${b}`)).concat(USES.filter((u) => options.some((o) => o.use === u)).map((u) => t(`housings:use.${u}`)));
}

/** One row of choice chips; choices the current pick cannot have stay clickable and switch the others. */
function ChoiceRow<T extends string>({ label, value, items, onPick }: { label: string; value: T; items: { id: T; label: string; mine?: boolean }[]; onPick: (v: T) => void }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-20 shrink-0 text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{label}</span>
      {items.map((i) => (
        <button key={i.id} type="button" aria-pressed={i.id === value} onClick={() => onPick(i.id)}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${i.id === value ? 'border-blue-500/40 bg-blue-600/15 text-blue-600 dark:text-blue-400' : 'border-subtle bg-surface text-content-secondary hover:text-content'}`}>
          {i.label}{i.mine && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
        </button>
      ))}
    </div>
  );
}

function Filter<T extends string>({ label, value, items, onPick }: { label: string; value: T; items: { id: T; label: string; mine?: boolean }[]; onPick: (v: T) => void }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-16 shrink-0 text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{label}</span>
      {items.map((i) => (
        <button key={i.id} type="button" onClick={() => onPick(i.id)} aria-pressed={i.id === value}
          className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors ${i.id === value ? 'border-blue-500/40 bg-blue-600/15 text-blue-600 dark:text-blue-400' : 'border-subtle bg-surface text-content-secondary hover:text-content'}`}>
          {i.mine && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}{i.label}
        </button>
      ))}
    </div>
  );
}

function Card({ item, mine, options, title, recommended, onOpen }: { item: HousingItem; mine: Mine; options: HousingItem[]; title: string; recommended: boolean; onOpen: () => void }): JSX.Element {
  const { t } = useTranslation(); const optionLabel = useOptionLabel();
  const pictures = useMemo(() => picturesFor(item, mine), [item, mine]); const { frame, picture } = useHousingPicture(item, pictures);
  const sub = item.kind === 'mount' ? t(`housings:mount.fixing.${item.fixing}`) : item.kind === 'cockpit' ? t(`housings:cockpit.${item.family}.text`) : [...new Set(options.flatMap((o) => o.boards))].map(boardName).join(', ');
  return (
    <button type="button" onClick={onOpen} className="group flex flex-col overflow-hidden rounded-2xl border border-subtle bg-surface text-left transition-shadow hover:shadow-lg hover:shadow-black/10">
      <div ref={frame} className="relative flex aspect-[3/2] items-center justify-center overflow-hidden bg-surface-raised">
        {picture ? <img src={picture} alt="" className="h-full w-full object-cover object-[50%_33%]" /> : picture === undefined ? <Loader2 className="h-5 w-5 animate-spin text-content-tertiary" /> : <Box className="h-10 w-10 text-content-tertiary" />}
        {recommended && <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-green-600 px-2 py-0.5 text-[10px] font-semibold text-white"><Sparkles className="h-3 w-3" />{t('housings:gallery.forYou')}</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-content">{title}{item.kind !== 'housing' && <ExperimentalBadge />}</div>
        <div className="line-clamp-2 text-[11px] text-content-secondary">{sub}</div>
        {options.length > 1 && <div className="flex flex-wrap gap-1 pt-1">{(item.kind === 'cockpit' ? options.map(optionLabel) : housingTags(options, t)).map((l) => <span key={l} className="rounded border border-subtle bg-surface-input px-1.5 py-px text-[10px] text-content-secondary">{l}</span>)}</div>}
        <div className="mt-auto flex items-center justify-between pt-2 text-[11px] text-content-tertiary">
          <span>{t('housings:gallery.size', { y: item.size[1].toFixed(0), z: item.size[2].toFixed(0), x: item.size[0].toFixed(0) })}</span>
          <ArrowRight className="h-3.5 w-3.5 group-hover:text-content-secondary" />
        </div>
      </div>
    </button>
  );
}

function DataSource(): JSX.Element {
  const { t } = useTranslation();
  const live = usePreviewIsLive(); const connected = useConnectionStore((s) => s.connectionState.isConnected); const wanted = usePreviewSource((s) => s.wanted);
  return (
    <div className="flex items-center gap-2">
      <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${live ? 'bg-green-600/15 text-green-600 dark:text-green-400' : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'}`}>
        <Radio className="h-3 w-3" />{t(live ? 'housings:data.live' : 'housings:data.sample')}
      </span>
      {connected && <button type="button" onClick={() => usePreviewSource.setState({ wanted: wanted === 'aircraft' ? 'sample' : 'aircraft' })} className="text-[11px] text-blue-600 hover:underline dark:text-blue-400">{t(live ? 'housings:data.useSample' : 'housings:data.useLive')}</button>}
    </div>
  );
}

export function Detail({ options, first, catalog, mine, title, link, onBack, onDone }: { /** What a link asked this cockpit to show. */ link?: CockpitLink | null; options: HousingItem[]; first: HousingItem; catalog: HousingCatalog; mine: Mine; title: string; /** Left out in a dialog. */ onBack?: () => void; /** The user goes on to another page. */ onDone?: () => void }): JSX.Element {
  const { t } = useTranslation(); const optionLabel = useOptionLabel();
  const [id, setId] = useState(first.id); const item = options.find((o) => o.id === id) ?? first;
  const boards = [...new Set(options.flatMap((o) => o.boards))];
  const [board, setBoard] = useState(item.boards.find((b) => mine.boards.has(b)) ?? item.boards[0]!);
  /** Picks the option that has what was just chosen and keeps as much of the rest as it can. */
  const choose = (want: { build?: string; use?: string; board?: string }) => {
    const b = want.board ?? board; const build = want.build ?? item.build; const use = want.use ?? item.use;
    const rank = (o: HousingItem) => (o.boards.includes(b) ? 4 : 0) + (o.build === build ? 2 : 0) + (o.use === use ? 1 : 0) + (want.build && o.build === want.build ? 8 : 0) + (want.use && o.use === want.use ? 8 : 0) + (want.board && o.boards.includes(want.board) ? 8 : 0);
    const next = [...options].sort((x, y) => rank(y) - rank(x))[0]!;
    setId(next.id); setBoard(next.boards.includes(b) ? b : next.boards[0]!);
  };
  const linked = useMemo(() => (link ? linkedPictures(item, link) : null), [item, link]);
  const pictures = useMemo(() => linked ?? picturesFor(item, mine), [item, mine, linked]);
  const paint = linked && link ? paintOf(item, link) : null;
  const look = paint?.cabin ?? (item.kind === 'housing' ? HOUSING_LOOK : item.kind === 'cockpit' && item.slug && !(mine.cockpit && CABIN_OF[item.slug] === mine.cockpit.cabin) ? item.look : undefined) as LookId | undefined;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {onBack && <button type="button" onClick={onBack} className="flex items-center gap-1.5 text-xs text-content-secondary hover:text-content"><ArrowLeft className="h-3.5 w-3.5" />{t('housings:back')}</button>}
        <h3 className="flex items-center gap-2 text-base font-semibold text-content">{title}{item.kind === 'cockpit' && <ExperimentalBadge />}</h3>
        <div className="ml-auto min-w-0"><DataSource /></div>
      </div>
      {item.kind === 'cockpit' && <p className="text-xs text-content-secondary">{t(`housings:cockpit.${item.family}.text`)}</p>}
      {item.kind === 'housing' && (
        <div className="space-y-2 rounded-xl border border-subtle bg-surface p-3">
          <ChoiceRow label={t('housings:option.build')} value={item.build} onPick={(v) => choose({ build: v })} items={(['compact', 'normal'] as const).filter((b) => options.some((o) => o.build === b)).map((b) => ({ id: b, label: t(`housings:build.${b}`) }))} />
          <ChoiceRow label={t('housings:option.mount')} value={item.use} onPick={(v) => choose({ use: v })} items={USES.filter((u) => options.some((o) => o.use === u)).map((u) => ({ id: u, label: t(`housings:use.${u}`) }))} />
          <ChoiceRow label={t('housings:option.board')} value={board} onPick={(v) => choose({ board: v })} items={boards.map((b) => ({ id: b, label: boardName(b), mine: mine.boards.has(b) }))} />
        </div>
      )}
      {linked && paint && <UseLinked key={`use-${item.id}`} item={item} pictures={linked} paint={paint} onDone={onDone} />}
      {!linked && item.kind === 'cockpit' && item.screens.some((s) => s.bezel) && <LineUp item={item} onDone={onDone} />}
      {item.kind === 'cockpit' && options.length > 1 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{t(item.kind === 'cockpit' ? 'housings:option.cockpit' : 'housings:option.housing')}</span>{options.map((o) => <button key={o.id} type="button" aria-pressed={o.id === item.id} onClick={() => setId(o.id)} className={`rounded-lg border px-2.5 py-1 text-xs ${o.id === item.id ? 'border-blue-500/40 bg-blue-600/15 text-blue-600 dark:text-blue-400' : 'border-subtle bg-surface text-content-secondary hover:text-content'}`}>{optionLabel(o)}</button>)}</div>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="h-[440px] min-w-0"><Housing3D item={item} pictures={pictures} look={look} colors={paint ? paint.colors ?? null : undefined} pointers={paint?.bearings} /></div>
        <HousingPrint key={item.id} item={item} catalog={catalog} />
      </div>
      <HousingWiring key={item.id} item={item} pictures={pictures} mine={mine.boards} board={item.kind === 'housing' ? board : undefined} />
    </div>
  );
}

/** Choose a housing or cockpit for the user's displays, see it in 3D with live instruments, print it and wire it. */
/** Sets the user's cockpit to this cockpit's screens with each instrument in its bezel hole; they can still move them afterwards. */
function LineUp({ item, onDone }: { item: HousingItem; onDone?: () => void }): JSX.Element {
  const { t } = useTranslation(); const [done, setDone] = useState(false);
  const apply = () => {
    useCockpitStore.getState().setKit((kit) => ({
      ...kit, cabin: (item.slug && CABIN_OF[item.slug]) || kit.cabin,
      screens: item.screens.map((s) => {
        const bezel = s.bezel as BezelHole[] | undefined;
        const rot = rotFor(s); const on = mounted({ type: s.module, rot });
        return { type: s.module, rot, face: (bezel?.[0]?.face ?? s.face ?? 'fighter') as FaceId, ...(bezel ? { bezel, areas: areasOfBezel(bezel, on.w, on.h) } : {}) };
      }),
    }));
    setDone(true);
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-subtle bg-surface px-3 py-2 text-xs">
      <span className="min-w-0 flex-1 text-content-secondary">{t(done ? 'housings:bezel.done' : 'housings:bezel.offer')}</span>
      {done
        ? <button type="button" onClick={() => { onDone?.(); useNavigationStore.getState().setView('companion', 'cockpit'); }} className="font-medium text-blue-600 hover:underline dark:text-blue-400">{t('housings:bezel.openCockpit')}</button>
        : <button type="button" onClick={apply} className="rounded-lg border border-blue-500/40 bg-blue-600/15 px-2.5 py-1 font-medium text-blue-600 dark:text-blue-400">{t('housings:bezel.lineUp')}</button>}
    </div>
  );
}

interface LinkPaint { cabin: CabinId; colors?: Colors; bearings?: readonly BearingId[] }
/** Style and colours of a link, or the cockpit's own where it names none we have. */
function paintOf(item: HousingItem, link: CockpitLink): LinkPaint {
  const { setup } = link; const wanted = setup?.look ?? link.look; const named = (Object.keys(LOOKS) as LookId[]).find((l) => l === wanted);
  const scheme = SCHEME_IDS.find((s) => s === (setup ? setup.colors?.scheme : link.colors)); const own = Object.fromEntries(PICKS.flatMap((r) => { const c = setup?.colors?.own?.[r]; return c ? [[r, c]] : []; })); const tuned = Object.keys(own).length > 0;
  return { cabin: named && named !== 'plain' ? named : CABIN_OF[item.slug ?? ''] ?? 'fighter', ...(scheme || tuned ? { colors: { ...(scheme ? { scheme } : {}), ...(tuned ? { own } : {}) } } : {}), ...(setup?.bearings ? { bearings: BEARINGS.filter((b) => setup.bearings!.includes(b)) } : {}) };
}

/** Takes the cockpit of a link over as the user's own. Each board is set up by itself, so one with two boards is taken over in two goes. */
function UseLinked({ item, pictures, paint, onDone }: { item: HousingItem; pictures: Shown[]; paint: LinkPaint; onDone?: () => void }): JSX.Element {
  const { t } = useTranslation(); const [before, setBefore] = useState<{ kit: Cockpit; board: number } | null>(null);
  const apply = (board: number) => {
    const { kit, setKit } = useCockpitStore.getState();
    setBefore({ kit: before?.kit ?? kit, board });
    setKit({ cabin: paint.cabin, colors: paint.colors, source: kit.source, via: kit.via, bearings: paint.bearings ?? kit.bearings, hud: null, screens: screensOf(item, pictures, board) });
  };
  const letter = (i: number) => String.fromCharCode(65 + i); const boards = boardsOf(item, pictures); const many = boards.length > 1;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-blue-500/40 bg-blue-600/10 px-3 py-2 text-xs">
      <span role="status" className="min-w-0 flex-1 text-content">{before ? (many ? t('housings:link.doneBoard', { letter: letter(before.board) }) : t('housings:link.done')) : t(many ? 'housings:link.offerBoards' : 'housings:link.offer')}</span>
      {boards.map((b) => before?.board !== b && (
        <button key={b} type="button" onClick={() => apply(b)} className="rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-500">{many ? t('housings:link.useBoard', { letter: letter(b) }) : t('housings:link.use')}</button>
      ))}
      {before && <button type="button" onClick={() => { useCockpitStore.getState().setKit(before.kit); setBefore(null); }} className="rounded-lg border border-subtle bg-surface px-3 py-1.5 text-content hover:bg-surface-raised">{t('companion:cockpit.style.undo')}</button>}
      {before && <button type="button" onClick={() => { onDone?.(); useNavigationStore.getState().setView('companion', 'cockpit'); }} className="font-medium text-blue-600 hover:underline dark:text-blue-400">{t('housings:bezel.openCockpit')}</button>}
    </div>
  );
}

/** The gallery's two groups, headed like the template categories. */
const GROUPS: { kind: HousingItem['kind']; label: string; badge: string }[] = [
  { kind: 'cockpit', label: 'housings:group.cockpits', badge: 'bg-amber-500/15 text-amber-400 border-amber-500/20' },
  { kind: 'housing', label: 'housings:group.housings', badge: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/20' },
];

export function HousingsTab(): JSX.Element {
  const { t } = useTranslation(); const inch = useScreenLabel();
  const [catalog, setCatalog] = useState<HousingCatalog | null | undefined>(undefined);
  const [picked, setOpen] = useState<string | null>(null);
  const link = useCockpitLinkStore((s) => s.link); const clearLink = useCockpitLinkStore((s) => s.clear);
  const mine = useMine(); const title = useItemTitle();
  const [display, setDisplay] = useState<string>('all'); const [board, setBoard] = useState<string>('all'); const [use, setUse] = useState<HousingUse | 'all'>('all');
  useEffect(() => { void housingCatalog().then(setCatalog); }, []);

  if (catalog === undefined) return <div className="p-6 text-xs text-content-secondary">{t('housings:view.loading')}</div>;
  if (catalog === null) return <div className="p-6 text-xs text-content-secondary">{t('housings:gallery.missing')}</div>;
  /** Phone mounts belong to the radio, so they are listed on the Radio page. */
  const families = new Map<string, HousingItem[]>(); for (const i of catalog.items.filter((x) => x.kind !== 'mount')) families.set(i.family, [...(families.get(i.family) ?? []), i]);
  const wanted = link ? catalog.items.find((i) => i.kind === 'cockpit' && i.id === `cockpits/${link.cockpit}`) : undefined; const open = wanted?.family ?? picked;
  const openList = open ? families.get(open) : undefined;
  if (openList) { const options = ranked(openList, mine); return <div className="p-6"><Detail key={wanted ? `link-${link!.n}` : open} link={wanted ? link : null} options={openList} first={wanted ?? options[0]!} catalog={catalog} mine={mine} title={title(options[0]!)} onBack={() => { clearLink(); setOpen(null); }} /></div>; }

  const modules = [...new Set(catalog.items.flatMap((i) => i.screens.map((s) => s.module)))].sort((a, b) => Number(moduleOf(a).inch) - Number(moduleOf(b).inch));
  const fits = (i: HousingItem) => (display === 'all' || i.screens.some((s) => s.module === display)) && (board === 'all' || i.boards.includes(board)) && (use === 'all' || i.use === use);
  const shown = [...families.values()]
    .map((list) => ranked(list.filter(fits), mine))
    .filter((list) => list.length > 0)
    .map((options) => ({ i: options[0]!, options, n: score(options[0]!, mine) }))
    .sort((a, b) => b.n - a.n);
  // Single instruments first, unless a cockpit is all the user has.
  const groups = mine.cockpit && !mine.displayPage ? GROUPS : [...GROUPS].reverse();

  return (
    <div className="p-6"><BoardPage title={t('housings:gallery.title')} lead={t('housings:gallery.subtitle')}>
      <div className="space-y-2 rounded-xl border border-subtle bg-surface p-3">
        <Filter label={t('housings:filter.display')} value={display} onPick={setDisplay} items={[{ id: 'all', label: t('housings:filter.all') }, ...modules.map((m) => ({ id: m, label: `${inch(moduleOf(m))} ${moduleOf(m).chip.toUpperCase()}`, mine: mine.modules.has(m) }))]} />
        <Filter label={t('housings:filter.board')} value={board} onPick={setBoard} items={[{ id: 'all', label: t('housings:filter.all') }, ...HOUSING_BOARDS.map((b) => ({ id: b.id, label: b.name, mine: mine.boards.has(b.id) }))]} />
        <Filter label={t('housings:filter.use')} value={use} onPick={setUse} items={[{ id: 'all' as const, label: t('housings:filter.all') }, ...USES.map((u) => ({ id: u, label: t(`housings:use.${u}`) }))]} />
        {(mine.modules.size > 0 || mine.boards.size > 0) && <p className="text-[11px] text-content-tertiary"><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-green-500 align-middle" />{t('housings:filter.mineHint')}</p>}
      </div>
      {shown.length === 0
        ? <p className="py-8 text-center text-xs text-content-secondary">{t('housings:gallery.none')}</p>
        : groups.map((g) => {
          const list = shown.filter(({ i }) => i.kind === g.kind); if (list.length === 0) return null; const best = list[0]!.n;
          return (
            <div key={g.kind}>
              <div className="mb-3 flex items-center gap-2">
                <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest ${g.badge}`}>{t(g.label)}</span>
                <div className="h-px flex-1 bg-surface-raised" />
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">{list.map(({ i, options, n }) => <Card key={i.family} item={i} mine={mine} options={options} title={title(i)} recommended={n > 0 && n === best} onOpen={() => setOpen(i.family)} />)}</div>
            </div>
          );
        })}
    </BoardPage></div>
  );
}
