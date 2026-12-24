import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { FaceCanvas } from '../../camera/hud/FaceCanvas';
import type { FaceOptions } from '../../cockpit/faces';
import type { LiveFaceData } from '../../camera/hud/live-flight-source';
import { GAUGE_COLORS } from './RoundGauge';
import { useInDock } from './dock-context';

export const NAV_RANGES_M = [250, 500, 1000, 2000, 5000] as const;

export const NAV_MIN_M = 250;
export const NAV_MAX_M = 5000;
// Same feel as SmoothWheelZoom on the maps: px of scroll per doubling, eased toward a target.
const SCROLL_PX_PER_DOUBLING = 140;
const LINE_PX = 40;
const EASE = 0.3;
const EASE_FRAME_MS = 1000 / 60;
const SNAP_EPS = 0.002;

/** Scroll distance to a change in log2(range): scrolling down zooms out. */
export function wheelToLogDelta(deltaY: number, deltaMode: number): number {
  return ((deltaMode === 1 ? deltaY * LINE_PX : deltaY) / SCROLL_PX_PER_DOUBLING);
}

export function clampRange(m: number): number {
  return Math.max(NAV_MIN_M, Math.min(NAV_MAX_M, m));
}

interface NavDisplayState {
  /** Committed range; the drawn one eases toward it and may sit between steps. */
  rangeM: number;
  northUp: boolean;
  fence: boolean;
  traffic: boolean;
  set: (patch: Partial<Omit<NavDisplayState, 'set'>>) => void;
}

export const useNavDisplayStore = create<NavDisplayState>()(
  persist(
    (set) => ({
      rangeM: 250,
      northUp: false,
      fence: true,
      traffic: true,
      set: (patch) => set(patch),
    }),
    { name: 'ardudeck-nav-display', storage: createJSONStorage(() => localStorage) },
  ),
);

/** Next range in the list, wrapping; `dir` -1 steps in. */
export function stepRange(current: number, dir: 1 | -1, wrap = false): number {
  const at = NAV_RANGES_M.findIndex((r) => r >= current);
  const i = at < 0 ? NAV_RANGES_M.length - 1 : at;
  const next = i + dir;
  if (wrap) return NAV_RANGES_M[(next + NAV_RANGES_M.length) % NAV_RANGES_M.length]!;
  return NAV_RANGES_M[Math.max(0, Math.min(NAV_RANGES_M.length - 1, next))]!;
}

const live = { range: useNavDisplayStore.getState().rangeM };
let targetLog = Math.log2(live.range);
let raf = 0;
let lastAt = 0;

useNavDisplayStore.subscribe((st) => {
  if (!raf) live.range = st.rangeM;
});

function tick(now: number): void {
  const dt = lastAt > 0 ? Math.min(100, now - lastAt) : EASE_FRAME_MS;
  lastAt = now;
  const ease = 1 - Math.pow(1 - EASE, dt / EASE_FRAME_MS);
  const cur = Math.log2(live.range);
  const diff = targetLog - cur;
  if (Math.abs(diff) < SNAP_EPS) {
    live.range = 2 ** targetLog;
    raf = 0;
    lastAt = 0;
    useNavDisplayStore.getState().set({ rangeM: Math.round(live.range) });
    return;
  }
  live.range = 2 ** (cur + diff * ease);
  raf = requestAnimationFrame(tick);
}

function glideTo(logTarget: number): void {
  targetLog = Math.log2(clampRange(2 ** logTarget));
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Zoom by a fraction of a doubling, from wherever the view is now. */
export function nudgeRange(logDelta: number): void {
  glideTo((raf ? targetLog : Math.log2(live.range)) + logDelta);
}

export function glideToRange(m: number): void {
  glideTo(Math.log2(m));
}

const SIZES = { small: [240, 180], medium: [320, 240], large: [480, 360] } as const;
type NavSize = keyof typeof SIZES;

function mapOptions(data: LiveFaceData): FaceOptions {
  const s = useNavDisplayStore.getState();
  return {
    map: {
      rangeM: live.range,
      northUp: s.northUp,
      hideHome: !data.hasHome,
      fence: s.fence ? data.fence : [],
      hideTraffic: !s.traffic,
      hideRoute: !data.hasFix,
    },
  };
}

function NavDisplay({ size }: { size: NavSize }): JSX.Element {
  const { t } = useTranslation();
  const inDock = useInDock();
  const [w, h] = SIZES[size];
  const set = useNavDisplayStore((s) => s.set);

  // Range keys sit where the label is on a real display: bottom right. A wheel step anywhere zooms too.
  const cycle = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left > r.width * 0.7 && e.clientY - r.top > r.height * 0.9) {
      glideToRange(stepRange(live.range, 1, true));
    }
  };
  const wheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    nudgeRange(wheelToLogDelta(e.deltaY, e.deltaMode));
  };

  return (
    <div
      className={`relative overflow-hidden select-none bg-black ${inDock ? '' : 'rounded-lg shadow-xl'}`}
      style={{ width: w, height: h, ...(inDock ? {} : { border: `1.5px solid ${GAUGE_COLORS.bezelEdge}` }) }}
      data-testid="nav-display-instrument"
      data-tip={t('map:navDisplay.tip')}
    >
      <FaceCanvas face="map" fps={30} options={mapOptions} onClick={cycle} onWheel={wheel} />
    </div>
  );
}

export function NavDisplaySettings(): JSX.Element {
  const { t } = useTranslation();
  const { rangeM, northUp, fence, traffic, set } = useNavDisplayStore();
  const chip = (active: boolean) => `h-8 px-3 rounded-md text-sm border ${active ? 'border-blue-500 bg-blue-500/15 text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`;
  const label = 'block text-[11px] font-medium text-content-secondary mb-1.5';
  return (
    <div className="space-y-4 p-1">
      <div>
        <span className={label}>{t('map:navDisplay.range')}</span>
        <div className="flex flex-wrap gap-1.5">
          {NAV_RANGES_M.map((r) => (
            <button key={r} type="button" className={chip(Math.round(rangeM) === r)} onClick={() => glideToRange(r)}>
              {r >= 1000 ? `${r / 1000} ${t('map:navDisplay.km')}` : `${r} ${t('map:navDisplay.m')}`}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className={label}>{t('map:navDisplay.orientation')}</span>
        <div className="flex gap-1.5">
          <button type="button" className={chip(!northUp)} onClick={() => set({ northUp: false })}>{t('map:navDisplay.headingUp')}</button>
          <button type="button" className={chip(northUp)} onClick={() => set({ northUp: true })}>{t('map:navDisplay.northUp')}</button>
        </div>
      </div>
      <div>
        <span className={label}>{t('map:navDisplay.layers')}</span>
        <div className="flex gap-1.5">
          <button type="button" className={chip(fence)} aria-pressed={fence} onClick={() => set({ fence: !fence })}>{t('map:navDisplay.fence')}</button>
          <button type="button" className={chip(traffic)} aria-pressed={traffic} onClick={() => set({ traffic: !traffic })}>{t('map:navDisplay.traffic')}</button>
        </div>
      </div>
    </div>
  );
}

export const NavDisplaySmall = (): JSX.Element => <NavDisplay size="small" />;
export const NavDisplayMedium = (): JSX.Element => <NavDisplay size="medium" />;
export const NavDisplayLarge = (): JSX.Element => <NavDisplay size="large" />;
