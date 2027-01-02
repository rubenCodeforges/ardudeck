import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LAYOUTS } from '../instrument-displays/board-layouts';
import { ESP32_BOARDS } from '../companion/esp32-boards';
import { extraPins, faceThatFits, type Cockpit, type CockpitBoard, type PanelScreen } from './cockpit-model';
import { chipLabel, mounted } from './display-modules';
import { Face, Hud, outline, useScreenLabel } from './parts';
import { ART_H, OTHER_NAME, STRIP_H, planWiring, type PlacedModule, type WireModule } from './wiring-plan';

const MONO = 'ui-monospace, monospace';
const signals = (p: { sck: number; mosi: number; dc: number; rst: number }, cs: number): WireModule['pins'] => ({ SCK: p.sck, MOSI: p.mosi, DC: p.dc, RST: p.rst, CS: cs });
const HUD_MODULE = 'st7789-154';
/** Every module stands upright here, so the picture does too, however the screen is mounted. */
const upright = (s: PanelScreen) => { const own = mounted(s); const on = mounted({ type: s.type, rot: 0 }); return own.w / own.h === on.w / on.h ? { on: own, face: s.face, areas: s.areas } : { on, face: faceThatFits(s.face, { type: s.type, rot: 0 }), areas: undefined }; };

const smooth = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** A wire that draws itself when it appears and slides when it has to make room. */
function WirePath({ path, color }: { path: string; color: string }): JSX.Element {
  const ref = useRef<SVGPathElement>(null);
  useEffect(() => { if (smooth()) ref.current?.animate?.([{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { duration: 700, easing: 'ease-in-out' }); }, []);
  return <path ref={ref} d={path} pathLength={1} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" style={{ d: `path("${path}")`, transition: smooth() ? 'd .35s ease' : undefined } as React.CSSProperties} />;
}

/** The board as printed, with every wire to the printed pins of every screen. */
export function WiringDrawing({ kit, board, boardId }: { kit: Cockpit; board: CockpitBoard; boardId: string }): JSX.Element {
  const { t } = useTranslation(); const inch = useScreenLabel(); const { pins } = board; const own = pins.hud.own; const layout = LAYOUTS[boardId]!; const name = ESP32_BOARDS.find((b) => b.id === boardId)?.name ?? boardId;
  const many = kit.screens.length > 1 || (!!kit.hud && !own);
  const extra = extraPins(kit, board);
  const screens: WireModule[] = kit.screens.map((s, i) => ({ type: s.type, title: inch(mounted(s).module), pins: { ...signals(pins, pins.cs[i] ?? 0), ...extra.pins }, extras: i ? undefined : extra.on, cs: many ? `CS ${i + 1}` : 'CS' })); // i18n-exempt: pin name
  const hud: WireModule[] = kit.hud ? [{ type: HUD_MODULE, title: 'HUD', pins: signals(own ?? pins, pins.hud.cs), cs: own ? 'CS' : 'CS HUD' }] : []; // i18n-exempt: pin name
  const plan = planWiring(layout, own ? screens : [...screens, ...hud], own ? hud : []); const { board: b } = plan; const used = new Map(plan.wires.map((w) => [w.pin, w]));
  /** On boards with two rows per side the wire covers the name of an outer pin, so the name stands beside the wire, next to the board. */
  const outerName = (w: (typeof plan.wires)[number], first: boolean) => (layout.topInner && w.tagUp === first && [...layout.top, ...layout.bottom].includes(w.pin) ? <tspan className="fill-current text-content" fontWeight="400">{first ? `${w.pin.silk} ` : ` ${w.pin.silk}`}</tspan> : null);
  return (
    <div className="flex flex-col rounded-xl border border-subtle bg-surface px-4 pb-3 pt-4">
      <svg viewBox={`0 0 ${plan.w} ${plan.h}`} className="mx-auto w-full" style={{ maxHeight: 'calc(92vh - 236px)' }} role="img" aria-label={`${t('companion:cockpit.setup.wiringAbout', { chip: name })}: ${plan.wires.filter((w) => w.tag).map((w) => `${w.tag} > ${w.pin.silk}`).join(', ')}`}>
        {plan.wires.map((w) => <g key={w.key}><WirePath path={w.path} color={w.color} />{w.dots.map(([x, y]) => <circle key={x} cx={x} cy={y} r="3.3" fill={w.color} />)}</g>)}
        <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="8" fill="#0f1822" /><rect x={b.x - 8} y={b.y + b.h / 2 - 26} width="22" height="52" rx="3" fill="#111827" stroke="#374151" /><rect x={b.x + b.w - 14} y={b.y + b.h / 2 - 14} width="24" height="28" rx="4" fill="#c9ced6" />
        <text x={b.x + b.w / 2} y={b.y + b.h / 2 + 4} textAnchor="middle" fontSize="11" fill="#9ca3af">{name}</text>
        {b.rows.map((r, i) => { const w = used.get(r.pin); const double = !!layout.topInner; const y = double ? (r.inner ? (r.up ? r.y + 16 : r.y - 10) : r.up ? r.y - 9.5 : r.y + 16) : r.up ? r.y + 20 : r.y - 13; return (
          <g key={i}><circle cx={r.x} cy={r.y} r="6" fill="#0b0f14" stroke={w?.color ?? '#d4a72c'} strokeWidth={w ? 3 : 1.6} />
            {!(double && w && !r.inner) && <text x={r.x} y={y} textAnchor="middle" fontSize={r.pin.silk.length > 3 ? 7.5 : r.pin.silk.length > 2 ? 8.5 : 10} fontWeight="700" fontFamily={MONO} fill={w ? '#fff' : '#7b8694'}>{r.pin.silk}</text>}</g>); })}
        {/* Wires of a pin on the board's inner row pass over its outer row. */}
        {plan.wires.map((w) => <g key={w.key}><path d={/^M[^HV]*V[\d.]+/.exec(w.path)![0]} fill="none" stroke={w.color} strokeWidth="2.4" /><text transform={`translate(${w.tagX}, ${w.tagY + (w.tagUp ? 4 : -4)}) rotate(-90)`} textAnchor={w.tagUp ? 'start' : 'end'} fontSize="10.5" fontWeight="700" fontFamily={MONO} fill={w.color}>{outerName(w, true)}{w.tag}{outerName(w, false)}</text></g>)}
        {plan.modules.map((m, i) => <Module key={i} m={m} picture={(w) => { const s = kit.screens[i]; if (!s) return <Hud style={kit.hud!.style} width={w} />; const { on, face, areas } = upright(s); return <Face type={on} face={face} areas={areas} width={w} live={false} />; }} ratio={kit.screens[i] ? upright(kit.screens[i]!).on.w / upright(kit.screens[i]!).on.h : 1} title={kit.screens[i] ? m.title : t('companion:cockpit.setup.hudFlat')} number={many && kit.screens[i] ? i + 1 : undefined} />)}
      </svg>
      <p className="mt-2 text-center text-[11px] text-content-tertiary">{t(layout.noteKey)} {t('displays:pinout.view')}</p>
    </div>
  );
}

/** The module with its pin row enlarged: names and order are the printed ones. */
function Module({ m, picture, ratio, title, number }: { m: PlacedModule; picture: (w: number) => JSX.Element; ratio: number; title: string; number?: number }): JSX.Element {
  const d = m.module; const k = ART_H / d.h; const a = d.active; const x = m.x + 8; const w = Math.min(a.w, a.h * ratio) * k; const h = w / ratio;
  const cx = x + (m.turned ? d.w - a.x - a.w / 2 : a.x + a.w / 2) * k; const cy = m.y + (m.turned ? d.h - a.y - a.h / 2 : a.y + a.h / 2) * k;
  return (
    <g>
      <g transform={`translate(${x} ${m.y}) scale(${k})${m.turned ? ` rotate(180 ${d.w / 2} ${d.h / 2})` : ''}`}><path d={outline(d)} fill="#1c3a5e" stroke="#5f7fa6" strokeWidth=".5" />{d.round ? <circle cx={d.w / 2} cy={d.w / 2} r={d.glass.w / 2} fill="#0b0d0f" /> : <rect x={d.glass.x} y={d.glass.y} width={d.glass.w} height={d.glass.h} fill="#0b0d0f" />}</g>
      <foreignObject x={cx - w / 2} y={cy - h / 2} width={w} height={h}>{picture(w)}</foreignObject>
      <foreignObject x={x + d.w * k + 8} y={m.y} width={m.w - d.w * k - 18} height={ART_H}><div className="flex h-full flex-col justify-center gap-1 text-[11px] leading-tight text-content">{number && <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-semibold text-white">{number}</span>}<span className="font-semibold">{title}</span><span className="text-[10px] text-content-secondary">{chipLabel(d)}</span></div></foreignObject>
      <rect x={m.x} y={m.stripY} width={m.w} height={STRIP_H} rx="5" fill="#1c3a5e" stroke="#5f7fa6" />
      {m.spare.map((p) => { const edge = m.stripY + (m.up ? STRIP_H - 8 : 8); return (
        <g key={p.name} opacity=".55"><path d={`M${p.x - 3.5} ${edge - 3.5}l7 7m0-7l-7 7`} stroke="#b9cbe0" strokeWidth="1.6" />
          <text transform={`translate(${p.x + 3.4} ${edge + (m.up ? -8 : 8)}) rotate(-90)`} textAnchor={m.up ? 'start' : 'end'} fontSize="9.5" fontFamily={MONO} fill="#b9cbe0">{p.name}</text></g>); })}
      {m.names.map((p) => { const edge = m.stripY + (m.up ? STRIP_H - 8 : 8); const other = OTHER_NAME[p.name]; return (
        <g key={p.name}><circle cx={p.x} cy={edge} r="4" fill="#0b0f14" stroke="#d9b44a" strokeWidth="1.8" />
          <text transform={`translate(${p.x + 3.6} ${edge + (m.up ? -8 : 8)}) rotate(-90)`} textAnchor={m.up ? 'start' : 'end'} fontSize="10.5" fontWeight="700" fontFamily={MONO} fill="#fff">{!m.up && other && <tspan fontSize="7.5" fontWeight="400" fill="#b9cbe0">{other} </tspan>}{p.name}{m.up && other && <tspan fontSize="7.5" fontWeight="400" fill="#b9cbe0" dx="3">{other}</tspan>}</text></g>); })}
    </g>
  );
}
