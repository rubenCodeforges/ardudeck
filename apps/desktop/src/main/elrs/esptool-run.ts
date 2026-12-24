import { spawn } from 'child_process';
import { connectWatch, ensureEsptool, getEsptoolPath } from '../firmware/esp32-flasher.js';
import { ElrsError } from './catalog.js';

/** Runs esptool once. onPercent counts over all files of a write by their size. */
export async function runEsptool(args: string[], onPercent: (percent: number) => void, signal: AbortSignal, fileSizes: number[] = [1]): Promise<string> {
  if (signal.aborted) throw new ElrsError('cancelled');
  if (!(await ensureEsptool())) throw new ElrsError('noTool');
  return new Promise((resolve, reject) => {
    const proc = spawn(getEsptoolPath(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const total = fileSizes.reduce((a, b) => a + b, 0) || 1;
    let output = '';
    let rest = '';
    let file = 0;
    let stuck = false;
    const watch = connectWatch(() => { stuck = true; proc.kill('SIGKILL'); });
    const abort = () => proc.kill('SIGTERM');
    signal.addEventListener('abort', abort, { once: true });
    const onLine = (line: string) => {
      const pct = /(\d+(?:\.\d+)?)\s*%/.exec(line)?.[1];
      if (pct) onPercent(Math.min(100, Math.floor(((fileSizes.slice(0, file).reduce((a, b) => a + b, 0) + (Number(pct) / 100) * (fileSizes[file] ?? 0)) / total) * 100)));
      if (/^Wrote \d/.test(line.trim())) file = Math.min(file + 1, fileSizes.length);
    };
    const onData = (data: Buffer) => {
      const text = data.toString();
      output = (output + text).slice(-20_000);
      watch.line(text);
      const lines = (rest + text).split(/[\r\n]+/);
      rest = lines.pop() ?? '';
      lines.forEach(onLine);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    const done = () => { watch.stop(); signal.removeEventListener('abort', abort); };
    proc.on('error', (err) => { done(); reject(new ElrsError('noTool', err.message)); });
    proc.on('close', (code) => {
      done();
      if (signal.aborted) { reject(new ElrsError('cancelled')); return; }
      if (code === 0) { resolve(output); return; }
      const reason = output.split(/[\r\n]+/).filter((l) => /fatal|error|failed/i.test(l)).at(-1)?.trim();
      console.warn('[elrs] esptool ended with', code, output.slice(-600)); // i18n-exempt
      if (stuck || /Failed to connect|No serial data received|Invalid head of packet/.test(output)) reject(new ElrsError('noConnect'));
      else if (/could not open|Permission denied|Resource busy|Access is denied/i.test(output)) reject(new ElrsError('portBusy'));
      else reject(args.includes('write-flash') ? new ElrsError('writeFailed', reason) : new ElrsError('readFailed'));
    });
  });
}
