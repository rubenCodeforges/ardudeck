/**
 * World-scale OGC 3D Tiles layer for Synthetic Vision (SVT):
 *  - Google Photorealistic 3D Tiles (user's own Maps Platform API key via GoogleCloudAuthPlugin)
 *  - Custom OGC 3D Tiles URLs (municipal / agency 3D city models)
 *
 * Unlike single-site scene-tileset.ts (which centres on the root bounding volume),
 * global/city tilesets must be anchored at the SVT view origin (grid.centerLat,
 * grid.centerLon) shifted vertically by the EGM96 geoid undulation N so that
 * WGS84 ellipsoidal tile vertices land directly in SVT's MSL vertical frame:
 *   y_three = h_ellipsoid - N + heightOffsetM = h_msl + heightOffsetM.
 */

import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import {
  GoogleCloudAuthPlugin,
  GLTFExtensionsPlugin,
  UnloadTilesPlugin,
} from '3d-tiles-renderer/plugins';
import { ecefToLocalMatrix } from '../../../three/scene-tileset';
import { gltfDecoders } from '../../../three/gltf-cache';
import type { SvtQuality } from './svt-terrain';

export type Svt3dTilesStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface Svt3dTilesState {
  status: Svt3dTilesStatus;
  hasVisibleTiles: boolean;
  attribution: string;
  errorMessage?: string;
}

export interface Svt3dTilesSceneConfig {
  mode: 'google' | 'custom';
  /** User's Google Maps Platform Map Tiles API key (when mode === 'google'). */
  apiKey?: string;
  /** Custom OGC 3D Tiles root tileset.json URL (when mode === 'custom'). */
  customUrl?: string;
  /** Optional custom credit line appended to any tileset-embedded copyright. */
  customAttribution?: string;
  /** EGM96 geoid undulation N (metres) at the view anchor: h_msl = h_ell - N. */
  geoidUndulationM: number;
  /** Optional operator vertical fine-tune offset in metres. */
  heightOffsetM: number;
  /** Maps SVT detail setting to 3D Tiles screen-space error target. */
  quality: SvtQuality;
}

export interface Svt3dTilesLayer {
  object: THREE.Group;
  setAnchor(lat: number, lon: number, geoidUndulationM: number, heightOffsetM: number): void;
  /** Maps the scene onto the tileset's own box (inside = -1..1 on every axis); false before the tileset is there. */
  footprint(toBox: THREE.Matrix4, centre: THREE.Vector3): boolean;
  setQuality(quality: SvtQuality): void;
  update(camera: THREE.Camera, width: number, height: number): void;
  dispose(): void;
}

// Calibrated in drawing-buffer (device) pixels at the 1.25x Retina cap.
const QUALITY_ERROR_TARGET: Record<SvtQuality, number> = {
  low: 18,
  medium: 10,
  high: 6,
};

// Mirrors Cesium dynamicScreenSpaceError: keep nearby buildings sharp while easing
// off far tiles so GPU draw count stays smooth in flight.
const QUALITY_ERROR_FALLOFF: Record<SvtQuality, number> = {
  low: 12,
  medium: 6,
  high: 2,
};
const HORIZON_ERROR_FALLOFF_DENSITY = 2.5e-4;

// Cap the 3D Tiles frustum culling far plane instead of using the 50 km SVT sky far plane
// (matching TILES_FOG_END so the cut-off blends invisibly into horizon haze).
const QUALITY_CULL_FAR_M: Record<SvtQuality, number> = {
  low: 3_500,
  medium: 5_000,
  high: 6_500,
};

// Throttle expensive LOD tree traversal to ~10 Hz while the scene still renders at 60 FPS.
// Three.js continues rendering the loaded tiles at full 60 FPS.
const TILES_UPDATE_INTERVAL_MS = 100;

const GIB = 1024 ** 3;
/** Loaded ground kept for looking back. Browsers report at most 8 GB of memory. */
const deviceMemory = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: number }).deviceMemory;
const TILE_KEEP_BYTES = (deviceMemory ?? 4) >= 8 ? 1.6 * GIB : 0.6 * GIB;
const TILE_GPU_KEEP_BYTES = TILE_KEEP_BYTES * 0.6;

