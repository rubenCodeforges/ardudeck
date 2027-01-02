import { useTranslation } from 'react-i18next';
import { turnBox, type DisplayModule, type Mounted, type Rot, mounted } from './display-modules';
import type { Area } from './areas';
import { drawHud, drawPicture, type FaceId, type Fitted, type HudId } from './faces';
import { bearingsOf } from './cockpit-model';
import type { BearingId } from './flight';
import type { LookId } from './looks';
import { paint, type Colors } from './schemes';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useFlightPicture } from './use-flight';

/** `pixels` draws exactly the display's own pixels and enlarges them without smoothing; made smaller, they are smoothed so no line drops out. */
export function Face({ type, face, areas, width, live = true, pixels = false, look, colors, pointers }: { type: Pick<Mounted, 'w' | 'h' | 'round'> & { fitted?: Fitted }; face: FaceId; areas?: Area[]; width: number; live?: boolean; pixels?: boolean; /** Left out, the look of the cockpit. */ look?: LookId; /** Left out, the colours of the cockpit; null for the style's own. */ colors?: Colors | null; /** Left out, the pointers of the cockpit. */ pointers?: readonly BearingId[] }): JSX.Element {
  const own = useCockpitStore((s) => s.kit.cabin); const theirs = useCockpitStore((s) => bearingsOf(s.kit)); const bearings = pointers ?? theirs; const mine = useCockpitStore((s) => s.kit.colors); const tint = colors === undefined ? mine : colors ?? undefined;
  // Drawn about as large as it is shown: shrunk from a big canvas, thin lines break up into dots.
  const k = pixels ? 1 : Math.min(2, (width * 4) / type.w); const ref = useFlightPicture((c, f) => { c.scale(k, k); drawPicture(c, { face, fitted: areas ? undefined : type.fitted, areas, look: look ?? own, colors: tint, bearings }, type.w, type.h, f, type.round); }, type.w * k, type.h * k, live);
  return <canvas ref={ref} width={Math.round(type.w * k)} height={Math.round(type.h * k)} style={{ width, height: (width * type.h) / type.w, borderRadius: type.round ? '50%' : 2, imageRendering: pixels && width * (window.devicePixelRatio || 1) >= type.w ? 'pixelated' : undefined }} className="block bg-black" />;
}
export function Hud({ style, flipX = false, flipY = false, width, colors }: { style: HudId; flipX?: boolean; flipY?: boolean; width: number; colors?: Colors | null }): JSX.Element {
  const mine = useCockpitStore((s) => s.kit.colors); const { hud } = paint('plain', colors === undefined ? mine : colors ?? undefined);
  const k = Math.min(2, (width * 4) / 240); const ref = useFlightPicture((c, f) => { c.scale(k, k); drawHud(c, style, 240, 240, f, hud); }, 240 * k, 240 * k);
  return <canvas ref={ref} width={Math.round(240 * k)} height={Math.round(240 * k)} style={{ width, height: width, borderRadius: 3, transform: `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})` }} className="block bg-black" />;
}
export function Chips<T extends string>({ items, value, onPick, label }: { items: { id: T; label: string; disabled?: boolean; title?: string }[]; value: T; onPick: (id: T) => void; label: string }): JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-subtle bg-surface-input p-0.5">
      {items.map((i) => <button key={i.id} type="button" role="radio" aria-checked={i.id === value} disabled={i.disabled} title={i.title} onClick={() => onPick(i.id)} className={`flex-1 whitespace-nowrap rounded-md px-2 py-1 text-xs disabled:opacity-40 ${i.id === value ? 'bg-surface-raised font-medium text-content' : 'text-content-secondary hover:text-content'}`}>{i.label}</button>)}
    </div>
  );
}
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }): JSX.Element {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${on ? 'bg-blue-600' : 'bg-surface-raised'}`}><span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${on ? 'left-4' : 'left-[2px]'}`} /></button>;
}
export const Heading = ({ children }: { children: string }) => <h3 className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary">{children}</h3>;
export function useScreenLabel(): (m: DisplayModule) => string {
  const { t } = useTranslation();
  return (m) => t(m.round ? 'companion:cockpit.roundInch' : 'companion:cockpit.inch', { size: m.inch });
}
export const mm = (n: number, digits = 1): string => n.toFixed(digits);

/** The outline of the board, upright. */
export function outline(m: DisplayModule): string {
  if (!m.foot) { const r = 1.5; return `M${r} 0H${m.w - r}Q${m.w} 0 ${m.w} ${r}V${m.h - r}Q${m.w} ${m.h} ${m.w - r} ${m.h}H${r}Q0 ${m.h} 0 ${m.h - r}V${r}Q0 0 ${r} 0Z`; }
  const R = m.w / 2; const l = R - m.foot / 2; const y = R + Math.sqrt(R * R - (m.foot / 2) ** 2);
  return `M${l} ${y}A${R} ${R} 0 1 1 ${m.w - l} ${y}V${m.h}H${l}Z`;
}
/** A display the way it is mounted, at `scale` pixels per millimetre, with its picture where the real one is. */
export function ModuleArt({ module: m, rot, face, areas, scale, live = true }: { module: DisplayModule; rot: Rot; face: FaceId; areas?: Area[]; scale: number; live?: boolean }): JSX.Element {
  const on = mounted({ type: m.id, rot }); const a = turnBox(m, m.active, rot); const w = rot % 2 ? m.h : m.w; const h = rot % 2 ? m.w : m.h;
  return (
    <div className="relative shrink-0" style={{ width: w * scale, height: h * scale }}>
      <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 h-full w-full" aria-hidden>
        <g transform={['', `translate(${m.h} 0) rotate(90)`, `translate(${m.w} ${m.h}) rotate(180)`, `translate(0 ${m.w}) rotate(270)`][rot]}>
          <path d={outline(m)} fill="#1c3a5e" stroke="#5f7fa6" strokeWidth=".35" />
          {m.round ? <circle cx={m.w / 2} cy={m.w / 2} r={m.glass.w / 2} fill="#0b0d0f" stroke="#39424a" strokeWidth=".3" /> : <rect {...{ x: m.glass.x, y: m.glass.y, width: m.glass.w, height: m.glass.h }} rx=".6" fill="#0b0d0f" stroke="#39424a" strokeWidth=".3" />}
          {m.holes.map(([x, y]) => <circle key={`${x} ${y}`} cx={x} cy={y} r={m.holeD / 2} fill="#0a0c0e" stroke="#c9a94b" strokeWidth=".45" />)}
          {m.pins.map((p, i) => <circle key={p} cx={m.pin[0] + i * 2.54} cy={m.pin[1]} r=".75" fill="#d9b44a" />)}
        </g>
      </svg>
      <div className="absolute" style={{ left: a.x * scale, top: a.y * scale }}><Face type={on} face={face} areas={areas} width={a.w * scale} live={live} /></div>
    </div>
  );
}
