import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Ellipsis, FolderClosed, Globe, MapPin, Search, Trash2 } from 'lucide-react';
import { useGuideStore, GUIDE_ROLES, GUIDE_ROLE_COLORS, MARKER_ICONS, type GuideRole, type MapGuide, type MarkerIcon } from '../../stores/guide-store';
import { MARKER_ICON_GROUPS, type MarkerIconGroup } from '../../../shared/guide-types';
import { MARKER_ICON_GLYPHS } from './marker-icons';
import { isRemoteDeck } from './marker-actions';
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

  return (
    <div className="w-[260px] flex flex-col gap-2.5 text-xs" style={{ maxHeight: 'min(600px, calc(100vh - 300px))' }} onClick={(e) => e.stopPropagation()} data-testid="marker-card">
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
        <div className="flex flex-wrap gap-1">
          {GUIDE_ROLES.filter((r) => r !== 'area').map((r: GuideRole) => {
            const on = (guide.role ?? 'interest') === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => patchGuide(guide.id, { role: r, color: GUIDE_ROLE_COLORS[r] })}
                className={`inline-flex items-center gap-1 h-6 px-2 rounded-full border text-[11px] transition-colors ${on ? 'border-transparent text-content font-medium' : 'border-subtle text-content-secondary hover:text-content'}`}
                style={on ? { backgroundColor: `${GUIDE_ROLE_COLORS[r]}33` } : undefined}
                aria-pressed={on}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: GUIDE_ROLE_COLORS[r] }} />
                {t(`mission:guidesPanel.roles.${r}`)}
              </button>
            );
          })}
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

      </div>

      <div className="shrink-0 flex items-center gap-1.5 pt-0.5">
        {actions}
        {!readOnly && <button
          type="button"
          onClick={() => (confirmDelete ? removeGuide(guide.id) : setConfirmDelete(true))}
          onMouseLeave={() => setConfirmDelete(false)}
          className={`ml-auto h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${confirmDelete ? 'bg-red-600 text-white hover:bg-red-500' : 'text-content-secondary hover:text-red-500 hover:bg-red-500/10'}`}
        >
          <Trash2 className="w-3.5 h-3.5" />
          {confirmDelete ? t('map:markers.confirmDelete') : single ? t('map:markers.delete') : t('map:markers.deleteSet')}
        </button>}
      </div>
    </div>
  );
}

export function CardAction({ onClick, icon, children, primary }: { onClick: () => void; icon: ReactNode; children: ReactNode; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${primary ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-surface-raised text-content hover:brightness-110'}`}
    >
      {icon}
      {children}
    </button>
  );
}
