import type { Binder } from './bind';
import { COCKPIT_BINDERS } from './binders/cockpit';

const ART = import.meta.glob('./art/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const BINDERS = import.meta.glob('./binders/*.ts', { eager: true }) as Record<string, Record<string, Binder>>;

export const artFor = (page: string): string | undefined => ART[`./art/${page}.svg`];
export const binderFor = (page: string): Binder | undefined => {
  if (COCKPIT_BINDERS[page]) return COCKPIT_BINDERS[page];
  const mod = BINDERS[`./binders/${page}.ts`];
  return mod ? Object.values(mod).find((v) => typeof v === 'function') : undefined;
};
