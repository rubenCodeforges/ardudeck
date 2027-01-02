/**
 * Tile images. Desktop windows load `tile-cache://` directly; the Remote Deck page fetches each
 * tile through its encrypted loader (see remote/deck-secure.ts) and shows it from memory.
 */

const TILE_CACHE_SCHEME = 'tile-cache://';
const MAX_KEPT_TILES = 256;

type TileFetcher = (rest: string) => Promise<ArrayBuffer | null>;

let remoteFetcher: TileFetcher | null = null;
const kept = new Map<string, Promise<Blob | null>>();

export function setRemoteTileFetcher(fetcher: TileFetcher | null): void {
  remoteFetcher = fetcher;
  kept.clear();
}

export function isRemoteTile(url: string): boolean {
  return remoteFetcher !== null && url.startsWith(TILE_CACHE_SCHEME);
}

function remoteTile(url: string): Promise<Blob | null> {
  const known = kept.get(url);
  if (known) return known;
  const tile = remoteFetcher!(url.slice(TILE_CACHE_SCHEME.length)).then((bytes) => {
    if (bytes) return new Blob([bytes]);
    kept.delete(url);
    return null;
  });
  if (kept.size >= MAX_KEPT_TILES) kept.delete(kept.keys().next().value!);
  kept.set(url, tile);
  return tile;
}

/** Points an image at a tile; set onload and onerror first. */
export function loadTileInto(img: HTMLImageElement, url: string): void {
  if (!isRemoteTile(url)) {
    img.src = url;
    return;
  }
  void remoteTile(url).then((blob) => {
    if (!blob) {
      img.dispatchEvent(new Event('error'));
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    const release = (): void => URL.revokeObjectURL(objectUrl);
    img.addEventListener('load', release, { once: true });
    img.addEventListener('error', release, { once: true });
    img.src = objectUrl;
  });
}
