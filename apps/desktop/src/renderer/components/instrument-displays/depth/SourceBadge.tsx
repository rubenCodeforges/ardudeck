import { useId } from 'react';
import { NO_DATA_MS, useFaceData } from '../DisplayFaces';
import { pt } from './bind';
import type { DisplayInputId } from '../../../../shared/instrument-display-types';

const LABEL: Record<DisplayInputId, string> = { net: 'WIFI', usb: 'USB', can: 'CAN' }; // i18n-exempt: drawn as on the board

const arc = (r: number, a0: number, a1: number) => {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 0 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};
/** 16 px bold mono is about 9.8 px per character; the tab spans the label plus 9 deg each side, at least 44 deg. */
const halfSpan = (label: string) => Math.max(22, (label.length * 9.8) / 111 / Math.PI * 180 / 2 + 9);
const TEXT_PATH = arc(116, 215, 145);

/** Same mark as the firmware: a tab on the bezel at 6 o'clock with the input name; green under 2 s of MAVLink, amber blinking to 5 s, red NO DATA after. */
export function SourceBadge({ input }: { input?: DisplayInputId | 'none' }): JSX.Element {
  const d = useFaceData();
  const pathId = `badge${useId().replace(/:/g, '')}`;
  const age = d.hbMs ?? Infinity;
  const state = !d.live ? 'demo' : age < 2000 ? 'ok' : age < NO_DATA_MS ? 'stale' : 'none';
  const color = state === 'ok' ? '#22c55e' : state === 'stale' ? '#f59e0b' : state === 'none' ? '#ef4444' : '#64748b';
  const label = state === 'demo' ? 'DEMO' : state === 'none' ? 'NO DATA' : input && input !== 'none' ? LABEL[input] : '';
  const half = halfSpan(label);
  const blink = state === 'stale' ? <animate attributeName="opacity" values="1;0.25;1" dur="1s" repeatCount="indefinite" /> : null;
  return (
    <g>
      {state === 'none' && <path d="M38 38 L202 202 M202 38 L38 202" fill="none" stroke="#ef4444" strokeWidth="16" strokeLinecap="round" />}
      <path d={arc(111, 180 + half, 180 - half)} fill="none" stroke={color} strokeWidth="19" strokeLinecap="round">{blink}</path>
      <path id={pathId} d={TEXT_PATH} fill="none" />
      {label && (
        <text fill={state === 'demo' ? '#e2e8f0' : '#070a10'} fontSize="16" fontWeight="800" fontFamily="'JetBrains Mono', ui-monospace, Menlo, monospace">
          <textPath href={`#${pathId}`} startOffset="50%" textAnchor="middle">{label}</textPath>
          {blink}
        </text>
      )}
    </g>
  );
}
