/**
 * Rewrites Electron's `tile-cache://` URLs to the Remote Deck HTTP endpoint
 * (`/tile-cache/<layer>/<z>/<x>/<y>.png?k=<token>`) when running inside a
 * remote browser. On desktop Electron windows, returns the URL unchanged.
 */

const TILE_CACHE_SCHEME = 'tile-cache://';

let remoteTileToken: string | null = null;

export function setRemoteTileToken(token: string | null): void {
  remoteTileToken = token || null;
}

export function resolveTileCacheUrl(url: string): string {
  if (!remoteTileToken || !url.startsWith(TILE_CACHE_SCHEME)) return url;
  const rest = url.slice(TILE_CACHE_SCHEME.length);
  const sep = rest.includes('?') ? '&' : '?';
  return `/tile-cache/${rest}${sep}k=${encodeURIComponent(remoteTileToken)}`;
}
