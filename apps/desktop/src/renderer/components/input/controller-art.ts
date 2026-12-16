import type { TFunction } from 'i18next';
import type { ControllerDrawing, PartConfig } from '../../input/controller-config';
import type { Part } from '../../input/controllers/types';
import { positionOf } from '../../input/input-engine';
import type { LayoutId } from '../../input/input-catalog';

// One file per drawn model, loaded when it is first shown.
const FILES = import.meta.glob<string>('../../input/controllers/art/*.svg', { query: '?raw', import: 'default' });

/** Captions inside the pictures are written as {{key}}. */
const captions = (svg: string, t: TFunction): string => svg.replace(/\{\{(\w+)\}\}/g, (_, k: string) => t(`input:art.${k}`));

export async function loadArt(d: ControllerDrawing, layout: LayoutId, t: TFunction): Promise<string> {
  if (d.art !== null) return captions(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${d.viewBox}">${d.art}</svg>`, t);
  return captions((await FILES[`../../input/controllers/art/${layout}.svg`]?.()) ?? '', t);
}

type Read = (id: string) => number;
export type Follow = (p: Part) => [number, number];

const move = (el: Element | null | undefined, transform: string): void => el?.setAttribute('transform', transform);
const num = (el: Element | null | undefined, name: string): number => Number(el?.getAttribute(`data-${name}`) ?? 0);
const at = (el: Element, name: string): string => el.getAttribute(`data-${name}`) ?? '';

const GEAR_SPOTS = [[505, 112], [465, 66], [465, 158], [505, 66], [505, 158], [545, 66], [545, 158], [562, 158]];
const WHEEL_CENTRE = [205, 205] as const;

function turned(x: number, y: number, degrees: number, cx: number, cy: number): [number, number] {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

/** Moves the picture to where the real controls are. Returns how label lines follow the parts that travelled, or null. */
export function poseArt(root: Element, drawing: ControllerDrawing, layout: LayoutId, els: Map<string, Element>, read: Read): Follow | null {
  for (const p of drawing.parts) {
    const e = els.get(p.id);
    if (!e) continue;
    const v = read(p.id);
    const side = p.x < 320 ? -1 : 1;
    if (p.kind === 's3' || p.kind === 's2') {
      const q = p.kind === 's3' ? positionOf('s3', v) - 1 : positionOf('s2', v) * 2 - 1;
      move(e.querySelector('.tg'), `translate(0 ${q * 6})`);
      const bat = e.querySelector('.bat');
      if (bat) move(bat, `translate(${at(bat, 'o')}) scale(1 ${q < 0 ? 1 : q > 0 ? -0.45 : 0.55})`);
      const sx = e.querySelector('.slx');
      if (sx) move(sx, `translate(${-q * num(sx, 't')} 0)`);
      const sy = e.querySelector('.sly');
      if (sy) move(sy, `translate(0 ${q * num(sy, 't')})`);
      const lever = e.querySelector('.lv');
      if (lever) move(lever, `rotate(${side * q * 11} ${at(lever, 'o')})`);
    } else if (p.kind === 's6') {
      const pos = positionOf('s6', v);
      e.querySelectorAll<SVGElement>('.six').forEach((x) => { x.style.fill = num(x, 'i') === pos ? '#3b82f6' : ''; });
    } else if (p.kind === 'bt') {
      move(e.querySelector('.trg'), v > 0.5 ? 'translate(12 0)' : '');
      const lever = e.querySelector('.lv');
      if (lever) move(lever, `rotate(${side * (v > 0.5 ? 16 : 0)} ${at(lever, 'o')})`);
    } else if (p.kind === 'pd') {
      const q = e.querySelector('.pv');
      move(q, `translate(0 ${Math.max(0, v) * (num(q, 't') || 16)})`);
    } else if (p.kind === 'gr') {
      const [gx, gy] = GEAR_SPOTS[v] ?? GEAR_SPOTS[0]!;
      move(e.querySelector('.gk'), `translate(${gx! - 505} ${gy! - 112})`);
    } else if (p.kind === 'ax') {
      const mvx = e.querySelector('.mvx');
      if (mvx) move(mvx, `translate(${v * (num(mvx, 't') || 52)} 0)`);
      const tg2 = e.querySelector('.tg2');
      if (tg2) move(tg2, `rotate(${v * -13} ${at(tg2, 'o')})`);
      move(e.querySelector('.rt3'), `rotate(${v * 100})`);
      const dial = e.querySelector('.rt');
      if (dial) move(dial, `rotate(${v * 140} ${at(dial, 'o')})`);
      const mvy = e.querySelector('.mvy');
      if (mvy) move(mvy, `translate(0 ${v * (num(mvy, 't') || (p.id === 'sl' ? 20 : 9))})`);
    }
  }

  root.querySelectorAll('.ctl[data-s]').forEach((e) => {
    const [a, b] = at(e, 's').split(' ');
    const r = num(e, 'r');
    const x = read(a!);
    const y = read(b!) * (drawing.tx ? -1 : 1);
    move(e.querySelector('.mv'), `translate(${x * r * 0.5} ${y * r * 0.5})`);
    const shaft = e.querySelector('.sh');
    if (shaft) {
      shaft.setAttribute('x2', String(Number(shaft.getAttribute('x1')) + x * r * 0.5));
      shaft.setAttribute('y2', String(Number(shaft.getAttribute('y1')) + y * r * 0.5));
      move(e.querySelector('.dr'), `translate(0 ${y * r * 0.14})`);
    }
  });
  root.querySelectorAll('.dome').forEach((d) => {
    const [u, r, dn, l] = at(d, 'h').split(' ').map((i) => (read(i) > 0.5 ? 1 : 0)) as [number, number, number, number];
    const pressed = at(d, 'm') && read(at(d, 'm')) > 0.5;
    move(d, `translate(${(r - l) * 7} ${(dn - u) * 7 + (pressed ? 3 : 0)})`);
  });

  const head = root.querySelector('.head');
  if (head) move(head, `translate(${read('x') * 16} ${read('y') * 16}) rotate(${read('tw') * 13} 320 262)`);
  const wheel = root.querySelector('.whl');
  if (wheel) {
    const turn = read('st') * 120;
    move(wheel, `rotate(${turn} ${WHEEL_CENTRE[0]} ${WHEEL_CENTRE[1]})`);
    return (p) => turned(p.x, p.y, turn, WHEEL_CENTRE[0], WHEEL_CENTRE[1]);
  }
  const throttle = root.querySelector('.thr');
  if (throttle) {
    const e = read('tl') * 52;
    move(throttle, `translate(${-e * 0.9} ${e * 0.28})`);
    return (p) => (p.rot === 'T' ? [p.x - e * 0.9, p.y + e * 0.28] : [p.x, p.y]);
  }
  if (layout === 'ws') {
    const x = read('x') * 7;
    const y = read('y');
    move(root.querySelector('.grip'), `translate(0 ${y * 14}) rotate(${x} 424 1000)`);
    move(root.querySelector('.prof'), `rotate(${y * 7} 288 780)`);
    return (p) => {
      if (p.rot !== 'G') return turned(p.x, p.y, y * 7, 835 + 288 * 0.68, 70 + 780 * 0.68);
      const q = turned(p.x, p.y, x, 424, 1000);
      return [q[0], q[1] + y * 14];
    };
  }
  if (layout === 'wt') {
    const left = read('tl') * 38;
    const right = read('tr') * 38;
    move(root.querySelector('.lvL'), `translate(0 ${left})`);
    move(root.querySelector('.lvR'), `translate(0 ${right})`);
    return (p) => [p.x, p.y + (p.rot === 'L' ? left : p.rot === 'R' ? right : 0)];
  }
  if (layout === 'rp') {
    const d = read('rd') * 26;
    move(root.querySelector('.pdl'), `translate(0 ${d})`);
    move(root.querySelector('.pdr'), `translate(0 ${-d})`);
  }
  return null;
}

/** Labels start on the side nearer their control, top to bottom. */
export function splitLabels(parts: readonly Part[]): [string[], string[]] {
  const left: Part[] = [];
  const right: Part[] = [];
  for (const p of [...parts].sort((a, b) => a.x - b.x)) (p.x < 318 ? left : p.x > 322 ? right : left.length <= right.length ? left : right).push(p);
  while (left.length > right.length + 1) right.push(left.pop()!);
  while (right.length > left.length + 1) left.push(right.shift()!);
  const ids = (l: Part[]): string[] => l.sort((a, b) => a.y - b.y).map((p) => p.id);
  return [ids(left), ids(right)];
}

/** Swap two labels whenever their lines would cross. Each swap shortens the total length, so it ends. */
export function uncross(order: readonly string[], slots: ReadonlyArray<[number, number]>, target: (id: string) => [number, number]): string[] {
  const out = [...order];
  const ends = new Map(order.map((id) => [id, target(id)]));
  const d = (slot: number, id: string): number => Math.hypot(slots[slot]![0] - ends.get(id)![0], slots[slot]![1] - ends.get(id)![1]);
  for (let pass = 0, swapped = true; swapped && pass < 200; pass++) {
    swapped = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (d(i, out[j]!) + d(j, out[i]!) < d(i, out[i]!) + d(j, out[j]!) - 1e-6) {
          [out[i], out[j]] = [out[j]!, out[i]!];
          swapped = true;
        }
      }
    }
  }
  return out;
}

export type { PartConfig };
