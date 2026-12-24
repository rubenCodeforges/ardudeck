import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { Crosshair, Mountain, Pin, PinOff, Sparkles, Video } from 'lucide-react';
import { useFleetVehicles } from '../../../hooks/useFleet';
import { useCameraStore } from '../../../stores/camera-store';
import { useVehicleColor } from '../../../stores/vehicle-appearance-store';
import { SyntheticVisionView } from '../../camera/SyntheticVisionView';
import { CameraView } from '../../camera/CameraView';
import type { OsdLayers } from '../../../../shared/camera-types';
import { GAUGE_COLORS } from './RoundGauge';
import { useInDock, useInPreview } from './dock-context';
import { InstrumentSizeContext, VISION_SIZES } from './instrument-size-context';

type VisionSource = 'auto' | 'camera' | 'synthetic';

interface VisionWindowConfig {
  source: VisionSource;
  /** Vehicle keys rotate on reconnect, so a pin holds the system id. */
  pinnedSysid: number | null;
  /** Unset follows the Camera panel's Flight HUD setting at the large size, off otherwise. */
  hud?: boolean;
  /** The feed this window shows; unset (or a feed of another vehicle) follows the vehicle's selected one. */
  cameraId?: string;
}

const DEFAULT_CONFIG: VisionWindowConfig = { source: 'auto', pinnedSysid: null };

interface VisionInstrumentState {
  windows: Record<string, VisionWindowConfig>;
  patch: (id: string, patch: Partial<VisionWindowConfig>) => void;
}

const useVisionInstrumentStore = create<VisionInstrumentState>()(
  persist(
    (set) => ({
      windows: {},
      patch: (id, patch) => set((s) => ({ windows: { ...s.windows, [id]: { ...(s.windows[id] ?? DEFAULT_CONFIG), ...patch } } })),
    }),
    { name: 'ardudeck-vision-instrument', storage: createJSONStorage(() => localStorage) },
  ),
);

/** A removed window's settings go with it, so a new window in its place starts fresh. */
export function forgetVisionWindow(id: string): void {
  useVisionInstrumentStore.setState((s) => {
    const windows = { ...s.windows };
    delete windows[id];
    return { windows };
  });
}

/** What a window shows when the pilot chose it: SVT or the picked feed's name. Null on Auto. */
export function useVisionChipTag(id: string): string | null {
  const { t } = useTranslation();
  const cfg = useVisionInstrumentStore((s) => s.windows[id]);
  const feed = useCameraStore((s) => (cfg?.cameraId ? s.sources[cfg.cameraId] : undefined));
  if (cfg?.source === 'synthetic') return t('map:visionInstrument.synthetic');
  if (cfg?.source === 'camera') return feed?.label ?? t('map:visionInstrument.camera');
  return null;
}

const SMALL_OSD: OsdLayers = {
  cornerTelemetry: false,
  crosshair: true,
  northIndicator: false,
  frameCenterCoords: false,
  artificialHorizon: true,
  hud: false,
  waypoints: false,
};

const SIZES = VISION_SIZES;
type VisionSize = keyof typeof SIZES;

/** The window's pixel size: the one the pilot dragged, else its small/medium/large preset. */
function visionDims(custom: { w: number; h: number } | null, size: VisionSize): readonly [number, number] {
  return custom ? [custom.w, custom.h] : SIZES[size];
}

function SourceButton({ on, onClick, tip, children }: { on: boolean; onClick: () => void; tip: string; children: React.ReactNode }): JSX.Element {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onPointerDown={(e) => e.stopPropagation()}
      className="h-5 w-5 grid place-items-center rounded transition-colors"
      style={on ? { background: 'rgba(255,255,255,0.9)', color: '#111' } : { color: 'rgba(255,255,255,0.85)' }}
      aria-pressed={on}
      data-tip={tip}
    >
      {children}
    </button>
  );
}

interface VisionMount { size: VisionSize; dims: readonly [number, number]; inDock: boolean; placeholder: HTMLElement | null }

/** Live windows: the body renders once in VisionHosts and its DOM moves between slots, so docking never rebuilds the 3D view. */
const useVisionMounts = create<{
  mounts: Record<string, VisionMount>;
  set: (id: string, m: VisionMount) => void;
  drop: (id: string, placeholder: HTMLElement) => void;
}>()((set) => ({
  mounts: {},
  set: (id, m) => set((s) => ({ mounts: { ...s.mounts, [id]: m } })),
  drop: (id, placeholder) => set((s) => {
    if (s.mounts[id]?.placeholder !== placeholder) return s;
    const { [id]: _gone, ...rest } = s.mounts;
    return { mounts: rest };
  }),
}));

const hostEls = new Map<string, HTMLDivElement>();
const dropTimers = new Map<string, number>();
const DROP_GRACE_MS = 1500;

