import type { ControllerProfile } from './controller-config';
import type { SafeAt } from '../utils/joystick-safety';

export interface TouchSettings {
  size: 'small' | 'medium' | 'large';
  throttleSpring: boolean;
  penPressure: 'none' | 'throttle';
  penTilt: 'none' | 'rollPitch';
  palmRejection: boolean;
  penLiftIdle: boolean;
}

export interface InputSettings {
  v: 2;
  /** One setup per controller model, by device key. */
  controllers: Record<string, ControllerProfile>;
  /** The controller picked last, so it stays the one in charge after a restart. */
  lastKey: string | null;
  /** Where a channel must rest before a handover, by 0-based channel; missing = the vehicle decides. */
  safeAt: Record<string, SafeAt>;
  touch: TouchSettings;
  /** Keep flying a real vehicle while another program is in front, such as an external video window. */
  flyBehind: boolean;
}

export const INPUT_SETTINGS_KEY = 'ardudeck.input.v2';

export function defaultTouchSettings(): TouchSettings {
  return { size: 'medium', throttleSpring: false, penPressure: 'none', penTilt: 'none', palmRejection: true, penLiftIdle: true };
}

export function defaultInputSettings(): InputSettings {
  return { v: 2, controllers: {}, lastKey: null, safeAt: {}, touch: defaultTouchSettings(), flyBehind: false };
}

export function readInputSettings(): InputSettings {
  const base = defaultInputSettings();
  try {
    const raw = localStorage.getItem(INPUT_SETTINGS_KEY);
    if (!raw) {
      const old = JSON.parse(localStorage.getItem('ardudeck.input.v1') ?? '{}') as { touch?: Partial<TouchSettings> };
      return { ...base, touch: { ...base.touch, ...(old.touch ?? {}) } };
    }
    const p = JSON.parse(raw) as Partial<InputSettings>;
    return {
      ...base,
      lastKey: typeof p.lastKey === 'string' ? p.lastKey : null,
      controllers: p.controllers && typeof p.controllers === 'object' ? p.controllers : {},
      safeAt: p.safeAt && typeof p.safeAt === 'object' ? p.safeAt : {},
      touch: { ...base.touch, ...(p.touch ?? {}) },
      flyBehind: p.flyBehind === true,
    };
  } catch {
    return base;
  }
}

export function writeInputSettings(s: InputSettings): void {
  try {
    localStorage.setItem(INPUT_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Storage disabled: settings stay for this window only.
  }
}