const GOOGLE_3D_TILES_ROOT_URL = 'https://tile.googleapis.com/v1/3dtiles/root.json';
// Google 3D Tiles root sessions stay valid for ~3 hours; reuse one session across
// all SVT views and remounts so opening/switching panels never bills extra sessions.
const GOOGLE_SESSION_TTL_MS = 2.5 * 60 * 60 * 1000;

interface CachedGoogleSession {
  rootJson: unknown;
  sessionToken: string | null;
  fetchedAt: number;
}

interface GoogleAuthInternals {
  sessionToken: string | null;
  fetch(url: string, options?: RequestInit): Promise<unknown>;
  refreshToken(options?: RequestInit): Promise<unknown>;
}

interface GooglePluginInternals {
  auth: GoogleAuthInternals;
  fetchData(url: string, options?: RequestInit): Promise<unknown>;
}

const googleSessions = new Map<string, CachedGoogleSession>();
const googleSessionPending = new Map<string, Promise<CachedGoogleSession>>();

/** Clear cached Google 3D Tiles root sessions (used by tests). */
export function clearGoogle3dTilesSessionCache(): void {
  googleSessions.clear();
  googleSessionPending.clear();
}

function cloneTilesetRoot(rootJson: unknown): unknown {
  return typeof structuredClone === 'function'
    ? structuredClone(rootJson)
    : JSON.parse(JSON.stringify(rootJson));
}

function attachSharedGoogleSession(plugin: GoogleCloudAuthPlugin, apiKey: string): void {
  const internal = plugin as unknown as GooglePluginInternals;
  const auth = internal.auth;
  const origFetchData = internal.fetchData.bind(plugin);
  const origRefresh = auth.refreshToken.bind(auth);

  auth.refreshToken = (options?: RequestInit) => {
    googleSessions.delete(apiKey);
    return origRefresh(options).then((json) => {
      if (json && typeof json === 'object' && 'root' in json) {
        googleSessions.set(apiKey, {
          rootJson: cloneTilesetRoot(json),
          sessionToken: auth.sessionToken,
          fetchedAt: Date.now(),
        });
      }
      return json;
    });
  };

  internal.fetchData = async (url: string, options?: RequestInit): Promise<unknown> => {
    if (url !== GOOGLE_3D_TILES_ROOT_URL) {
      return origFetchData(url, options);
    }
    const cached = googleSessions.get(apiKey);
    if (cached && Date.now() - cached.fetchedAt < GOOGLE_SESSION_TTL_MS) {
      auth.sessionToken = cached.sessionToken;
      return cloneTilesetRoot(cached.rootJson);
    }
    const inflight = googleSessionPending.get(apiKey);
    if (inflight) {
      const entry = await inflight;
      auth.sessionToken = entry.sessionToken;
      return cloneTilesetRoot(entry.rootJson);
    }
    const promise = (async (): Promise<CachedGoogleSession> => {
      const json = await origFetchData(url, options);
      const entry: CachedGoogleSession = {
        rootJson: cloneTilesetRoot(json),
        sessionToken: auth.sessionToken,
        fetchedAt: Date.now(),
      };
      googleSessions.set(apiKey, entry);
      return entry;
    })();
    googleSessionPending.set(apiKey, promise);
    try {
      const entry = await promise;
      return cloneTilesetRoot(entry.rootJson);
    } finally {
      if (googleSessionPending.get(apiKey) === promise) {
        googleSessionPending.delete(apiKey);
      }
    }
  };
}

function collectAttribution(tiles: TilesRenderer, extraCredit?: string, omitGoogleBrand = false): string {
  const raw = tiles.getAttributions([]);
  const seen = new Set<string>();
  const parts: string[] = [];
  const addTokens = (val: unknown) => {
    if (typeof val !== 'string') return;
    for (const token of val.split(';')) {
      const clean = token.trim();
      if (!clean || seen.has(clean)) continue;
      if (omitGoogleBrand && clean.toLowerCase() === 'google') continue;
      seen.add(clean);
      parts.push(clean);
    }
  };
  for (const item of raw) {
    if (item.type === 'string') addTokens(item.value);
  }
  const rootAsset = (tiles.rootTileset as { asset?: { copyright?: string } } | null)?.asset;
  if (rootAsset?.copyright) addTokens(rootAsset.copyright);
  if (extraCredit) addTokens(extraCredit);
  return parts.join('; ');
}

