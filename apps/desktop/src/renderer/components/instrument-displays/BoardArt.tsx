// Top views of the supported boards, drawn to scale against each other (1 unit = 1 mm).

const PCB = '#0f1822';
const PIN = '#d4a72c';
const METAL = '#c9ced6';

function Pins({ x, y, count, pitch, vertical }: { x: number; y: number; count: number; pitch: number; vertical?: boolean }): JSX.Element {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <circle key={i} cx={vertical ? x : x + i * pitch} cy={vertical ? y + i * pitch : y} r={0.75} fill={PIN} />
      ))}
    </>
  );
}

function DevKitC38(): JSX.Element {
  // 55 x 28 mm, ESP32-WROOM-32 module with its antenna past the left end, micro-USB right.
  return (
    <g>
      <rect x="0" y="0" width="55" height="28" rx="1.5" fill={PCB} />
      <Pins x={2.6} y={1.6} count={19} pitch={2.54} />
      <Pins x={2.6} y={26.4} count={19} pitch={2.54} />
      <rect x="-1" y="5" width="25.5" height="18" rx="0.8" fill="#0d1117" />
      <rect x="-1" y="5" width="6.5" height="18" fill="#111827" />
      <path d="M0 8 h4 v2 h-3 v2 h3 v2 h-3 v2 h3 v2 h-3 v2 h4" stroke={PIN} strokeWidth="0.5" fill="none" />
      <rect x="7" y="6.5" width="16.5" height="15" rx="0.6" fill={METAL} />
      <rect x="51" y="10.5" width="5.5" height="7" rx="0.6" fill={METAL} />
      <rect x="44" y="4.5" width="3" height="3" rx="0.4" fill="#e5e7eb" />
      <rect x="44" y="20.5" width="3" height="3" rx="0.4" fill="#e5e7eb" />
      <rect x="30" y="11" width="5" height="6" rx="0.4" fill="#0b0f14" />
    </g>
  );
}

function C3SuperMini(): JSX.Element {
  // 22.5 x 18 mm, USB-C on the right, ceramic antenna on the left, 8 pins per side.
  return (
    <g>
      <rect x="0" y="0" width="22.5" height="18" rx="1" fill={PCB} />
      <Pins x={2.2} y={1.4} count={8} pitch={2.54} />
      <Pins x={2.2} y={16.6} count={8} pitch={2.54} />
      <rect x="0.8" y="5" width="3" height="8" rx="0.3" fill="#9ca3af" />
      <rect x="8" y="5.5" width="5" height="5" rx="0.3" fill="#0b0f14" />
      <rect x="19" y="5.5" width="4.5" height="7" rx="0.8" fill={METAL} />
      <rect x="14.5" y="4" width="2" height="1.6" rx="0.3" fill="#e5e7eb" />
      <rect x="14.5" y="12.4" width="2" height="1.6" rx="0.3" fill="#e5e7eb" />
    </g>
  );
}

function XiaoS3(): JSX.Element {
  // 21 x 17.5 mm, shield can, USB-C on the right, 7 castellated pads per side, antenna socket.
  return (
    <g>
      <rect x="0" y="0" width="21" height="17.5" rx="1.2" fill={PCB} />
      {Array.from({ length: 7 }, (_, i) => (
        <g key={i}>
          <rect x={1.6 + i * 2.54} y="-0.2" width="1.4" height="1.8" rx="0.3" fill={PIN} />
          <rect x={1.6 + i * 2.54} y="15.9" width="1.4" height="1.8" rx="0.3" fill={PIN} />
        </g>
      ))}
      <rect x="2.5" y="3" width="12.5" height="11.5" rx="0.6" fill={METAL} />
      <circle cx="4.5" cy="5" r="1" fill="#e5e7eb" stroke="#9ca3af" strokeWidth="0.3" />
      <rect x="17.5" y="5.25" width="4.5" height="7" rx="0.8" fill={METAL} />
    </g>
  );
}

