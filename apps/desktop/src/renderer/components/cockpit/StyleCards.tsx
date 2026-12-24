import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Undo2 } from 'lucide-react';
import { useCockpitStore } from '../../stores/cockpit-store';
import { splitOf } from './areas';
import { PRESETS, styled, withStyle, type CabinId, type Cockpit } from './cockpit-model';
import { mounted, type Mounted } from './display-modules';
import { Face, Heading, Hud } from './parts';

const PICTURE_H = 208; const FRAME = 15; const GAP = 12;
/** The metal around the screens. */
const PANEL: Record<CabinId, { panel: string; frame: string; edge: string }> = {
  fighter: { panel: '#4a5154', frame: '#1d2123', edge: '#0f1112' }, cessna: { panel: '#cdc6b7', frame: '#26292b', edge: '#131516' },
  warbird: { panel: '#2a2a27', frame: '#12120f', edge: '#57513f' }, apache: { panel: '#3a3f33', frame: '#191c16', edge: '#0c0e0a' },
};

/** Buttons, knobs or screws of the real thing, around one screen. */
function Frame({ id, w, h, round, children }: { id: CabinId; w: number; h: number; round: boolean; children: React.ReactNode }): JSX.Element {
  const W = w + 2 * FRAME; const H = h + 2 * FRAME; const { frame, edge } = PANEL[id]; const keys = id === 'fighter' || id === 'apache'; const n = Math.max(3, Math.min(5, Math.round(Math.min(w, h) / 34)));
  const corners = ([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([x, y]) => [x ? W - 7 : 7, y ? H - 7 : 7] as const);
  return (
    <div className="relative shrink-0" style={{ width: W, height: H }}>
      <svg width={W} height={H} className="absolute inset-0" aria-hidden>
        <rect x="1" y="1" width={W - 2} height={H - 2} rx={id === 'cessna' ? 9 : 6} fill={frame} stroke={edge} strokeWidth="1.5" />
        {keys && Array.from({ length: n }, (_, i) => { const p = (i + 0.5) / n; const x = FRAME + w * p; const y = FRAME + h * p; return <g key={i} fill="#6c7679" stroke="#0b0d0e"><rect x={x - 5} y="3" width="10" height="7" rx="1.5" /><rect x={x - 5} y={H - 10} width="10" height="7" rx="1.5" /><rect x="3" y={y - 5} width="7" height="10" rx="1.5" /><rect x={W - 10} y={y - 5} width="7" height="10" rx="1.5" /></g>; })}
        {id === 'cessna' && [0.22, 0.78].flatMap((p) => [8, W - 8].map((x) => <g key={`${p} ${x}`}><circle cx={x} cy={FRAME + h * p} r="5.5" fill="#54595c" stroke="#0c0d0e" /><line x1={x} x2={x} y1={FRAME + h * p - 5} y2={FRAME + h * p - 1.5} stroke="#e2e5e6" strokeWidth="1.2" /></g>))}
        {(id === 'warbird' || round) && corners.map(([x, y]) => <g key={`${x} ${y}`}><circle cx={x} cy={y} r="3.6" fill="#77715f" stroke="#0a0a08" /><line x1={x - 2.4} y1={y - 1.4} x2={x + 2.4} y2={y + 1.4} stroke="#1a1915" strokeWidth="1.1" /></g>)}
      </svg>
      <div className="absolute" style={{ left: FRAME, top: FRAME }}>{children}</div>
    </div>
  );
}

/** The user's own displays at one scale, as this style fills them. */
function StylePicture({ id, kit, room }: { id: CabinId; kit: Cockpit; room: number }): JSX.Element {
  const on: Mounted[] = kit.screens.map(mounted); const n = on.length + (kit.hud ? 1 : 0); const hudMm = 27.7; const sum = on.reduce((a, s) => a + s.mmW, kit.hud ? hudMm : 0); const tall = Math.max(...on.map((s) => s.mmH), kit.hud ? hudMm : 0);
  const k = Math.min((room - 2 * GAP - n * 2 * FRAME - (n - 1) * GAP) / sum, (PICTURE_H - 2 * GAP - 2 * FRAME) / tall);
  return (
    <div className="flex items-center justify-center" style={{ height: PICTURE_H, gap: GAP, background: `radial-gradient(ellipse at 50% 0%, rgba(255,255,255,.14), rgba(0,0,0,.22)), ${PANEL[id].panel}` }}>
      {on.map((s, i) => <Frame key={i} id={id} w={s.mmW * k} h={s.mmH * k} round={s.round}><Face type={s} face={kit.screens[i]!.face} areas={kit.screens[i]!.areas} look={id} width={s.mmW * k} /></Frame>)}
      {kit.hud && <Frame id={id} w={hudMm * k} h={hudMm * k} round={false}><Hud style={kit.hud.style} width={hudMm * k} /></Frame>}
    </div>
  );
}

/** Says exactly what goes where. */
function useFills(): (kit: Cockpit) => string {
  const { t } = useTranslation(); const K = 'companion:cockpit.style';
  return ({ screens }) => {
    const face = (f: string) => t(`companion:cockpit.face.${f}`); const s = screens[0]!;
    if (screens.length > 1) return t(`${K}.screens${screens.length === 2 ? 2 : 3}`, { a: face(screens[0]!.face), b: face(screens[1]!.face), c: screens[2] && face(screens[2].face) });
    const on = mounted(s); const which = t(`${K}.${on.round ? 'round' : 'one'}`); if (!s.areas || s.areas.length === 1) return t(`${K}.full`, { which, a: face(s.face) });
    const wide = on.w > on.h; const split = splitOf(s.areas, wide); const [a, b, c] = s.areas.map((x) => face(x.face));
    return t(`${K}.${split === 'three' && wide ? 'threeWide' : split}`, { which, a, b, c });
  };
}

export function StyleCards({ kit, setKit }: { kit: Cockpit; setKit: (next: (kit: Cockpit) => Cockpit) => void }): JSX.Element {
  const { t } = useTranslation(); const fills = useFills(); const [before, setBefore] = useState<{ kit: Cockpit; id: CabinId } | null>(null); const one = kit.screens.length + (kit.hud ? 1 : 0) === 1;
  return (
    <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-4">
      <Heading>{t('companion:cockpit.steps.style')}</Heading>
      <div className={`grid gap-3 ${one ? 'grid-cols-4' : 'grid-cols-2'}`}>
        {PRESETS.map(({ id }) => { const next = withStyle(kit, id); const on = styled(kit, id); return (
          <article key={id} className={`flex flex-col overflow-hidden rounded-xl border ${on ? 'border-blue-500 ring-1 ring-blue-500' : 'border-subtle'}`}>
            <StylePicture id={id} kit={next} room={one ? 244 : 500} />
            <div className="flex flex-1 flex-col gap-1 p-3">
              <h4 className="text-sm font-semibold text-content">{t(`companion:cockpit.preset.${id}.name`)}<span className="ml-2 text-xs font-normal text-content-secondary">{t(`companion:cockpit.preset.${id}.what`)}</span></h4>
              <p className="flex-1 text-xs leading-snug text-content-secondary">{fills(next)}</p>
              <div className="mt-2 flex items-center gap-2">
                {on ? <span role="status" className="flex items-center gap-1.5 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400"><Check className="h-4 w-4" />{t('companion:cockpit.style.applied')}</span>
                  : <button type="button" onClick={() => { setBefore({ kit, id }); setKit((k) => withStyle(k, id)); }} className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500">{t('companion:cockpit.style.apply')}</button>}
                {on && before?.id === id && <button type="button" onClick={() => { useCockpitStore.getState().setKit(before.kit); setBefore(null); }} className="ml-auto flex items-center gap-1.5 rounded-lg border border-subtle px-3 py-1.5 text-sm text-content hover:bg-surface-raised"><Undo2 className="h-3.5 w-3.5" />{t('companion:cockpit.style.undo')}</button>}
              </div>
            </div>
          </article>
        ); })}
      </div>
    </section>
  );
}