function enhanceTileMaterials(
  root: THREE.Object3D | undefined,
  maxAnisotropy: number,
  unlitPhotogrammetry: boolean,
): void {
  if (!root) return;
  const anisotropy = Math.max(1, maxAnisotropy);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const rawMat = mesh.material;
    const isArray = Array.isArray(rawMat);
    const mats: THREE.Material[] = isArray ? rawMat : [rawMat];
    const nextMats: THREE.Material[] = [];
    let replaced = false;

    for (const mat of mats) {
      if (!mat) continue;
      const m = mat as THREE.MeshStandardMaterial & { map?: THREE.Texture | null; emissiveMap?: THREE.Texture | null };
      for (const tex of [m.map, m.emissiveMap]) {
        if (!tex) continue;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = anisotropy;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
      }

      // Google Photorealistic 3D Tiles bake real sunlight into their aerial textures;
      // Three.js PBR shading divides diffuse by pi and darkens faces turned away from
      // the synthetic sun. Render textured Google tiles unlit while preserving fog
      // and anisotropy so distant tiles stay crisp and blend into the sky.
      if (unlitPhotogrammetry && m.map && !(mat instanceof THREE.MeshBasicMaterial)) {
        const basic = new THREE.MeshBasicMaterial({
          map: m.map,
          color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
          vertexColors: Boolean(m.vertexColors),
          side: THREE.FrontSide,
          transparent: Boolean(m.transparent),
          opacity: m.opacity ?? 1,
          alphaTest: m.alphaTest ?? 0,
          fog: true,
          toneMapped: false,
        });
        mat.dispose();
        nextMats.push(basic);
        replaced = true;
      } else {
        if ('fog' in mat) (mat as THREE.MeshStandardMaterial).fog = true;
        nextMats.push(mat);
      }
    }

    if (replaced && nextMats.length > 0) {
      mesh.material = isArray ? nextMats : nextMats[0]!;
    }
  });
}

