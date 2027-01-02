import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronRight, Columns2, Rows2, Trash2 } from 'lucide-react';
import { AreaFit } from './AreaFit';
import { AreaOverlay } from './AreaOverlay';
import { BezelMask } from './BezelMask';
import { MAX_AREAS, SPLITS, canSplit, isRing, splitIds, removeArea, splitArea, splitOf, unadjusted, type Area, type SplitId } from './areas';
import { BEARINGS, type BearingId } from './flight';
import { useCockpitStore } from '../../stores/cockpit-store';
import { housingCatalog } from '../instrument-displays/display-api';
import { currentBezel } from '../housings/housing-model';
import { areasOfBezel, bearingsOf, divide, facesFor, isArc, nextFace, toggleBearing, withFace, type PanelScreen } from './cockpit-model';
import { chipLabel, CUTOUT_PLAY_MM, mounted } from './display-modules';
import { fitOf, surfaceOf, smallestOf, wholeFor, type Fit } from './face-fit';
import { hasCompass, sourcesOfPicture, type Kind } from './face-sources';
import { DIALS, DIAL_STYLES, dialsOf, isDial } from './dials';
import { FORM_FACES, formOf, type FaceId, type HudId } from './faces';
import { PictureFixes } from './PictureFixes';
import { MonitorMatchDialog } from './MonitorMatchDialog';
import { useMonitorScale } from './monitor-scale';
import { Chips, Face, Heading, ModuleArt, mm, useScreenLabel } from './parts';
import { BOARD_ONLY, usePreviewIsLive } from './use-flight';

const KINDS: Kind[] = ['live', 'computed', 'decoration'];
const KIND_COLOR: Record<Kind, string> = { live: 'bg-green-500', computed: 'bg-blue-500', decoration: 'bg-amber-500' };
const STAGE_PX = 318;

/** Where every part of a layout gets its data. */
export function Sources({ face, areas, on }: { face: FaceId | HudId; areas?: Area[]; on: { w: number; h: number; round: boolean } }): JSX.Element {
  const { t } = useTranslation(); const live = usePreviewIsLive(); const bearings = useCockpitStore((s) => bearingsOf(s.kit)); const all = sourcesOfPicture({ face, areas }, on, bearings);
  return (
    <div className="space-y-3">
      {KINDS.map((kind) => { const rows = all.filter((s) => s.kind === kind); return rows.length > 0 && (
        <div key={kind}>
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-content"><span className={`h-2 w-2 rounded-full ${KIND_COLOR[kind]}`} />{t(`companion:cockpit.data.${kind}`)}</div>
          <ul className="space-y-0.5 pl-3.5">{rows.map((s) => <li key={s.id} className="flex justify-between gap-3 text-xs text-content-secondary"><span>{t(`companion:cockpit.el.${s.id}`)}</span><span className="max-w-[126px] shrink-0 text-right font-mono text-[10px] leading-4 text-content-tertiary">{live && BOARD_ONLY.includes(s.id) ? t('companion:cockpit.data.boardOnly') : s.from}</span></li>)}</ul>
        </div>
      ); })}
    </div>
  );
}

