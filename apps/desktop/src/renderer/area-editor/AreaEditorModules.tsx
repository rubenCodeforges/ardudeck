import { useEffect } from 'react';
import type maplibregl from 'maplibre-gl';
import { installReactGlobal } from '../modules/module-react-global';
import { createRendererHostApi, unregisterModuleExtensionsForSlug } from '../modules/module-host-renderer';
import { useAreaEditorOverlayStore } from '../modules/module-area-editor';

interface AreaEditorExports {
  activateAreaEditor?: (host: ReturnType<typeof createRendererHostApi>) => unknown | Promise<unknown>;
  deactivateAreaEditor?: () => void | Promise<void>;
}

interface LoadedModuleInfo {
  slug: string;
  manifest: { entry?: { renderer?: string }; permissions?: string[] } | null;
}

/** Runs only a cargo's `activateAreaEditor` here; its `activate` starts main-window work this window must not repeat. */
export function useAreaEditorModules(): void {
  useEffect(() => {
    installReactGlobal();
    const deactivators = new Map<string, () => void | Promise<void>>();
    let loaded: LoadedModuleInfo[] = [];
    let disposed = false;

    const unload = async (slug: string): Promise<void> => {
      try {
        await deactivators.get(slug)?.();
      } catch (err) {
        console.warn(`[AreaEditorModules] ${slug} deactivateAreaEditor threw`, err);
      }
      deactivators.delete(slug);
      unregisterModuleExtensionsForSlug(slug);
    };

    const loadOne = async (rec: LoadedModuleInfo, bust?: number): Promise<void> => {
      const entry = rec.manifest?.entry?.renderer;
      if (!entry) return;
      try {
        const mod = (await import(/* @vite-ignore */ `ardudeck-module://${rec.slug}/${entry}${bust ? `?v=${bust}` : ''}`)) as AreaEditorExports;
        if (disposed || typeof mod.activateAreaEditor !== 'function') return;
        await mod.activateAreaEditor(createRendererHostApi(rec.slug, () => {}, rec.manifest?.permissions ?? []));
        if (typeof mod.deactivateAreaEditor === 'function') deactivators.set(rec.slug, mod.deactivateAreaEditor);
      } catch (err) {
        console.error(`[AreaEditorModules] failed to load ${rec.slug}:`, err);
      }
    };

    void (async () => {
      loaded = (await window.electronAPI.moduleHostListLoaded()) as LoadedModuleInfo[];
      for (const rec of loaded) await loadOne(rec);
    })();

    const offDev = window.electronAPI.onModuleDevChanged?.((slug: string) => {
      const rec = loaded.find((r) => r.slug === slug);
      if (rec) void unload(slug).then(() => loadOne(rec, Date.now()));
    });

    return () => {
      disposed = true;
      offDev?.();
      for (const slug of [...deactivators.keys()]) void unload(slug);
    };
  }, []);
}

const SOURCE = 'module-overlay';
const LAYER_SOLID = 'module-overlay-solid';
const LAYER_DASHED = 'module-overlay-dashed';

/** Draws the guide lines cargo panels asked for (a planned path, a route) on the editor map. */
export function AreaEditorModuleOverlay({ map }: { map: maplibregl.Map | null }): null {
  const bySlug = useAreaEditorOverlayStore((s) => s.bySlug);
  useEffect(() => {
    if (!map) return;
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: Object.values(bySlug).flat()
        .filter((l) => Array.isArray(l.path) && l.path.length >= 2)
        .map((l) => ({
          type: 'Feature',
          properties: { color: l.color, width: l.widthPx ?? 2, dashed: l.dashed === true },
          geometry: { type: 'LineString', coordinates: l.path.map((p) => [p.lng, p.lat]) },
        })),
    };
    const apply = () => {
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(data);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data });
      const paint = { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': 0.95 } as maplibregl.LineLayerSpecification['paint'];
      map.addLayer({ id: LAYER_SOLID, type: 'line', source: SOURCE, filter: ['!', ['get', 'dashed']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint });
      map.addLayer({ id: LAYER_DASHED, type: 'line', source: SOURCE, filter: ['get', 'dashed'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { ...paint, 'line-dasharray': [1, 2.5] } });
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
    // A base-layer switch replaces the style and drops custom layers: put them back.
    map.on('styledata', apply);
    return () => {
      map.off('styledata', apply);
    };
  }, [map, bySlug]);

  const picking = useAreaEditorOverlayStore((s) => s.pick !== null);
  useEffect(() => {
    if (!map || !picking) return;
    const finish = useAreaEditorOverlayStore.getState().finishPick;
    const canvas = map.getCanvas();
    const prevCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';
    // Capture phase, so the click picks the point instead of drawing or selecting.
    const onClick = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
      finish({ lat: ll.lat, lng: ll.lng });
    };
    const swallow = (e: MouseEvent) => e.stopPropagation();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(null); };
    const container = map.getContainer();
    container.addEventListener('click', onClick, true);
    container.addEventListener('mousedown', swallow, true);
    container.addEventListener('dblclick', swallow, true);
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.style.cursor = prevCursor;
      container.removeEventListener('click', onClick, true);
      container.removeEventListener('mousedown', swallow, true);
      container.removeEventListener('dblclick', swallow, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [map, picking]);
  return null;
}
