import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { HousingItem, HousingPart, HousingScreen } from '../../../shared/instrument-display-types';
import { housingFile } from '../instrument-displays/display-api';

export const v3 = (a: number[]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

/** A one-sided plane just in front of the glass: the housing hides it from behind like the real screen. */
export function faceMesh(s: HousingScreen): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const right = v3(s.right).normalize(); const up = v3(s.up).normalize(); const out = new THREE.Vector3().crossVectors(right, up).normalize();
  const geo = s.round ? new THREE.CircleGeometry(s.w / 2, 72) : new THREE.PlaneGeometry(s.w, s.h);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.FrontSide, toneMapped: false }));
  mesh.position.copy(v3(s.center).addScaledVector(out, 0.15));
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, out));
  return mesh;
}

const arrayOf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** The printed parts, the display and the board of an item, in their colours. */
export async function loadHousing(item: HousingItem, extra: HousingPart[] = []): Promise<THREE.Object3D[]> {
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const part = (p: HousingPart) => ({ file: `${item.dir}/${p.file}`, color: p.color, rough: 0.55, name: p.name, opacity: 1 });
  const files = [...[...item.parts, ...(item.metal ?? []), ...extra].map(part), ...item.models.map((m) => ({ file: m.file, color: m.color, rough: 0.4, name: m.name, opacity: m.opacity ?? 1 }))];
  const all = await Promise.all(files.map(async (f) => {
    const bytes = await housingFile(f.file.replace(/\.stl$/i, '.glb'));
    const gltf = bytes ? await loader.parseAsync(arrayOf(bytes), '').catch(() => null) : null;
    let model: THREE.Object3D | null = gltf?.scene ?? null;
    if (!model) { const stl = await housingFile(f.file.replace(/\.glb$/i, '.stl')); model = stl ? new THREE.Mesh(new STLLoader().parse(arrayOf(stl))) : null; }
    if (!model) return null;
    const see = f.opacity < 1;
    const material = new THREE.MeshStandardMaterial({ color: f.color, roughness: f.rough, metalness: 0.05, flatShading: true, transparent: see, opacity: f.opacity, depthWrite: !see });
    model.userData = { name: f.name, ghost: see };
    model.traverse((o) => { if (o instanceof THREE.Mesh) o.material = material; });
    return model;
  }));
  return all.filter((m): m is THREE.Object3D => !!m);
}

export function disposeScene(scene: THREE.Scene): void {
  scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
}
