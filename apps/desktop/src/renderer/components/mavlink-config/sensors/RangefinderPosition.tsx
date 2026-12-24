/**
 * Where the rangefinder sits, as a drawing to drag on plus plain distances in
 * cm. The vehicle wants signed metres (forward, right, down); nobody should
 * have to know that to measure with a tape.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DraftNumberInput } from '../../../hooks/useNumericDraft';
import { useParameterStore } from '../../../stores/parameter-store';
import { OFFSET_LIMIT_M, clampOffset, niceHalfRange, offsetsToTopView, sideViewToOffsets, topViewToOffsets, type Offsets } from './gps-offset';

const K = 'mavlink-config:rangefinderCard.position';
const VIEW = 220;
const CENTER = VIEW / 2;
const REACH = 88;
const ARM = 62;
/** The side view keeps the body near the top and the ground near the bottom. */
const SIDE_TOP = 48;
const SIDE_BOTTOM = VIEW - 26;
/** Drawn below the body when the landed height is not known. */
const DEFAULT_GROUND_M = 0.3;

/** Arm directions in degrees clockwise from the nose, per ArduPilot FRAME_CLASS. */
const ARMS: Record<number, number[]> = {
  1: [45, 135, 225, 315],
  2: [30, 90, 150, 210, 270, 330],
  3: [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5],
  4: [45, 135, 225, 315],
  5: [60, 180, 300],
  7: [60, 180, 300],
};

function useArms(): number[] {
  return useParameterStore((s) => {
    const multirotor = s.parameters.has('MOT_SPIN_ARM') || s.parameters.has('CA_ROTOR_COUNT');
    return multirotor ? ARMS[s.parameters.get('FRAME_CLASS')?.value ?? 1] ?? ARMS[1]! : NO_ARMS;
  });
}
const NO_ARMS: number[] = [];

function FlightController({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect x={-9} y={-9} width={18} height={18} rx={3} className="fill-surface stroke-current text-content" strokeWidth={1.5} />
      <text textAnchor="middle" dominantBaseline="central" fontSize={8} fontWeight={700} className="fill-current text-content">FC</text>
    </g>
  );
}

function Sensor({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <circle r={13} className="fill-orange-500/25" />
      <circle r={6.5} className="fill-orange-500 stroke-white" strokeWidth={1.5} />
    </g>
  );
}

function Caption({ x, y, text, anchor = 'middle' }: { x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end' }) {
  return <text x={x} y={y} textAnchor={anchor} fontSize={10} fontWeight={600} className="fill-current text-content-secondary">{text}</text>;
}

function SideRow({ value, positive, negative, onChange }: { value: number; positive: string; negative: string; onChange: (v: number) => void }) {
  const [minus, setMinus] = useState(value < 0);
  useEffect(() => { if (value !== 0) setMinus(value < 0); }, [value]);
  const pick = (next: boolean) => {
    setMinus(next);
    if (value !== 0 && next !== minus) onChange(-value);
  };
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 overflow-hidden rounded-lg border border-subtle">
        {[false, true].map((m) => (
          <button
            key={String(m)}
            type="button"
            aria-pressed={minus === m}
            onClick={() => pick(m)}
            className={`flex-1 px-2 py-1.5 text-xs font-medium ${minus === m ? 'bg-orange-500/20 text-content' : 'text-content-secondary hover:text-content'}`}
          >
            {m ? negative : positive}
          </button>
        ))}
      </div>
      <DraftNumberInput
        step={1}
        min={0}
        max={OFFSET_LIMIT_M * 100}
        value={Math.round(Math.abs(value) * 100)}
        onCommit={(cm) => onChange(clampOffset((minus ? -cm : cm) / 100))}
        className="w-20 rounded-lg border bg-surface-raised px-2 py-1.5 text-sm text-content focus:border-blue-500 focus:outline-none"
      />
      <span className="w-5 text-xs text-content-tertiary">cm</span>
    </div>
  );
}

function pointIn(e: PointerEvent<SVGSVGElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * VIEW, y: ((e.clientY - r.top) / r.height) * VIEW };
}

