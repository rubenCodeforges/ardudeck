import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, TriangleAlert, Undo2 } from 'lucide-react';
import type { Cockpit } from './cockpit-model';
import { mounted } from './display-modules';
import { Face, Heading, Hud } from './parts';
import { PICKS, SCHEME_IDS, hardToRead, pickColor, rolesOf, type Colors } from './schemes';

const K = 'companion:cockpit.colors'; const CARD_H = 104; const TUNE_H = 190; const HUD_MM = 27.7;
const SWATCHES = ['sky', 'ground', 'text', 'info', 'nav', 'ok', 'symbol', 'scope'] as const;

/** Ready-made colours for the whole cockpit, then each colour on its own. The style keeps its instruments and lettering. */
export function SchemePicker({ kit, setKit }: { kit: Cockpit; setKit: (next: (kit: Cockpit) => Cockpit) => void }): JSX.Element {
  const { t } = useTranslation(); const [before, setBefore] = useState<Colors | null>(null); const { cabin, colors } = kit;
  const set = (next: Colors | undefined) => setKit(({ colors: _was, ...k }) => ({ ...k, ...(next ? { colors: next } : {}) }));
  const main = kit.screens[kit.screens.length === 3 ? 1 : 0]!; const on = mounted(main); const roles = rolesOf(cabin, colors); const bad = hardToRead(cabin, colors).filter((r) => r !== 'hud' || kit.hud); const own = colors?.own ?? {}; const tuned = Object.keys(own).length > 0;
  const all = kit.screens.map(mounted); const mmW = all.reduce((a, s) => a + s.mmW, kit.hud ? HUD_MM : 0); const gaps = 10 * (all.length - (kit.hud ? 0 : 1)); const k = Math.min((400 - gaps) / mmW, TUNE_H / Math.max(...all.map((s) => s.mmH), kit.hud ? HUD_MM : 0));
  const pick = (next: Colors | undefined) => { setBefore(tuned ? colors! : null); set(next); };
  return (
    <section aria-label={t(`${K}.title`)} className="space-y-3 rounded-2xl border border-subtle bg-surface p-4">
      <div className="flex items-center justify-between"><Heading>{t(`${K}.title`)}</Heading>
        {before && !tuned && <button type="button" onClick={() => { set(before); setBefore(null); }} className="flex items-center gap-1.5 rounded-lg border border-subtle px-2.5 py-1 text-xs text-content hover:bg-surface-raised"><Undo2 className="h-3.5 w-3.5" />{t(`${K}.undo`)}</button>}
      </div>
      <div role="radiogroup" aria-label={t(`${K}.title`)} className="grid grid-cols-[repeat(auto-fit,minmax(124px,1fr))] gap-2">
        {[undefined, ...SCHEME_IDS].map((id) => { const mine = id ? { scheme: id } : undefined; const r = rolesOf(cabin, mine); const picked = colors?.scheme === id; return (
          <button key={id ?? 'own'} type="button" role="radio" aria-checked={picked} onClick={() => { if (!picked) pick(mine); }} className={`flex flex-col overflow-hidden rounded-xl border text-left ${picked ? 'border-blue-500 ring-1 ring-blue-500' : 'border-subtle hover:bg-surface-raised'}`}>
            <span className="flex w-full items-center justify-center bg-neutral-800 py-2" style={{ height: CARD_H + 16 }}><Face type={on} face={main.face} areas={main.areas} colors={mine ?? null} width={Math.min(120, (CARD_H * on.w) / on.h)} /></span>
            <span className="space-y-1.5 px-2.5 py-2"><span className={`block truncate text-xs ${picked ? 'font-semibold text-content' : 'text-content'}`}>{t(`${K}.scheme.${id ?? 'own'}`)}</span>
              <span className="flex overflow-hidden rounded-sm" aria-hidden>{SWATCHES.map((s) => <span key={s} className="h-2.5 flex-1" style={{ background: r[s] }} />)}</span></span>
          </button>
        ); })}
      </div>
      <div className="flex items-start gap-5 border-t border-subtle pt-4">
        <div className="flex w-[424px] shrink-0 items-center justify-center rounded-xl bg-neutral-800 p-3" style={{ minHeight: TUNE_H + 24, gap: 10 }}>
          {all.map((s, i) => <Face key={i} type={s} face={kit.screens[i]!.face} areas={kit.screens[i]!.areas} width={s.mmW * k} />)}
          {kit.hud && <Hud style={kit.hud.style} width={HUD_MM * k} />}
        </div>
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex h-6 items-center justify-between"><Heading>{t(`${K}.tune`)}</Heading>{tuned && <button type="button" onClick={() => set(colors?.scheme ? { scheme: colors.scheme } : undefined)} className="flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs text-content-secondary hover:bg-surface-raised hover:text-content"><RotateCcw className="h-3 w-3" />{t(`${K}.resetAll`)}</button>}</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-1.5">
            {PICKS.filter((r) => r !== 'hud' || kit.hud).map((r) => { const name = t(`${K}.role.${r}`); return (
              <div key={r} className={`flex items-center gap-2 rounded-lg border py-1 pl-1.5 pr-1 ${bad.includes(r) ? 'border-amber-500' : 'border-subtle'}`}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2"><input type="color" value={roles[r]} onChange={(e) => { const v = e.target.value; setBefore(null); setKit((q) => ({ ...q, colors: pickColor(q.colors, r, v) })); }} className="h-6 w-7 shrink-0 cursor-pointer rounded border border-subtle bg-transparent p-0" /><span className="truncate text-xs text-content" title={name}>{name}</span></label>
                {bad.includes(r) && <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                {own[r] && <button type="button" title={t(`${K}.reset`)} aria-label={`${name}: ${t(`${K}.reset`)}`} onClick={() => set(pickColor(colors, r, null))} className="shrink-0 rounded p-1 text-content-secondary hover:bg-surface-raised hover:text-content"><RotateCcw className="h-3 w-3" /></button>}
              </div>
            ); })}
          </div>
          <p role="status" className={`text-xs ${bad.length ? 'text-amber-600 dark:text-amber-400' : 'text-content-secondary'}`}>{bad.length ? t(`${K}.hard`, { list: bad.map((r) => t(`${K}.role.${r}`)).join(', ') }) : t(`${K}.warnings`)}</p>
        </div>
      </div>
    </section>
  );
}
