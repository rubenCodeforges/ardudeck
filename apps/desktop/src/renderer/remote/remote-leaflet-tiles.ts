import L from 'leaflet';
import { isRemoteTile, loadTileInto } from '../utils/tile-cache-url';

/** Leaflet sets img.src itself; on the phone page map tiles have to come through the encrypted loader. */
export function installRemoteLeafletTiles(): void {
  const proto = L.TileLayer.prototype as unknown as { createTile: (this: L.TileLayer, coords: L.Coords, done: L.DoneCallback) => HTMLElement };
  const original = proto.createTile;
  proto.createTile = function createTile(this: L.TileLayer, coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const url = this.getTileUrl(coords);
    if (!isRemoteTile(url)) return original.call(this, coords, done);
    const img = document.createElement('img');
    img.alt = '';
    img.onload = () => done(undefined, img);
    img.onerror = () => done(new Error('tile'), img); // i18n-exempt: internal
    loadTileInto(img, url);
    return img;
  };
}
