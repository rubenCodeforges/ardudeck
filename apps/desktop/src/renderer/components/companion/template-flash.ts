import type { FlashProgress } from '../../../shared/firmware-types';
import { chipId } from '../instrument-displays/catalog';

export type TemplateStage = 'download' | 'erase' | 'write' | 'verify' | 'info';

export interface TemplateProgress { stage: TemplateStage; percent: number }

const ORDER: TemplateStage[] = ['download', 'erase', 'write', 'verify', 'info'];

/** One bar over the whole run. The flasher counts each phase from 0, so phases get a share, and the bar never goes back. */
export function nextProgress(prev: TemplateProgress, p: Pick<FlashProgress, 'state' | 'progress'>): TemplateProgress {
  const was = ORDER.indexOf(prev.stage);
  let stage: TemplateStage;
  let percent: number;
  switch (p.state) {
    case 'erasing': stage = 'erase'; percent = 22; break;
    case 'flashing': stage = p.progress >= 99 ? 'verify' : 'write'; percent = 25 + Math.round(p.progress * 0.65); break;
    case 'verifying': stage = 'verify'; percent = 92; break;
    case 'complete': stage = 'info'; percent = 95; break;
    default: stage = 'download'; percent = Math.round(Math.min(55, p.progress) * 0.36);
  }
  // A late message of an earlier phase changes nothing.
  if (ORDER.indexOf(stage) < was) return prev;
  return { stage, percent: Math.max(prev.percent, percent) };
}

/** The template's board name for the chip esptool found, "ESP32-C3 (revision v0.4)" is ESP32-C3. */
export function variantForChip(variants: string[], chip: string): string | null {
  const id = chipId(chip);
  return variants.find((v) => chipId(v) === id) ?? null;
}

/** macOS lists one device as /dev/tty.X and /dev/cu.X. */
export function samePort(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && a.replace('/dev/cu.', '/dev/tty.') === b.replace('/dev/cu.', '/dev/tty.');
}
