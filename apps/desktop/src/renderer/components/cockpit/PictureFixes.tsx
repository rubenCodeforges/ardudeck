import { useTranslation } from 'react-i18next';
import type { PictureFix } from './cockpit-model';

/** Puts a mirrored or wrongly coloured picture right. */
export function PictureFixes({ value, disabled, onChange }: { value: PictureFix; disabled?: boolean; onChange: (p: PictureFix) => void }): JSX.Element {
  const { t } = useTranslation();
  const items: [keyof PictureFix, string][] = [['mirror', t('displays:fix.mirror', 'Mirror')], ['negative', t('displays:fix.negative', 'Invert colours')], ['swapRB', t('displays:fix.swapRB', 'Swap red and blue')]];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {items.map(([key, label]) => <button key={key} type="button" disabled={disabled} aria-pressed={!!value[key]} onClick={() => onChange({ [key]: !value[key] })} className={`rounded-lg border px-2.5 py-1.5 text-xs disabled:opacity-40 ${value[key] ? 'border-blue-500 bg-blue-600/10 font-medium text-content' : 'border-subtle text-content-secondary hover:bg-surface-raised'}`}>{label}</button>)}
    </div>
  );
}