function S2Mini(): JSX.Element {
  // 34.3 x 25.4 mm, bare ESP32-S2 chip, PCB antenna on the left, USB-C right, two pin rows per side.
  return (
    <g>
      <rect x="0" y="0" width="34.3" height="25.4" rx="1.5" fill={PCB} />
      {[1.5, 4, 21.4, 23.9].map((y) => <Pins key={y} x={8} y={y} count={8} pitch={2.54} />)}
      <path d="M2 6 h3 v2.4 h-3 v2.4 h3 v2.4 h-3 v2.4 h3 v2.4 h-3" stroke={PIN} strokeWidth="0.6" fill="none" />
      <rect x="12" y="9" width="7" height="7" rx="0.4" fill="#0b0f14" />
      <rect x="31" y="8.2" width="4.5" height="9" rx="0.8" fill={METAL} />
      <rect x="25" y="6.6" width="2.4" height="2.4" rx="0.3" fill="#e5e7eb" />
      <rect x="25" y="16.4" width="2.4" height="2.4" rx="0.3" fill="#e5e7eb" />
    </g>
  );
}

function C6DevKit(): JSX.Element {
  // 52 x 28 mm, ESP32-C6-WROOM-1 module with its antenna on the left, two USB-C ports right.
  return (
    <g>
      <rect x="0" y="0" width="52" height="28" rx="1.5" fill={PCB} />
      <Pins x={6} y={1.6} count={16} pitch={2.54} />
      <Pins x={6} y={26.4} count={16} pitch={2.54} />
      <rect x="-1" y="5" width="25.5" height="18" rx="0.8" fill="#0d1117" />
      <path d="M0 8 h4 v2 h-3 v2 h3 v2 h-3 v2 h3 v2 h-3 v2 h4" stroke={PIN} strokeWidth="0.5" fill="none" />
      <rect x="7" y="6.5" width="16.5" height="15" rx="0.6" fill={METAL} />
      <rect x="48.5" y="3.8" width="5" height="8" rx="0.8" fill={METAL} />
      <rect x="48.5" y="16.2" width="5" height="8" rx="0.8" fill={METAL} />
      <rect x="31" y="11.5" width="5" height="5" rx="0.4" fill="#0b0f14" />
      <rect x="41" y="12.6" width="2.6" height="2.6" rx="0.4" fill="#e5e7eb" />
    </g>
  );
}

/** Boards with an ESP32 module on the left, USB on the right and one pin row per side. */
function ModuleBoard({ w, h, pins, usb }: { w: number; h: number; pins: number; usb: number[] }): JSX.Element {
  const start = (w - (pins - 1) * 2.54) / 2; const top = (h - 18) / 2;
  return (
    <g>
      <rect x="0" y="0" width={w} height={h} rx="1.5" fill={PCB} />
      <Pins x={start} y={1.5} count={pins} pitch={2.54} />
      <Pins x={start} y={h - 1.5} count={pins} pitch={2.54} />
      <rect x="0" y={top + 1.2} width="24.5" height="15.6" rx="0.8" fill="#0d1117" />
      <path d={`M1 ${top + 3} h4 v2 h-3 v2 h3 v2 h-3 v2 h3 v2 h-3 v2 h4`} stroke={PIN} strokeWidth="0.5" fill="none" />
      <rect x="7" y={top + 2.5} width="16.5" height="13" rx="0.6" fill={METAL} />
      <rect x={w * 0.62} y={h / 2 - 2.5} width="5" height="5" rx="0.4" fill="#0b0f14" />
      {usb.map((y) => <rect key={y} x={w - 4.5} y={y - 3.5} width="5.5" height="7" rx="0.6" fill={METAL} />)}
    </g>
  );
}

function D1Mini32(): JSX.Element {
  // 39 x 31.5 mm, WROOM module on the left, two rows of ten per side, micro-USB right.
  return (
    <g>
      <rect x="0" y="0" width="39" height="31.5" rx="1.5" fill={PCB} />
      {[1.5, 4.04, 27.46, 30].map((y) => <Pins key={y} x={7.5} y={y} count={10} pitch={2.54} />)}
      <rect x="0.5" y="6.6" width="24.5" height="18" rx="0.8" fill="#0d1117" />
      <path d="M1.5 9 h4 v2 h-3 v2 h3 v2 h-3 v2 h3 v2 h-3 v2 h4" stroke={PIN} strokeWidth="0.5" fill="none" />
      <rect x="7.5" y="8" width="16.5" height="15.2" rx="0.6" fill={METAL} />
      <rect x="34.5" y="12.2" width="5.5" height="7" rx="0.6" fill={METAL} />
    </g>
  );
}

