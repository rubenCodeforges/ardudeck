import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import type { HousingItem } from '../../../shared/instrument-display-types';
import { mounted } from '../cockpit/display-modules';
import { drawPicture } from '../cockpit/faces';
import { flightAt } from '../cockpit/flight';
import { HOUSING_LOOK, type Shown } from './housing-model';
import { disposeScene, faceMesh, loadHousing } from './housing-scene';

const W = 720; const H = 480;
/** The moment of the sample flight every picture shows. */
const MOMENT_S = 17;
const SCREEN_SCALE = 2;

function screenTexture(p: Shown, module: string): THREE.CanvasTexture {
  const on = mounted({ type: module, rot: p.rot });
  const canvas = document.createElement('canvas'); canvas.width = on.w * SCREEN_SCALE; canvas.height = on.h * SCREEN_SCALE;
  const c = canvas.getContext('2d')!; c.scale(SCREEN_SCALE, SCREEN_SCALE);
  drawPicture(c, { face: p.face, areas: p.areas, look: HOUSING_LOOK }, on.w, on.h, flightAt(MOMENT_S), on.round);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

function backdrop(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 256; const c = canvas.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, '#d5dae2'); g.addColorStop(0.45, '#e4e8ee'); g.addColorStop(1, '#eef1f5'); c.fillStyle = g; c.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}

/** The housing on a light floor with its instrument lit, like the pictures of the cockpits. */
async function render(item: HousingItem, pictures: Shown[]): Promise<string | null> {
  const [models] = await Promise.all([loadHousing(item), ...['700 12px "B612 Mono"', '700 12px B612'].map((f) => document.fonts.load(f))]);
  if (!models.length) return null;
  const scene = new THREE.Scene(); const box = new THREE.Box3(); const textures: THREE.Texture[] = [backdrop()]; scene.background = textures[0]!;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(W, H, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    for (const m of models) { m.traverse((o) => { o.castShadow = true; o.receiveShadow = true; }); scene.add(m); box.expandByObject(m); }
    item.screens.forEach((s, i) => {
      const mesh = faceMesh(s); const p = pictures[i];
      if (p) { const tex = screenTexture(p, s.module); textures.push(tex); mesh.material.map = tex; mesh.material.color.set(0xffffff); }
      scene.add(mesh);
    });
    const center = box.getCenter(new THREE.Vector3()); const radius = box.getSize(new THREE.Vector3()).length() / 2; const floor = box.min.z - 0.05;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(radius * 40, radius * 40), new THREE.ShadowMaterial({ opacity: 0.28 })); plane.position.set(center.x, center.y, floor); plane.receiveShadow = true; scene.add(plane);
    const grid = new THREE.GridHelper(radius * 40, 80, 0xaeb7c4, 0xaeb7c4); grid.rotation.x = Math.PI / 2; grid.position.set(center.x, center.y, floor); (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.45; scene.add(grid);
    scene.fog = new THREE.Fog(0xe4e8ee, radius * 5, radius * 14);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.copy(center).add(new THREE.Vector3(1.2, -1, 2.4).multiplyScalar(radius * 2)); key.target.position.copy(center); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 6; key.shadow.bias = -0.0006; key.shadow.normalBias = 0.3; const cam = key.shadow.camera; cam.left = cam.bottom = -radius * 2.5; cam.right = cam.top = radius * 2.5; cam.near = radius * 0.1; cam.far = radius * 14; scene.add(key, key.target);
    const front = new THREE.DirectionalLight(0xffffff, 1.6); front.position.copy(center).add(new THREE.Vector3(3, 0.6, 0.8).multiplyScalar(radius)); front.target.position.copy(center); scene.add(front, front.target);
    const camera = new THREE.PerspectiveCamera(28, W / H, radius / 50, radius * 60); camera.up.set(0, 0, 1);
    camera.position.copy(center).addScaledVector(new THREE.Vector3(1, 0.5, 0.34).normalize(), (radius / Math.sin(THREE.MathUtils.degToRad(14))) * 0.98); camera.lookAt(center);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/webp', 0.92);
  } finally {
    disposeScene(scene); textures.forEach((x) => x.dispose()); renderer.dispose(); renderer.forceContextLoss();
  }
}

const done = new Map<string, Promise<string | null>>();
/** One at a time: a browser window only has a few WebGL contexts. */
let last: Promise<unknown> = Promise.resolve();
function pictureOf(item: HousingItem, pictures: Shown[]): Promise<string | null> {
  const key = JSON.stringify([item.id, pictures]);
  const known = done.get(key); if (known) return known;
  const next = last.then(() => render(item, pictures)).catch(() => null); last = next; done.set(key, next);
  return next;
}

/** True once the element has been on screen. */
function useSeen(): [RefObject<HTMLDivElement>, boolean] {
  const ref = useRef<HTMLDivElement>(null); const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el || seen) return;
    const watch = new IntersectionObserver((on) => { if (on.some((e) => e.isIntersecting)) setSeen(true); });
    watch.observe(el); return () => watch.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** The picture of an item: a cockpit's own, a housing drawn with the user's instrument once the frame it goes in comes into view. Undefined until it is drawn. */
export function useHousingPicture(item: HousingItem | undefined, pictures: Shown[]): { frame: RefObject<HTMLDivElement>; picture: string | null | undefined } {
  const [frame, seen] = useSeen();
  const [url, setUrl] = useState<string | null | undefined>(undefined); const housing = item?.kind === 'housing' ? item : null; const key = housing && JSON.stringify([housing.id, pictures]);
  useEffect(() => {
    if (!housing || !seen) return;
    let alive = true; setUrl(undefined);
    void pictureOf(housing, pictures).then((u) => { if (alive) setUrl(u ?? housing.thumb); });
    return () => { alive = false; };
  }, [key, seen]);
  return { frame, picture: housing ? url : item?.thumb };
}
