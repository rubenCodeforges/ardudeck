import { useTranslation } from 'react-i18next';
import { LAYOUTS, type Pin } from './board-layouts';
import { CAN_COLORS, type DisplayBoard } from './catalog';

/** "GPIO 18", "D8 (GPIO 7)", "3V3" or "GND" as the catalog writes them. */
function gpioOf(text: string): number | undefined {
  const m = /GPIO\s*(\d+)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

export interface PinUse { tag: string; color: string }

/** What screen makers print for the same pin: generic breakouts, then Waveshare (DIN, CLK, BL) and LCDwiki MSP1281 (RES). */
export const SCREEN_NAMES: Record<string, string> = { SCL: 'SCL / CLK', SDA: 'SDA / DIN', RST: 'RST / RES', BLK: 'BLK / BL' };
export const BLK_COLOR = '#fca5a5';

/** Which pin of the board each wire goes to, found by GPIO number or by supply. */
export function pinUses(board: DisplayBoard, buttonTag: string): Map<Pin, PinUse> {
  const layout = LAYOUTS[board.id];
  const uses = new Map<Pin, PinUse>();
  if (!layout || !board.wiring) return uses;
  const pins = [...layout.top, ...layout.bottom];
  const put = (target: string, use: PinUse) => {
    const n = gpioOf(target);
    const pin = n !== undefined ? pins.find((p) => p.gpio === n) : pins.find((p) => p.power === (target === 'GND' ? 'GND' : target === '3V3' ? '3V3' : undefined) && !uses.has(p));
    if (pin) uses.set(pin, use);
  };
  for (const w of board.wiring) put(w.gpio, { tag: SCREEN_NAMES[w.pin] ?? w.pin, color: w.color });
  // The backlight shares the screen's 3V3 pin.
  const supply = [...uses].find(([p]) => p.power === '3V3');
  if (supply) uses.set(supply[0], { ...supply[1], tag: `${supply[1].tag} + BLK` });
  put(board.can.tx, { tag: 'CAN TX', color: CAN_COLORS.tx });
  put(board.can.rx, { tag: 'CAN RX', color: CAN_COLORS.rx });
  if (board.button) put(board.button, { tag: buttonTag, color: '#e5e7eb' });
  return uses;
}

/** The pin's name as printed, plus the GPIO when the print does not say it. */
export function printedName(board: DisplayBoard, target: string): string {
  const layout = LAYOUTS[board.id];
  const n = gpioOf(target);
  const pin = layout && n !== undefined ? [...layout.top, ...layout.bottom].find((p) => p.gpio === n) : undefined;
  if (!pin) return target;
  return pin.silk === String(n) ? `${pin.silk}` : `${pin.silk}  (GPIO ${n})`;
}

const PITCH = 30;
const MARGIN = 26;
const ROW_GAP = 70;
const TAG_LEN = 30;
const TAG_ROOM = 62;

export function BoardPinout({ board }: { board: DisplayBoard }): JSX.Element | null {
  const { t } = useTranslation();
  const layout = LAYOUTS[board.id];
  if (!layout) return null;
  const uses = pinUses(board, t('displays:pinout.button'));
  const count = Math.max(layout.top.length, layout.bottom.length);
  const boardW = count * PITCH + 24;
  const left = MARGIN + 30;
  const topY = TAG_LEN + TAG_ROOM + 22;
  const bottomY = topY + ROW_GAP;
  const width = left + boardW + 40;
  const height = bottomY + TAG_LEN + TAG_ROOM + 22;
  const xAt = (i: number) => left + 12 + PITCH / 2 + i * PITCH;

  const row = (pins: Pin[], y: number, up: boolean) => pins.map((p, i) => {
    const x = xAt(i);
    const use = uses.get(p);
    const end = up ? y - TAG_LEN : y + TAG_LEN;
    return (
      <g key={`${up}-${i}`}>
        <circle cx={x} cy={y} r={6} fill="#0b0f14" stroke={use ? use.color : '#d4a72c'} strokeWidth={use ? 3 : 1.6} />
        <text x={x} y={up ? y + 20 : y - 13} textAnchor="middle" fontSize={p.silk.length > 2 ? 8.5 : 10} fontWeight={700}
          fill={p.shown ? '#f3f4f6' : '#6b7280'} fontFamily="ui-monospace, monospace">{p.silk}</text>
        {use && (
          <>
            <line x1={x} y1={up ? y - 6 : y + 6} x2={x} y2={end} stroke={use.color} strokeWidth={2.5} />
            <text transform={`translate(${x + 4}, ${up ? end : end}) rotate(-90)`} textAnchor={up ? 'start' : 'end'} dominantBaseline="middle"
              fontSize={10} fontWeight={700} fill={use.color} fontFamily="ui-monospace, monospace">{use.tag}</text>
          </>
        )}
      </g>
    );
  });

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full max-h-[300px]" role="img" aria-label={t('displays:pinout.aria', { board: board.name })}>
        <rect x={left} y={topY - 22} width={boardW} height={ROW_GAP + 44} rx={8} fill="#1f2a37" />
        <rect x={left - 8} y={topY + 4} width={22} height={ROW_GAP - 8} rx={3} fill="#111827" stroke="#374151" />
        <rect x={left + boardW - 14} y={topY + ROW_GAP / 2 - 14} width={24} height={28} rx={4} fill="#c9ced6" />
        <text x={left + boardW / 2} y={topY + ROW_GAP / 2 + 4} textAnchor="middle" fontSize={11} fill="#9ca3af">{board.name}</text>
        {row(layout.top, topY, true)}
        {row(layout.bottom, bottomY, false)}
      </svg>
      <p className="text-[11px] text-content-tertiary">{t(layout.noteKey)} {t('displays:pinout.view')}</p>
    </div>
  );
}
