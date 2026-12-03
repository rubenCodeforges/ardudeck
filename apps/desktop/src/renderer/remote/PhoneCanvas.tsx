import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { RemoteDeckBackground, RemoteDeckLayout } from '../../shared/ipc-channels';
import { InstrumentsLayer } from '../components/map/instruments/InstrumentsLayer';
import { MAP_INSTRUMENTS } from '../components/map/instruments/registry';
import { runAutoArrange } from '../components/map/instruments/arrange-controller';
import { sanitizeLayout, useMapInstrumentsStore } from '../stores/map-instruments-store';
import { useCameraStore } from '../stores/camera-store';
import {
  CANVAS_LAYOUT_MESSAGE,
  CANVAS_COMMAND_MESSAGE,
  CANVAS_READY_MESSAGE,
  DEFAULT_PHONE_INSTRUMENTS,
  PHONE_HIDDEN_INSTRUMENTS,
  type CanvasCommand,
} from './phone-canvas-protocol';

type Orientation = 'portrait' | 'landscape';

function currentOrientation(): Orientation {
  return window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
}

function useOrientation(): Orientation {
  const [o, setO] = useState<Orientation>(currentOrientation);
  useEffect(() => {
    const update = () => setO(currentOrientation());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return o;
}

function phoneVisible(ids: Iterable<string>): Record<string, boolean> {
  const on = new Set(ids);
  return Object.fromEntries(MAP_INSTRUMENTS.map((i) => [i.id, on.has(i.id) && !PHONE_HIDDEN_INSTRUMENTS.has(i.id)]));
}

/** Applies one orientation's snapshot, or a fresh default set laid out by the map's own auto-arrange. */
function applySnapshot(raw: unknown): void {
  const store = useMapInstrumentsStore.getState();
  const snap = sanitizeLayout(raw);
  if (snap) {
    store.applyLayout({ ...snap, visible: { ...snap.visible, ...phoneVisible(Object.keys(snap.visible).filter((id) => snap.visible[id])) } }, null);
    return;
  }
  store.applyLayout({ ...store.captureLayoutSnapshot(), visible: phoneVisible(DEFAULT_PHONE_INSTRUMENTS), groups: {}, positions: {} }, null);
  requestAnimationFrame(() => requestAnimationFrame(() => runAutoArrange()));
}

// Background view plus the map's own instrument layer; read-only on phones, the editor inside the desktop preview.
export function PhoneCanvas({ edit, renderBackground }: { edit: boolean; renderBackground: (bg: RemoteDeckBackground) => ReactNode }): JSX.Element {
  const orientation = useOrientation();
  const [layout, setLayout] = useState<RemoteDeckLayout | null>(null);
  const [ready, setReady] = useState(false);
  const layoutRef = useRef<RemoteDeckLayout | null>(null);
  layoutRef.current = layout;
  const lastPosted = useRef('');

  const adopt = useCallback((next: RemoteDeckLayout | null, o: Orientation) => {
    setLayout(next);
    applySnapshot(next ? (next[o] ?? next[o === 'portrait' ? 'landscape' : 'portrait']) : null);
    setReady(true);
  }, []);

  // Initial load from the desktop, then live updates on phones (the editor is the source, it never re-applies its own echo).
  useEffect(() => {
    let alive = true;
    void window.electronAPI?.requestRemoteDeckLayout?.().then((l) => {
      if (alive) adopt(l ?? null, currentOrientation());
    }).catch(() => { if (alive) adopt(null, currentOrientation()); });
    if (edit) return () => { alive = false; };
    const off = window.electronAPI?.onRemoteDeckLayout?.((l) => adopt(l, currentOrientation()));
    return () => {
      alive = false;
      off?.();
    };
  }, [edit, adopt]);

  // Turning the phone (or the preview) loads that orientation's own arrangement.
  const firstOrientation = useRef(true);
  useEffect(() => {
    if (firstOrientation.current) {
      firstOrientation.current = false;
      return;
    }
    if (ready) adopt(layoutRef.current, orientation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orientation]);

  // Editor: tell the desktop once the arranged instruments are on screen, so its spinner covers the slow first 3D frame.
  useEffect(() => {
    if (!edit || !ready) return;
    const id = window.setTimeout(() => window.parent.postMessage({ type: CANVAS_READY_MESSAGE }, '*'), 1500);
    return () => window.clearTimeout(id);
  }, [edit, ready]);

  // Editor: a second 3D view next to the laptop's own costs CPU; the layout editor only needs the low-detail scene.
  useEffect(() => {
    if (!edit) return;
    const keepLow = () => {
      if (useCameraStore.getState().svtQuality !== 'low') useCameraStore.setState({ svtQuality: 'low' });
    };
    keepLow();
    return useCameraStore.subscribe(keepLow);
  }, [edit]);

  // Editor: report every change to the desktop, which stores it and pushes it to phones.
  useEffect(() => {
    if (!edit || !ready) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const post = () => {
      timer = null;
      const o = currentOrientation();
      const base: RemoteDeckLayout = layoutRef.current ?? { v: 1, bg: 'svt', portrait: null, landscape: null };
      const next: RemoteDeckLayout = { ...base, [o]: useMapInstrumentsStore.getState().captureLayoutSnapshot() };
      const json = JSON.stringify(next);
      if (json === lastPosted.current) return;
      lastPosted.current = json;
      layoutRef.current = next;
      window.parent.postMessage({ type: CANVAS_LAYOUT_MESSAGE, layout: next }, '*');
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(post, 350);
    };
    const unsub = useMapInstrumentsStore.subscribe(schedule);
    window.addEventListener('pointerup', schedule);
    schedule();
    return () => {
      unsub();
      window.removeEventListener('pointerup', schedule);
      if (timer) clearTimeout(timer);
    };
  }, [edit, ready]);

  // Editor: commands from the desktop's side panel (instrument list, background, arrange).
  useEffect(() => {
    if (!edit || window.parent === window) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent) return;
      const msg = e.data as CanvasCommand | undefined;
      if (!msg || msg.type !== CANVAS_COMMAND_MESSAGE) return;
      const store = useMapInstrumentsStore.getState();
      if (msg.action === 'toggle' && typeof msg.id === 'string' && !PHONE_HIDDEN_INSTRUMENTS.has(msg.id)) {
        store.toggle(msg.id);
      } else if (msg.action === 'bg' && (msg.bg === 'svt' || msg.bg === 'map' || msg.bg === 'none')) {
        const base: RemoteDeckLayout = layoutRef.current ?? { v: 1, bg: 'svt', portrait: null, landscape: null };
        setLayout({ ...base, bg: msg.bg });
        layoutRef.current = { ...base, bg: msg.bg };
        window.dispatchEvent(new Event('pointerup'));
      } else if (msg.action === 'arrange') {
        runAutoArrange();
        window.setTimeout(() => window.dispatchEvent(new Event('pointerup')), 500);
      } else if (msg.action === 'reset') {
        applySnapshot(null);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [edit]);

  const bg = layout?.bg ?? 'svt';
  return (
    <div className="flex-1 min-h-0 relative overflow-hidden bg-surface-base">
      <div className="absolute inset-0">{renderBackground(bg)}</div>
      {/* On phones the arrangement is the desktop's: instruments show, gestures don't move them. */}
      <div className={`absolute inset-0 ${edit ? '' : 'pointer-events-none [&_*]:!pointer-events-none'}`}>
        {ready && <InstrumentsLayer />}
      </div>
    </div>
  );
}
