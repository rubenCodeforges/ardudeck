import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Loader2, RotateCcw, Eye } from 'lucide-react';
import type { HousingItem } from '../../../shared/instrument-display-types';
import { Face } from '../cockpit/parts';
import { mounted } from '../cockpit/display-modules';
import type { BearingId } from '../cockpit/flight';
import type { LookId } from '../cockpit/looks';
import type { Colors } from '../cockpit/schemes';
import type { Shown } from './housing-model';
import type { Stage } from './mount-steps';
import { disposeScene, faceMesh, loadHousing, v3 } from './housing-scene';

/** Pixels across each face picture; the screen shows it as a texture. */
const FACE_PX = 240;

/** One light grey for a whole mount (charcoal is lost on the dark theme), so only a step's new parts stand out. */
const MARK = 0xf97316; const BEFORE = 0x8b93a3; const WHOLE = 0xaab3c2;

interface Scene { models: THREE.Object3D[]; renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; scene: THREE.Scene; box: THREE.Box3 }

/** Shows one fit guide step, or with none the whole item, and returns what to frame. */
function applyStage(models: THREE.Object3D[], stage: Stage | undefined): THREE.Box3 {
  const box = new THREE.Box3();
  for (const m of models) {
    const { name, ghost } = m.userData as { name: string; ghost: boolean };
    const marked = !!stage?.mark.some((x) => name.startsWith(x));
    m.visible = ghost
      ? !stage || (name.startsWith('Phone') ? stage.phone : stage.radio)
      : stage ? marked || stage.show.some((x) => name.startsWith(x)) : !name.startsWith('Fit gauge'); // i18n-exempt: part names in the model file
    if (!ghost) m.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.MeshStandardMaterial).color.set(!stage ? WHOLE : marked ? MARK : BEFORE); });
    // A step is framed on its printed parts, not on the whole radio.
    if (m.visible && (!stage || !ghost)) box.expandByObject(m);
  }
  return box;
}

