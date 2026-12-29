import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy } from 'lucide-react';
import { ui } from '../ui/ui-hooks';

/** A browser that lets the page through has connected long before this. */
const PATIENCE_MS = 10_000;

/** The page has not reached ArduDeck: says why that may be, and gives the link for another browser. */
export function TrainerLinkHelp({ link, onPicture = false }: { link: string | undefined; onPicture?: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  const [late, setLate] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLate(false);
    setCopied(false);
    if (!link) return;
    const timer = setTimeout(() => setLate(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [link]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!link || !late) return null;
  const Icon = copied ? Check : Copy;
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 ${onPicture ? 'border-amber-400/40 bg-black/40' : 'border-amber-500/40 bg-amber-500/10'}`}>
      <p className="min-w-[12rem] flex-1 text-xs text-content" style={onPicture ? { color: '#fff' } : undefined}>
        {t('trainer:link.blocked')}
      </p>
      <button
        {...ui('button', { variant: 'secondary' })}
        onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}
        className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${onPicture ? 'border-white/25 hover:bg-white/10' : 'border-subtle text-content hover:border-amber-500/50'}`}
        style={onPicture ? { color: '#fff' } : undefined}
      >
        <Icon className="h-3.5 w-3.5" />
        {t(copied ? 'trainer:link.copied' : 'trainer:link.copy')}
      </button>
    </div>
  );
}
