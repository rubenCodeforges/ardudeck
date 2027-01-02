import type { CameraSourceConfig } from './camera-types';

/** How a feed is turned for display: mirror and flip first, then the clockwise turn. */
export type CameraOrientation = Pick<CameraSourceConfig, 'mirror' | 'flip' | 'rotateDeg'>;

/** Just the orientation of a feed, for handing to the main process. */
export function orientationOf(source: CameraSourceConfig | undefined): CameraOrientation {
  return { mirror: source?.mirror, flip: source?.flip, rotateDeg: source?.rotateDeg };
}

export function isQuarterTurn(o: CameraOrientation): boolean {
  return o.rotateDeg === 90 || o.rotateDeg === 270;
}

/** Size and transform that fit the turned video into its frame. The frame must be a CSS size container. */
export function orientedVideoStyle(o: CameraOrientation): {
  width: string; height: string; left: string; top: string; transform: string;
} {
  const quarter = isQuarterTurn(o);
  return {
    width: quarter ? '100cqh' : '100cqw',
    height: quarter ? '100cqw' : '100cqh',
    left: '50%',
    top: '50%',
    transform: `translate(-50%, -50%) rotate(${o.rotateDeg ?? 0}deg) scale(${o.mirror ? -1 : 1}, ${o.flip ? -1 : 1})`,
  };
}

/** Field of view of the picture as shown: a quarter turn swaps width and height. */
export function orientedFov(o: CameraOrientation, hfovDeg: number, vfovDeg: number): { hfovDeg: number; vfovDeg: number } {
  return isQuarterTurn(o) ? { hfovDeg: vfovDeg, vfovDeg: hfovDeg } : { hfovDeg, vfovDeg };
}

/** ffmpeg filter for a still, or null when the picture is used as it comes. */
export function orientationFilter(o: CameraOrientation): string | null {
  const steps = [
    ...(o.mirror ? ['hflip'] : []),
    ...(o.flip ? ['vflip'] : []),
    ...(o.rotateDeg === 90 ? ['transpose=1'] : o.rotateDeg === 180 ? ['hflip', 'vflip'] : o.rotateDeg === 270 ? ['transpose=2'] : []),
  ];
  return steps.length ? steps.join(',') : null;
}

/**
 * ffmpeg input options that write the orientation into the clip, so players turn it without the
 * video being re-encoded. ffmpeg turns counter-clockwise and flips after the turn, so a quarter
 * turn swaps the two flips.
 */
export function orientationInputArgs(o: CameraOrientation): string[] {
  const quarter = isQuarterTurn(o);
  const h = quarter ? o.flip : o.mirror;
  const v = quarter ? o.mirror : o.flip;
  if (!h && !v && !o.rotateDeg) return [];
  return [
    '-display_rotation', String((360 - (o.rotateDeg ?? 0)) % 360),
    ...(h ? ['-display_hflip'] : []),
    ...(v ? ['-display_vflip'] : []),
  ];
}
