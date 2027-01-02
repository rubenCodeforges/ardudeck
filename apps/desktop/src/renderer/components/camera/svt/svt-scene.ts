/**
 * Synthetic-vision Three.js scene: a daytime sky dome + sun, distance haze, a
 * far sea-level ground plane, and a replaceable vertex-colored terrain mesh. A
 * single perspective camera is locked to the vehicle's position and attitude so
 * the view banks and pitches with the airframe (Garmin SVT style).
 *
 * Sky/fog/lighting mirror the in-app simulator world (sim-world-scene) for a
 * consistent look. Coordinate + euler conventions also match it:
 *   three.x = East, three.y = Up (elevation), three.z = -North
 *   camera euler order 'YXZ': y = -heading, x = pitch, z = -roll  (radians)
 */

import * as THREE from 'three';
import { releaseWebGl } from '../../../utils/release-webgl';
import type { DrapeRing } from './svt-satellite';
import type { SceneMeshEntry } from '../../../../shared/tile-source-types';
import { initGltfDecoders } from '../../../three/gltf-cache';
import { createSceneModelSet, type SceneModelHandle } from '../../../three/scene-model-set';
import { attachDrape } from './drape-material';
import { assessTerrain, TAWS_CAUTION_M, type TerrainAlert } from './svt-taws';
import {
  createSvt3dTilesLayer,
  type Svt3dTilesLayer,
  type Svt3dTilesSceneConfig,
  type Svt3dTilesState,
} from './svt-3d-tiles';
import {
  type ElevationGrid,
  buildTerrainGridGeometry,
  lonLatToLocal,
  sampleElevation,
  SVT_HALF_SIZE_M,
  SVT_REBUILD_DISTANCE_M,
} from './svt-terrain';

const DEG = Math.PI / 180;

// Floor under the camera, so a landed vehicle does not sit exactly ON the
// surface (the terrain would collapse to an edge-on sliver). It is a RENDER
// floor only: the true clearance is reported separately, or the display would
// quietly hide the aircraft being below the terrain it is drawing.
const MIN_EYE_M = 2;

// Subtle atmospheric haze near the far horizon only. Terrain reads crisply for
// most of the patch and fades into the sky just before its nearest possible
// edge (half-size minus how far the vehicle can drift from the patch centre),
// so the square boundary is never a visible wall.
const FOG_END = SVT_HALF_SIZE_M - SVT_REBUILD_DISTANCE_M - 1_000;
const FOG_START = Math.max(8_000, FOG_END - 9_000);
// Aerial perspective when photorealistic 3D tiles are active: keeps foreground cities
// vivid while blending the tile horizon naturally into the sky like Google Earth.
const TILES_FOG_START = 2_200;
const TILES_FOG_END = 6_200;

export interface SvtPose {
  lat: number;
  lon: number;
  /** Height above terrain at the vehicle (metres). */
  agl: number;
  /** Interpolated NED velocity from the same position sample as this pose. */
  vN?: number;
  vE?: number;
  vD?: number;
  /** Altitude above mean sea level (metres), as the vehicle reports it. */
  altMsl: number;
  /** Eye altitude in the DEM's own datum: the vehicle's MSL shifted by the
      measured offset between its altitude reference and the terrain data.
      This, not AGL, is what the camera flies at, so rising ground rises in
      the view exactly as it does in the world. */
  eyeMsl: number;
  /** Render floor above the terrain. A rover's camera sits under a metre, an
      aircraft's is held clear of the surface so the ground never goes edge-on. */
  eyeFloorM?: number;
  /** How much of eyeMsl comes from own 3D tiles lying higher or lower than the terrain model. */
  liftM?: number;
  rollDeg: number;
  pitchDeg: number;
  /** True heading, degrees (0 = North, 90 = East). */
  headingDeg: number;
}

export type SvtObstacleSource = 'google-3d' | 'osm-dem' | 'dem' | 'none';

export interface SvtObstacleRayResult {
  source: SvtObstacleSource;
  hitDistanceM: number | null;
}

