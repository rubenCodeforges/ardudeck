import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { MAX_SCREENS, addScreen, faceThatFits, sharesWithoutCs, type Cockpit } from './cockpit-model';
import { MODULES } from './display-modules';
import { Heading, ModuleArt, useScreenLabel } from './parts';

/** Pixels per millimetre, the same for every module so their sizes compare. */
const SCALE = 2.05;

/** Step one: which real displays the user has. */
export function DisplayShelf({ kit, setKit, onPicked }: { kit: Cockpit; setKit: (f: (k: Cockpit) => Cockpit) => void; onPicked: (index: number) => void }): JSX.Element {
  const { t } = useTranslation(); const inch = useScreenLabel(); const full = kit.screens.length >= MAX_SCREENS;
  const step = 'flex h-6 w-6 items-center justify-center rounded-md border border-subtle text-content-secondary hover:bg-surface-raised hover:text-content disabled:opacity-30';
  const remove = (id: string) => { if (kit.screens.length < 2) return; setKit((k) => { const at = k.screens.map((s) => s.type).lastIndexOf(id); return { ...k, screens: k.screens.filter((_, i) => i !== at) }; }); onPicked(0); };
  const add = (id: string) => { if (full) return; onPicked(kit.screens.length); setKit((k) => addScreen(k, id)); };
  return (
    <section className="rounded-2xl border border-subtle bg-surface p-4">
      <div className="mb-3 flex items-baseline gap-3"><Heading>{t('companion:cockpit.displays.title')}</Heading><p className="text-xs text-content-secondary">{t('companion:cockpit.displays.lead', { count: MAX_SCREENS })}</p></div>
      <div className="flex items-end justify-between gap-1 overflow-x-auto">
        {MODULES.map((m) => {
          const n = kit.screens.filter((s) => s.type === m.id).length; const name = [inch(m), m.mark].filter(Boolean).join(' ');
          return (
            <div key={m.id} className={`flex min-w-[104px] flex-col items-center gap-2 rounded-xl border px-1.5 pb-2 pt-3 ${n ? 'border-blue-500 bg-blue-600/10' : 'border-transparent'}`}>
              <button type="button" disabled={full} aria-label={t('companion:cockpit.displays.add', { name })} onClick={() => add(m.id)} className={`rounded ${n ? '' : 'opacity-80'} enabled:hover:opacity-100`}><ModuleArt module={m} rot={0} face={faceThatFits(kit.screens.find((s) => s.type === m.id)?.face ?? 'fighter', { type: m.id, rot: 0 })} scale={SCALE} live={false} /></button>
              <div className="text-center"><div className="whitespace-nowrap text-xs font-semibold text-content">{name}</div><div className="whitespace-nowrap text-[11px] text-content-secondary">{m.chip.toUpperCase()}</div><div className="whitespace-nowrap text-[11px] text-content-secondary">{m.px.w} × {m.px.h}</div></div>
              <div className="flex items-center gap-1.5">
                <button type="button" className={step} disabled={!n || kit.screens.length < 2} aria-label={t('companion:cockpit.displays.remove', { name })} onClick={() => remove(m.id)}><Minus className="h-3 w-3" /></button>
                <span className="w-3 text-center text-xs font-semibold tabular-nums text-content">{n}</span>
                <button type="button" className={step} disabled={full} aria-label={t('companion:cockpit.displays.add', { name })} onClick={() => add(m.id)}><Plus className="h-3 w-3" /></button>
              </div>
            </div>
          );
        })}
      </div>
      {sharesWithoutCs(kit) && <p role="alert" className="mt-3 text-xs text-amber-600 dark:text-amber-400">{t('companion:cockpit.displays.noCsShared')}</p>}
    </section>
  );
}
