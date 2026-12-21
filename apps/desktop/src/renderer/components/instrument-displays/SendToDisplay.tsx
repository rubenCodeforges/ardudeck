import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Cast, ChevronRight } from 'lucide-react';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { PAGE_FOR_INSTRUMENT } from './catalog';
import { pushLater } from './display-api';
import { DISPLAYS_ENABLED } from './enabled';
import { useNavigationStore } from '../../stores/navigation-store';

interface SendToDisplayProps { instrumentId: string; label: string; round: boolean; visible?: boolean }

/** Blue chip on a telemetry instrument once a display is known: one click shows it on a display. */
export function SendToDisplayButton(props: SendToDisplayProps): JSX.Element | null {
  return DISPLAYS_ENABLED ? <SendChip {...props} /> : null;
}

function SendChip({ instrumentId, label, round, visible }: SendToDisplayProps): JSX.Element | null {
  const { t } = useTranslation();
  const displays = useInstrumentDisplayStore((s) => s.displays);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLButtonElement | null>(null);
  const page = PAGE_FOR_INSTRUMENT[instrumentId];

  useLayoutEffect(() => {
    if (open && ref.current) setRect(ref.current.getBoundingClientRect());
  }, [open]);

  if (!page || displays.length === 0) return null;

  const send = (id: string, how: 'front' | 'add' | 'only') => {
    useInstrumentDisplayStore.getState().showPage(id, page, how);
    pushLater(id);
    setOpen(false);
  };

  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen((v) => !v)} data-tip={t('displays:send.tip')}
        className={`absolute ${round ? 'bottom-0 left-0' : '-bottom-1.5 -left-1.5'} rounded-full bg-blue-600 p-1 text-white shadow-lg transition-opacity hover:bg-blue-500 ${open || visible ? 'opacity-100' : visible === false ? 'opacity-0 pointer-events-none' : 'opacity-0 group-hover:opacity-100'}`}>
        <Cast className="h-3 w-3" />
      </button>
      {open && rect && createPortal(
        <>
          <div className="fixed inset-0 z-[4000]" onPointerDown={() => setOpen(false)} />
          <div className="fixed z-[4001] w-64 overflow-hidden rounded-xl border border-subtle bg-surface-solid py-1 shadow-2xl"
            style={{ left: Math.min(rect.left, window.innerWidth - 270), top: Math.max(8, rect.top - 8 - (72 + displays.length * 64)) }}>
            <div className="px-3 py-1.5 text-[9px] font-semibold uppercase tracking-widest text-content-tertiary">{t('displays:send.title', { instrument: label })}</div>
            {displays.map((d) => {
              const pos = d.config.pages.indexOf(page);
              return (
                <div key={d.id} className="border-t border-subtle first:border-t-0">
                  <button type="button" onClick={() => send(d.id, pos >= 0 ? 'front' : 'add')} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-content hover:bg-surface-raised">
                    <span className="flex-1 truncate font-medium">{d.config.name}</span>
                    <span className="text-[11px] text-content-tertiary">{pos >= 0 ? t('displays:send.showFirst', { n: pos + 1 }) : t('displays:send.addPage')}</span>
                  </button>
                  <button type="button" onClick={() => send(d.id, 'only')} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-raised">
                    <span className="flex-1 truncate">{t('displays:send.onlyThis', { name: d.config.name })}</span>
                    <span className="text-[11px] text-content-tertiary">{t('displays:send.replace')}</span>
                  </button>
                </div>
              );
            })}
            <button type="button" onClick={() => { setOpen(false); useNavigationStore.getState().setView('companion', 'displays'); }}
              className="flex w-full items-center gap-2 border-t border-subtle px-3 py-1.5 text-left text-[11px] text-blue-500 hover:bg-surface-raised">
              <span className="flex-1">{t('displays:send.manage')}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
