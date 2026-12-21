// Kept apart from svt-3d-tiles so the camera store does not pull in three.js and 3d-tiles-renderer.

export const SVT_3D_TILES_MODES = ['off', 'google', 'custom'] as const;
export type Svt3dTilesMode = (typeof SVT_3D_TILES_MODES)[number];
export const DEFAULT_SVT_3D_TILES_MODE: Svt3dTilesMode = 'off';

export function valid3dTilesMode(v: unknown): Svt3dTilesMode {
  return SVT_3D_TILES_MODES.includes(v as Svt3dTilesMode) ? (v as Svt3dTilesMode) : DEFAULT_SVT_3D_TILES_MODE;
}

/** Validate a user-entered custom OGC 3D Tiles URL (https:// or http:// for agency LAN servers). */
export function isValidCustomTilesUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
