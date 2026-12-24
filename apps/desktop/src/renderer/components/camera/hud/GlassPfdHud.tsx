import { memo, useEffect, useRef } from 'react';
import { FaceCanvas } from './FaceCanvas';
import { useParameterStore } from '../../../stores/parameter-store';
import { conformalScreenPxPerDeg } from './hud-projection';

const GREEN_ARC = '#16b83c';

/** The normal-speed arc from the plane's own limits (m/s in the parameters, km/h on the tape). None for vehicles without them. */
export function speedBandsFromParams(min: number | undefined, max: number | undefined): [number, number, string][] {
  if (!min || !max || !(max > min)) return [];
  return [[min * 3.6, max * 3.6, GREEN_ARC]];
}

const MAX_SCALE = 1.5;
const BAR_UNITS = 18;

/** Bar height in px for a view this size, so overlays from other cargos can sit below it. */
export function glassBarHeight(w: number, h: number): number {
  return BAR_UNITS * Math.min(Math.min(w, h) / 240, MAX_SCALE);
}

interface GlassPfdHudProps {
  /** Vertical FOV of the terrain or video behind; lets the ladder line up with the horizon. */
  vfovDeg?: number;
  hfovDeg?: number;
}

/** The Garmin-style glass PFD, drawn over the Vision view. Same drawing as the Glass PFD cockpit screen. */
export const GlassPfdHud = memo(function GlassPfdHud({ vfovDeg, hfovDeg }: GlassPfdHudProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--hud-top', `${Math.ceil(glassBarHeight(el.clientWidth, el.clientHeight))}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--hud-top');
    };
  }, []);

  return (
    <div ref={box} className="pointer-events-none absolute inset-0">
    <FaceCanvas
      face="glass"
      fps={30}
      className="pointer-events-none absolute inset-0 h-full w-full"
      options={(_data, { w, h }) => ({
        glass: {
          overlay: true,
          speedBands: speedBandsFromParams(
            useParameterStore.getState().parameters.get('ARSPD_FBW_MIN')?.value,
            useParameterStore.getState().parameters.get('ARSPD_FBW_MAX')?.value,
          ),
          centered: true,
          maxScale: MAX_SCALE,
          ppd: (vfovDeg != null ? conformalScreenPxPerDeg(w, h, vfovDeg, hfovDeg) : null) ?? undefined,
        },
      })}
    />
    </div>
  );
});
