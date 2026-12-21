import type { TFunction } from 'i18next';
import type { PartBind, PartKind } from './controllers/types';
import { positionOf } from './input-engine';
import type { PartConfig } from './controller-config';

/** Small counts read as words, as in "four quick questions". */
export const countWord = (n: number, t: TFunction): string => (n >= 1 && n <= 4 ? t(`input:num.${n}`) : String(n));

const DIR_KEYS = ['up', 'right', 'down', 'left'];

/** A function's name in the "What it does" list. */
export function functionName(fn: string, rover: boolean, t: TFunction): string {
  if (fn === '') return t('input:fn.none');
  if (fn.startsWith('ch')) return t('input:fn.channel', { n: fn.slice(2) });
  if (rover && (fn === 'mode' || fn === 'modes')) return t(`input:fn.${fn === 'mode' ? 'driveMode' : 'driveModes'}`);
  return t(`input:fn.${fn}`);
}

/** The short form beside a control in the drawing. */
export function functionLabel(c: PartConfig, rover: boolean, t: TFunction): string {
  if (c.fn === 'mode') return c.mode;
  if (c.fn === 'release') return t('input:fn.releaseShort');
  return functionName(c.fn, rover, t);
}

/** What a control may be set to, by what it physically can do. */
export function functionOptions(kind: PartKind, rover: boolean): string[] {
  const channels = Array.from({ length: 12 }, (_, i) => `ch${i + 5}`);
  switch (kind) {
    case 'ax':
      return ['', ...(rover ? ['steer', 'throttle', 'gas', 'brake'] : ['roll', 'pitch', 'throttle', 'yaw']), ...channels];
    case 'pd':
      return ['', ...(rover ? ['gas', 'brake'] : []), ...channels];
    case 'gr':
      return ['', 'modes'];
    case 'tr':
    case 's6':
      return ['', ...channels];
    case 's3':
      return ['', 'modes', 'arm', ...channels];
    case 's2':
      return ['', 'arm', ...channels];
    case 'bt':
      return ['', 'arm', 'disarm', 'mode', 'rtl', ...(rover ? [] : ['land']), 'release', ...channels];
  }
}

export function bindText(b: PartBind, t: TFunction): string {
  switch (b[0]) {
    case 'x':
      return t('input:src.unknown');
    case 'd':
      return t('input:src.pair', { a: b[1] + 1, b: b[2] + 1 });
    case 'g':
      return t('input:src.range', { a: b[1] + 1, b: b[1] + 7 });
    case 'h':
      return t('input:src.hat', { dir: t(`input:dir.${DIR_KEYS[b[2]]}`) });
    case 'a':
    case 'p':
      return t('input:ctl.axisN', { n: b[1] + 1 });
    case 'b':
    case 't':
      return t('input:ctl.buttonN', { n: b[1] + 1 });
  }
}

export const gearName = (i: number, t: TFunction): string => (i === 6 ? t('input:pos.reverseGear') : t(`input:pos.gear${i + 1}`));
export const threeWay = (i: number, t: TFunction): string => t(`input:pos.${['up', 'middle', 'down'][i]}`);

export function valueText(kind: PartKind, v: number, t: TFunction): string {
  if (kind === 'ax') {
    const n = Math.round(v * 100);
    return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;
  }
  if (kind === 'tr' || kind === 'pd') return `${Math.round(v * 100)}%`;
  const at = positionOf(kind, v);
  if (kind === 'gr') return at ? gearName(at - 1, t) : t('input:pos.neutral');
  if (kind === 's3') return threeWay(at, t);
  if (kind === 's6') return t('input:pos.n', { n: at + 1 });
  if (kind === 's2') return threeWay(at * 2, t);
  return t(at ? 'input:pos.pressed' : 'input:pos.released');
}
