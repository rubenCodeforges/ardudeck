/** Marker-card actions contributed by cargo modules. The card remains host-owned. */
import type { MapMarkerActionRegistration, MapMarkerActionTarget } from '@ardudeck/module-sdk';

interface Entry {
  slug: string;
  reg: MapMarkerActionRegistration;
}

const registry = new Map<string, Entry>();
const bySlug = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let revision = 0;

function emit(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

function keyFor(slug: string, id: string): string {
  return `${slug}::${id}`;
}

export function subscribeModuleMarkerActions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function moduleMarkerActionRevision(): number {
  return revision;
}

export function registerModuleMarkerAction(slug: string, reg: MapMarkerActionRegistration): void {
  if (!reg?.id || !reg.label || typeof reg.onClick !== 'function') {
    throw new Error(`[module:${slug}] marker action needs an id, label and onClick()`);
  }
  const key = keyFor(slug, reg.id);
  registry.set(key, { slug, reg });
  let ids = bySlug.get(slug);
  if (!ids) {
    ids = new Set();
    bySlug.set(slug, ids);
  }
  ids.add(reg.id);
  emit();
}

export function unregisterModuleMarkerAction(slug: string, id: string): void {
  if (!bySlug.get(slug)?.delete(id)) return;
  registry.delete(keyFor(slug, id));
  emit();
}

export function unregisterModuleMarkerActionsForSlug(slug: string): void {
  const ids = bySlug.get(slug);
  if (!ids) return;
  for (const id of ids) registry.delete(keyFor(slug, id));
  bySlug.delete(slug);
  emit();
}

// Markers no longer carry a user-chosen role (only a colour), so a role filter
// would hide an action on every new marker; `roles` is accepted and ignored.
export function listModuleMarkerActions(_target: MapMarkerActionTarget): MapMarkerActionRegistration[] {
  return Array.from(registry.values()).map((entry) => entry.reg);
}
