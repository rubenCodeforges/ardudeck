import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, Loader2 } from 'lucide-react';

/** The numbered steps in a setup dialog's header. */
export function SetupSteps({ labels, index }: { labels: string[]; index: number }): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {labels.map((label, i) => (
        <div key={label} className="flex items-center gap-2">
          <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${i < index ? 'bg-green-600 text-white' : i === index ? 'bg-blue-600 text-white' : 'border border-subtle text-content-tertiary'}`}>
            {i < index ? <Check className="h-3 w-3" /> : i + 1}
          </span>
          <span className={`text-xs ${i === index ? 'font-semibold text-content' : 'text-content-secondary'}`}>{label}</span>
          {i < labels.length - 1 && <span className="h-px w-5 bg-[var(--border-subtle,currentColor)] opacity-30" />}
        </div>
      ))}
    </div>
  );
}

/** What a flash is doing now, one row per stage. `active` past the end means done, -1 means stopped. */
export function FlashStages({ labels, active, percent, writeIndex }: { labels: string[]; active: number; percent: number; writeIndex: number }): JSX.Element {
  return (
    <>
      {labels.map((label, order) => {
        const done = order < active;
        const current = order === active;
        return (
          <div key={label} className="flex items-center gap-3">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full ${done ? 'bg-green-600 text-white' : current ? 'bg-blue-600 text-white' : 'border border-subtle text-content-tertiary'}`}>
              {done ? <Check className="h-3.5 w-3.5" /> : current ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span className="text-[10px]">{order + 1}</span>}
            </span>
            <span className={`text-sm ${current ? 'font-semibold text-content' : done ? 'text-content' : 'text-content-tertiary'}`}>{label}</span>
            {current && order === writeIndex && <span className="ml-auto font-mono text-xs text-content-secondary">{percent}%</span>}
          </div>
        );
      })}
    </>
  );
}

export function FlashBar({ percent }: { percent: number }): JSX.Element {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-surface-raised">
      <div className="h-full bg-blue-600 transition-all" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Raw flash output behind a Details toggle; follows new lines unless the user scrolled up. */
export function FlashLog({ lines, open: forceOpen, startOpen = false }: { lines: string[]; open: boolean; startOpen?: boolean }): JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const shown = open || forceOpen;
  useEffect(() => {
    const el = box.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines, shown]);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-[11px] text-content-tertiary hover:text-content">
        <ChevronRight className={`h-3 w-3 transition-transform ${shown ? 'rotate-90' : ''}`} />
        {t('displays:flash.details', 'Details')}
      </button>
      {shown && (
        <pre ref={box} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12; }}
          className="mt-1.5 h-28 overflow-y-auto rounded-lg bg-surface-input p-2 font-mono text-[10px] leading-relaxed text-content-tertiary">{lines.join('\n')}</pre>
      )}
    </div>
  );
}
