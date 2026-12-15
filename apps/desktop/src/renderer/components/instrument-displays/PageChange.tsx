import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import type { DisplayConfig, DisplayPageMode } from '../../../shared/instrument-display-types';
import { useParameterStore } from '../../stores/parameter-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { printedName } from './BoardPinout';
import { findBoard, type DisplayBoard } from './catalog';

const MODES: DisplayPageMode[] = ['auto', 'button', 'rc', 'stay'];
/** 1 to 4 are the sticks. */
const SWITCH_CHANNELS = Array.from({ length: 12 }, (_, i) => i + 5);
const DEFAULT_CHANNEL = 7;
/** A flip moves a switch channel by at least this much; trims and noise stay below. */
const FLIP_US = 300;
const HIGH_US = 1700;

/** One push button between the page pin and GND, or the BOOT button a DevKitC already has. */
function ButtonWiring({ board }: { board: DisplayBoard }): JSX.Element {
  const { t } = useTranslation();
  const printed = printedName(board, board.button ?? 'GPIO 0').replace(/\s+/g, ' ');
  // A bare number on the board reads as nothing in a sentence.
  const pin = /^\d+$/.test(printed) ? `GPIO ${printed}` : printed;
  return (
    <div className="space-y-1.5">
      <svg viewBox="-5 2 210 98" className="w-full" role="img" aria-label={t('displays:pages.buttonPin', { pin, defaultValue: 'Push button between {{pin}} and GND' })}>
        <rect x="2" y="10" width="112" height="84" rx="6" fill="#1f2a37" />
        <rect x="-4" y="38" width="16" height="28" rx="3" fill="#c9ced6" />
        {board.button === null && (
          <g>
            <rect x="26" y="70" width="18" height="14" rx="2" fill="#e5e7eb" stroke="#3b82f6" strokeWidth="2.5" />
            <circle cx="35" cy="77" r="3.5" fill="#6b7280" />
            <text x="50" y="80.5" fontSize="10" fontWeight="700" fill="#93c5fd">BOOT</text>{/* i18n-exempt: printed on the board */}
          </g>
        )}
        <text x="102" y="34.5" textAnchor="end" fontSize="10" fontWeight="700" fill="#f3f4f6" fontFamily="ui-monospace, monospace">{pin}</text>
        <text x="102" y="58.5" textAnchor="end" fontSize="10" fontWeight="700" fill="#f3f4f6" fontFamily="ui-monospace, monospace">GND</text>
        <g fill="none" strokeWidth="2.5" strokeDasharray={board.button === null ? '4 3' : undefined}>
          <path d="M110 31 H172 V40" stroke="#3b82f6" />
          <path d="M110 55 H140 V88 H172 V80" stroke="#9ca3af" />
        </g>
        <circle cx="110" cy="31" r="4" fill="#0b0f14" stroke="#3b82f6" strokeWidth="2.5" />
        <circle cx="110" cy="55" r="4" fill="#0b0f14" stroke="#9ca3af" strokeWidth="2.5" />
        <rect x="152" y="40" width="40" height="40" rx="5" fill="#374151" stroke="#6b7280" />
        <circle cx="172" cy="60" r="11" fill="#ef4444" stroke="#b91c1c" strokeWidth="2" />
      </svg>
      <p className="text-[11px] text-content-secondary">
        {board.button === null ? t('displays:pages.buttonBoot', 'The BOOT button on the board already works, no wiring. In a closed case, add a push button like this.')
          : t('displays:pages.buttonPin', { pin, defaultValue: 'Push button between {{pin}} and GND' })}
      </p>
    </div>
  );
}

