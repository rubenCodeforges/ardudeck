import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlashProgress, FlashResult } from '../../../shared/firmware-types';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useUsbBoards } from '../../stores/usb-board-store';
import { leaveCockpit } from './plugged-boards';
import { nextProgress, type TemplateProgress } from './template-flash';

/** The board on this port is no instrument display any more, so it must not get telemetry as one. */
function leaveDisplay(port: string): void {
  const { displays, patchDisplay } = useInstrumentDisplayStore.getState();
  for (const d of displays) if (d.port === port) patchDisplay(d.id, { port: undefined, usbSerial: undefined, silent: undefined });
}

/** Its settings live only on the board, so they are copied before the flash erases it. */
function runsDisplay(port: string): boolean {
  const fw = useUsbBoards.getState().boards.find((b) => b.port === port)?.fw;
  return fw ? fw === 'display' : useInstrumentDisplayStore.getState().displays.some((d) => !d.pending && d.port === port && !d.silent);
}

/** One template flash with its stage, bar and log. `after` runs as part of it, once the board has the new firmware. */
export function useTemplateFlash() {
  const { t } = useTranslation();
  const [flash, setFlash] = useState<'running' | 'done' | 'error'>('running');
  const [progress, setProgress] = useState<TemplateProgress>({ stage: 'download', percent: 0 });
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState('');

  const run = async (options: { templateId: string; port: string; detectedChip: string }, after?: (result: FlashResult) => Promise<void> | void) => {
    setFlash('running');
    setError('');
    setLog([]);
    setProgress({ stage: 'download', percent: 0 });
    const off = window.electronAPI.onFlashProgress((p: FlashProgress) => {
      setProgress((prev) => nextProgress(prev, p));
      // Write percentages go to the bar, not the log.
      if (p.message && !(p.state === 'flashing' && p.progress < 100)) setLog((l) => (l.at(-1) === p.message ? l : [...l.slice(-60), p.message]));
    });
    try {
      const result = await window.electronAPI.esp32FlashTemplate({ ...options, eraseAll: true, saveDisplay: runsDisplay(options.port) });
      if (!result.success) throw new Error(result.error || t('common:flashFailed'));
      leaveDisplay(options.port);
      if (options.templateId !== 'esp32-cockpit') leaveCockpit(options.port);
      await after?.(result);
      setFlash('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setFlash('error');
    } finally {
      off();
    }
  };
  return { flash, progress, log, error, run };
}