/** The printed model with its displays, orbit and zoom; each screen shows its instrument, animated. */
export function Housing3D({ item, pictures, look, colors, pointers, stage }: { item: HousingItem; pictures: Shown[]; look?: LookId; /** Left out, the user's own. */ colors?: Colors | null; /** Left out, the user's own. */ pointers?: readonly BearingId[]; /** Phone mounts: the fit guide step to show. */ stage?: Stage }): JSX.Element {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const ref = useRef<Scene | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Openings without a display: there one looks at the print behind. */
  const empty = useRef<boolean[]>([]); empty.current = item.screens.map((_, i) => !!pictures[i]?.empty);
  const holders = useMemo(() => item.screens.map(() => document.createElement('div')), [item]);

  useEffect(() => {
    const el = host.current; if (!el) return;
    setState('loading');
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 1, 5000); camera.up.set(0, 0, 1);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.domElement.className = 'absolute left-0 top-0';
    el.append(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(300, 200, 400); scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6); fill.position.set(-300, -250, 150); scene.add(fill);
    const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = 0.12;
    const box = new THREE.Box3();
    const loaded: THREE.Object3D[] = [];
    ref.current = { models: loaded, renderer, camera, controls, scene, box };

    const faces = item.screens.map((s) => { const m = faceMesh(s); scene.add(m); return { mesh: m, tex: null as THREE.CanvasTexture | null }; });
    /** Each face is drawn on its own canvas by the cockpit pictures; the texture follows it every frame. */
    const paintFaces = () => faces.forEach((f, i) => {
      f.mesh.visible = !empty.current[i]; if (!f.mesh.visible) return;
      if (f.tex) { f.tex.needsUpdate = true; return; }
      const canvas = holders[i]?.querySelector('canvas'); if (!canvas) return;
      f.tex = new THREE.CanvasTexture(canvas); f.tex.colorSpace = THREE.SRGBColorSpace; f.tex.anisotropy = 4;
      f.mesh.material.map = f.tex; f.mesh.material.color.set(0xffffff); f.mesh.material.needsUpdate = true;
    });

    let alive = true;
    const gauges = (item.spares ?? []).filter((p) => p.name.startsWith('Fit gauge')); // i18n-exempt: part names in the model file
    void loadHousing(item, gauges).then((models) => {
      if (!alive) return;
      for (const m of models) { scene.add(m); loaded.push(m); }
      if (item.kind === 'mount') box.copy(applyStage(models, stage));
      else for (const m of models) box.expandByObject(m);
      if (box.isEmpty()) { setState('failed'); return; }
      frame(item.kind === 'cockpit' ? 'pilot' : 'front'); setState('ready');
    });

    const resize = () => { const w = el.clientWidth; const h = el.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); };
    const observer = new ResizeObserver(resize); observer.observe(el); resize();
    let raf = 0;
    const loop = () => { controls.update(); paintFaces(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => {
      alive = false; cancelAnimationFrame(raf); observer.disconnect(); controls.dispose();
      faces.forEach((f) => f.tex?.dispose());
      disposeScene(scene);
      renderer.dispose(); el.replaceChildren(); ref.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  useEffect(() => {
    const s = ref.current; if (!s || state !== 'ready' || item.kind !== 'mount') return;
    s.box.copy(applyStage(s.models, stage)); frame('front');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, state]);

  /** Back to the first view: the front three-quarter for a housing, the pilot's seat for a cockpit. */
  function frame(view: 'front' | 'pilot'): void {
    const s = ref.current; if (!s || s.box.isEmpty()) return;
    const center = s.box.getCenter(new THREE.Vector3()); const radius = s.box.getSize(new THREE.Vector3()).length() / 2;
    const fit = Math.min(s.camera.fov, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2)) * s.camera.aspect)));
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(fit / 2))) * (stage ? 1.6 : 1.15);
    const eye = item.eye;
    const dir = view === 'pilot' && eye ? v3(eye.pos).sub(center).normalize()
      : item.kind === 'cockpit' ? new THREE.Vector3(-1, 0.55, 0.45).normalize() : new THREE.Vector3(1, 0.6, 0.35).normalize();
    s.camera.position.copy(center).addScaledVector(dir, dist); s.controls.target.copy(center);
    s.controls.minDistance = radius * 0.6; s.controls.maxDistance = radius * 8; s.camera.near = radius / 50; s.camera.far = radius * 40; s.camera.updateProjectionMatrix(); s.controls.update();
  }

  return (
    <div className="relative h-full min-h-[360px] overflow-hidden rounded-xl border border-subtle bg-gradient-to-b from-surface-raised to-surface-input">
      <div ref={host} className="absolute inset-0 cursor-grab active:cursor-grabbing" />
      {item.screens.map((s, i) => {
        const p = pictures[i]; if (!p?.face || p.empty) return null;
        return createPortal(<Face type={mounted({ type: s.module, rot: p.rot })} face={p.face} areas={p.areas} width={FACE_PX} look={look} colors={item.kind === 'housing' ? null : colors} />, holders[i]!, `${item.id}-${i}`);
      })}
      {state === 'loading' && <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-content-secondary"><Loader2 className="h-4 w-4 animate-spin" />{t('housings:view.loading')}</div>}
      {state === 'failed' && <div className="absolute inset-0 flex items-center justify-center text-xs text-content-secondary">{t('housings:view.failed')}</div>}
      <div className="absolute bottom-2 right-2 flex gap-1.5">
        {item.eye && <button type="button" onClick={() => frame('pilot')} className="flex items-center gap-1 rounded-md border border-subtle bg-surface/90 px-2 py-1 text-[11px] text-content-secondary hover:text-content"><Eye className="h-3.5 w-3.5" />{t('housings:view.pilot')}</button>}
        <button type="button" onClick={() => frame('front')} className="flex items-center gap-1 rounded-md border border-subtle bg-surface/90 px-2 py-1 text-[11px] text-content-secondary hover:text-content"><RotateCcw className="h-3.5 w-3.5" />{t('housings:view.reset')}</button>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-[10px] text-content-tertiary">{t('housings:view.hint')}</div>
    </div>
  );
}
