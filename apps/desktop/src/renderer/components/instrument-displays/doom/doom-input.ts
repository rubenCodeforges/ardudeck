// Keyboard and controller to $K / $A frames (key names from esp32-doom PROTOCOL.md).

/** Mac-safe layout: no Ctrl, Alt or Tab. A and D strafe through the analog axis. */
export const DOOM_KEYBOARD: Record<string, string> = {
  KeyW: 'UP', KeyS: 'DOWN',
  KeyA: 'STRAFE_L', KeyD: 'STRAFE_R',
  ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
  Space: 'FIRE', KeyE: 'USE',
  ShiftLeft: 'RUN', ShiftRight: 'RUN',
  Digit1: 'W1', Digit2: 'W2', Digit3: 'W3', Digit4: 'W4', Digit5: 'W5', Digit6: 'W6', Digit7: 'W7',
  KeyM: 'MAP', Escape: 'ESC', Enter: 'ENTER', KeyY: 'Y', KeyN: 'N',
};

/** Gives the keyboard back to ArduDeck. */
export const DOOM_RELEASE_KEY = 'F10';

/** Standard gamepad layout button index to the keys it presses. */
const PAD_BUTTONS: Record<number, string[]> = {
  0: ['USE', 'ENTER'],
  1: ['ESC'],
  2: ['Y'],
  4: ['WPREV'],
  5: ['WNEXT'],
  6: ['RUN'],
  7: ['FIRE'],
  8: ['MAP'],
  9: ['ESC'],
  12: ['UP'],
  13: ['DOWN'],
  14: ['LEFT'],
  15: ['RIGHT'],
};

const DEADZONE = 0.15;
const AXIS_RESEND_MS = 100;

type Send = (body: string) => void;

/** Counts presses per Doom key so W and the up arrow held together release cleanly. */
class KeyState {
  private held = new Map<string, number>();
  constructor(private send: Send) {}

  down(key: string): void {
    const n = this.held.get(key) ?? 0;
    this.held.set(key, n + 1);
    if (n === 0) this.send(`K,${key},1`);
  }

  up(key: string): void {
    const n = this.held.get(key) ?? 0;
    if (n <= 1) {
      this.held.delete(key);
      if (n === 1) this.send(`K,${key},0`);
    } else this.held.set(key, n - 1);
  }

  releaseAll(): void {
    for (const key of this.held.keys()) this.send(`K,${key},0`);
    this.held.clear();
  }
}

const axis = (v: number | undefined) => {
  const x = v ?? 0;
  if (Math.abs(x) < DEADZONE) return 0;
  return Math.round(Math.max(-1, Math.min(1, x)) * 127);
};

export function firstPad(): Gamepad | null {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
  return Array.from(navigator.getGamepads()).find((p): p is Gamepad => p != null && p.connected) ?? null;
}

export interface DoomInputOptions {
  /** Keyboard goes to the board only while captured. */
  captured: () => boolean;
  onPad: (connected: boolean) => void;
  /** Doom keys held right now (keyboard and controller), for the on-screen key map. */
  onHeld: (held: Set<string>) => void;
  onRelease: () => void;
}

/** Starts listening; returns the stop function. */
export function startDoomInput(send: Send, opts: DoomInputOptions): () => void {
  const held = new Set<string>();
  const report = () => opts.onHeld(new Set(held));
  const keys = new KeyState((body) => {
    const m = /^K,([A-Z0-9]+),([01])$/.exec(body);
    if (m) { if (m[2] === '1') held.add(m[1]!); else held.delete(m[1]!); report(); }
    send(body);
  });
  const pressed = new Set<string>();
  let kbStrafe = 0;
  const strafeKeys = new Set<string>();

  const onKey = (e: KeyboardEvent) => {
    if (!opts.captured()) return;
    if (e.code === DOOM_RELEASE_KEY) {
      e.preventDefault();
      releaseKeyboard();
      opts.onRelease();
      return;
    }
    const key = DOOM_KEYBOARD[e.code];
    e.preventDefault();
    e.stopPropagation();
    if (!key) return;
    const down = e.type === 'keydown';
    if (down) {
      if (pressed.has(e.code)) return;
      pressed.add(e.code);
    } else if (!pressed.delete(e.code)) return;
    if (key === 'STRAFE_L' || key === 'STRAFE_R') {
      if (down) strafeKeys.add(key); else strafeKeys.delete(key);
      kbStrafe = (strafeKeys.has('STRAFE_R') ? 127 : 0) - (strafeKeys.has('STRAFE_L') ? 127 : 0);
      if (down) held.add(key); else held.delete(key);
      report();
      return;
    }
    if (down) keys.down(key); else keys.up(key);
  };
  const releaseKeyboard = () => {
    pressed.clear();
    strafeKeys.clear();
    kbStrafe = 0;
    held.delete('STRAFE_L');
    held.delete('STRAFE_R');
    keys.releaseAll();
    report();
  };
  const onBlur = () => {
    releaseKeyboard();
    if (opts.captured()) opts.onRelease();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', onBlur);

  let padButtons: boolean[] = [];
  let lastAxes = '0,0,0';
  let lastAxesAt = 0;
  let hadPad: boolean | null = null;
  let frame = 0;
  const poll = () => {
    const pad = firstPad();
    if ((pad != null) !== hadPad) {
      hadPad = pad != null;
      opts.onPad(hadPad);
    }
    if (pad) {
      pad.buttons.forEach((b, i) => {
        const on = b.pressed || b.value > 0.5;
        if (on === (padButtons[i] ?? false)) return;
        padButtons[i] = on;
        for (const key of PAD_BUTTONS[i] ?? []) {
          if (on) keys.down(key);
          else keys.up(key);
        }
      });
    } else if (padButtons.length) {
      padButtons = [];
      keys.releaseAll();
    }
    const turn = pad ? axis(pad.axes[2]) : 0;
    const move = pad ? -axis(pad.axes[1]) : 0;
    const strafe = Math.max(-127, Math.min(127, (pad ? axis(pad.axes[0]) : 0) + kbStrafe));
    const now = performance.now();
    const value = `${turn},${move},${strafe}`;
    const idle = value === '0,0,0';
    if (value !== lastAxes || (!idle && now - lastAxesAt > AXIS_RESEND_MS)) {
      send(`A,${value}`);
      lastAxes = value;
      lastAxesAt = now;
    }
    frame = requestAnimationFrame(poll);
  };
  frame = requestAnimationFrame(poll);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    keys.releaseAll();
    send('A,0,0,0');
  };
}
