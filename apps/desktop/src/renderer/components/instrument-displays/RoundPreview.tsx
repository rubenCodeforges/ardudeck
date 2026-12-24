import { useEffect, useId, useState } from 'react';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { usePreviewIsLive } from '../cockpit/use-flight';
import { BoardPreview, DisplayFace, EXTRA_FACES } from './DisplayFaces';
import { DepthFace, hasDepthArt } from './depth/DepthFace';
import { SourceBadge } from './depth/SourceBadge';
import type { DisplayInputId, DisplayPageId } from '../../../shared/instrument-display-types';

// Mirrors what the firmware draws, so the face text stays English like on the device.
const FACE_LABEL: Partial<Record<DisplayPageId, string>> = {
  speed: 'AIRSPEED', altitude: 'ALTITUDE', vsi: 'CLIMB', battery: 'BATTERY', gps: 'SATELLITES', // i18n-exempt
};
const INPUT_CHIP: Record<DisplayInputId, { text: string; color: string }> = {
  net: { text: 'Wi-Fi', color: '#3b82f6' }, usb: { text: 'USB', color: '#a3a3a3' }, can: { text: 'CAN', color: '#22c55e' }, // i18n-exempt
};

const rad = (d: number) => (d * Math.PI) / 180;
const pt = (r: number, a: number): [number, number] => [120 + Math.sin(rad(a)) * r, 120 - Math.cos(rad(a)) * r];
function arc(r: number, a0: number, a1: number): string {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

interface Live { roll: number; pitch: number; hdg: number; alt: number; spd: number; climb: number; batt: number; volt: number; amps: number; sats: number; fix: number }

function useLive(): Live {
  // Live unless the user picked the sample flight while connected, like the cockpit pictures.
  const connected = usePreviewIsLive();
  const att = useTelemetryStore((s) => s.attitude);
  const vfr = useTelemetryStore((s) => s.vfrHud);
  const pos = useTelemetryStore((s) => s.position);
  const bat = useTelemetryStore((s) => s.battery);
  const gps = useTelemetryStore((s) => s.gps);
  const [t, setT] = useState(0);
  useEffect(() => {
    if (connected) return;
    const id = setInterval(() => setT((v) => v + 0.05), 50);
    return () => clearInterval(id);
  }, [connected]);
  if (connected) {
    return {
      roll: att?.roll ?? 0, pitch: att?.pitch ?? 0, hdg: vfr?.heading ?? 0, alt: pos?.relativeAlt ?? 0,
      spd: vfr?.airspeed || vfr?.groundspeed || 0, climb: vfr?.climb ?? 0, batt: Math.max(0, bat?.remaining ?? 0),
      volt: bat?.voltage ?? 0, amps: bat?.current ?? 0, sats: gps?.satellites ?? 0, fix: gps?.fixType ?? 0,
    };
  }
  return {
    roll: 28 * Math.sin(t * 0.7), pitch: 9 * Math.sin(t * 0.45), hdg: ((t * 14) % 360 + 360) % 360, alt: 120 + 45 * Math.sin(t * 0.3),
    spd: 17 + 6 * Math.sin(t * 0.5), climb: 4.2 * Math.cos(t * 0.3), batt: 64, volt: 23.8, amps: 18.4, sats: 14, fix: 3,
  };
}

export function RoundPreview({ board = false, ...face }: FaceProps & { board?: boolean }): JSX.Element {
  return <BoardPreview.Provider value={board}><PreviewFace {...face} /></BoardPreview.Provider>;
}

interface FaceProps { page: DisplayPageId; size?: number; input?: DisplayInputId | 'none'; alert?: { word: string; detail: string } }

function PreviewFace({ page, size = 200, input, alert }: FaceProps): JSX.Element {
  const uid = useId().replace(/:/g, '');
  const live = useLive();
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (!alert) return;
    const id = setInterval(() => setBlink((b) => !b), 400);
    return () => clearInterval(id);
  }, [alert]);

  const hdgText = String(Math.round(((live.hdg % 360) + 360) % 360) % 360).padStart(3, '0');
  const ticks: { x1: number; y1: number; x2: number; y2: number; c: string; w: number; tx: number; ty: number; label: string }[] = [];
  const arcs: { d: string; c: string; w: number }[] = [];
  let needle: number | null = null;
  let value = '';
  let unit = '';
  let valueY = 176;
  let valueSize = 26;
  let unitY = 196;

  const gauge = (v0: number, v1: number, val: number, major: number, minor: number) => {
    const ang = (x: number) => -135 + ((Math.min(v1, Math.max(v0, x)) - v0) / (v1 - v0)) * 270;
    for (let x = v0; x <= v1 + 1e-6; x += minor) {
      const isMaj = Math.abs((x - v0) / major - Math.round((x - v0) / major)) < 1e-6;
      const a = ang(x);
      const [x1, y1] = pt(isMaj ? 96 : 102, a);
      const [x2, y2] = pt(110, a);
      const [tx, ty] = pt(80, a);
      ticks.push({ x1, y1, x2, y2, c: '#c9ccd3', w: isMaj ? 3 : 1.5, tx, ty, label: isMaj ? String(Math.abs(Math.round(x))) : '' });
    }
    needle = ang(val);
  };

  if (page === 'speed') {
    arcs.push({ d: arc(110, -135 + (8 / 40) * 270, -135 + (28 / 40) * 270), c: '#28be5a', w: 6 });
    arcs.push({ d: arc(110, -135 + (28 / 40) * 270, -135 + (34 / 40) * 270), c: '#f0aa1e', w: 6 });
    gauge(0, 40, live.spd, 10, 2);
    value = live.spd.toFixed(1); unit = 'm/s';
  } else if (page === 'altitude') {
    gauge(0, 300, live.alt, 50, 10);
    value = String(Math.round(live.alt)); unit = 'm rel';
  } else if (page === 'vsi') {
    gauge(-10, 10, live.climb, 5, 1);
    valueY = 160; unitY = 180; value = (live.climb >= 0 ? '+' : '') + live.climb.toFixed(1); unit = 'm/s';
  } else if (page === 'battery') {
    const c = live.batt > 40 ? '#28be5a' : live.batt > 20 ? '#f0aa1e' : '#e13232';
    arcs.push({ d: arc(100, -135, 135), c: '#2a2e37', w: 16 });
    if (live.batt > 0) arcs.push({ d: arc(100, -135, -135 + (Math.min(100, live.batt) / 100) * 270), c, w: 16 });
    value = live.volt.toFixed(1) + 'V'; valueY = 120; valueSize = 30; unit = `${Math.round(live.batt)}%   ${live.amps.toFixed(1)} A`; unitY = 150;
  } else if (page === 'gps') {
    value = String(live.sats); valueY = 132; valueSize = 48; unit = live.fix >= 3 ? '3D FIX' : live.fix === 2 ? '2D FIX' : 'NO FIX'; unitY = 166; // i18n-exempt
  } else if (page === 'heading') {
    const names: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    for (let d = 0; d < 360; d += 10) {
      const a = d - live.hdg;
      const isMaj = d % 30 === 0;
      const [x1, y1] = pt(isMaj ? 96 : 102, a);
      const [x2, y2] = pt(110, a);
      const [tx, ty] = pt(80, a);
      ticks.push({ x1, y1, x2, y2, c: d === 0 ? '#e13232' : '#c9ccd3', w: isMaj ? 3 : 1.5, tx, ty, label: isMaj ? names[d] ?? String(d / 10) : '' });
    }
    value = hdgText + '°'; valueY = 131; valueSize = 30;
  }

  const chip = input && input !== 'none' && !alert ? INPUT_CHIP[input] : null;
  const chipW = chip ? 26 + chip.text.length * 6.5 : 0;
  const bezel = Math.round(size * 0.025);

  if (!alert && hasDepthArt(page)) {
    return (
      <div style={{ width: size, height: size }} className="relative shrink-0 rounded-full shadow-[0_10px_30px_rgba(0,0,0,0.45)] font-mono">
        <DepthFace page={page} size={size} />
        <svg viewBox="0 0 240 240" width={size} height={size} className="pointer-events-none absolute inset-0" aria-hidden="true">
          <SourceBadge input={input} />
        </svg>
      </div>
    );
  }

  return (
    <div style={{ width: size, height: size, padding: bezel }} className="shrink-0 rounded-full bg-[#05060a] shadow-[0_0_0_2px_#23262e,0_10px_30px_rgba(0,0,0,0.45)] font-mono">
      <svg viewBox="0 0 240 240" width="100%" height="100%" className="block rounded-full" aria-hidden="true">
        <defs><clipPath id={`face${uid}`}><circle cx="120" cy="120" r="120" /></clipPath></defs>
        <g clipPath={`url(#face${uid})`}>
          {EXTRA_FACES.has(page) ? <DisplayFace page={page} /> : page === 'attitude' ? (
            <>
              <rect width="240" height="240" fill="#2878cd" />
              <g transform={`rotate(${-live.roll} 120 120) translate(0 ${live.pitch * 3})`}>
                <rect x="-200" y="120" width="640" height="400" fill="#8c5a28" />
                <line x1="-200" y1="120" x2="440" y2="120" stroke="#fff" strokeWidth="2" />
                {[-30, -25, -20, -15, -10, -5, 5, 10, 15, 20, 25, 30].map((k) => {
                  const w = k % 10 === 0 ? 26 : 13;
                  const y = 120 - k * 3;
                  return (
                    <g key={k}>
                      <line x1={120 - w} x2={120 + w} y1={y} y2={y} stroke="#fff" strokeWidth="2" />
                      {k % 10 === 0 && <text x={120 + w + 12} y={y + 3.5} fill="#fff" fontSize="10" textAnchor="middle">{Math.abs(k)}</text>}
                    </g>
                  );
                })}
              </g>
              <g transform={`rotate(${-live.roll} 120 120)`}><path d="M120 34 L114 46 L126 46 Z" fill="#ffd23c" /></g>
              {[-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map((a) => {
                const [x1, y1] = pt(a % 30 === 0 ? 86 : 93, a);
                const [x2, y2] = pt(102, a);
                return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" strokeWidth="2" />;
              })}
              <rect x="58" y="118" width="38" height="5" fill="#ffd23c" />
              <rect x="144" y="118" width="38" height="5" fill="#ffd23c" />
              <rect x="94" y="118" width="5" height="12" fill="#ffd23c" />
              <rect x="141" y="118" width="5" height="12" fill="#ffd23c" />
              <circle cx="120" cy="120" r="4" fill="#ffd23c" />
              <rect x="90" y="8" width="60" height="26" rx="6" fill="#000" />
              <text x="120" y="27" fill="#fff" fontSize="17" textAnchor="middle" fontWeight="700">{hdgText}</text>
              <rect x="58" y="182" width="124" height="24" rx="6" fill="#000" />
              <text x="120" y="199" fill="#fff" fontSize="12" textAnchor="middle">{`${Math.round(live.alt)}m  ${live.spd.toFixed(1)}m/s`}</text>
            </>
          ) : (
            <>
              <rect width="240" height="240" fill="#12141a" />
              {arcs.map((a, i) => <path key={i} d={a.d} stroke={a.c} strokeWidth={a.w} fill="none" />)}
              {ticks.map((k, i) => (
                <g key={i}>
                  <line x1={k.x1} y1={k.y1} x2={k.x2} y2={k.y2} stroke={k.c} strokeWidth={k.w} />
                  {k.label && <text x={k.tx} y={k.ty} fill="#c9ccd3" fontSize="13" textAnchor="middle" dominantBaseline="middle">{k.label}</text>}
                </g>
              ))}
              {page === 'gps' && Array.from({ length: 24 }, (_, i) => {
                const [x, y] = pt(100, i * 15);
                return <circle key={i} cx={x} cy={y} r="4.5" fill={i < live.sats ? '#28be5a' : '#3a3f4a'} />;
              })}
              {FACE_LABEL[page] && <text x="120" y="78" fill="#8b9099" fontSize="12" textAnchor="middle" letterSpacing="1.5">{FACE_LABEL[page]}</text>}
              <text x="120" y={valueY} fill="#fff" fontSize={valueSize} textAnchor="middle" fontWeight="700">{value}</text>
              {unit && <text x="120" y={unitY} fill="#8b9099" fontSize="12" textAnchor="middle">{unit}</text>}
              {needle !== null && (
                <>
                  <g transform={`rotate(${needle} 120 120)`}><path d="M120 28 L124 120 L120 136 L116 120 Z" fill="#f2f3f5" /></g>
                  <circle cx="120" cy="120" r="7" fill="#f2f3f5" />
                  <circle cx="120" cy="120" r="3" fill="#000" />
                </>
              )}
              {page === 'heading' && <path d="M120 22 L113 8 L127 8 Z" fill="#ffd23c" />}
            </>
          )}
          {alert && (
            <>
              <rect width="240" height="240" fill={blink ? '#b91c1c' : '#7f1d1d'} />
              <circle cx="120" cy="120" r="112" fill="none" stroke="#fff" strokeWidth="6" opacity={blink ? 1 : 0.4} />
              <path d="M120 46 L146 92 L94 92 Z" fill="none" stroke="#fff" strokeWidth="5" strokeLinejoin="round" />
              <rect x="117.5" y="60" width="5" height="17" fill="#fff" />
              <rect x="117.5" y="81" width="5" height="5" fill="#fff" />
              <text x="120" y="128" fill="#fff" fontSize="22" textAnchor="middle" fontWeight="800">{alert.word}</text>
              <text x="120" y="160" fill="#fff" fontSize="14" textAnchor="middle" opacity="0.9">{alert.detail}</text>
            </>
          )}
          {chip && (
            <>
              <rect x={120 - chipW / 2} y="214" width={chipW} height="17" rx="8.5" fill="#000" opacity="0.8" stroke={chip.color} strokeWidth="1" />
              <circle cx={120 - chipW / 2 + 10} cy="222.5" r="3" fill={chip.color} />
              <text x={120 - chipW / 2 + 17} y="226.5" fill="#e5e7eb" fontSize="10.5">{chip.text}</text>
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
