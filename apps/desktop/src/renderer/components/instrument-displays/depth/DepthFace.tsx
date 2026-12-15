import { useEffect, useMemo, useRef, useState } from 'react';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { NO_DATA_MS, useFaceData } from '../DisplayFaces';
import type { Binder, DepthData } from './bind';
import { COCKPIT_BINDERS } from './binders/cockpit';

const ART = import.meta.glob('./art/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const BINDERS = import.meta.glob('./binders/*.ts', { eager: true }) as Record<string, Record<string, Binder>>;

const artFor = (page: string) => ART[`./art/${page}.svg`];
const binderFor = (page: string): Binder | undefined => {
  if (COCKPIT_BINDERS[page]) return COCKPIT_BINDERS[page];
  const mod = BINDERS[`./binders/${page}.ts`];
  return mod ? Object.values(mod).find((v) => typeof v === 'function') : undefined;
};

/** Catalogue ids drawn by another page's art. */
const ALIAS: Record<string, string> = { battery: 'battery-pack' };
const pageArt = (page: string) => ALIAS[page] ?? (/^battery\d$/.test(page) ? 'battery-pack' : page);

export function hasDepthArt(page: string): boolean {
  return !!artFor(pageArt(page));
}

let lastDepth: DepthData | null = null;

function useDepthData(): DepthData {
  const face = useFaceData();
  const vfr = useTelemetryStore((s) => s.vfrHud);
  const [t, setT] = useState(0);
  useEffect(() => {
    if (face.live) return;
    const id = setInterval(() => setT((v) => v + 0.05), 50);
    return () => clearInterval(id);
  }, [face.live]);
  if (face.live) {
    if (lastDepth && (face.hbMs ?? 0) >= NO_DATA_MS) return { ...lastDepth, hbMs: face.hbMs };
    const now = { ...face, spd: vfr.airspeed || vfr.groundspeed || 0, gspd: vfr.groundspeed, climb: vfr.climb, thr: vfr.throttle };
    lastDepth = now;
    return now;
  }
  return {
    ...face,
    roll: 24 * Math.sin(t * 0.7), pitch: 8 * Math.sin(t * 0.45), hdg: ((t * 14) % 360 + 360) % 360,
    spd: 17 + 5 * Math.sin(t * 0.5), gspd: 16 + 5 * Math.sin(t * 0.5), climb: 3.2 * Math.cos(t * 0.3), rel: 120 + 30 * Math.sin(t * 0.3),
  };
}

const ANGLES = new Set(['hdg', 'homeBrg', 'windDir', 'wpBrg']);
/** Only continuous values glide; counts and states (fix, sats, mode) switch at once. */
const SMOOTH = new Set(['roll', 'pitch', 'hdg', 'spd', 'gspd', 'climb', 'rel', 'alt', 'homeBrg', 'windDir', 'windSpd', 'wpBrg', 'xtrack', 'steer', 'thr']);

/** Eases every number toward its latest value, so needles glide between telemetry updates. */
function ease(from: DepthData, to: DepthData, k: number): DepthData {
  const out = { ...to } as Record<string, unknown>;
  for (const key of SMOOTH as Set<keyof DepthData>) {
    const a = from[key];
    const b = to[key];
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a)) continue;
    const delta = ANGLES.has(key) ? ((((b - a) % 360) + 540) % 360) - 180 : b - a;
    const v = a + delta * k;
    out[key] = ANGLES.has(key) ? ((v % 360) + 360) % 360 : v;
  }
  return out as unknown as DepthData;
}

/** Values that put every needle somewhere readable on a still picture. */
const STILL = { roll: 12, pitch: 4, hdg: 42, spd: 17.4, climb: 1.4, rel: 120, thr: 40, batt: 64, volt: 23.8, wpBrg: 118, wpDist: 340 } as DepthData;

/** A still of one cockpit gauge, for lists where a live one per entry would cost too much. */
export function CockpitThumb({ page, size }: { page: string; size: number }): JSX.Element | null {
  const src = useMemo(() => {
    const art = artFor(page);
    if (!art) return null;
    const svg = new DOMParser().parseFromString(art, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
    COCKPIT_BINDERS[page]?.(svg, STILL);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  }, [page]);
  return src ? <img src={src} alt="" width={size} height={size} draggable={false} className="rounded-full" /> : null;
}

export function DepthFace({ page, size = 240 }: { page: string; size?: number }): JSX.Element | null {
  const d = useDepthData();
  const id = pageArt(page);
  const src = artFor(id);
  const template = useMemo(() => (src ? new DOMParser().parseFromString(src, 'image/svg+xml').documentElement as unknown as SVGSVGElement : null), [src]);
  const host = useRef<HTMLDivElement>(null);
  const target = useRef(d);
  target.current = d;

  useEffect(() => {
    const el = host.current;
    if (!template || !el) return;
    const bind = binderFor(id);
    let shown = target.current;
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      // The first frame's timestamp can lie before `last`; a negative step would throw the values far off.
      const k = 1 - Math.exp(-Math.max(0, now - last) / 120);
      last = now;
      shown = ease(shown, target.current, k);
      const svg = template.cloneNode(true) as SVGSVGElement;
      try {
        bind?.(svg, shown);
      } catch {
        // A binder bug must not take the wizard down: the art still shows, unmoved.
      }
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      el.replaceChildren(document.importNode(svg, true));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [template, id, size]);

  if (!template) return null;
  return <div ref={host} style={{ width: size, height: size }} />;
}