/** Raspberry Pi or Jetson: 40-pin header on the top edge, sockets right. */
function Computer(): JSX.Element {
  return (
    <g>
      <rect x="0" y="0" width="85" height="56" rx="3" fill={PCB} />
      <rect x="6" y="1" width="52" height="5.4" rx="0.4" fill="#0b0f14" />
      {[2.4, 4.94].map((y) => <Pins key={y} x={7.8} y={y} count={20} pitch={2.54} />)}
      <rect x="21" y="20" width="16" height="16" rx="1" fill={METAL} />
      <rect x="43" y="22" width="10" height="12" rx="0.6" fill="#0b0f14" />
      {[3, 21, 39].map((y) => <rect key={y} x="69" y={y} width="17.5" height="14" rx="0.8" fill={METAL} stroke="#6b7280" strokeWidth="0.4" />)}
    </g>
  );
}

const ART: Record<string, { w: number; h: number; draw: () => JSX.Element }> = {
  devkitc38: { w: 58, h: 28, draw: DevKitC38 },
  pi: { w: 86.5, h: 56, draw: Computer },
  jetson: { w: 86.5, h: 56, draw: Computer },
  devkit30: { w: 53, h: 28, draw: () => <ModuleBoard w={51.5} h={28} pins={15} usb={[14]} /> },
  nodemcu32s: { w: 50, h: 25.4, draw: () => <ModuleBoard w={48.5} h={25.4} pins={19} usb={[12.7]} /> },
  d1mini32: { w: 40.5, h: 31.5, draw: D1Mini32 },
  's3-devkitc1': { w: 64.5, h: 25.4, draw: () => <ModuleBoard w={63} h={25.4} pins={22} usb={[6.5, 18.9]} /> },
  'c3-supermini': { w: 24, h: 18, draw: C3SuperMini },
  'xiao-s3': { w: 22.5, h: 17.5, draw: XiaoS3 },
  's2-mini': { w: 36.5, h: 25.4, draw: S2Mini },
  'c6-devkit': { w: 54.5, h: 28, draw: C6DevKit },
};

/** Same scale on every card, so the size difference between boards shows. */
export function BoardArt({ id, scale = 2 }: { id: string; scale?: number }): JSX.Element | null {
  const art = ART[id];
  if (!art) return null;
  return (
    <svg width={art.w * scale} height={art.h * scale} viewBox={`-1.5 -0.5 ${art.w + 1} ${art.h + 1}`} aria-hidden="true">
      {art.draw()}
    </svg>
  );
}

export function RoundScreenArt({ size = 64 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="3" fill={PCB} />
      <circle cx="20" cy="20" r="16" fill="#05060a" stroke="#4b5563" strokeWidth="1" />
      <circle cx="20" cy="20" r="13" fill="none" stroke="#2563eb" strokeOpacity="0.5" strokeWidth="0.6" />
      <Pins x={8} y={2.6} count={7} pitch={4} />
    </svg>
  );
}

export type ScreenShape = 'round' | 'square' | 'wide' | 'cyd';

/** Top view of a screen module by shape, same style as RoundScreenArt. */
export function ScreenArt({ shape, size = 56 }: { shape: ScreenShape; size?: number }): JSX.Element {
  if (shape === 'round') return <RoundScreenArt size={size} />;
  const wide = shape !== 'square';
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y={wide ? 7 : 1} width="38" height={wide ? 26 : 38} rx="3" fill={PCB} />
      <rect x={wide ? 4 : 6} y={wide ? 10 : 6} width={wide ? 30 : 28} height={wide ? 20 : 28} rx="1" fill="#05060a" stroke="#4b5563" strokeWidth="1" />
      {shape === 'cyd' ? <rect x="35" y="16" width="2.5" height="8" rx="0.6" fill="#9ca3af" /> : (wide ? <Pins x={36.5} y={12} count={5} pitch={4} vertical /> : <Pins x={8} y={2.6} count={7} pitch={4} />)}
    </svg>
  );
}