function hostEl(id: string): HTMLDivElement {
  let el = hostEls.get(id);
  if (!el) {
    el = document.createElement('div');
    el.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    hostEls.set(id, el);
  }
  return el;
}

function VisionWindow({ id, size }: { id: string; size: VisionSize }): JSX.Element {
  const inDock = useInDock();
  const inPreview = useInPreview();
  const ref = useRef<HTMLDivElement | null>(null);
  const custom = useContext(InstrumentSizeContext);
  const dims = visionDims(custom, size);
  const [w, h] = dims;

  useLayoutEffect(() => {
    if (inPreview) return;
    const placeholder = ref.current;
    if (!placeholder) return;
    const pending = dropTimers.get(id);
    if (pending !== undefined) { window.clearTimeout(pending); dropTimers.delete(id); }
    placeholder.appendChild(hostEl(id));
    useVisionMounts.getState().set(id, { size, dims: [w, h], inDock, placeholder });
    return () => {
      const el = hostEls.get(id);
      if (el?.parentElement === placeholder) placeholder.removeChild(el);
      dropTimers.set(id, window.setTimeout(() => {
        dropTimers.delete(id);
        useVisionMounts.getState().drop(id, placeholder);
      }, DROP_GRACE_MS));
    };
  }, [id, size, w, h, inDock, inPreview]);

  if (inPreview) return <VisionBody id={id} size={size} dims={dims} inDock={inDock} inPreview />;
  return (
    <div
      ref={ref}
      className={`relative overflow-hidden select-none bg-black ${inDock ? '' : 'rounded-lg shadow-xl'}`}
      style={{ width: w, height: h, ...(inDock ? {} : { border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` }) }}
      data-testid="vision-instrument"
    />
  );
}

/** Always mounted beside the instruments: renders each live Vision body into its movable host element. */
export function VisionHosts(): JSX.Element {
  const mounts = useVisionMounts((s) => s.mounts);
  return (
    <>
      {Object.entries(mounts).map(([id, m]) => createPortal(<VisionBody id={id} size={m.size} dims={m.dims} inDock={m.inDock} inPreview={false} />, hostEl(id), id))}
    </>
  );
}

function VisionBody({ id, size, dims, inDock, inPreview }: { id: string; size: VisionSize; dims: readonly [number, number]; inDock: boolean; inPreview: boolean }): JSX.Element {
  const { t } = useTranslation();
  const vehicles = useFleetVehicles();
  const source = useVisionInstrumentStore((s) => s.windows[id]?.source ?? DEFAULT_CONFIG.source);
  const pinnedSysid = useVisionInstrumentStore((s) => s.windows[id]?.pinnedSysid ?? null);
  const setSource = (next: VisionSource) => useVisionInstrumentStore.getState().patch(id, { source: next });
  const setPinned = (sysid: number | null) => useVisionInstrumentStore.getState().patch(id, { pinnedSysid: sysid });
  const hudPref = useVisionInstrumentStore((s) => s.windows[id]?.hud);
  const globalOsd = useCameraStore((s) => s.osd);
  const pinned = pinnedSysid !== null ? vehicles.find((v) => v.sysid === pinnedSysid) ?? null : null;
  const vehicle = pinnedSysid !== null ? pinned : vehicles.find((v) => v.isActive) ?? (vehicles.length === 1 ? vehicles[0]! : null);
  const pickedCam = useVisionInstrumentStore((s) => s.windows[id]?.cameraId);
  const allSources = useCameraStore((s) => s.sources);
  const selectedCam = useCameraStore((s) => (vehicle ? s.selectedByVehicle[vehicle.key] : undefined));
  const feeds = useMemo(() => (vehicle ? Object.values(allSources).filter((f) => f.vehicleKey === vehicle.key) : []), [allSources, vehicle]);
  const camId = pickedCam && feeds.some((f) => f.id === pickedCam) ? pickedCam : selectedCam;
  const camera = camId ? allSources[camId] : undefined;
  // The camera button picks camera mode; pressed again it steps through the vehicle's feeds.
  const pickCamera = () => {
    if (source !== 'camera' || feeds.length < 2) { setSource('camera'); return; }
    const at = feeds.findIndex((f) => f.id === camera?.id);
    useVisionInstrumentStore.getState().patch(id, { cameraId: feeds[(at + 1) % feeds.length]!.id });
  };
  const color = useVehicleColor(vehicle?.key ?? '', vehicle?.sysid ?? 0);
  const [failedId, setFailedId] = useState<string | null>(null);
  useEffect(() => setFailedId(null), [camera?.id, source]);

  const [w, h] = dims;
  // A dragged size follows the same rule as the presets: the full HUD and OSD layers from 200 px of height up.
  const large = size === 'large' || Math.min(w, h) >= 200;
  const hud = hudPref ?? (large && globalOsd.hud);
  const osd = useMemo(() => ({ ...(large ? globalOsd : SMALL_OSD), hud }), [large, globalOsd, hud]);
  const showCamera = !!camera && source !== 'synthetic' && !(source === 'auto' && failedId === camera.id);

  const primary = (large || hud) && !!vehicle?.isActive;
  let body: JSX.Element;
  if (inPreview) {
    body = (
      <div className="absolute inset-0 grid place-items-center bg-gradient-to-b from-sky-700 via-sky-500 to-emerald-800">
        <Mountain className="h-10 w-10 text-white/70" />
      </div>
    );
  } else if (!vehicle) {
    body = <Notice text={pinnedSysid !== null ? t('map:visionInstrument.pinnedGone', { sysid: pinnedSysid }) : t('map:visionInstrument.noVehicle')} />;
  } else if (source === 'camera' && !camera) {
    body = <Notice text={t('map:visionInstrument.noCamera', { label: vehicle.label })} />;
  } else if (showCamera && camera) {
    body = (
      <CameraView
        source={camera}
        vehicle={vehicle}
        isPrimary={false}
        osd={osd}
        onError={() => setFailedId(camera.id)}
        onLive={() => setFailedId(null)}
      />
    );
  } else {
    body = <SyntheticVisionView vehicle={vehicle} isPrimary={primary} osd={osd} moduleOverlays={false} />;
  }

  const frame = inPreview
    ? { className: `relative overflow-hidden select-none bg-black ${inDock ? '' : 'rounded-lg shadow-xl'}`, style: { width: w, height: h, ...(inDock ? {} : { border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` }) } }
    : { className: 'absolute inset-0 overflow-hidden select-none', style: undefined };
  return (
    <div className={frame.className} style={frame.style}>
      {body}
      <div className="absolute inset-x-0 top-0 pointer-events-auto flex items-center gap-1 px-1.5 py-1 bg-gradient-to-b from-black/70 to-transparent">
        {vehicle && <span className="h-2 w-2 rounded-full shrink-0" style={{ background: color }} />}
        <span className="font-mono text-[10px] font-semibold text-white/90 truncate">
          {vehicle ? vehicle.label : t('map:visionInstrument.title')}
        </span>
        <span className="font-mono text-[9px] text-white/60 truncate">
          {showCamera ? (feeds.length > 1 ? camera!.label : t('map:visionInstrument.camera')) : vehicle ? t('map:visionInstrument.synthetic') : ''}
        </span>
        <span className="ml-auto flex items-center gap-0.5">
          <SourceButton on={source === 'auto'} onClick={() => setSource('auto')} tip={t('map:visionInstrument.autoTip')}>
            <Sparkles className="h-3 w-3" />
          </SourceButton>
          <SourceButton on={source === 'camera'} onClick={pickCamera} tip={source === 'camera' && feeds.length > 1 ? t('map:visionInstrument.nextFeedTip', { label: camera?.label ?? '' }) : t('map:visionInstrument.cameraTip')}>
            <Video className="h-3 w-3" />
          </SourceButton>
          <SourceButton on={source === 'synthetic'} onClick={() => setSource('synthetic')} tip={t('map:visionInstrument.syntheticTip')}>
            <Mountain className="h-3 w-3" />
          </SourceButton>
          <span className="mx-0.5 h-3 w-px bg-white/25" />
          <SourceButton
            on={hud}
            onClick={() => useVisionInstrumentStore.getState().patch(id, { hud: !hud })}
            tip={t('map:visionInstrument.hudTip')}
          >
            <Crosshair className="h-3 w-3" />
          </SourceButton>
          <SourceButton
            on={pinnedSysid !== null}
            onClick={() => setPinned(pinnedSysid !== null ? null : vehicle?.sysid ?? null)}
            tip={pinnedSysid !== null ? t('map:visionInstrument.unpinTip') : t('map:visionInstrument.pinTip', { label: vehicle?.label ?? '' })}
          >
            {pinnedSysid !== null ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
          </SourceButton>
        </span>
      </div>
    </div>
  );
}

function Notice({ text }: { text: string }): JSX.Element {
  return <div className="absolute inset-0 grid place-items-center px-4 text-center text-[11px] leading-snug text-white/70">{text}</div>;
}

/** The three window sizes of one Vision instrument instance. */
export function makeVisionComponents(id: string): { Medium: () => JSX.Element; Small: () => JSX.Element; Large: () => JSX.Element } {
  return {
    Medium: () => <VisionWindow id={id} size="medium" />,
    Small: () => <VisionWindow id={id} size="small" />,
    Large: () => <VisionWindow id={id} size="large" />,
  };
}