export interface SvtScene {
  resize: (width: number, height: number) => void;
  /** Swap in a freshly built terrain mesh; disposes the previous one. */
  setTerrain: (geometry: THREE.BufferGeometry, grid: ElevationGrid) => void;
  /** Scene models placed in the terrain grid's frame; entries not listed are removed. */
  setMeshes: (entries: SceneMeshEntry[]) => void;
  /** A loaded model's horizontal radius about its origin, metres. */
  modelRadius: (key: string) => number | undefined;
  /** Drape satellite imagery over the terrain; null returns to the elevation
      ramp. Disposes the textures of any previous rings. */
  setDrape: (rings: DrapeRing[] | null) => void;
  /** Swap in a building mesh (null removes it); disposes the previous one. */
  setBuildings: (geometry: THREE.BufferGeometry | null) => void;
  /** Roofs from the satellite drape, and a window pattern on the walls. */
  setBuildingStyle: (style: { roofImagery: boolean; facades: boolean }) => void;
  /** World-scale OGC 3D Tiles overlay (Google Photorealistic or custom URL); null disables. */
  setWorld3dTiles: (config: Svt3dTilesSceneConfig | null) => void;
  /** Position + orient the camera from a vehicle pose. */
  setPose: (pose: SvtPose) => void;
  /** Metres between the eye and the terrain directly below it, from the last
      setPose. Negative means the aircraft is below the DEM surface. NaN until
      terrain exists. */
  getClearanceM: () => number;
  /** Look-ahead terrain alert along the given ground velocity (see svt-taws). */
  assessTerrain: (vN: number, vE: number, vUp: number) => TerrainAlert;
  /** Terrain-model elevation (MSL m) at a point, or null with no terrain or outside the loaded patch. */
  terrainMslAt: (lat: number, lon: number) => number | null;
  /** Ground as drawn: the Google 3D surface when it is shown and loaded there, else the terrain model. */
  surfaceMslAt: (lat: number, lon: number) => number | null;
  /** Own 3D tiles minus terrain model at a point, metres. 0 when the tiles bring no ground of their own, null when none is loaded there yet. */
  ownGroundLiftAt: (lat: number, lon: number) => number | null;
  /** Tint terrain at or above the aircraft red and within the caution band
      below it amber; NaN turns the tint off (on the ground, or no height). */
  setTerrainShade: (eyeMsl: number, cautionBand?: boolean | number) => void;
  /** The perspective camera's vertical FOV (degrees). The HUD world overlay uses
      the SAME fov so its world-locked symbology aligns with the SVT terrain. */
  getFov: () => number;
  hasTerrain: () => boolean;
  /** Advisory 3D raycast against loaded Google 3D Tiles, OSM/3DBAG buildings, or DEM terrain. */
  probeObstacleRay: (
    from: { lat: number; lon: number; altMsl: number },
    to: { lat: number; lon: number; altMsl: number },
  ) => SvtObstacleRayResult;
  /** Current obstacle mesh source active in this SVT scene. */
  getObstacleSource: () => SvtObstacleSource;
  render: () => void;
  dispose: () => void;
}

export interface SvtSceneOptions {
  /** Something changed that needs a new frame (a model or tile loaded). */
  onDirty?: () => void;
  /** A model finished loading, so its footprint radius is known. */
  onModelsLoaded?: () => void;
  /** World-scale 3D Tiles state update (loading/ready/error + dynamic attribution). */
  onWorld3dTilesState?: (state: Svt3dTilesState) => void;
  /** Own 3D tiles turned out to bring their own ground, or went away. */
  onOwnGround?: (has: boolean) => void;
}

