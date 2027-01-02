import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { PanelScreen } from './cockpit-model';
import { mounted } from './display-modules';
import { Face, Heading } from './parts';
import { ScreenDetail } from './ScreenDetail';

/** The firmware keeps this many, the first one included. */
const MAX_PAGES = 6;

/** One screen to edit; with touch also its pages. */
export function PagedDetail({ screen, touch, patch, ...rest }: { screen: PanelScreen; touch: boolean; title: string; badge?: React.ReactNode; patch: (p: Partial<PanelScreen>) => void }): JSX.Element {
  const { t } = useTranslation(); const [picked, setPicked] = useState(0);
  if (!touch) return <ScreenDetail screen={screen} patch={patch} {...rest} />;
  const extra = screen.pages ?? []; const at = Math.min(picked, extra.length); const on = mounted(screen); const own = at ? extra[at - 1]! : screen;
  const change = (p: Partial<PanelScreen>) => {
    if (!at) { patch(p); return; }
    const { face, areas, ...whole } = p; const next = { face: face ?? own.face, areas: 'areas' in p ? areas : own.areas };
    patch({ ...whole, pages: extra.map((e, i) => (i === at - 1 ? next : e)) });
  };
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-2xl border border-subtle bg-surface p-4">
        <Heading>{t('displays:pages.title', 'Pages')}</Heading>
        <div className="flex flex-wrap items-center gap-2">
          {[screen, ...extra].map((p, i) => <button key={i} type="button" aria-pressed={i === at} aria-label={t('displays:pages.page', 'Page {{n}}', { n: i + 1 })} onClick={() => setPicked(i)} className={`rounded-lg border-2 p-1 ${i === at ? 'border-blue-500' : 'border-subtle hover:bg-surface-raised'}`}><Face type={on} face={p.face} areas={p.areas} width={Math.min(84, (60 * on.w) / on.h)} live={false} /></button>)}
          {extra.length < MAX_PAGES - 1 && <button type="button" title={t('displays:pages.add', 'Add a page')} aria-label={t('displays:pages.add', 'Add a page')} onClick={() => { patch({ pages: [...extra, { face: own.face, areas: own.areas }] }); setPicked(extra.length + 1); }} className="flex h-[60px] w-14 items-center justify-center rounded-lg border-2 border-dashed border-subtle text-content-secondary hover:bg-surface-raised"><Plus className="h-4 w-4" /></button>}
          {at > 0 && <button type="button" title={t('displays:pages.remove', 'Remove this page')} aria-label={t('displays:pages.remove', 'Remove this page')} onClick={() => { patch({ pages: extra.filter((_, i) => i !== at - 1) }); setPicked(at - 1); }} className="rounded-lg p-2 text-content-secondary hover:bg-surface-raised"><Trash2 className="h-4 w-4" /></button>}
        </div>
        <p className="text-xs text-content-secondary">{t('displays:pages.how', 'Tap the display for the next page. Hold it to go back to the first.')}</p>
      </div>
      <ScreenDetail key={at} screen={at ? { ...screen, bezel: undefined, ...own } : screen} patch={change} {...rest} />
    </div>
  );
}