function RcPicker({ channel, onChannel }: { channel: number; onChannel: (ch: number) => void }): JSX.Element {
  const { t } = useTranslation();
  const values = useTelemetryStore((s) => s.rcChannels.channels);
  const option = useParameterStore((s) => s.parameters.get(`RC${channel}_OPTION`)?.value ?? 0);
  const modeChannel = useParameterStore((s) => s.parameters.get('FLTMODE_CH')?.value ?? s.parameters.get('MODE_CH')?.value);
  const start = useRef<number[] | null>(null);
  const live = values.some((v) => v > 0);

  // The switch the pilot flips while this is open becomes the page switch.
  useEffect(() => {
    if (!live) { start.current = null; return; }
    if (!start.current) { start.current = [...values]; return; }
    const flipped = SWITCH_CHANNELS.find((ch) => (start.current![ch - 1] ?? 0) > 0 && (values[ch - 1] ?? 0) > 0 && Math.abs(values[ch - 1]! - start.current![ch - 1]!) > FLIP_US);
    if (!flipped) return;
    start.current = [...values];
    if (flipped !== channel) onChannel(flipped);
  }, [values, live]);

  const value = values[channel - 1] ?? 0;
  const taken = channel === modeChannel ? t('displays:pages.rcModes', 'This channel also changes the flight mode.')
    : option > 0 ? t('displays:pages.rcTaken', { param: `RC${channel}_OPTION`, defaultValue: 'This channel already does something else ({{param}}).' }) : null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <select value={channel} onChange={(e) => onChannel(Number(e.target.value))} aria-label={t('displays:pages.rcChannel', 'RC channel')}
          className="flex-1 rounded-lg border border-subtle bg-surface-input px-2 py-1 text-xs text-content">
          {SWITCH_CHANNELS.map((ch) => <option key={ch} value={ch}>{t('displays:pages.rcChannelN', { n: ch, defaultValue: 'Channel {{n}}' })}</option>)}
        </select>
        {value > 0 && <span className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${value > HIGH_US ? 'bg-green-500/15 text-green-600 dark:text-green-400' : 'bg-surface-raised text-content-secondary'}`}>{value}</span>}
      </div>
      <p className="text-[11px] text-content-secondary">
        {live ? t('displays:pages.rcFlip', 'Flip the switch on your radio to pick it. Each flip up shows the next page.')
          : t('displays:pages.rcHint', 'Each flip up shows the next page. Connect the vehicle to pick the switch by flipping it.')}
      </p>
      {taken && <p className="flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-400"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{taken}</p>}
    </div>
  );
}

export function PageChange({ config, onChange, canRc }: { config: DisplayConfig; onChange: (patch: Partial<DisplayConfig>) => void; canRc: boolean }): JSX.Element {
  const { t } = useTranslation();
  const board = findBoard(config.screen.board);
  const names: Record<DisplayPageMode, string> = {
    auto: t('displays:pages.modes.auto', 'Automatic, every 6 s'),
    button: t('displays:pages.modes.button', 'Push button on the board'),
    rc: t('displays:pages.modes.rc', 'Switch on the RC radio'),
    stay: t('displays:pages.modes.stay', 'Stay on the first page'),
  };
  return (
    <div className="space-y-1" role="radiogroup" aria-label={t('displays:pages.change')}>
      {MODES.map((m) => {
        const on = config.page === m;
        const blocked = m === 'rc' && !canRc;
        return (
          <div key={m} className={`rounded-lg border ${on ? 'border-blue-500/60 bg-blue-600/10' : 'border-subtle'}`}>
            <button type="button" role="radio" aria-checked={on} disabled={blocked}
              onClick={() => onChange(m === 'rc' ? { page: m, pageRc: config.pageRc ?? DEFAULT_CHANNEL } : { page: m })}
              className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs text-content disabled:text-content-tertiary">
              <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${on ? 'border-blue-500' : 'border-gray-400 dark:border-gray-500'}`}>{on && <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />}</span>
              {names[m]}
            </button>
            {blocked && <p className="px-2 pb-1.5 pl-[30px] text-[11px] text-amber-600 dark:text-amber-400">{t('displays:pages.modeNeedsFirmware', 'Needs newer display firmware')}</p>}
            {on && m === 'button' && board && <div className="px-2 pb-2"><ButtonWiring board={board} /></div>}
            {on && m === 'rc' && <div className="px-2 pb-2"><RcPicker channel={config.pageRc ?? DEFAULT_CHANNEL} onChannel={(pageRc) => onChange({ pageRc })} /></div>}
          </div>
        );
      })}
    </div>
  );
}