export function createSvt3dTilesLayer(
  config: Pick<Svt3dTilesSceneConfig, 'mode' | 'apiKey' | 'customUrl' | 'customAttribution' | 'quality'> & {
    maxAnisotropy?: number;
  },
  callbacks: {
    onChange: () => void;
    onStateChange: (state: Svt3dTilesState) => void;
  },
): Svt3dTilesLayer {
  const tiles = config.mode === 'google'
    ? new TilesRenderer()
    : new TilesRenderer(config.customUrl ?? '');

  if (config.mode === 'google') {
    const apiKey = config.apiKey ?? '';
    const googlePlugin = new GoogleCloudAuthPlugin({
      apiToken: apiKey,
      autoRefreshToken: true,
      useRecommendedSettings: true,
    });
    attachSharedGoogleSession(googlePlugin, apiKey);
    tiles.registerPlugin(googlePlugin);
  }

  const decoders = gltfDecoders();
  tiles.registerPlugin(
    new GLTFExtensionsPlugin({
      dracoLoader: decoders.draco,
      ktxLoader: decoders.ktx2,
      meshoptDecoder: decoders.meshopt,
      autoDispose: false,
    }),
  );
  // 4x anisotropy removes grazing-angle mush at low GPU bandwidth cost.
  const maxAnisotropy = Math.max(1, Math.min(4, config.maxAnisotropy ?? 4));
  const unlitPhotogrammetry = config.mode === 'google';
  // Run inside processTileModel (before TilesRenderer snapshots engineData.materials)
  // so replaced MeshBasicMaterials are tracked and disposed cleanly with zero leaks.
  tiles.registerPlugin({
    name: 'SVT_TILE_MATERIAL_PLUGIN',
    processTileModel(tileScene: THREE.Object3D) {
      enhanceTileMaterials(tileScene, maxAnisotropy, unlitPhotogrammetry);
    },
  });
  tiles.registerPlugin(new UnloadTilesPlugin({ delay: 30_000, bytesTarget: TILE_GPU_KEEP_BYTES }));

  let cullFarM = QUALITY_CULL_FAR_M[config.quality] ?? 5_000;
  tiles.errorTarget = QUALITY_ERROR_TARGET[config.quality] ?? 10;
  tiles.errorFalloff = QUALITY_ERROR_FALLOFF[config.quality] ?? 6;
  tiles.errorFalloffDensity = HORIZON_ERROR_FALLOFF_DENSITY;
  // Dedicated culling camera mirroring the SVT camera pose/FOV but with a bounded far plane.
  const cullCamera = new THREE.PerspectiveCamera(62, 1, 1, cullFarM);
  let lastFov = 62;
  let lastAspect = 1;
  let lastNear = 1;
  let lastFar = cullFarM;
  let lastTilesUpdateAt = 0;
  let forceTilesUpdate = true;
  let pendingPumpTimer: number | null = null;
  // Restore library defaults in case an earlier HMR revision lowered the shared DEFAULT_LRU_CACHE caps.
  if (tiles.lruCache.minSize < 6000) tiles.lruCache.minSize = 6000;
  if (tiles.lruCache.maxSize < 8000) tiles.lruCache.maxSize = 8000;
  // The library keeps only about 300 MB, so a turn threw away the ground behind and fetched it again on the way back.
  tiles.lruCache.minBytesSize = TILE_KEEP_BYTES;
  tiles.lruCache.maxBytesSize = TILE_KEEP_BYTES * 1.25;
  // Keep concurrent glTF parses modest so main-thread decode & GPU texture upload don't drop FPS.
  tiles.parseQueue.maxJobs = 4;

  const object = new THREE.Group();
  object.name = 'svt-world-3d-tiles';
  object.add(tiles.group);

  let disposed = false;
  let anchored = false;
  let failed = false;
  let rootLoaded = false;
  let errorMessage: string | undefined;
  let stateQueued = false;
  let lastStateKey = '';

  const emitState = () => {
    if (disposed || stateQueued) return;
    stateQueued = true;
    queueMicrotask(() => {
      stateQueued = false;
      if (disposed) return;
      const hasVisibleTiles = tiles.visibleTiles.size > 0;
      const status: Svt3dTilesStatus = failed
        ? 'error'
        : hasVisibleTiles || rootLoaded
          ? 'ready'
          : 'loading';
      const attribution = hasVisibleTiles || config.mode === 'custom'
        ? collectAttribution(
            tiles,
            config.mode === 'custom' ? config.customAttribution : undefined,
            config.mode === 'google',
          )
        : '';
      const key = `${status}|${hasVisibleTiles ? 1 : 0}|${attribution}|${errorMessage ?? ''}`;
      if (key === lastStateKey) return;
      lastStateKey = key;
      callbacks.onStateChange({ status, hasVisibleTiles, attribution, errorMessage });
    });
  };

  const onDirty = () => {
    if (disposed) return;
    forceTilesUpdate = true;
    callbacks.onChange();
  };

  const onRoot = () => {
    if (disposed) return;
    rootLoaded = true;
    failed = false;
    errorMessage = undefined;
    forceTilesUpdate = true;
    emitState();
    callbacks.onChange();
  };

  const onVisibility = () => {
    if (disposed) return;
    forceTilesUpdate = true;
    emitState();
    callbacks.onChange();
  };

  const onLoadError = (e: { tile: unknown; error: Error }) => {
    if (disposed) return;
    const reason = e.error?.message || 'Failed to load tileset'; // i18n-exempt: diagnostic tooltip
    console.warn('[svt-3d-tiles] load error:', reason);
    void import('../../../stores/console-store').then(({ useConsoleStore }) =>
      useConsoleStore.getState().addLog({
        id: Date.now(),
        timestamp: Date.now(),
        level: 'warn',
        message: `[3D Tiles] ${reason}`, // i18n-exempt: diagnostic log
      }),
    );
    if (e.tile == null) {
      failed = true;
      errorMessage = reason;
      emitState();
    }
  };

  tiles.addEventListener('load-root-tileset', onRoot);
  tiles.addEventListener('load-tileset', onVisibility);
  tiles.addEventListener('tile-visibility-change', onVisibility);
  tiles.addEventListener('load-model', onDirty);
  tiles.addEventListener('needs-update', onDirty);
  tiles.addEventListener('tiles-load-end', onVisibility);
  tiles.addEventListener('load-error', onLoadError);

  emitState();

  return {
    object,

    setAnchor(lat, lon, geoidUndulationM, heightOffsetM) {
      if (disposed) return;
      // Anchor WGS84 ellipsoid height N - heightOffsetM at Three.js y = 0 (0 m MSL).
      // Any tile vertex at h_ell = h_msl + N then lands at y = h_msl + heightOffsetM.
      const hEll = geoidUndulationM - heightOffsetM;
      const m = ecefToLocalMatrix(tiles.ellipsoid, lat, lon, hEll);
      m.decompose(tiles.group.position, tiles.group.quaternion, tiles.group.scale);
      tiles.group.updateMatrixWorld(true);
      anchored = true;
      forceTilesUpdate = true;
      callbacks.onChange();
    },

    footprint(toBox, centre) {
      const box = new THREE.Box3();
      const m = new THREE.Matrix4();
      if (disposed || !anchored || !tiles.getOrientedBoundingBox(box, m) || box.isEmpty()) return false;
      const size = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(1, 1, 1));
      m.multiply(new THREE.Matrix4().compose(box.getCenter(new THREE.Vector3()), new THREE.Quaternion(), size)).premultiply(tiles.group.matrixWorld);
      centre.setFromMatrixPosition(m);
      toBox.copy(m).invert();
      return true;
    },

    setQuality(quality) {
      if (disposed) return;
      const next = QUALITY_ERROR_TARGET[quality] ?? 10;
      const nextFalloff = QUALITY_ERROR_FALLOFF[quality] ?? 6;
      const nextFar = QUALITY_CULL_FAR_M[quality] ?? 5_000;
      if (tiles.errorTarget !== next || tiles.errorFalloff !== nextFalloff || cullFarM !== nextFar) {
        tiles.errorTarget = next;
        tiles.errorFalloff = nextFalloff;
        cullFarM = nextFar;
        forceTilesUpdate = true;
        callbacks.onChange();
      }
    },

    update(camera, width, height) {
      if (disposed || failed || !anchored) return;
      if (width <= 0 || height <= 0) return;
      const now = performance.now();
      if (!forceTilesUpdate && now - lastTilesUpdateAt < TILES_UPDATE_INTERVAL_MS) return;
      forceTilesUpdate = false;
      lastTilesUpdateAt = now;

      const src = camera as THREE.PerspectiveCamera;
      const fov = src.fov ?? 62;
      const aspect = src.aspect ?? width / height;
      const near = src.near ?? 1;
      const far = Math.min(src.far ?? cullFarM, cullFarM);
      if (fov !== lastFov || aspect !== lastAspect || near !== lastNear || far !== lastFar) {
        cullCamera.fov = fov;
        cullCamera.aspect = aspect;
        cullCamera.near = near;
        cullCamera.far = far;
        cullCamera.updateProjectionMatrix();
        lastFov = fov;
        lastAspect = aspect;
        lastNear = near;
        lastFar = far;
      }
      cullCamera.position.copy(camera.position);
      cullCamera.quaternion.copy(camera.quaternion);
      cullCamera.scale.copy(camera.scale);
      cullCamera.updateMatrixWorld(true);
      cullCamera.matrixWorldInverse.copy(cullCamera.matrixWorld).invert();
      if (!tiles.hasCamera(cullCamera)) tiles.setCamera(cullCamera);
      tiles.setResolution(cullCamera, width, height);
      object.updateMatrixWorld(true);
      tiles.update();
      // While tiles are still streaming/parsing and the vehicle is hovering still, schedule
      // one deferred 10 Hz repaint instead of forcing a 60 Hz traversal spin.
      if (tiles.loadProgress < 1 && pendingPumpTimer === null && typeof window !== 'undefined') {
        pendingPumpTimer = window.setTimeout(() => {
          pendingPumpTimer = null;
          if (!disposed) callbacks.onChange();
        }, TILES_UPDATE_INTERVAL_MS);
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (pendingPumpTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(pendingPumpTimer);
        pendingPumpTimer = null;
      }
      tiles.removeEventListener('load-root-tileset', onRoot);
      tiles.removeEventListener('load-tileset', onVisibility);
      tiles.removeEventListener('tile-visibility-change', onVisibility);
      tiles.removeEventListener('load-model', onDirty);
      tiles.removeEventListener('needs-update', onDirty);
      tiles.removeEventListener('tiles-load-end', onVisibility);
      tiles.removeEventListener('load-error', onLoadError);
      object.remove(tiles.group);
      tiles.dispose();
    },
  };
}
