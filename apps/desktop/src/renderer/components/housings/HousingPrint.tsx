import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Download, Loader2, Scissors } from 'lucide-react';
import type { HousingCatalog, HousingHardware, HousingItem } from '../../../shared/instrument-display-types';
import { saveHousing } from '../instrument-displays/display-api';
import { Chips } from '../cockpit/parts';
import { gramsOf, levelsOf, textKey } from './housing-model';

const LEVEL_KEYS: Record<string, string> = { Draft: 'housings:print.level.draft', Prototype: 'housings:print.level.prototype', Finish: 'housings:print.level.finish' };

export function SaveButton({ id, what, label, icon: Icon }: { id: string; what: 'stl' | 'cutout'; label: string; icon: typeof Download }): JSX.Element {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saved, setSaved] = useState<{ folder?: string; count?: number }>({});
  const save = async () => {
    setState('saving');
    const r = await saveHousing(id, what);
    if (r.success) { setSaved(r); setState('saved'); } else setState(r.error ? 'error' : 'idle');
  };
  return (
    <div className="space-y-1">
      <button type="button" disabled={state === 'saving'} onClick={() => void save()}
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-40 ${what === 'stl' ? 'bg-blue-600 text-white hover:bg-blue-500' : 'border border-subtle bg-surface-input text-content hover:bg-surface-raised'}`}>
        {state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
        {label}
      </button>
      {state === 'saved' && <div className="flex items-start gap-1 break-all text-[11px] text-green-600 dark:text-green-500"><Check className="mt-0.5 h-3 w-3 shrink-0" />{t('housings:print.saved', { count: saved.count, folder: saved.folder })}</div>}
      {state === 'error' && <div className="text-[11px] text-red-500">{t('housings:print.failed')}</div>}
    </div>
  );
}

export function hardwareText(t: (k: string, o?: Record<string, unknown>) => string, h: HousingHardware): string {
  return t(`housings:hardware.${h.kind}`, { size: h.size ?? '' });
}

/** Settings for the slicer, the parts on the bed and what to buy, and the files. */
export function HousingPrint({ item, catalog }: { item: HousingItem; catalog: HousingCatalog }): JSX.Element {
  const { t } = useTranslation();
  const levels = levelsOf(item, catalog); const levelIds = Object.keys(levels);
  const [levelId, setLevelId] = useState(levelIds.includes('Prototype') ? 'Prototype' : levelIds[0]!);
  const [material, setMaterial] = useState(item.parts[0]?.filament ?? 'PETG');
  const level = levels[levelId]!; const fil = catalog.filaments[material]!;
  const grams = gramsOf(item.parts, level, catalog.line, fil.density);
  const row = (label: string, value: string) => <div className="flex justify-between gap-3 py-1"><span className="shrink-0 text-content-secondary">{label}</span><span className="min-w-0 text-right font-medium text-content">{value}</span></div>;
  const pieces = item.parts.reduce((n, p) => n + p.count, 0);

  return (
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl border border-subtle bg-surface p-4">
        <h4 className="mb-3 text-sm font-semibold text-content">{t('housings:print.title')}</h4>
        <div className="mb-3 space-y-2">
          <Chips label={t('housings:print.material')} value={material} onPick={setMaterial} items={Object.keys(catalog.filaments).map((id) => ({ id, label: id }))} />
          <Chips label={t('housings:print.quality')} value={levelId} onPick={setLevelId} items={levelIds.map((id) => ({ id, label: LEVEL_KEYS[id] ? t(LEVEL_KEYS[id]!) : id }))} />
        </div>
        <div className="divide-y divide-subtle text-xs">
          {row(t('housings:print.nozzle'), t('housings:print.mm', { n: catalog.nozzle }))}
          {row(t('housings:print.layer'), t('housings:print.mm', { n: level.layer }))}
          {row(t('housings:print.walls'), String(level.walls))}
          {row(t('housings:print.infill'), t('housings:print.infillValue', { n: level.infill, pattern: level.pattern }))}
          {row(t('housings:print.supports'), t('housings:print.none'))}
          {row(t('housings:print.temps'), t('housings:print.tempsValue', { nozzle: fil.nozzle_c, bed: fil.bed_c }))}
          {row(t('housings:print.filament'), t('housings:print.grams', { n: Math.round(grams) }))}
        </div>
        {fil.note && <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">{t('housings:print.enclosure')}</p>}
        <p className="mt-2 text-[11px] text-content-tertiary">{t('housings:print.estimate')}</p>
      </section>

      <section className="rounded-xl border border-subtle bg-surface p-4">
        <h4 className="mb-2 text-sm font-semibold text-content">{t('housings:print.parts', { count: pieces })}</h4>
        <ul className="space-y-1.5 text-xs">
          {item.parts.map((p) => (
            <li key={p.file} className="flex items-start gap-2">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
              <div className="min-w-0 flex-1">
                <div className="text-content">{p.count > 1 ? `${p.count} × ` : ''}{t(`housings:part.${textKey(p.name)}`, p.name)}</div>
                <div className="text-[11px] text-content-tertiary">{t(`housings:bed.${textKey(p.on)}`, p.on)} · {t('housings:print.size', { x: p.size[0].toFixed(0), y: p.size[1].toFixed(0), z: p.size[2].toFixed(0) })}</div>
              </div>
            </li>
          ))}
        </ul>
        <h4 className="mb-2 mt-4 text-sm font-semibold text-content">{t('housings:print.buy')}</h4>
        <ul className="space-y-1 text-xs text-content">
          {item.hardware.map((h, i) => <li key={i} className="flex gap-2"><span className="w-6 shrink-0 text-right font-medium">{h.qty > 1 ? `${h.qty}×` : ''}</span><span>{hardwareText(t, h)}</span></li>)}
        </ul>
      </section>

      <section className="space-y-2 rounded-xl border border-subtle bg-surface p-4">
        <SaveButton id={item.id} what="stl" icon={Download} label={t('housings:print.saveStl', { count: item.parts.length })} />
        {item.cutout && item.cutout.files.length > 0 && <SaveButton id={item.id} what="cutout" icon={Scissors} label={t(item.kind === 'cockpit' ? 'housings:print.saveTemplate' : 'housings:print.saveCutout')} />}
        {item.cutout?.mm && <p className="text-[11px] text-content-secondary">{t(item.use === 'panel57' ? 'housings:print.hole57' : 'housings:print.hole', { size: item.cutout.mm })}</p>}
        <p className="text-[11px] text-content-tertiary">{t('housings:print.saveHint')}</p>
      </section>
    </div>
  );
}
