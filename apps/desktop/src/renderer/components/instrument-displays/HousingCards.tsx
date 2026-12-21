import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Check, Download, Loader2 } from 'lucide-react';
import type { DisplayHousing } from '../../../shared/instrument-display-types';
import { renderMarkdown } from '../lua-graph/docs/markdown-renderer';
import { DISPLAY_BOARDS, type DisplayBoard } from './catalog';
import { housing, saveHousing } from './display-api';

function HousingCard({ board, data }: { board: DisplayBoard; data: DisplayHousing }): JSX.Element {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saved, setSaved] = useState<{ folder?: string; count?: number }>({});
  const save = async () => {
    setState('saving');
    const r = await saveHousing(board.id);
    if (r.success) { setSaved(r); setState('saved'); } else setState(r.error ? 'error' : 'idle');
  };
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-subtle bg-surface">
      <div className="flex h-48 items-center justify-center bg-surface-raised">
        {data.render ? <img src={data.render} alt={board.name} className="h-full w-full object-contain" /> : <Box className="h-10 w-10 text-content-tertiary" />}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <div className="text-sm font-semibold text-content">{board.name}</div>
          <div className="text-[11px] text-content-tertiary">{t('displays:housing.files', { count: data.stls.length })}</div>
        </div>
        <div className="space-y-1 text-[11px]">
          <div className="font-mono text-content-secondary">{t('displays:inputs.can.wiring', { board: board.name, tx: board.can.tx, rx: board.can.rx })}</div>
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-amber-600 dark:text-amber-400">{t('displays:screen.canWarn')}</div>
        </div>
        {data.readme && (
          <div className="max-h-56 overflow-y-auto rounded-lg border border-subtle bg-surface-input p-3 text-xs leading-relaxed text-content-secondary [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:text-xs [&_h3]:font-semibold">
            {renderMarkdown(data.readme)}
          </div>
        )}
        <div className="mt-auto flex items-center gap-2">
          <button type="button" disabled={state === 'saving' || data.stls.length === 0} onClick={() => void save()}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40">
            {state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {t('displays:housing.save')}
          </button>
          {state === 'saved' && <span className="flex min-w-0 items-center gap-1 truncate text-[11px] text-green-500"><Check className="h-3 w-3 shrink-0" />{t('displays:housing.saved', { count: saved.count, folder: saved.folder })}</span>}
          {state === 'error' && <span className="text-[11px] text-red-500">{t('displays:housing.failed')}</span>}
        </div>
      </div>
    </div>
  );
}

/** "Print a housing": one card per board that has a housing folder. */
export function HousingCards(): JSX.Element | null {
  const { t } = useTranslation();
  const [found, setFound] = useState<{ board: DisplayBoard; data: DisplayHousing }[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.all(DISPLAY_BOARDS.map(async (board) => ({ board, data: await housing(board.id) }))).then((all) => {
      if (alive) setFound(all.filter((h): h is { board: DisplayBoard; data: DisplayHousing } => h.data !== null));
    });
    return () => { alive = false; };
  }, []);
  if (found.length === 0) return null;
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-content">{t('displays:housing.title')}</h3>
        <p className="mt-0.5 text-xs text-content-secondary">{t('displays:housing.subtitle')}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {found.map(({ board, data }) => <HousingCard key={board.id} board={board} data={data} />)}
      </div>
    </div>
  );
}
