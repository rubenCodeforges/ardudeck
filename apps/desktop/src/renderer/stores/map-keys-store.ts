import { create } from 'zustand';
import { CARTO_KEY_SERVICE, GOOGLE_3D_TILES_KEY_SERVICE } from '../../shared/map-layers';

interface MapKeysState {
  carto: boolean;
  /** True when a Google Photorealistic 3D Tiles API key is stored in the OS keychain. */
  google3dTiles: boolean;
  /** In-memory copy of the keychain key for 3D Tiles requests (never persisted to localStorage). */
  google3dTilesKey: string;
  refresh: () => Promise<void>;
}

export const useMapKeysStore = create<MapKeysState>((set) => ({
  carto: false,
  google3dTiles: false,
  google3dTilesKey: '',
  refresh: async () => {
    if (typeof window === 'undefined') return;
    const [cartoRes, googleRes] = await Promise.all([
      window.electronAPI?.getApiKey?.(CARTO_KEY_SERVICE),
      window.electronAPI?.getApiKey?.(GOOGLE_3D_TILES_KEY_SERVICE),
    ]);
    set({
      carto: !!cartoRes?.hasKey,
      google3dTiles: !!googleRes?.hasKey,
      google3dTilesKey: googleRes?.hasKey ? googleRes.key : '',
    });
  },
}));

void useMapKeysStore.getState().refresh();
