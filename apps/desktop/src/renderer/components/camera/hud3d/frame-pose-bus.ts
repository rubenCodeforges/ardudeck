/** The camera pose a background view drew this frame, for overlays that must stay locked to it. */
export interface FramePose {
  lat: number;
  lon: number;
  /** Vehicle MSL altitude, metres. */
  altMsl: number;
  /** Interpolated relative altitude and NED velocity from the SVT pose buffer. */
  agl?: number;
  vN?: number;
  vE?: number;
  vD?: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

/** One per background view: it publishes after each render, overlays redraw from it in the same frame. */
export interface FramePoseBus {
  publish(pose: FramePose): void;
  subscribe(cb: (pose: FramePose) => void): () => void;
  /** The last published pose, so a content change draws at the current pose, not an older React one. */
  last(): FramePose | null;
}

export function createFramePoseBus(): FramePoseBus {
  const subs = new Set<(pose: FramePose) => void>();
  let latest: FramePose | null = null;
  return {
    publish(pose) {
      latest = pose;
      for (const cb of subs) cb(pose);
    },
    subscribe(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    last: () => latest,
  };
}
