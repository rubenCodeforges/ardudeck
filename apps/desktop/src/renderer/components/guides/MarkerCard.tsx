import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Crosshair, Ellipsis, Eye, FolderClosed, Globe, MapPin, MoveVertical, Navigation, Search, Trash2 } from 'lucide-react';
import { isMarker, useGuideStore, GUIDE_PALETTE, MARKER_ICONS, type MapGuide, type MarkerIcon } from '../../stores/guide-store';
import { MARKER_ICON_GROUPS, RUNWAY_IDENT, type MarkerIconGroup } from '../../../shared/guide-types';
import type { MapMarkerActionTarget } from '@ardudeck/module-sdk';
import { listModuleMarkerActions, moduleMarkerActionRevision, subscribeModuleMarkerActions } from '../../modules/module-marker-action-registry';
import { MARKER_ICON_GLYPHS } from './marker-icons';
import { DEFAULT_GLIDE_PATH_DEG, GLIDE_PATH_OPTIONS, isRunway, runwayEnds } from '../camera/hud3d/guide-nav';
import { RUNWAY_WIDTH_M, RUNWAY_WIDTH_OPTIONS } from '../camera/hud3d/guide-paths';
import { autoProfile } from '../camera/hud3d/guide-nav';
import { useVehicleClass } from '../camera/hud3d/use-approach-context';
import { isRemoteDeck } from './marker-actions';
import { offerTourOnAppear } from '../../stores/tours-store';
import { useRoiTargetStore, isRoiAt } from '../../stores/roi-target-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useCoordinateFormat } from '../../utils/coordinate-format';
import { formatAltitudeFromMeters } from '../../../shared/user-units.js';

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="text-content-tertiary">{label}</span>
      <span className="text-content-secondary font-mono tabular-nums truncate">{children}</span>
    </>
  );
}

function IconChoice({ icon, on, color, label, onPick }: { icon: MarkerIcon; on: boolean; color: string; label: string; onPick: () => void }) {
  const Glyph = MARKER_ICON_GLYPHS[icon];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      onClick={onPick}
      className={`h-7 rounded-md grid place-items-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--pick-ring)] ${on ? '' : 'hover:bg-surface-raised'}`}
      style={{ '--pick-ring': color, ...(on ? { backgroundColor: color } : {}) } as React.CSSProperties}
      data-tip={label}
    >
      <Glyph className="w-4 h-4" style={{ color: on ? '#fff' : color }} strokeWidth={2.2} />
    </button>
  );
}

const QUICK = new Set<string>(MARKER_ICONS);

