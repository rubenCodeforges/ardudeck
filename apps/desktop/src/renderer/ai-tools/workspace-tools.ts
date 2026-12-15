import { t } from '../../shared/i18n/index.js';
import {
  INSTRUMENT_OPACITY_MIN,
  INSTRUMENT_SCALE_MAX,
  INSTRUMENT_SCALE_MIN,
  resolveInstrumentVisible,
  sanitizeLayout,
  useMapInstrumentsStore,
  type InstrumentLayoutSnapshot,
} from '../stores/map-instruments-store';
import { allMapInstruments, findMapInstrument, type MapInstrumentDef } from '../components/map/instruments/registry';
import { PRESET_INSTRUMENT_LAYOUTS, SWARM_PRESET_NAME } from '../components/map/instruments/preset-layouts';
import { readOverlayPosPayload, writeOverlayPosPayload, type OverlayAnchorX, type OverlayAnchorY } from '../components/map/useDraggableOverlay';
import { groupOf, groupOverlayKey } from '../components/map/instruments/dock-groups';
import {
  ACTION_ICONS,
  MAX_ACTION_BUTTONS,
  parseButton,
  useActionButtonsStore,
  type ActionButton,
  type ActionTarget,
} from '../components/map/instruments/ActionButtonsInstrument';
import { knownInstanceIds } from '../components/map/instruments/instrument-instances';
import { proposeWorkspace, type WorkspaceProposal } from '../modules/module-proposal-registry';

const AGENT_SLUG = 'mcp-agent';
const agentName = (): string => t('modules:moduleProposal.agentName');

type Anchor = { ax: OverlayAnchorX; ay: OverlayAnchorY; dx: number; dy: number };

function instrumentName(d: MapInstrumentDef): string {
  return t(d.labelKey, d.labelValues ?? {});
}

/** Every form an instrument can take: analog always, numeric when it has one, then its own variants. */
function variantsOf(d: MapInstrumentDef): string[] {
  return ['analog', ...(d.NumericComponent ? ['numeric'] : []), ...(d.variants ?? []).map((v) => v.id)];
}

function anchorOf(id: string): Anchor | null {
  const p = readOverlayPosPayload('instrument:' + id) as Record<string, unknown> | null;
  if (!p || typeof p.ax !== 'string' || typeof p.ay !== 'string') return null;
  return { ax: p.ax as Anchor['ax'], ay: p.ay as Anchor['ay'], dx: Number(p.dx) || 0, dy: Number(p.dy) || 0 };
}

export function listInstruments() {
  const s = useMapInstrumentsStore.getState();
  return {
    globalOpacity: s.opacity,
    activeLayout: s.activePreset,
    instruments: allMapInstruments().map((d) => {
      const gid = groupOf(s.groups, d.id);
      return {
        id: d.id,
        name: instrumentName(d),
        visible: resolveInstrumentVisible(s.visible, d.id),
        variant: s.displayMode[d.id] ?? 'analog',
        variants: variantsOf(d),
        placement: gid ? 'docked' : 'map',
        dockGroup: gid ? { id: gid, members: s.groups[gid]!.members } : null,
        size: s.scale[gid ? `group:${gid}` : d.id] ?? 1,
        opacity: s.instrumentOpacity[d.id] ?? null,
        position: anchorOf(gid ? groupOverlayKey(gid).slice('instrument:'.length) : d.id),
      };
    }),
  };
}

export interface InstrumentChange {
  id: string;
  visible?: boolean;
  variant?: string;
  size?: number;
  opacity?: number | null;
  position?: Anchor;
  /** 'map' undocks; dockWith joins that instrument (or its group), after it unless side is 'before'. */
  placement?: 'map' | { dockWith: string; side?: 'before' | 'after'; orientation?: 'row' | 'col' };
}