const POINTER: Record<BearingId, { color: string; icon: JSX.Element }> = {
  wp: { color: 'text-fuchsia-500', icon: <path d="M7 1.5 12 12H2Z" fill="currentColor" /> },
  roi: { color: 'text-cyan-500', icon: <><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="7" cy="7" r="1.7" fill="currentColor" /></> },
  home: { color: 'text-green-500', icon: <path d="M7 1 13 7H11V12.5H3V7H1Z" fill="currentColor" /> },
};
/** Which pointers the compasses of the cockpit have. */
function BearingPicker(): JSX.Element {
  const { t } = useTranslation(); const on = useCockpitStore((s) => bearingsOf(s.kit)); const setKit = useCockpitStore((s) => s.setKit);
  return (
    <div className="space-y-1.5">
      <Heading>{t('companion:cockpit.bearings.title')}</Heading>
      <div className="flex flex-wrap gap-1.5">
        {BEARINGS.map((id) => <button key={id} type="button" aria-pressed={on.includes(id)} title={t(`companion:cockpit.bearings.${id}Hint`)} onClick={() => setKit((k) => toggleBearing(k, id))} className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${on.includes(id) ? 'border-blue-500 bg-blue-600/10 font-medium text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`}><svg viewBox="0 0 14 14" className={`h-3.5 w-3.5 ${POINTER[id].color}`} aria-hidden>{POINTER[id].icon}</svg>{t(`companion:cockpit.bearings.${id}`)}</button>)}
      </div>
    </div>
  );
}

const fitText = (t: (key: string, o?: Record<string, unknown>) => string, f: Fit): string | null => (f.level === 'ok' ? null : t('companion:cockpit.fit.small', { px: Math.round(f.px) }));

const SPLIT_ICON_PX = 30;
/** The divisions as little pictures of this very display. */
function SplitPicker({ screen, round, wide, ratio, value, onPick }: { screen: PanelScreen; round: boolean; wide: boolean; ratio: number; value: 'full' | SplitId | 'own'; onPick: (id: 'full' | SplitId) => void }): JSX.Element {
  const { t } = useTranslation(); const w = ratio > 1 ? SPLIT_ICON_PX : SPLIT_ICON_PX * ratio; const h = w / ratio;
  const clip = useId(); const icon = (boxes: Omit<Area, 'face'>[]) => <svg width={w} height={h} aria-hidden><clipPath id={clip}><circle cx={w / 2} cy={h / 2} r={w / 2} /></clipPath><g clipPath={round ? `url(#${clip})` : undefined}>{round && isRing(boxes) ? <><path d={`M${w * 0.2} ${h * 0.82}A${w * 0.44} ${h * 0.44} 0 0 1 ${w * 0.2} ${h * 0.18}M${w * 0.8} ${h * 0.82}A${w * 0.44} ${h * 0.44} 0 0 0 ${w * 0.8} ${h * 0.18}`} fill="none" stroke="currentColor" strokeWidth="3" opacity=".75" /><circle cx={w / 2} cy={h / 2} r={w * 0.28} fill="currentColor" opacity=".75" /></> : boxes.map((b, i) => <rect key={i} x={b.x * w + 1} y={b.y * h + 1} width={b.w * w - 2} height={b.h * h - 2} rx="1.5" fill="currentColor" opacity=".75" />)}</g></svg>;
  const items: { id: 'full' | SplitId | 'own'; boxes: Omit<Area, 'face'>[] }[] = [{ id: 'full', boxes: [{ x: 0, y: 0, w: 1, h: 1 }] }, ...splitIds(round).map((id) => ({ id, boxes: SPLITS[id](wide, ratio < 1) })), ...(value === 'own' && screen.areas ? [{ id: 'own' as const, boxes: screen.areas }] : [])];
  return (
    <div role="radiogroup" aria-label={t('companion:cockpit.areas.title')} className="flex flex-wrap gap-1.5">
      {items.map(({ id, boxes }) => <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => { if (id !== 'own') onPick(id); }} className={`flex min-w-[76px] flex-col items-center justify-end gap-1.5 rounded-lg border px-2 pb-1.5 pt-2 text-xs ${id === value ? 'border-blue-500 bg-blue-600/10 font-medium text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`}>{icon(boxes)}{t(`companion:cockpit.areas.${id}`)}</button>)}
    </div>
  );
}

export function ScreenDetail({ screen, title, badge, patch }: { screen: PanelScreen; title: string; badge?: React.ReactNode; patch: (p: Partial<PanelScreen>) => void }): JSX.Element {
  const { t } = useTranslation(); const inch = useScreenLabel(); const [view, setView] = useState<'pixels' | 'size'>('pixels'); const [matching, setMatching] = useState(false);
  const monitor = useMonitorScale(); const { scale, matched } = monitor;
  const on = mounted(screen); const { module: m, rot } = on; const dpr = window.devicePixelRatio || 1;
  /** Whole monitor pixels per display pixel where that fits the box; a display with more pixels than the box is shrunk. */
  const fits = (STAGE_PX * dpr) / Math.max(on.w, on.h); const zoom = (fits < 1 ? fits : Math.floor(fits)) / dpr;
  const [pickedArea, setPickedArea] = useState(screen.areas && isRing(screen.areas) ? 2 : 0); const areas = screen.areas && screen.areas.length > 1 ? screen.areas : undefined; const at = areas ? Math.min(pickedArea, areas.length - 1) : 0; const area = areas?.[at];
  const groups: [string, FaceId[]][] = [['', facesFor(areas, at)], [t('companion:cockpit.areas.dials'), DIALS], ...DIAL_STYLES.map((s): [string, FaceId[]] => [t(`displays:cockpit.${s}`), dialsOf(s)]), [t('companion:cockpit.areas.versions'), FORM_FACES]];
  // One instrument over the whole display is an area too, so it can be scaled and moved like any other.
  const face = area?.face ?? screen.areas?.[0]?.face ?? screen.face; const shown = areas ?? screen.areas ?? [{ x: 0, y: 0, w: 1, h: 1, face }]; const part = area || screen.areas ? surfaceOf(on, shown[at]) : wholeFor(face, on);
  const adjust = (next: Area[]) => { const one = next[0]!; patch(areas ? { areas: next } : { face, areas: one.fill || one.zoom !== undefined || one.dx || one.dy ? next : undefined }); }; const fit = smallestOf(screen, on); const warn = fitText(t, fitOf(face, part));
  const use = (f: FaceId) => patch(areas ? { areas: areas.map((a, i) => (i === at ? withFace(areas, at, f) : a)) } : { areas: undefined, face: f });
  const pickSplit = (id: 'full' | SplitId) => { setPickedArea(id === 'ring' ? 2 : 0); if (id === 'full') patch({ areas: undefined, face }); else patch({ areas: divide(screen, id).areas }); };
  const cut = (up: boolean) => { if (!areas || !area) return; const half = { ...unadjusted(area), ...(up ? { w: area.w / 2, x: area.x + area.w / 2 } : { h: area.h / 2, y: area.y + area.h / 2 }) }; const next = splitArea(areas, at, up, nextFace(screen, half)); patch({ areas: next }); setPickedArea(at + 1); };
  const drop = () => { if (!areas || !area) return; if (isRing(areas)) { patch({ areas: undefined, face: areas[2]!.face }); return; } const next = removeArea(areas, at); setPickedArea(0); patch(next.length > 1 ? { areas: next } : { areas: undefined, face: next[0]!.face }); };
  const facts: [string, string][] = [
    [t('companion:cockpit.detail.visible'), t('companion:cockpit.detail.size', { w: mm(on.mmW), h: mm(on.mmH) })],
    [t('companion:cockpit.detail.cutout'), on.round ? `Ø ${t('companion:cockpit.detail.mm', { n: mm(on.mmW + 2 * CUTOUT_PLAY_MM) })}` : t('companion:cockpit.detail.size', { w: mm(on.mmW + 2 * CUTOUT_PLAY_MM), h: mm(on.mmH + 2 * CUTOUT_PLAY_MM) })],
    [t('companion:cockpit.detail.board'), t('companion:cockpit.detail.size', { w: mm(rot % 2 ? m.h : m.w), h: mm(rot % 2 ? m.w : m.h) })],
    [t('companion:cockpit.detail.smallest'), fit ? t('companion:cockpit.detail.smallestValue', { px: Math.round(fit.px), mm: mm(fit.mm) }) : '-'],
    [t('companion:cockpit.detail.pins'), m.pins.join(' ')],
  ];
  // Many pictures, so they are not drawn again while an instrument is dragged: its size and place do not matter to them.
  const pick = useRef(use); pick.current = use; const bare = JSON.stringify(areas?.map(unadjusted)); const { w: onW, h: onH, round: onRound, mmW } = on;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const gallery = useMemo(() => groups.map(([title, list]) => <div key={title} className="space-y-3">
      {title && <Heading>{title}</Heading>}
    <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] items-start gap-x-2 gap-y-4">
      {list.map((f) => { const room = areas ? surfaceOf(on, withFace(areas, at, f)) : on; const why = fitText(t, fitOf(f, area ? room : wholeFor(f, on))); return (
        <button key={f} type="button" aria-pressed={f === face} onClick={() => pick.current(f)} className="group flex flex-col items-center gap-1.5">
          <span className={`border-2 p-1 ${on.round && !area ? 'rounded-full' : 'rounded-lg'} ${f === face ? 'border-blue-500' : 'border-transparent group-hover:border-subtle'}`}><Face type={room} face={f} live={!formOf(f) && (!isDial(f) || f === face)} width={Math.min(100, 92 * Math.min(1.1, room.w / Math.max(1, room.h)))} /></span>
          <span className={`text-xs ${f === face ? 'font-semibold text-content' : 'text-content-secondary'}`}>{t(`companion:cockpit.face.${f}`)}</span>
          {why && <span className="flex items-center gap-1 text-center text-[11px] text-amber-600 dark:text-amber-400"><AlertTriangle className="h-3 w-3 shrink-0" />{why}</span>}
        </button>
      ); })}
    </div></div>), [bare, at, face, onW, onH, onRound, mmW, t]);
  return (
    <section className="rounded-2xl border border-subtle bg-surface p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <h3 className="flex-1 text-sm font-semibold text-content">{title} <span className="font-normal text-content-secondary">{inch(m)} {chipLabel(m)}</span>{badge && <span className="ml-3 align-middle">{badge}</span>}</h3>
        <span className="flex items-center gap-2 text-xs text-content-secondary">{t('companion:cockpit.detail.turned')}<Chips label={t('companion:cockpit.detail.turned')} items={[0, 1, 2, 3].map((r) => ({ id: String(r), label: `${r * 90}°` }))} value={String(rot)} onPick={(r) => patch({ rot: Number(r) })} /></span>
      </div>
      <div className="space-y-5">
            <div className="space-y-2">
              <Heading>{t('companion:cockpit.areas.title')}</Heading>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <SplitPicker screen={screen} round={on.round} wide={on.w > on.h} ratio={on.w / on.h} value={areas ? splitOf(areas, on.w > on.h, on.h > on.w) ?? 'own' : 'full'} onPick={pickSplit} />
                {areas && area && (
                  <div className="flex gap-1.5">
                    {([[true, Columns2, 'cutSide'], [false, Rows2, 'cutStack']] as const).map(([up, Icon, key]) => <button key={key} type="button" title={t(`companion:cockpit.areas.${key}`)} aria-label={t(`companion:cockpit.areas.${key}`)} disabled={isRing(areas) || areas.length >= MAX_AREAS || !canSplit(area, up, on.w, on.h)} onClick={() => cut(up)} className="rounded-lg border border-subtle p-2 text-content-secondary hover:bg-surface-raised disabled:opacity-40"><Icon className="h-4 w-4" /></button>)}
                    <button type="button" title={t('companion:cockpit.areas.remove')} aria-label={t('companion:cockpit.areas.remove')} onClick={drop} className="rounded-lg border border-subtle p-2 text-content-secondary hover:bg-surface-raised"><Trash2 className="h-4 w-4" /></button>
                  </div>
                )}
              </div>
            </div>
          <div className="grid grid-cols-[360px_minmax(0,1fr)] items-start gap-6">
          <div className="sticky top-3 max-h-[calc(100vh-7rem)] space-y-3 overflow-y-auto">
          <div className="flex items-center justify-between gap-3">
            <div className="w-full"><Chips label={t('companion:cockpit.detail.view')} items={[{ id: 'pixels', label: t('companion:cockpit.detail.pixels') }, { id: 'size', label: t('companion:cockpit.detail.trueSize') }]} value={view} onPick={setView} /></div>
          </div>
          <div className="flex min-h-[300px] overflow-auto rounded-xl border border-subtle bg-surface-input p-4">
            {view === 'pixels' ? <div className="relative m-auto shrink-0"><Face type={on} face={screen.face} areas={screen.areas} width={on.w * zoom} pixels />{screen.bezel && <BezelMask holes={screen.bezel} w={on.w} h={on.h} zoom={zoom} round={on.round} />}<AreaOverlay areas={shown} w={on.w} h={on.h} round={on.round} zoom={zoom} bad={shown.map((a) => { const r = surfaceOf(on, a); const f = fitOf(a.face, r); return f.level === 'tiny' ? fitText(t, f) : null; })} picked={at} onPick={setPickedArea} onChange={adjust} /></div> : <div className="m-auto shrink-0"><ModuleArt module={m} rot={rot} face={screen.face} areas={screen.areas} scale={scale} /></div>}
          </div>
            {view === 'pixels' && screen.bezel && <div className="flex items-center justify-between gap-2 text-xs text-content-secondary"><span>{t('housings:bezel.note')}</span><button type="button" onClick={() => void housingCatalog().then((c) => { const bezel = currentBezel(c, screen.type, screen.bezel!); patch({ bezel, areas: areasOfBezel(bezel, on.w, on.h), face: bezel[0]!.face }); })} className="shrink-0 text-blue-600 hover:underline dark:text-blue-400">{t('housings:bezel.lineUp')}</button></div>}
            {view === 'pixels' ? <p className="text-center text-xs text-content-secondary">{t(`companion:cockpit.detail.${fits < 1 ? 'pixelsFitNote' : 'pixelsNote'}`, { w: on.w, h: on.h })}</p>
              : <button type="button" onClick={() => setMatching(true)} className={`text-xs underline-offset-2 hover:underline ${matched ? 'text-content-secondary' : 'text-amber-600 dark:text-amber-400'}`}>{t(matched ? 'companion:cockpit.detail.matchAgain' : 'companion:cockpit.detail.match')}</button>}
          {view === 'pixels' && <AreaFit area={shown[at]!} w={on.w} h={on.h} cut={!!part.cut} rim={isArc(face)} onChange={(next) => adjust(shown.map((a, i) => (i === at ? next : a)))} />}
          {(screen.areas ? screen.areas.some((a) => hasCompass(a.face, surfaceOf(on, a))) : hasCompass(screen.face, wholeFor(screen.face, on))) && <BearingPicker />}
          {warn && <p role="status" className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{warn}</p>}
          </div>
          <div className="min-w-0 space-y-3">
          <Heading>{area ? t('companion:cockpit.areas.inArea', { w: Math.round(part.w * (part.zoom ?? 1)), h: Math.round(part.h * (part.zoom ?? 1)) }) : t('companion:cockpit.layouts')}</Heading>
          {gallery}
          </div>
          </div>
        {matching && <MonitorMatchDialog scale={scale} view={monitor.view} onSave={monitor.save} onClose={() => setMatching(false)} />}
        <details className="group border-t border-subtle pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-content-secondary hover:text-content"><ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />{t('companion:cockpit.steps.details')}</summary>
          <div className="mt-4 space-y-2"><Heading>{t('displays:fix.title', 'Picture mirrored or colours wrong?')}</Heading><PictureFixes value={screen} onChange={patch} /></div>
          <div className="mt-4 grid grid-cols-2 gap-10">
            <div className="space-y-3"><Heading>{t('companion:cockpit.data.title')}</Heading><Sources face={screen.face} areas={screen.areas} on={on} /></div>
            <div><dl className="space-y-1.5 text-xs">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="shrink-0 text-content-secondary">{k}</dt><dd className="text-right tabular-nums text-content">{v}</dd></div>)}</dl>
              <p className="mt-2 text-[11px] leading-snug text-content-tertiary">{t('companion:cockpit.detail.measure', { sku: m.sku })}</p></div>
          </div>
        </details>
      </div>
    </section>
  );
}