/** The quick icons, with a More slot that opens the grouped, searchable catalogue. */
function MarkerIconPicker({ guide, onPick }: { guide: MapGuide; onPick: (icon: MarkerIcon) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current: MarkerIcon = guide.icon ?? 'pin';
  const extra = !QUICK.has(current);
  const name = (ic: MarkerIcon) => t(`map:markers.iconName.${ic}`);
  const groups = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return (Object.keys(MARKER_ICON_GROUPS) as MarkerIconGroup[])
      .map((g) => {
        const title = t(`map:markers.iconGroup.${g}`);
        const icons = (MARKER_ICON_GROUPS[g] as readonly MarkerIcon[]).filter((ic) =>
          !q || title.toLocaleLowerCase().includes(q) || name(ic).toLocaleLowerCase().includes(q) || ic.replace(/-/g, ' ').includes(q));
        return { g, title, icons };
      })
      .filter((x) => x.icons.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, t]);
  const MoreGlyph = extra ? MARKER_ICON_GLYPHS[current] : Ellipsis;

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-8 gap-1" role="radiogroup" aria-label={t('map:markers.icon')}>
        {MARKER_ICONS.map((ic) => (
          <IconChoice key={ic} icon={ic} on={current === ic} color={guide.color} label={name(ic)} onPick={() => onPick(ic)} />
        ))}
        <button
          type="button"
          aria-expanded={open}
          aria-label={t('map:markers.moreIcons')}
          onClick={() => setOpen((o) => !o)}
          className={`relative h-7 rounded-md grid place-items-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--pick-ring)] ${extra ? '' : open ? 'bg-surface-raised' : 'hover:bg-surface-raised'}`}
          style={{ '--pick-ring': guide.color, ...(extra ? { backgroundColor: guide.color } : {}) } as React.CSSProperties}
          data-tip={t('map:markers.moreIcons')}
        >
          <MoreGlyph className="w-4 h-4" style={{ color: extra ? '#fff' : guide.color }} strokeWidth={2.2} />
          {extra && (
            <span className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full grid place-items-center bg-surface-solid border border-subtle">
              <Ellipsis className="w-2.5 h-2.5 text-content-secondary" strokeWidth={3} />
            </span>
          )}
        </button>
      </div>
      {open && (
        <div className="rounded-lg border border-subtle bg-surface p-1.5 space-y-1.5">
          <label className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-surface-input border border-subtle focus-within:border-blue-500/60">
            <Search className="w-3.5 h-3.5 text-content-tertiary shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}
              placeholder={t('map:markers.iconSearch')}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-content placeholder:text-content-tertiary focus:outline-none"
            />
          </label>
          <div className="max-h-44 overflow-y-auto overscroll-contain pr-0.5 space-y-2" role="radiogroup" aria-label={t('map:markers.moreIcons')}>
            {groups.length === 0 && <div className="py-3 text-center text-[11px] text-content-tertiary">{t('map:markers.noIconMatch')}</div>}
            {groups.map(({ g, title, icons }) => (
              <div key={g}>
                <div className="px-0.5 pb-1 text-[9px] font-semibold uppercase tracking-wider text-content-tertiary">{title}</div>
                <div className="grid grid-cols-8 gap-1">
                  {icons.map((ic) => (
                    <IconChoice key={ic} icon={ic} on={current === ic} color={guide.color} label={name(ic)} onPick={() => { onPick(ic); setOpen(false); setQuery(''); }} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A marker's details, editable in place: shown in the map popup on both screens. */
export function MarkerCard({ guide, pointIndex = 0, actions }: { guide: MapGuide; pointIndex?: number; actions?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { format: formatPos } = useCoordinateFormat();
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  const { patchGuide, removeGuide, setGuideInProject } = useGuideStore.getState();
  const [name, setName] = useState(guide.name);
  const [notes, setNotes] = useState(guide.notes ?? '');
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const point = guide.polygon[pointIndex] ?? guide.polygon[0]!;
  const single = guide.polygon.length === 1;
  const inProject = guide.scope === 'project';
  const readOnly = isRemoteDeck();

  useEffect(() => setName(guide.name), [guide.name]);
  useEffect(() => setNotes(guide.notes ?? ''), [guide.notes]);

  const commitName = () => {
    const next = name.trim();
    if (next && next !== guide.name) patchGuide(guide.id, { name: next });
    else setName(guide.name);
  };
  const commitNotes = () => {
    const next = notes.trim();
    if (next !== (guide.notes ?? '')) patchGuide(guide.id, { notes: next || undefined });
  };
  const copy = () => {
    void navigator.clipboard.writeText(formatPos(point.lat, point.lng)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };
  const when = guide.markedAt
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'medium' }).format(guide.markedAt)
    : null;
  const label = guide.pointLabels?.[pointIndex];
  const HeadGlyph = single ? MARKER_ICON_GLYPHS[guide.icon ?? 'pin'] : MapPin;
  useSyncExternalStore(subscribeModuleMarkerActions, moduleMarkerActionRevision);
  const markerTarget: MapMarkerActionTarget = {
    id: guide.id,
    name: guide.name,
    lat: point.lat,
    lng: point.lng,
    ...(guide.role && guide.role !== 'area' ? { role: guide.role } : {}),
  };
  const moduleActions = isMarker(guide) ? listModuleMarkerActions(markerTarget) : [];
  const isSpi = useRoiTargetStore((st) => isRoiAt(st.target, point.lat, point.lng));

  const tourPromptsOn = useSettingsStore((st) => st.tourPromptsEnabled);
  useEffect(() => {
    const timer = setTimeout(() => offerTourOnAppear('marker-card-v013', tourPromptsOn), 1200);
    return () => clearTimeout(timer);
  }, [tourPromptsOn]);
  const clearSpi = async () => {
    const vehicleKey = useActiveVehicleStore.getState().activeVehicleKey ?? '';
    await window.electronAPI.cameraGimbalCommand(vehicleKey, { kind: 'roi-none' });
    useRoiTargetStore.getState().set(null);
  };

  const runModuleAction = async (id: string, onClick: (target: MapMarkerActionTarget) => void | Promise<void>) => {
    setBusyAction(id);
    try {
      await onClick(markerTarget);
    } catch (error) {
      console.warn('[marker-card] cargo action failed', error);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="w-[260px] flex flex-col gap-2.5 text-xs" style={{ maxHeight: 'min(600px, calc(100vh - 300px))' }} onClick={(e) => e.stopPropagation()} data-testid="marker-card" data-tour="marker-card">
      <div className="shrink-0 flex items-center gap-2 pr-5">
        <span className="w-7 h-7 rounded-lg grid place-items-center shrink-0" style={{ backgroundColor: `${guide.color}26` }}>
          <HeadGlyph className="w-4 h-4" style={{ color: guide.color }} />
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setName(guide.name); (e.target as HTMLInputElement).blur(); } }}
          className="min-w-0 flex-1 h-7 px-2 rounded-md bg-surface-input border border-subtle text-[13px] font-semibold text-content focus:outline-none focus:border-blue-500/60"
          aria-label={t('map:markers.name')}
          disabled={!single || readOnly}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain -mx-1 px-1 space-y-2.5">
      {!single && label && <div className="text-[11px] text-content-secondary -mt-1">{label}</div>}

      {single && !readOnly && (
        <div data-tour="marker-colors" className="flex items-center gap-1.5 px-1 pb-1 pt-3.5" role="radiogroup" aria-label={t('map:markers.color')}>
          {GUIDE_PALETTE.map((c) => {
            const on = guide.color.toLowerCase() === c.toLowerCase();
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={c}
                onClick={() => patchGuide(guide.id, { color: c })}
                className={`h-5 w-5 shrink-0 rounded-full transition-transform hover:scale-110 ${on ? 'ring-2 ring-offset-2 ring-offset-surface' : ''}`}
                style={{ backgroundColor: c, '--tw-ring-color': c } as React.CSSProperties}
              />
            );
          })}
          <label
            className="relative ml-auto grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-full border border-dashed border-content-tertiary text-[11px] leading-none text-content-secondary hover:text-content"
            data-tip={t('map:markers.customColor')}
          >
            +
            <input
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(guide.color) ? guide.color : '#ffffff'}
              onChange={(e) => patchGuide(guide.id, { color: e.target.value })}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label={t('map:markers.customColor')}
            />
          </label>
        </div>
      )}

      {single && !readOnly && <MarkerIconPicker guide={guide} onPick={(ic) => patchGuide(guide.id, { icon: ic === 'pin' ? undefined : ic })} />}

      {single && readOnly && guide.notes && <div className="text-[12px] text-content-secondary whitespace-pre-wrap break-words">{guide.notes}</div>}

      {single && !readOnly && (
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={commitNotes}
          rows={2}
          placeholder={t('map:markers.notesPlaceholder')}
          className="w-full px-2 py-1.5 rounded-md bg-surface-input border border-subtle text-[12px] text-content placeholder:text-content-tertiary resize-y focus:outline-none focus:border-blue-500/60"
          aria-label={t('map:markers.notes')}
        />
      )}

      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
        <Meta label={t('map:markers.position')}>
          <span className="inline-flex items-center gap-1.5">
            {formatPos(point.lat, point.lng)}
            <button type="button" onClick={copy} className="text-content-tertiary hover:text-content" data-tip={t('map:markers.copy')}>
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            </button>
          </span>
        </Meta>
        {when && <Meta label={t('map:markers.droppedAt')}>{when}</Meta>}
        {guide.altRelM !== undefined && <Meta label={t('map:markers.heightAboveHome')}>{formatAltitudeFromMeters(guide.altRelM, altitudeUnit)}</Meta>}
        {guide.altAmslM !== undefined && <Meta label={t('map:markers.altitudeAmsl')}>{formatAltitudeFromMeters(guide.altAmslM, altitudeUnit)}</Meta>}
        {guide.vehicle && <Meta label={t('map:markers.vehicle')}>{guide.vehicle}</Meta>}
      </div>

      {!readOnly && <button
        type="button"
        onClick={() => setGuideInProject(guide.id, !inProject)}
        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md border border-subtle text-left text-[11px] text-content-secondary hover:text-content hover:bg-surface-raised transition-colors"
        data-tip={inProject ? t('map:markers.scopeProjectTip') : t('map:markers.scopeGlobalTip')}
      >
        {inProject ? <FolderClosed className="w-3.5 h-3.5 text-sky-500 shrink-0" /> : <Globe className="w-3.5 h-3.5 text-violet-500 shrink-0" />}
        <span className="flex-1">{inProject ? t('map:markers.scopeProject') : t('map:markers.scopeGlobal')}</span>
        {inProject && guide.unsaved && <span className="px-1.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-medium">{t('map:markers.unsaved')}</span>}
      </button>}

      {single && !readOnly && <ShowInVisionSwitch guide={guide} />}

      </div>

      {isSpi && (
        <div className="flex items-center gap-2 rounded-md bg-pink-500/15 px-2 py-1.5 text-[11px] font-medium text-pink-600 dark:text-pink-300" data-tip={t('map:markers.spiActiveTip')}>
          <span className="h-2 w-2 shrink-0 rounded-full bg-pink-500 ring-2 ring-pink-500/30" />
          <span className="flex-1">{t('map:markers.spiActive')}</span>
          <button type="button" onClick={() => { void clearSpi(); }} className="rounded px-1.5 py-0.5 hover:bg-pink-500/20">
            {t('map:markers.spiClear')}
          </button>
        </div>
      )}

      <div data-tour="marker-actions" className="shrink-0 flex flex-wrap items-center gap-1.5 pt-0.5">
        {actions}
        {moduleActions.map((action) => (
          <CardAction
            key={action.id}
            disabled={busyAction !== null}
            onClick={() => { void runModuleAction(action.id, action.onClick); }}
            icon={<Crosshair className="w-3.5 h-3.5" />}
          >
            {action.label}
          </CardAction>
        ))}
        {!readOnly && <button
          type="button"
          onClick={() => (confirmDelete ? removeGuide(guide.id) : setConfirmDelete(true))}
          onMouseLeave={() => setConfirmDelete(false)}
          data-tip={confirmDelete ? undefined : single ? t('map:markers.delete') : t('map:markers.deleteSet')}
          aria-label={single ? t('map:markers.delete') : t('map:markers.deleteSet')}
          className={`ml-auto h-7 shrink-0 whitespace-nowrap px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${confirmDelete ? 'bg-red-600 text-white hover:bg-red-500' : 'text-content-secondary hover:text-red-500 hover:bg-red-500/10'}`}
        >
          <Trash2 className="w-3.5 h-3.5" />
          {confirmDelete && t('map:markers.confirmDelete')}
        </button>}
      </div>
    </div>
  );
}

/** `iconOnly` keeps the label as the tooltip, for utility actions that would otherwise crowd the row. */
export function CardAction({ onClick, icon, children, primary, disabled, iconOnly }: { onClick: () => void; icon: ReactNode; children: ReactNode; primary?: boolean; disabled?: boolean; iconOnly?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-tip={iconOnly && typeof children === 'string' ? children : undefined}
      aria-label={iconOnly && typeof children === 'string' ? children : undefined}
      className={`h-7 shrink-0 whitespace-nowrap px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-wait ${primary ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-surface-raised text-content hover:brightness-110'}`}
    >
      {icon}
      {!iconOnly && children}
    </button>
  );
}

/** Pins a marker or guide in Synthetic Vision and Live camera overlays. */
export function ShowInVisionSwitch({ guide }: { guide: MapGuide }) {
  const tip = isMarker(guide) ? 'map:markers.showInVisionTip' : 'map:markers.showInVisionGuideTip';
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(guide.showInVision)}
      onClick={() => useGuideStore.getState().patchGuide(guide.id, { showInVision: guide.showInVision ? undefined : true })}
      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border text-left text-[11px] transition-colors ${
        guide.showInVision
          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-subtle text-content-secondary hover:text-content hover:bg-surface-raised'
      }`}
      data-tip={t(tip)}
    >
      <Eye className={`w-3.5 h-3.5 shrink-0 ${guide.showInVision ? 'text-emerald-500' : 'text-content-tertiary'}`} />
      <span className="flex-1">{t('map:markers.showInVision')}</span>
      <span className={`h-3.5 w-6 rounded-full p-0.5 transition-colors flex items-center ${guide.showInVision ? 'bg-emerald-500 justify-end' : 'bg-surface-raised justify-start'}`}>
        <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
      </span>
    </button>
  );
}

/** Take-off / landing lines: the dashed approach centreline in Vision, on by default. */
export function CenterlineSwitch({ guide }: { guide: MapGuide }) {
  const { t } = useTranslation();
  const on = !guide.hideCenterline;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => useGuideStore.getState().patchGuide(guide.id, { hideCenterline: on ? true : undefined })}
      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border text-left text-[11px] transition-colors ${
        on
          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-subtle text-content-secondary hover:text-content hover:bg-surface-raised'
      }`}
      data-tip={t('map:markers.centerlineTip')}
    >
      <MoveVertical className={`w-3.5 h-3.5 shrink-0 ${on ? 'text-emerald-500' : 'text-content-tertiary'}`} />
      <span className="flex-1">{t('map:markers.centerline')}</span>
      <span className={`h-3.5 w-6 rounded-full p-0.5 transition-colors flex items-center ${on ? 'bg-emerald-500 justify-end' : 'bg-surface-raised justify-start'}`}>
        <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
      </span>
    </button>
  );
}

export function ActiveGuideSwitch({ guide }: { guide: MapGuide }) {
  const { t } = useTranslation();
  const on = !!guide.activeGuide;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => useGuideStore.getState().setActiveGuide(on ? null : guide.id)}
      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border text-left text-[11px] transition-colors ${
        on
          ? 'border-fuchsia-500/50 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300'
          : 'border-subtle text-content-secondary hover:text-content hover:bg-surface-raised'
      }`}
      data-tip={t(isRunway(guide) ? 'map:markers.activeApproachTip' : 'map:markers.activeGuideTip')}
    >
      <Navigation className={`w-3.5 h-3.5 shrink-0 ${on ? 'text-fuchsia-500' : 'text-content-tertiary'}`} />
      <span className="flex-1">{t(isRunway(guide) ? 'map:markers.activeApproach' : 'map:markers.activeGuide')}</span>
      <span className={`h-3.5 w-6 rounded-full p-0.5 transition-colors flex items-center ${on ? 'bg-fuchsia-500 justify-end' : 'bg-surface-raised justify-start'}`}>
        <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
      </span>
    </button>
  );
}

function Segmented<T extends string | number>({ label, options, value, onPick }: { label: string; options: { value: T; label: string }[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] text-content-tertiary">{label}</div>
      <div className="flex rounded-md border border-subtle overflow-hidden" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => onPick(o.value)}
            className={`flex-1 py-1 text-[11px] font-medium tabular-nums transition-colors ${
              o.value === value ? 'bg-surface-raised text-content' : 'text-content-tertiary hover:text-content'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ApproachSettings({ guide }: { guide: MapGuide }) {
  const { t } = useTranslation();
  const [lookup, setLookup] = useState<'idle' | 'busy' | 'none' | 'error'>('idle');
  const [source, setSource] = useState<string | null>(null);
  const fwd = runwayEnds({ ...guide, landingReverse: false }).designator;
  const rev = runwayEnds({ ...guide, landingReverse: true }).designator;
  const rwy = (n: string) => t('map:markers.runwayNumber', { n });
  const patch = useGuideStore.getState().patchGuide;
  const auto = autoProfile(useVehicleClass());
  const profileName = (p: string) => t(`map:markers.profile_${p}`);
  const profile = guide.approachProfile ?? 'auto';
  const setIdent = (i: 0 | 1, raw: string) => {
    const v = raw.trim().toUpperCase();
    const auto = [runwayEnds({ ...guide, runwayIdents: undefined, landingReverse: false }).designator, runwayEnds({ ...guide, runwayIdents: undefined, landingReverse: true }).designator];
    const next: [string, string] = [guide.runwayIdents?.[0] ?? auto[0]!, guide.runwayIdents?.[1] ?? auto[1]!];
    next[i] = v || auto[i]!;
    if (!RUNWAY_IDENT.test(next[i])) return;
    patch(guide.id, { runwayIdents: next[0] === auto[0] && next[1] === auto[1] ? undefined : next });
  };
  const runLookup = () => {
    const a = guide.polygon[0];
    const z = guide.polygon[guide.polygon.length - 1];
    if (!a || !z || !window.electronAPI?.guidesLookupRunway) return;
    setLookup('busy');
    void window.electronAPI.guidesLookupRunway({ lat: a.lat, lon: a.lng }, { lat: z.lat, lon: z.lng }).then(
      (m) => {
        if (!m) { setLookup('none'); return; }
        patch(guide.id, { runwayIdents: [m.fwd, m.rev] });
        setSource(m.airportName ? `${m.airportIdent} ${m.airportName}` : m.airportIdent);
        setLookup('idle');
      },
      () => setLookup('error'),
    );
  };
  return (
    <div className="space-y-1.5 border-t border-subtle pt-2">
      <div className="text-[11px] font-semibold text-content-secondary">{t('map:markers.approach')}</div>
      <Segmented
        label={t('map:markers.landingDirection')}
        options={[{ value: 'fwd', label: rwy(fwd) }, { value: 'rev', label: rwy(rev) }]}
        value={guide.landingReverse ? 'rev' : 'fwd'}
        onPick={(v) => patch(guide.id, { landingReverse: v === 'rev' ? true : undefined })}
      />
      <div className="flex items-center gap-1.5 text-[10px] text-content-tertiary">
        <span className="flex-1">{t('map:markers.designators')}</span>
        {([0, 1] as const).map((i) => (
          <input
            key={`${i}-${i === 0 ? fwd : rev}`}
            defaultValue={i === 0 ? fwd : rev}
            onBlur={(e) => setIdent(i, e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            maxLength={3}
            aria-label={t('map:markers.designatorEnd', { n: i + 1 })}
            className="w-10 rounded border border-subtle bg-surface-input px-1 py-0.5 text-center text-[11px] font-medium tabular-nums text-content"
          />
        ))}
        <button
          type="button"
          onClick={runLookup}
          disabled={lookup === 'busy'}
          className="rounded px-1.5 py-0.5 text-blue-500 hover:bg-surface-raised disabled:opacity-50"
          data-tip={t('map:markers.lookupRunwayTip')}
        >{lookup === 'busy' ? t('map:markers.lookingUp') : t('map:markers.lookupRunway')}</button>
      </div>
      {source && <div className="text-[10px] text-emerald-600 dark:text-emerald-400">{t('map:markers.runwayFrom', { source })}</div>}
      {lookup === 'none' && <div className="text-[10px] text-content-tertiary">{t('map:markers.runwayNotFound')}</div>}
      {lookup === 'error' && <div className="text-[10px] text-amber-600 dark:text-amber-400">{t('map:markers.runwayLookupFailed')}</div>}
      {!guide.runwayIdents && <div className="text-[10px] text-content-tertiary">{t('map:markers.designatorComputed')}</div>}
      <Segmented
        label={t('map:markers.stripWidth')}
        options={RUNWAY_WIDTH_OPTIONS.map((w) => ({ value: w as number, label: `${w} m` }))}
        value={guide.runwayWidthM ?? RUNWAY_WIDTH_M}
        onPick={(v) => patch(guide.id, { runwayWidthM: v === RUNWAY_WIDTH_M ? undefined : v })}
      />
      <Segmented
        label={t('map:markers.approachProfile')}
        options={[
          { value: 'auto', label: t('map:markers.profileAuto', { p: profileName(auto) }) },
          { value: 'glide', label: profileName('glide') },
          { value: 'vtol', label: profileName('vtol') },
          { value: 'vertical', label: profileName('vertical') },
        ]}
        value={profile}
        onPick={(v) => patch(guide.id, { approachProfile: v === 'auto' ? undefined : (v as 'glide' | 'vtol' | 'vertical') })}
      />
      {(guide.approachProfile ?? auto) !== 'vertical' && <Segmented
        label={t('map:markers.glidePath')}
        options={GLIDE_PATH_OPTIONS.map((d) => ({ value: d as number, label: `${d}°` }))}
        value={guide.glidePathDeg ?? DEFAULT_GLIDE_PATH_DEG}
        onPick={(v) => patch(guide.id, { glidePathDeg: v === DEFAULT_GLIDE_PATH_DEG ? undefined : v })}
      />}
      <ActiveGuideSwitch guide={guide} />
      <div className="text-[10px] leading-tight text-content-tertiary">{t('map:markers.approachHint')}</div>
    </div>
  );
}