/** Docks `id` next to `other`, in `other`'s group if it has one; the new group sits where `other` was. */
function dockNext(id: string, other: string, side: 'before' | 'after', orientation: 'row' | 'col'): void {
  const st = useMapInstrumentsStore.getState();
  if (groupOf(st.groups, id)) st.dockRemove(id, null);
  const groups = useMapInstrumentsStore.getState().groups;
  const gid = groupOf(groups, other);
  if (gid) {
    const at = groups[gid]!.members.indexOf(other);
    st.dockAdd(gid, id, side === 'before' ? at : at + 1);
    return;
  }
  const anchor = readOverlayPosPayload('instrument:' + other);
  st.dockCreate(other, id, orientation, side === 'before', { x: 0, y: 0 });
  const made = groupOf(useMapInstrumentsStore.getState().groups, other);
  if (made && anchor) writeOverlayPosPayload(groupOverlayKey(made), anchor);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export async function setInstruments(input: { reason: string; changes: InstrumentChange[] }) {
  const s = useMapInstrumentsStore.getState();
  const lines: WorkspaceProposal['lines'] = [];
  const errors: string[] = [];
  const valid: InstrumentChange[] = [];
  for (const c of input.changes) {
    const d = findMapInstrument(c.id);
    if (!d) { errors.push(`${c.id}: unknown instrument (see list_instruments)`); continue; }
    if (c.variant !== undefined && !variantsOf(d).includes(c.variant)) { errors.push(`${c.id}: variant must be one of ${variantsOf(d).join(', ')}`); continue; }
    const pl = c.placement;
    if (pl && pl !== 'map') {
      const o = findMapInstrument(pl.dockWith);
      const og = groupOf(s.groups, pl.dockWith);
      if (!o || pl.dockWith === c.id) { errors.push(`${c.id}: dockWith must be another instrument id`); continue; }
      if (og && s.groups[og]!.kind === 'cluster') { errors.push(`${c.id}: ${pl.dockWith} is in the attitude-ball cluster, which docks by dragging only`); continue; }
    }
    const parts: string[] = [];
    if (c.visible !== undefined && c.visible !== resolveInstrumentVisible(s.visible, c.id)) parts.push(t(c.visible ? 'modules:workspaceProposal.show' : 'modules:workspaceProposal.hide'));
    if (c.variant !== undefined) parts.push(t('modules:workspaceProposal.variant', { v: c.variant }));
    if (c.size !== undefined) parts.push(t('modules:workspaceProposal.size', { v: pct(Math.max(INSTRUMENT_SCALE_MIN, Math.min(INSTRUMENT_SCALE_MAX, c.size))) }));
    if (c.opacity !== undefined) parts.push(c.opacity === null ? t('modules:workspaceProposal.opacityGlobal') : t('modules:workspaceProposal.opacity', { v: pct(Math.max(INSTRUMENT_OPACITY_MIN, Math.min(1, c.opacity))) }));
    if (pl === 'map' && groupOf(s.groups, c.id)) parts.push(t('modules:workspaceProposal.undock'));
    if (pl && pl !== 'map') parts.push(t('modules:workspaceProposal.dockWith', { name: instrumentName(findMapInstrument(pl.dockWith)!) }));
    if (c.position) parts.push(t('modules:workspaceProposal.position', { ay: c.position.ay, ax: c.position.ax }));
    if (parts.length === 0) continue;
    lines.push({ label: instrumentName(d), detail: parts.join(', ') });
    valid.push(c);
  }
  if (lines.length === 0) return { ok: false, reason: errors.length ? 'nothing valid to change' : 'nothing would change', errors };
  const answer = await proposeWorkspace(AGENT_SLUG, agentName(), { name: t('modules:workspaceProposal.instrumentsTitle'), reason: input.reason, lines, action: 'apply' });
  if (!answer.accepted) return { ok: false, reason: answer.error ?? 'user cancelled', errors };
  const st = useMapInstrumentsStore.getState();
  let moved = false;
  for (const c of valid) {
    if (c.placement === 'map' && groupOf(useMapInstrumentsStore.getState().groups, c.id)) st.dockRemove(c.id, null);
    else if (c.placement && c.placement !== 'map') {
      if (!resolveInstrumentVisible(useMapInstrumentsStore.getState().visible, c.id) && c.visible !== false) st.toggle(c.id);
      dockNext(c.id, c.placement.dockWith, c.placement.side ?? 'after', c.placement.orientation ?? 'row');
    }
    if (c.visible !== undefined && c.visible !== resolveInstrumentVisible(useMapInstrumentsStore.getState().visible, c.id)) st.toggle(c.id);
    if (c.variant !== undefined) st.setDisplayMode(c.id, c.variant);
    if (c.size !== undefined) {
      const gid = groupOf(useMapInstrumentsStore.getState().groups, c.id);
      st.setScale(gid ? `group:${gid}` : c.id, c.size);
    }
    if (c.opacity !== undefined) st.setInstrumentOpacity(c.id, c.opacity);
    if (c.position) {
      const gid = groupOf(useMapInstrumentsStore.getState().groups, c.id);
      writeOverlayPosPayload(gid ? groupOverlayKey(gid) : 'instrument:' + c.id, { ...c.position, v: 4 });
      moved = true;
    }
  }
  if (moved) st.bumpLayoutRev();
  return { ok: true, applied: valid.map((c) => c.id), errors, instruments: listInstruments().instruments.filter((i) => valid.some((c) => c.id === i.id)) };
}

export function listLayouts() {
  const s = useMapInstrumentsStore.getState();
  return {
    active: s.activePreset,
    presets: PRESET_INSTRUMENT_LAYOUTS.map((p) => ({ name: p.name, title: t(p.nameKey), description: t(p.descriptionKey), instruments: Object.keys(p.layout.visible).filter((k) => p.layout.visible[k]) })),
    saved: Object.entries(s.savedLayouts).map(([name, l]) => ({ name, instruments: Object.keys(l.visible).filter((k) => l.visible[k]) })),
  };
}

export interface LayoutInstrument {
  id: string;
  variant?: string;
  size?: number;
  position?: Anchor;
}

/** A snapshot from a list of instruments: listed ones shown, every other one hidden, nothing docked. */
export function snapshotFromInstruments(items: LayoutInstrument[], base: InstrumentLayoutSnapshot): InstrumentLayoutSnapshot {
  const visible: Record<string, boolean> = {};
  for (const d of allMapInstruments()) visible[d.id] = false;
  const scale: Record<string, number> = {};
  const displayMode: Record<string, string> = {};
  const positions: Record<string, unknown> = {};
  for (const i of items) {
    visible[i.id] = true;
    if (i.size !== undefined) scale[i.id] = i.size;
    if (i.variant !== undefined) displayMode[i.id] = i.variant;
    positions['instrument:' + i.id] = i.position ? { ...i.position, v: 4 } : base.positions['instrument:' + i.id];
    if (positions['instrument:' + i.id] === undefined) delete positions['instrument:' + i.id];
  }
  return { visible, scale, opacity: base.opacity, instrumentOpacity: {}, displayMode, groups: {}, positions };
}

const isPreset = (name: string) => PRESET_INSTRUMENT_LAYOUTS.some((p) => p.name === name);

export async function proposeLayout(input: { name: string; reason: string; fromCurrent?: boolean; instruments?: LayoutInstrument[]; apply?: boolean }) {
  const name = input.name.trim();
  if (!name) return { ok: false, reason: 'name is required' }; // i18n-exempt: reply to the AI assistant
  if (isPreset(name)) return { ok: false, reason: 'that name belongs to a built-in layout; pick another' }; // i18n-exempt: reply to the AI assistant
  const store = useMapInstrumentsStore.getState();
  let snap: InstrumentLayoutSnapshot;
  if (input.fromCurrent || !input.instruments?.length) {
    snap = store.captureLayoutSnapshot();
  } else {
    const bad = input.instruments.filter((i) => {
      const d = findMapInstrument(i.id);
      return !d || (i.variant !== undefined && !variantsOf(d).includes(i.variant));
    });
    if (bad.length) return { ok: false, reason: `unknown instrument or variant: ${bad.map((b) => b.id).join(', ')} (see list_instruments)` }; // i18n-exempt: reply to the AI assistant
    snap = snapshotFromInstruments(input.instruments, store.captureLayoutSnapshot());
  }
  const shown = Object.keys(snap.visible).filter((k) => snap.visible[k]);
  const lines: WorkspaceProposal['lines'] = shown.map((id) => {
    const d = findMapInstrument(id);
    return { label: d ? instrumentName(d) : id, detail: snap.displayMode?.[id] ?? 'analog' };
  });
  if (store.savedLayouts[name]) lines.unshift({ label: name, detail: t('modules:workspaceProposal.replacesSaved'), danger: true });
  const answer = await proposeWorkspace(AGENT_SLUG, agentName(), {
    name: t(input.apply ? 'modules:workspaceProposal.saveAndApplyTitle' : 'modules:workspaceProposal.saveTitle', { name }),
    reason: input.reason,
    lines,
    action: 'save',
  });
  if (!answer.accepted) return { ok: false, reason: answer.error ?? 'user cancelled' };
  if (!useMapInstrumentsStore.getState().importLayout(name, snap)) return { ok: false, reason: 'the layout did not pass validation' }; // i18n-exempt: reply to the AI assistant
  if (input.apply) {
    const saved = useMapInstrumentsStore.getState().savedLayouts[name];
    if (saved) useMapInstrumentsStore.getState().applyLayout(saved, name);
  }
  return { ok: true, saved: name, applied: !!input.apply, instruments: shown };
}

export async function applyLayout(input: { name: string; reason: string }) {
  const preset = PRESET_INSTRUMENT_LAYOUTS.find((p) => p.name === input.name);
  const saved = useMapInstrumentsStore.getState().savedLayouts[input.name];
  const layout = preset?.layout ?? (saved ? sanitizeLayout(saved) : null);
  if (!layout) return { ok: false, reason: 'no layout with that name (see list_layouts)' }; // i18n-exempt: reply to the AI assistant
  const shown = Object.keys(layout.visible).filter((k) => layout.visible[k]);
  const answer = await proposeWorkspace(AGENT_SLUG, agentName(), {
    name: t('modules:workspaceProposal.applyTitle', { name: preset ? t(preset.nameKey) : input.name }),
    reason: input.reason,
    lines: shown.map((id) => {
      const d = findMapInstrument(id);
      return { label: d ? instrumentName(d) : id, detail: layout.displayMode?.[id] ?? 'analog' };
    }),
    action: 'apply',
  });
  if (!answer.accepted) return { ok: false, reason: answer.error ?? 'user cancelled' };
  const st = useMapInstrumentsStore.getState();
  if (input.name === SWARM_PRESET_NAME) st.applyUnsplitLayout(layout, input.name);
  else st.applyLayout(layout, input.name);
  return { ok: true, active: useMapInstrumentsStore.getState().activePreset, instruments: shown };
}

export async function deleteLayout(input: { name: string; reason: string }) {
  if (isPreset(input.name)) return { ok: false, reason: 'built-in layouts cannot be deleted' }; // i18n-exempt: reply to the AI assistant
  if (!useMapInstrumentsStore.getState().savedLayouts[input.name]) return { ok: false, reason: 'no saved layout with that name (see list_layouts)' }; // i18n-exempt: reply to the AI assistant
  const answer = await proposeWorkspace(AGENT_SLUG, agentName(), {
    name: t('modules:workspaceProposal.deleteTitle', { name: input.name }),
    reason: input.reason,
    lines: [{ label: input.name, detail: t('modules:workspaceProposal.deleted'), danger: true }],
    action: 'delete',
  });
  if (!answer.accepted) return { ok: false, reason: answer.error ?? 'user cancelled' };
  useMapInstrumentsStore.getState().deleteLayout(input.name);
  return { ok: true, deleted: input.name };
}

export function listActionButtons() {
  const byId = useActionButtonsStore.getState().byId;
  return {
    icons: [...ACTION_ICONS],
    maxButtons: MAX_ACTION_BUTTONS,
    windows: knownInstanceIds('actions').map((id) => ({ window: id, buttons: byId[id] ?? [] })),
  };
}

export interface ActionButtonChange {
  op: 'create' | 'update' | 'delete';
  id?: string;
  label?: string;
  icon?: string;
  hold?: boolean;
  color?: string | null;
  momentary?: boolean;
  start?: number | null;
  target?: ActionTarget;
  positions?: { label: string; value?: number; params?: number[]; mode?: string }[];
}

/** Commands that arm, fly off or end the flight: shown in red in the review. */
const RISKY_COMMANDS = new Set([20, 21, 22, 84, 85, 176, 185, 300, 400, 2600]);

function describeButton(b: ActionButton): string {
  const tg = b.target;
  const where = tg.kind === 'servo' ? `SERVO${tg.channel}` : tg.kind === 'relay' ? `RELAY${tg.relay + 1}`
    : tg.kind === 'channel' ? `RC${tg.channel}` : tg.kind === 'command' ? `MAV_CMD ${tg.command}` : 'MODE';
  const what = (p: ActionButton['positions'][number]) => (tg.kind === 'mode' ? p.mode ?? '' : tg.kind === 'command' ? `(${(p.params ?? []).join(', ')})` : String(p.value));
  const pos = b.positions.map((p) => (p.label ? `${p.label} ${what(p)}` : what(p))).join(' / ');
  const flags = [
    b.momentary ? t('modules:workspaceProposal.momentary') : null,
    b.start !== undefined ? t('modules:workspaceProposal.startAt', { p: b.positions[b.start]?.label || String(b.positions[b.start]?.value ?? '') }) : null,
    b.hold ? t('modules:workspaceProposal.hold') : null].filter(Boolean);
  return `${where}: ${pos}${flags.length ? ` (${flags.join(', ')})` : ''}`;
}

/** The buttons a window would hold after these changes, or the reasons it cannot. */
export function planActionButtons(current: ActionButton[], changes: ActionButtonChange[], newId: () => string): { next: ActionButton[]; lines: WorkspaceProposal['lines']; errors: string[] } {
  let next = [...current];
  const lines: WorkspaceProposal['lines'] = [];
  const errors: string[] = [];
  for (const c of changes) {
    if (c.op === 'delete') {
      const b = next.find((x) => x.id === c.id);
      if (!b) { errors.push(`delete ${c.id}: no such button`); continue; }
      next = next.filter((x) => x.id !== c.id);
      lines.push({ label: b.label, detail: t('modules:workspaceProposal.deleted'), danger: true });
      continue;
    }
    const prev = c.op === 'update' ? next.find((x) => x.id === c.id) : undefined;
    if (c.op === 'update' && !prev) { errors.push(`update ${c.id}: no such button`); continue; }
    const b = parseButton({
      id: prev?.id ?? newId(),
      label: c.label ?? prev?.label,
      icon: c.icon ?? prev?.icon ?? (c.target?.kind === 'relay' ? 'power' : 'servo'),
      hold: c.hold ?? prev?.hold ?? false,
      target: c.target ?? prev?.target,
      positions: (c.positions ?? prev?.positions)?.map((p, i) => ({ ...p, value: p.value ?? i })),
      color: c.color === null ? undefined : c.color ?? prev?.color,
      momentary: c.momentary ?? prev?.momentary ?? false,
      start: c.start === null ? undefined : c.start ?? prev?.start,
    });
    if (!b) { errors.push(`${c.op} ${c.label ?? c.id ?? ''}: needs a label, a target and 1-4 positions: servo channel 1-32 with PWM 500-2500, relay 0-15 with 0/1, channel 1-18 with PWM 800-2200 or 0 to release, command 1-65535 with up to 7 params, mode with a mode name per position; color #rrggbb`); continue; }
    const risky = b.target.kind === 'command' && RISKY_COMMANDS.has(b.target.command);
    if (c.op === 'create') {
      if (next.length >= MAX_ACTION_BUTTONS) { errors.push(`create ${b.label}: the window already holds ${MAX_ACTION_BUTTONS} buttons`); continue; }
      next.push(b);
      lines.push({ label: b.label, detail: `${t('modules:workspaceProposal.created')} · ${describeButton(b)}`, danger: risky });
    } else {
      next = next.map((x) => (x.id === b.id ? b : x));
      lines.push({ label: b.label, detail: describeButton(b), danger: risky });
    }
  }
  return { next, lines, errors };
}

export async function proposeActionButtons(input: { reason: string; window?: string; changes: ActionButtonChange[] }) {
  const win = input.window ?? 'actions';
  if (!knownInstanceIds('actions').includes(win)) return { ok: false, reason: `no Actions window "${win}" (see list_action_buttons)` }; // i18n-exempt: reply to the AI assistant
  const current = useActionButtonsStore.getState().byId[win] ?? [];
  const plan = planActionButtons(current, input.changes, () => crypto.randomUUID());
  if (plan.lines.length === 0) return { ok: false, reason: 'nothing valid to change', errors: plan.errors }; // i18n-exempt: reply to the AI assistant
  const answer = await proposeWorkspace(AGENT_SLUG, agentName(), { name: t('modules:workspaceProposal.actionsTitle'), reason: input.reason, lines: plan.lines, action: 'apply' });
  if (!answer.accepted) return { ok: false, reason: answer.error ?? 'user cancelled', errors: plan.errors };
  const st = useActionButtonsStore.getState();
  const keep = new Set(plan.next.map((b) => b.id));
  for (const b of current) if (!keep.has(b.id)) st.remove(win, b.id);
  for (const b of plan.next) {
    if (current.some((x) => x.id === b.id)) st.update(win, b);
    else st.add(win, b);
  }
  return { ok: true, window: win, buttons: useActionButtonsStore.getState().byId[win] ?? [], errors: plan.errors };
}
