import { useTranslation } from 'react-i18next';
import { Box, ExternalLink } from 'lucide-react';

/** Set to the hardware/esp32-display/case folder on GitHub once the print-tested STL files are in it. */
export const CASE_URL: string | null = null;

export function CaseRow(): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 rounded-xl border border-subtle bg-surface px-4 py-3">
      <Box className="h-5 w-5 shrink-0 text-content-secondary" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-content">{t('displays:case.title', '3D printed case')}</div>
        <div className="text-[11px] text-content-secondary">{t('displays:case.text', 'For all three boards, as a 57 mm aviation or panel mount')}</div>
      </div>
      {CASE_URL ? (
        <a href={CASE_URL} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-blue-500 hover:text-blue-400">
          {t('displays:case.open', 'STL files on GitHub')}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : (
        <span className="shrink-0 rounded-full bg-surface-raised px-2.5 py-0.5 text-[11px] font-medium text-content-secondary">{t('displays:case.soon', 'STL files coming soon')}</span>
      )}
    </div>
  );
}