export function RangefinderPosition({ ids, down, landedM }: {
  ids: { x: string; y: string; z: string };
  /** Facing the ground: the beam is drawn down to it. */
  down: boolean;
  /** Sensor to ground with the vehicle landed, when set. */
  landedM: number | null;
}) {
  const { t } = useTranslation();
  const parameters = useParameterStore((s) => s.parameters);
  const setParameter = useParameterStore((s) => s.setParameter);
  const arms = useArms();
  const stored: Offsets = {
    x: parameters.get(ids.x)?.value ?? 0,
    y: parameters.get(ids.y)?.value ?? 0,
    z: parameters.get(ids.z)?.value ?? 0,
  };
  // a drag stays local until the dot is dropped
  const [draft, setDraft] = useState<Offsets | null>(null);
  const frozen = useRef<{ top: number; side: number; bodyY: number } | null>(null);
  const at = draft ?? stored;

  const save = (next: Partial<Offsets>) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      const v = next[axis];
      if (v !== undefined && v !== stored[axis]) void setParameter(ids[axis], v);
    }
  };

  const groundM = landedM !== null ? Math.max(0.1, stored.z + landedM) : Math.max(0, stored.z) + DEFAULT_GROUND_M;
  const highestM = Math.min(0, stored.z);
  const topScale = REACH / niceHalfRange(Math.max(Math.abs(stored.x), Math.abs(stored.y)));
  const sideScale = Math.min(REACH / niceHalfRange(Math.abs(stored.x)), (SIDE_BOTTOM - SIDE_TOP) / (groundM - highestM));
  const scale = frozen.current ?? { top: topScale, side: sideScale, bodyY: SIDE_TOP - highestM * sideScale };

  const dragProps = (toOffsets: (p: { x: number; y: number }) => Partial<Offsets>) => ({
    className: `w-full touch-none select-none ${draft ? 'cursor-grabbing' : 'cursor-grab'}`,
    viewBox: `0 0 ${VIEW} ${VIEW}`,
    onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
      frozen.current = scale;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraft({ ...stored, ...toOffsets(pointIn(e)) });
    },
    onPointerMove: (e: PointerEvent<SVGSVGElement>) => { if (draft) setDraft({ ...draft, ...toOffsets(pointIn(e)) }); },
    onPointerUp: () => {
      frozen.current = null;
      if (draft) save(draft);
      setDraft(null);
    },
    onPointerCancel: () => { frozen.current = null; setDraft(null); },
  });

  const top = offsetsToTopView(at.x, at.y, scale.top);
  const sideX = CENTER + at.x * scale.side;
  const sideY = scale.bodyY + at.z * scale.side;
  const groundY = Math.min(SIDE_BOTTOM, scale.bodyY + groundM * scale.side);

  return (
    <div className="space-y-2">
      <div>
        <div className="text-xs font-medium text-content">{t(`${K}.title`)}</div>
        <p className="text-xs text-content-secondary">{t(`${K}.hint`)}</p>
      </div>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(210px,1fr))]">
        <div className="rounded-lg border border-subtle bg-surface-inset p-2.5">
          <div className="text-[11px] text-content-tertiary">{t(`${K}.fromAbove`)}</div>
          <svg {...dragProps((p) => topViewToOffsets(p.x - CENTER, p.y - CENTER, scale.top))}>
            <g className="stroke-current text-content-tertiary" strokeWidth={6} strokeLinecap="round" opacity={0.55}>
              {arms.map((deg) => {
                const a = (deg * Math.PI) / 180;
                const mx = CENTER + Math.sin(a) * ARM;
                const my = CENTER - Math.cos(a) * ARM;
                return (
                  <g key={deg}>
                    <line x1={CENTER} y1={CENTER} x2={mx} y2={my} />
                    <circle cx={mx} cy={my} r={13} fill="none" strokeWidth={1.5} />
                  </g>
                );
              })}
              {arms.length === 0 && <rect x={CENTER - 22} y={CENTER - 50} width={44} height={100} rx={14} fill="none" strokeWidth={3} />}
            </g>
            <path d={`M ${CENTER} 18 l 8 13 h -16 z`} className="fill-sky-500" />
            <Caption x={CENTER} y={12} text={t(`${K}.frontOfVehicle`)} />
            <line x1={CENTER} y1={CENTER} x2={CENTER + top.dx} y2={CENTER + top.dy} className="stroke-orange-500" strokeWidth={2} strokeDasharray="5 3" />
            <FlightController x={CENTER} y={CENTER} />
            <Sensor x={CENTER + top.dx} y={CENTER + top.dy} />
          </svg>
        </div>
        <div className="rounded-lg border border-subtle bg-surface-inset p-2.5">
          <div className="text-[11px] text-content-tertiary">{t(`${K}.fromTheSide`)}</div>
          <svg {...dragProps((p) => sideViewToOffsets(p.x - CENTER, p.y - scale.bodyY, scale.side))}>
            <g className="stroke-current text-content-tertiary" strokeWidth={6} strokeLinecap="round" opacity={0.55}>
              <line x1={CENTER - ARM} y1={scale.bodyY} x2={CENTER + ARM} y2={scale.bodyY} />
              {arms.length > 0 && [-ARM, ARM].map((dx) => (
                <line key={dx} x1={CENTER + dx - 14} y1={scale.bodyY - 9} x2={CENTER + dx + 14} y2={scale.bodyY - 9} strokeWidth={2} />
              ))}
            </g>
            <path d={`M ${VIEW - 8} 12 l -11 6 v -12 z`} className="fill-sky-500" />
            <Caption x={VIEW - 24} y={15} text={t(`${K}.frontOfVehicle`)} anchor="end" />
            <line x1={0} y1={groundY} x2={VIEW} y2={groundY} className="stroke-current text-content-secondary" strokeWidth={1.5} />
            <Caption x={4} y={groundY + 14} text={t(`${K}.ground`)} anchor="start" />
            {down && (
              <>
                <line x1={sideX} y1={sideY} x2={sideX} y2={groundY} className="stroke-orange-500" strokeWidth={1.5} strokeDasharray="2 3" />
                {landedM !== null && <Caption x={sideX > CENTER ? sideX - 8 : sideX + 8} y={(sideY + groundY) / 2 + 10} text={`${landedM.toFixed(2)} m`} anchor={sideX > CENTER ? 'end' : 'start'} />}
              </>
            )}
            <line x1={CENTER} y1={scale.bodyY} x2={sideX} y2={sideY} className="stroke-orange-500" strokeWidth={2} strokeDasharray="5 3" />
            <FlightController x={CENTER} y={scale.bodyY} />
            <Sensor x={sideX} y={sideY} />
          </svg>
        </div>
        <div className="flex flex-col justify-center gap-3">
          <SideRow value={at.x} positive={t(`${K}.front`)} negative={t(`${K}.behind`)} onChange={(x) => save({ x })} />
          <SideRow value={at.y} positive={t(`${K}.right`)} negative={t(`${K}.left`)} onChange={(y) => save({ y })} />
          <SideRow value={at.z} positive={t(`${K}.below`)} negative={t(`${K}.above`)} onChange={(z) => save({ z })} />
          <p className="text-[11px] text-content-tertiary">{t(`${K}.why`)}</p>
        </div>
      </div>
    </div>
  );
}