export function createSvtScene(canvas: HTMLCanvasElement, opts: SvtSceneOptions = {}): SvtScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  initGltfDecoders(renderer);
  // Without preventDefault a lost context is fatal to the whole renderer
  // process; swallowing it leaves a frozen view that recovers on restore.
  let contextLost = false;
  const obstacleRay = new THREE.Raycaster();
  const rayOrigin = new THREE.Vector3();
  const rayTarget = new THREE.Vector3();
  const rayDir = new THREE.Vector3();
  const surfaceCache = new Map<string, { h: number; t: number }>();
  const onLost = (e: Event) => { e.preventDefault(); contextLost = true; };
  const onRestored = () => { contextLost = false; };
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color(0xc6dcf0);
  scene.background = HORIZON.clone();
  // Haze fully hides the square terrain boundary before the vehicle can reach it.
  const fog = new THREE.Fog(HORIZON.getHex(), FOG_START, FOG_END);
  scene.fog = fog;

  // Far plane clears the patch corners AND the camera-centred sky dome below.
  const camera = new THREE.PerspectiveCamera(62, 1, 1, SVT_HALF_SIZE_M * 2);
  camera.rotation.order = 'YXZ';

  // ─── Lighting (matches the sim world) ────────────────────────────────────
  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a5d3f, 1.0);
  const sun = new THREE.DirectionalLight(0xfff6e6, 1.4);
  sun.position.set(120, 200, 80);
  const fill = new THREE.AmbientLight(0xffffff, 0.25);
  scene.add(hemi, sun, fill);

  // ─── Sky dome ─────────────────────────────────────────────────────────────
  // Radius stays inside `far`; the dome is re-centred on the camera each frame
  // (see setPose) so it never crosses the far plane and clips into a "hemisphere".
  const skyGeom = new THREE.SphereGeometry(SVT_HALF_SIZE_M * 1.6, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3b74c4) },
      bottomColor: { value: HORIZON.clone() },
      sunDir: { value: sun.position.clone().normalize() },
      sunColor: { value: new THREE.Color(0xfff3da) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vDir;
      void main() {
        // Map horizon (vDir.y = 0) directly to bottomColor so the sky blends
        // seamlessly into distance fog instead of meeting it with dark zenith blue.
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 sky = mix(bottomColor, topColor, pow(h, 0.52));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        sky += sunColor * pow(s, 350.0) * 1.2;
        sky += sunColor * pow(s, 6.0) * 0.12;
        gl_FragColor = vec4(sky, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeom, skyMat);
  // No depth interaction — it's purely the backdrop; terrain always draws over it.
  sky.renderOrder = -1;
  scene.add(sky);

  // ─── Replaceable terrain mesh ─────────────────────────────────────────────
  // DoubleSide on purpose: with FrontSide a camera that dips below the surface
  // sees straight through it into the sky dome, which reads as the world
  // vanishing rather than as a clipped view.
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  const drape = attachDrape(terrainMat);

  // TAWS-style relative-height tint, layered over the elevation ramp or the drape.
  const shadeUniforms = { uTawsEye: { value: 0 }, uTawsOn: { value: 0 }, uTawsBand: { value: 0 } };
  // Within own 3D tiles that bring their ground, the coarse terrain goes behind everything else. Behind and not
  // cut out: where the tiles have a gap there is still land and not sky. What lies above the eye is cut out, or a
  // camera over lower tiles would have it as a ceiling.
  const ownGroundUniforms = { uOwnBox: { value: new THREE.Matrix4() }, uOwnY: { value: 0 } };
  terrainMat.defines = { ...terrainMat.defines, OWN_GROUND: 0 };
  const drapeCompile = terrainMat.onBeforeCompile;
  terrainMat.onBeforeCompile = (shader, r) => {
    drapeCompile.call(terrainMat, shader, r);
    Object.assign(shader.uniforms, shadeUniforms, ownGroundUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTawsEye;\nuniform float uTawsOn;\nuniform float uTawsBand;\nuniform mat4 uOwnBox;\nuniform float uOwnY;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        #if OWN_GROUND
          vec3 inOwn = abs((uOwnBox * vec4(vSvtWorld.x, uOwnY, vSvtWorld.z, 1.0)).xyz);
          bool isOwn = max(inOwn.x, max(inOwn.y, inOwn.z)) < 1.0;
          if (isOwn && vSvtWorld.y > cameraPosition.y) discard;
          gl_FragDepth = isOwn ? 0.9999999 : gl_FragCoord.z;
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `if (uTawsOn > 0.5) {
          float rel = vSvtWorld.y - uTawsEye;
          // Red only for ground at or above the aircraft: a drone always flies low over
          // flat land, so a "within N m below" band would paint everything.
          if (rel >= 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.12, 0.10), 0.55);
          else if (uTawsBand > 0.0 && rel > -uTawsBand) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.98, 0.66, 0.08), 0.40);
        }
        #include <emissivemap_fragment>`,
      );
  };

  let terrainMesh: THREE.Mesh | null = null;
  let buildingsMesh: THREE.Mesh | null = null;
  // both sides lit: footprint winding varies between OSM sources
  const buildingsMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const buildingStyle = { uRoofImagery: { value: 1 }, uFacades: { value: 1 } };
  drape.share(buildingsMat, 'vSvtRoof > 0.5 && uRoofImagery > 0.5', (shader) => {
    Object.assign(shader.uniforms, buildingStyle);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRoof;\nattribute vec2 aWall;\nvarying float vSvtRoof;\nvarying vec2 vSvtWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSvtRoof = aRoof;\nvSvtWall = aWall;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSvtRoof;\nvarying vec2 vSvtWall;\nuniform float uRoofImagery;\nuniform float uFacades;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // windows: one row per 3 m floor, one column per 3.5 m of wall, none in the top half metre
        if (uFacades > 0.5 && vSvtRoof < 0.5 && vSvtWall.y > 0.8) {
          vec2 cell = fract(vSvtWall / vec2(3.5, 3.0));
          float win = step(0.22, cell.x) * step(cell.x, 0.78) * step(0.32, cell.y) * step(cell.y, 0.78);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.22, 0.28), win * 0.75);
        }`,
      );
  });
  let grid: ElevationGrid | null = null;
  let lastPose: SvtPose | null = null;
  const placeModel = (h: SceneModelHandle) => {
    if (!grid || !h.loaded) return;
    const g = grid;
    const { x, z } = lonLatToLocal(g, h.entry.origin.lat, h.entry.origin.lng);
    h.holder.position.set(x, models.place(h, (lat, lng) => sampleElevation(g, lat, lng)), z);
    h.holder.visible = true;
  };
  const models = createSceneModelSet({
    parent: scene,
    onLoaded: (h) => {
      placeModel(h);
      opts.onModelsLoaded?.();
    },
    onChange: () => opts.onDirty?.(),
  });
  const placeMeshes = () => {
    for (const h of models.handles()) placeModel(h);
    opts.onDirty?.();
  };
  const bufferSize = new THREE.Vector2();
  const viewportSize = new THREE.Vector2();

  // ─── Terrain-draped reference grid ────────────────────────────────────────
  // Rebuilt from each ElevationGrid in setTerrain so the grid lines ride the
  // hills (a flat plane grid just buries itself in the terrain). Gives the pilot
  // a topographic reference and the lines converge to the horizon = depth cue.
  const GRID_OPACITY = 0.3;
  // Over imagery the reference grid is a distraction, not a depth cue.
  const GRID_OPACITY_DRAPED = 0.12;
  const terrainGridMat = new THREE.LineBasicMaterial({ color: 0xbfe6c8, transparent: true, opacity: GRID_OPACITY, depthWrite: false });
  let terrainGrid: THREE.LineSegments | null = null;
  let clearanceM = NaN;

  // ─── World-scale 3D Tiles (Google Photorealistic / custom agency URL) ─────
  let worldTiles: Svt3dTilesLayer | null = null;
  let worldTilesSourceKey = '';
  let worldTilesConfig: Svt3dTilesSceneConfig | null = null;
  let worldTilesHasVisible = false;
  // An own tileset may hold the land with everything on it, or only houses to stand on the terrain model.
  let ownGround = false;
  let ownGroundCheckAt = 0;
  let floorGround = NaN;
  let floorTarget = NaN;
  let floorAt = 0;
  const ownCentre = new THREE.Vector3();

  const setOwnGround = (has: boolean) => {
    if (has === ownGround) return;
    ownGround = has;
    floorGround = NaN;
    surfaceCache.clear();
    opts.onOwnGround?.(has);
  };

  /** Height of the own tiles straight below or above a point, NaN where there are none. */
  const tileHeightAt = (x: number, z: number, dem: number): number => {
    if (!worldTiles) return NaN;
    rayOrigin.set(x, dem + 600, z);
    rayDir.set(0, -1, 0);
    obstacleRay.set(rayOrigin, rayDir);
    obstacleRay.near = 0;
    obstacleRay.far = 1200;
    return obstacleRay.intersectObjects([worldTiles.object], true)[0]?.point.y ?? NaN;
  };

  /** Land has no gaps: with the tiles everywhere around the aircraft it is land, with a gap between houses it is not. */
  const checkOwnGround = (now: number) => {
    if (ownGround || !grid || !lastPose || worldTilesConfig?.mode !== 'custom' || !worldTilesHasVisible || now - ownGroundCheckAt < 2000) return;
    ownGroundCheckAt = now;
    const c = lonLatToLocal(grid, lastPose.lat, lastPose.lon);
    const dem = sampleElevation(grid, lastPose.lat, lastPose.lon);
    let gaps = 0;
    for (let i = 0; i < 17; i++) {
      const r = i === 0 ? 0 : i < 9 ? 15 : 45;
      const a = (i * Math.PI) / 4 + (i < 9 ? 0 : Math.PI / 8);
      if (Number.isNaN(tileHeightAt(c.x + r * Math.cos(a), c.z + r * Math.sin(a), dem)) && ++gaps > 1) return;
    }
    setOwnGround(true);
    syncLayerVisibility();
    opts.onDirty?.();
  };

  const syncLayerVisibility = () => {
    const behind = ownGround && worldTilesHasVisible && !!worldTiles?.footprint(ownGroundUniforms.uOwnBox.value, ownCentre);
    ownGroundUniforms.uOwnY.value = ownCentre.y;
    if (terrainMat.defines!.OWN_GROUND !== (behind ? 1 : 0)) {
      terrainMat.defines!.OWN_GROUND = behind ? 1 : 0;
      terrainMat.needsUpdate = true;
    }
    const hideBaseTerrain = worldTilesConfig?.mode === 'google' && worldTilesHasVisible;
    const hideOsmBuildings = worldTilesConfig !== null && (worldTilesConfig.mode === 'google' || worldTilesHasVisible);
    if (terrainMesh) terrainMesh.visible = !hideBaseTerrain;
    if (terrainGrid) terrainGrid.visible = !hideBaseTerrain && !behind;
    if (buildingsMesh) buildingsMesh.visible = !hideOsmBuildings;
    fog.near = worldTilesHasVisible ? TILES_FOG_START : FOG_START;
    fog.far = worldTilesHasVisible ? TILES_FOG_END : FOG_END;
    // Cap Retina pixelRatio at 1.25 while 3D Tiles are active to keep fill-rate light.
    // to cut GPU fill-rate by ~61% on Retina laptops while staying sharp.
    const targetPr = Math.min(window.devicePixelRatio, worldTilesConfig !== null ? 1.25 : 2);
    if (renderer.getPixelRatio() !== targetPr) renderer.setPixelRatio(targetPr);
  };

  const anchorWorldTiles = () => {
    if (!worldTiles || !worldTilesConfig || !grid) return;
    worldTiles.setAnchor(
      grid.centerLat,
      grid.centerLon,
      worldTilesConfig.geoidUndulationM,
      worldTilesConfig.heightOffsetM,
    );
  };


  return {
    resize(width: number, height: number) {
      if (width <= 0 || height <= 0) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },

    setTerrain(geometry: THREE.BufferGeometry, nextGrid: ElevationGrid) {
      if (terrainMesh) {
        scene.remove(terrainMesh);
        terrainMesh.geometry.dispose();
      }
      terrainMesh = new THREE.Mesh(geometry, terrainMat);
      terrainMesh.frustumCulled = false;
      scene.add(terrainMesh);
      grid = nextGrid;

      // Rebuild the draped reference grid so it conforms to (rides) the new
      // terrain surface instead of hovering as a flat plane.
      if (terrainGrid) { scene.remove(terrainGrid); terrainGrid.geometry.dispose(); }
      terrainGrid = new THREE.LineSegments(buildTerrainGridGeometry(nextGrid), terrainGridMat);
      terrainGrid.frustumCulled = false;
      terrainGrid.renderOrder = 1;
      scene.add(terrainGrid);
      placeMeshes();
      anchorWorldTiles();
      syncLayerVisibility();
    },

    setMeshes(entries: SceneMeshEntry[]) {
      models.setEntries(entries);
      placeMeshes();
    },

    modelRadius(key: string) {
      return models.radiusOf(key);
    },

    setBuildings(geometry: THREE.BufferGeometry | null) {
      if (buildingsMesh) {
        scene.remove(buildingsMesh);
        buildingsMesh.geometry.dispose();
        buildingsMesh = null;
      }
      if (!geometry) return;
      buildingsMesh = new THREE.Mesh(geometry, buildingsMat);
      scene.add(buildingsMesh);
      syncLayerVisibility();
    },
    setBuildingStyle(style) {
      buildingStyle.uRoofImagery.value = style.roofImagery ? 1 : 0;
      buildingStyle.uFacades.value = style.facades ? 1 : 0;
    },
    setWorld3dTiles(config) {
      const nextKey = config
        ? `${config.mode}|${config.apiKey ?? ''}|${config.customUrl ?? ''}|${config.customAttribution ?? ''}`
        : '';
      worldTilesConfig = config;
      if (!config) {
        if (worldTiles) {
          scene.remove(worldTiles.object);
          worldTiles.dispose();
          worldTiles = null;
        }
        worldTilesSourceKey = '';
        worldTilesHasVisible = false;
        setOwnGround(false);
        syncLayerVisibility();
        opts.onWorld3dTilesState?.({ status: 'idle', hasVisibleTiles: false, attribution: '' });
        opts.onDirty?.();
        return;
      }
      if (nextKey !== worldTilesSourceKey) {
        if (worldTiles) {
          scene.remove(worldTiles.object);
          worldTiles.dispose();
          worldTiles = null;
        }
        worldTilesSourceKey = nextKey;
        worldTilesHasVisible = false;
        setOwnGround(false);
        worldTiles = createSvt3dTilesLayer(
          { ...config, maxAnisotropy: renderer.capabilities.getMaxAnisotropy() },
          {
            onChange: () => opts.onDirty?.(),
            onStateChange: (st) => {
              worldTilesHasVisible = st.hasVisibleTiles;
              syncLayerVisibility();
              opts.onWorld3dTilesState?.(st);
              opts.onDirty?.();
            },
          },
        );
        scene.add(worldTiles.object);
      } else if (worldTiles) {
        worldTiles.setQuality(config.quality);
      }
      anchorWorldTiles();
      syncLayerVisibility();
      opts.onDirty?.();
    },
    setDrape(rings: DrapeRing[] | null) {
      drape.setDrape(rings, renderer);
      terrainGridMat.opacity = drape.hasDrape() ? GRID_OPACITY_DRAPED : GRID_OPACITY;
    },

    setPose(pose: SvtPose) {
      const local = grid ? lonLatToLocal(grid, pose.lat, pose.lon) : { x: 0, z: 0 };
      let groundElev = grid ? sampleElevation(grid, pose.lat, pose.lon) : 0;
      if (grid && ownGround && worldTilesHasVisible) {
        // Rays into the tiles are costly, so five a second, and the height glides between them.
        const now = performance.now();
        if (now - floorAt > 200) {
          floorAt = now;
          const h = tileHeightAt(local.x, local.z, groundElev);
          floorTarget = Number.isNaN(h) ? groundElev : h;
        }
        floorGround = Number.isNaN(floorGround) || Math.abs(floorTarget - floorGround) > 20 ? floorTarget : floorGround + (floorTarget - floorGround) * 0.15;
        groundElev = floorGround;
      }
      clearanceM = grid ? pose.eyeMsl - groundElev : NaN;
      lastPose = pose;
      camera.position.set(local.x, Math.max(pose.eyeMsl, groundElev + (pose.eyeFloorM ?? MIN_EYE_M)), local.z);
      camera.rotation.set(pose.pitchDeg * DEG, -pose.headingDeg * DEG, -pose.rollDeg * DEG);
      // Keep the sky dome centred on the camera so it never crosses the far plane.
      sky.position.copy(camera.position);
    },

    getFov() {
      return camera.fov;
    },

    getClearanceM() {
      return clearanceM;
    },

    terrainMslAt(lat: number, lon: number) {
      if (!grid) return null;
      const { x, z } = lonLatToLocal(grid, lat, lon);
      if (Math.abs(x) > grid.halfSizeM || Math.abs(z) > grid.halfSizeM) return null;
      return sampleElevation(grid, lat, lon);
    },

    surfaceMslAt(lat: number, lon: number) {
      if (!grid) return null;
      const p = lonLatToLocal(grid, lat, lon);
      if (Math.abs(p.x) > grid.halfSizeM || Math.abs(p.z) > grid.halfSizeM) return null;
      const dem = sampleElevation(grid, lat, lon);
      if (!worldTiles || !worldTilesHasVisible) return dem;
      // Rays into the tile meshes are costly and paths sample densely: reuse a hit for 2 s.
      const key = `${Math.round(p.x)},${Math.round(p.z)}`;
      const now = performance.now();
      const hitCached = surfaceCache.get(key);
      if (hitCached && now - hitCached.t < 2000) return hitCached.h;
      const tile = tileHeightAt(p.x, p.z, dem);
      const h = Number.isNaN(tile) ? dem : tile;
      if (surfaceCache.size > 5000) surfaceCache.clear();
      surfaceCache.set(key, { h, t: now });
      return h;
    },

    ownGroundLiftAt(lat: number, lon: number) {
      if (!ownGround) return 0;
      if (!grid || !worldTilesHasVisible) return null;
      const p = lonLatToLocal(grid, lat, lon);
      if (Math.abs(p.x) > grid.halfSizeM || Math.abs(p.z) > grid.halfSizeM) return null;
      const dem = sampleElevation(grid, lat, lon);
      const h = tileHeightAt(p.x, p.z, dem);
      return Number.isNaN(h) ? null : h - dem;
    },

    assessTerrain(vN: number, vE: number, vUp: number) {
      if (!grid || !lastPose) return { level: 'none', seconds: NaN };
      return assessTerrain(grid, lastPose.lat, lastPose.lon, lastPose.eyeMsl - (lastPose.liftM ?? 0), vN, vE, vUp);
    },

    setTerrainShade(eyeMsl: number, cautionBand: boolean | number = false) {
      // The amber band shows only while the look-ahead has a caution or warning up.
      shadeUniforms.uTawsBand.value = typeof cautionBand === 'number' ? Math.max(0, cautionBand) : cautionBand ? TAWS_CAUTION_M : 0;
      shadeUniforms.uTawsOn.value = Number.isFinite(eyeMsl) ? 1 : 0;
      if (Number.isFinite(eyeMsl)) shadeUniforms.uTawsEye.value = eyeMsl;
    },

    hasTerrain() {
      return terrainMesh !== null;
    },

    getObstacleSource(): SvtObstacleSource {
      if (!grid) return 'none';
      if (worldTiles && worldTilesHasVisible) return 'google-3d';
      if (buildingsMesh) return 'osm-dem';
      if (terrainMesh) return 'dem';
      return 'none';
    },

    probeObstacleRay(from, to): SvtObstacleRayResult {
      if (!grid) return { source: 'none', hitDistanceM: null };
      let source: SvtObstacleSource = 'none';
      let targets: THREE.Object3D[] = [];
      let recursive = false;
      if (worldTiles && worldTilesHasVisible) {
        source = 'google-3d';
        targets = [worldTiles.object];
        recursive = true;
      } else if (buildingsMesh) {
        source = 'osm-dem';
        targets = terrainMesh ? [buildingsMesh, terrainMesh] : [buildingsMesh];
      } else if (terrainMesh) {
        source = 'dem';
        targets = [terrainMesh];
      } else {
        return { source: 'none', hitDistanceM: null };
      }
      const p0 = lonLatToLocal(grid, from.lat, from.lon);
      const p1 = lonLatToLocal(grid, to.lat, to.lon);
      const datumShift = lastPose && Number.isFinite(lastPose.eyeMsl) && Number.isFinite(lastPose.altMsl)
        ? lastPose.eyeMsl - lastPose.altMsl
        : 0;
      rayOrigin.set(p0.x, from.altMsl + datumShift, p0.z);
      rayTarget.set(p1.x, to.altMsl + datumShift, p1.z);
      rayDir.subVectors(rayTarget, rayOrigin);
      const dist = rayDir.length();
      if (!Number.isFinite(dist) || dist < 2) return { source, hitDistanceM: null };
      rayDir.divideScalar(dist);
      obstacleRay.set(rayOrigin, rayDir);
      obstacleRay.near = 1.5;
      obstacleRay.far = dist;
      const hits = obstacleRay.intersectObjects(targets, recursive);
      return { source, hitDistanceM: hits.length > 0 ? hits[0]!.distance : null };
    },

    render() {
      if (contextLost) return;
      renderer.getSize(viewportSize);
      if (viewportSize.x <= 0 || viewportSize.y <= 0) return;
      camera.updateMatrixWorld();
      renderer.getDrawingBufferSize(bufferSize);
      models.update(camera, bufferSize.x, bufferSize.y);
      // Pass drawing-buffer (device) pixels so Retina displays resolve full 3D Tiles detail.
      worldTiles?.update(camera, bufferSize.x, bufferSize.y);
      renderer.render(scene, camera);
      checkOwnGround(performance.now());
    },

    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      drape.dispose();
      models.dispose();
      if (worldTiles) {
        scene.remove(worldTiles.object);
        worldTiles.dispose();
        worldTiles = null;
      }
      if (terrainMesh) {
        terrainMesh.geometry.dispose();
        terrainMesh = null;
      }
      terrainMat.dispose();
      buildingsMesh?.geometry.dispose();
      buildingsMat.dispose();
      if (terrainGrid) terrainGrid.geometry.dispose();
      terrainGridMat.dispose();
      skyGeom.dispose();
      skyMat.dispose();
      releaseWebGl(renderer);
    },
  };
}
