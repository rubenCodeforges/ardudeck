import { usePseudoTxStore } from '../stores/pseudo-tx-store';

/** Left stick then right stick, -1 to 1; up is negative, like a gamepad. */
export interface StickPair { left: { x: number; y: number }; right: { x: number; y: number } }

const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
type StickKey = (typeof KEYS)[number];

// Same keys, throws and speeds as the Trainer, so a hand that learned one flies the other.
const TILT = 0.8;
const TURN = 0.55;
const TILT_RATE = 5;
const TURN_RATE = 6;
const CLIMB_RATE = 6;
const TICK_MS = 20;

const down = new Set<StickKey>();
const dragged: Partial<StickPair> = {};
let now: StickPair = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };
let timer: ReturnType<typeof setInterval> | null = null;

const isStickKey = (code: string): code is StickKey => (KEYS as readonly string[]).includes(code);
const typing = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

/** A key that flies, pressed to fly and not to write or for a shortcut. */
export const fliesWith = (e: KeyboardEvent): boolean => isStickKey(e.code) && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target);

function onDown(e: KeyboardEvent): void {
  if (!isStickKey(e.code) || !fliesWith(e)) return;
  e.preventDefault();
  down.add(e.code);
}

function onUp(e: KeyboardEvent): void {
  if (isStickKey(e.code)) down.delete(e.code);
}

/** Nobody can let go of a key in a window that is not in front, so the sticks go back to the middle. */
function centre(): void {
  down.clear();
  delete dragged.left;
  delete dragged.right;
}

const axis = (plus: StickKey, minus: StickKey): number => Number(down.has(plus)) - Number(down.has(minus));
const toward = (from: number, to: number, rate: number, dt: number): number => from + Math.max(-rate * dt, Math.min(rate * dt, to - from));

function tick(): void {
  const dt = TICK_MS / 1000;
  now = {
    left: dragged.left ?? {
      x: toward(now.left.x, axis('KeyD', 'KeyA') * TURN, TURN_RATE, dt),
      y: toward(now.left.y, axis('KeyS', 'KeyW'), CLIMB_RATE, dt),
    },
    right: dragged.right ?? {
      x: toward(now.right.x, axis('ArrowRight', 'ArrowLeft') * TILT, TILT_RATE, dt),
      y: toward(now.right.y, axis('ArrowDown', 'ArrowUp') * TILT, TILT_RATE, dt),
    },
  };
  const { virtualAxes, setVirtualAxes } = usePseudoTxStore.getState();
  const next = [now.left.x, now.left.y, now.right.x, now.right.y];
  if (!virtualAxes || next.some((v, i) => v !== virtualAxes[i])) setVirtualAxes(next);
}

/** Drag a stick on the screen, or let it go with null. Both sticks return to the middle by themselves. */
export function dragStick(side: keyof StickPair, to: { x: number; y: number } | null): void {
  if (to) dragged[side] = to;
  else delete dragged[side];
}

export function startKeyboardSticks(): void {
  if (timer) return;
  centre();
  now = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };
  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', centre);
  tick();
  timer = setInterval(tick, TICK_MS);
}

export function stopKeyboardSticks(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  centre();
  window.removeEventListener('keydown', onDown);
  window.removeEventListener('keyup', onUp);
  window.removeEventListener('blur', centre);
}

import.meta.hot?.dispose(stopKeyboardSticks);
