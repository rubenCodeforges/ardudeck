// Top views of the supported boards, drawn to scale against each other (1 unit = 1 mm).

const PCB = '#1f2a37';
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

const ART: Record<string, { w: number; h: number; draw: () => JSX.Element }> = {
  devkitc38: { w: 58, h: 28, draw: DevKitC38 },
  'c3-supermini': { w: 24, h: 18, draw: C3SuperMini },
  'xiao-s3': { w: 22.5, h: 17.5, draw: XiaoS3 },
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
