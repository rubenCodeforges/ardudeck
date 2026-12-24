import { useEffect, useState } from 'react';
import { useCockpitStore } from '../../stores/cockpit-store';

/** A bank card, ISO/IEC 7810 ID-1. */
export const CARD = { w: 85.6, h: 53.98, r: 3.18 };
/** A guess until the user matches the monitor. */
const USUAL_PX_PER_MM = 5;
const MM_PER_INCH = 25.4;
const USUAL_RATIOS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4];

/** What the browser says about the monitor the window is on. */
export interface MonitorView { width: number; height: number; ratio: number; /** Width of the window in the monitor's points, and of the page in its own. */ outer: number; inner: number }
export const monitorNow = (): MonitorView => ({ width: window.screen.width, height: window.screen.height, ratio: window.devicePixelRatio || 1, outer: window.outerWidth, inner: window.innerWidth });
/** How much the app itself is zoomed. The usual pixel ratios belong to monitors. */
const appZoom = (m: MonitorView): number => (USUAL_RATIOS.some((r) => Math.abs(r - m.ratio) < 0.01) || !m.inner ? 1 : m.outer / m.inner);
const keyOf = (m: MonitorView): string => `${m.width}x${m.height}`;
const diagonal = (m: MonitorView): number => Math.hypot(m.width, m.height) / appZoom(m);
export const scaleFromInches = (inches: number, m: MonitorView): number => diagonal(m) / (inches * MM_PER_INCH);
export const inchesFromScale = (scale: number, m: MonitorView): number => diagonal(m) / scale / MM_PER_INCH;

const CHECK_MS = 1000;
/** Page pixels per millimetre on the monitor the window is on, at any zoom of the app. */
export function useMonitorScale(): { scale: number; matched: boolean; view: MonitorView; save: (scale: number) => void } {
  const [view, setView] = useState(monitorNow); const monitors = useCockpitStore((s) => s.monitors); const setMonitor = useCockpitStore((s) => s.setMonitor);
  // Moving the window to another monitor says nothing by itself.
  useEffect(() => { const id = setInterval(() => setView((was) => { const now = monitorNow(); return JSON.stringify(now) === JSON.stringify(was) ? was : now; }), CHECK_MS); return () => clearInterval(id); }, []);
  const own = monitors[keyOf(view)];
  return { scale: own ? own / view.ratio : USUAL_PX_PER_MM, matched: !!own, view, save: (scale) => setMonitor(keyOf(view), scale * view.ratio) };
}
