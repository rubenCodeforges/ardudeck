import { useTranslation } from 'react-i18next';
import { Loader2, RefreshCw } from 'lucide-react';
import type { BoardDetect, Esp32Board } from './use-esp32-board';

/** What was found on USB, and the port list. */
export function Esp32PortPicker({ board, variants, unpicked }: { board: Esp32Board; variants: string[]; /** The board model is still to be chosen. */ unpicked?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const { ports, port, busy, detect } = board;
  return (
    <>
      <DetectNote detect={detect} hasPorts={ports.some((p) => p.esp)} variants={variants} unpicked={unpicked} onFree={board.freePort} onRetry={board.readAgain} />
      <div className="flex items-center gap-2">
        <label htmlFor="flash-port" className="text-xs text-content-secondary">{t('companion:store.serialPort')}</label>
        <select id="flash-port" value={port} disabled={busy} onChange={(e) => board.choosePort(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-subtle bg-surface-input px-3 py-1.5 text-xs text-content disabled:opacity-50">
          <option value="">{t('companion:store.selectPort')}</option>
          {ports.map((p) => <option key={p.path} value={p.path}>{p.esp ? `${p.path}  (ESP32)` : p.path}</option>)}{/* i18n-exempt */}
        </select>
        <button type="button" disabled={!port || busy} onClick={board.readAgain} className="flex items-center gap-1.5 rounded-lg border border-subtle px-3 py-1.5 text-xs text-content-secondary hover:bg-surface-raised hover:text-content disabled:opacity-40">
          <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />{t('companion:flashSetup.readAgain')}
        </button>
      </div>
    </>
  );
}

const NOTE = {
  green: 'border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-500',
  blue: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-500',
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500',
} as const;

function DetectNote({ detect, hasPorts, variants, unpicked, onFree, onRetry }: { detect: BoardDetect; hasPorts: boolean; variants: string[]; unpicked?: boolean; onFree: () => void; onRetry: () => void }): JSX.Element {
  const { t } = useTranslation();
  const busy = detect.state === 'reading' || detect.state === 'tool';
  const tone = detect.state === 'found' && detect.variant ? 'green' : busy || detect.state === 'idle' ? 'blue' : 'amber';
  const text = detect.state === 'found'
    ? detect.variant ? t(unpicked ? 'companion:store.detected' : 'companion:flashSetup.detected', { chip: detect.chip }) : t('companion:flashSetup.unsupported', { chip: detect.chip, boards: variants.join(', ') })
    : detect.state === 'idle' ? t(hasPorts ? 'companion:flashSetup.pickPort' : 'companion:flashSetup.plug')
    : t(`companion:flashSetup.${detect.state}`);
  return (
    <div role="status" className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${NOTE[tone]}`}>
      {busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
      <span className="flex-1">{text}</span>
      {detect.state === 'vehicle' && <button type="button" onClick={onFree} className="shrink-0 rounded-md border border-current px-2 py-0.5">{t('companion:flashSetup.disconnect')}</button>}
      {detect.state === 'noTool' && <button type="button" onClick={onRetry} className="shrink-0 rounded-md border border-current px-2 py-0.5">{t('companion:flashSetup.retry')}</button>}
    </div>
  );
}
