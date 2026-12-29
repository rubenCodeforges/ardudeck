import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import type { HousingCatalog, HousingItem, HousingPart } from '../../../shared/instrument-display-types';
import { Chips } from '../cockpit/parts';
import { gramsOf } from './housing-model';
import { SaveButton } from './HousingPrint';

const TPU_DENSITY = 1.22; const LAYER_MM = 0.2;

/** The files and print settings of a phone mount. */
export function MountPrint({ item, catalog }: { item: HousingItem; catalog: HousingCatalog }): JSX.Element {
  const { t } = useTranslation();
  const [material, setMaterial] = useState('PETG');
  const fil = catalog.filaments[material]!;
  const rigid = item.parts.filter((p) => p.filament !== 'TPU'); const soft = item.parts.filter((p) => p.filament === 'TPU');
  const spares = item.spares ?? []; const metal = item.metal ?? [];
  /** One setting for every rigid part, the strongest any of them was checked with. */
  const walls = Math.max(...rigid.map((p) => p.walls ?? 4)); const infill = Math.max(...rigid.map((p) => p.infill ?? 30));
  const grams = (parts: HousingPart[], density: number) => Math.round(parts.reduce((n, p) => n + gramsOf([p], { layer: LAYER_MM, walls, infill: p.filament === 'TPU' ? 100 : infill, pattern: 'gyroid' }, catalog.line, density), 0));
  const row = (label: string, value: string) => <div className="flex justify-between gap-3 py-1"><span className="shrink-0 text-content-secondary">{label}</span><span className="min-w-0 text-right font-medium text-content">{value}</span></div>;
  return (
    <div className="min-w-0 space-y-3">
      <div className="sticky -top-3 z-10 -mx-3 space-y-1.5 border-b border-subtle bg-surface-input px-3 py-2">
        <SaveButton id={item.id} what="stl" icon={Download} label={t('housings:print.saveStl', { count: item.parts.length + spares.length + metal.length })} />
        <p className="text-[11px] text-content-tertiary">{t('housings:mount.print.saveHint')}</p>
      </div>
      <section className="rounded-xl border border-subtle bg-surface p-3">
        <h4 className="mb-3 text-sm font-semibold text-content">{t('housings:print.title')}</h4>
        <div className="mb-3"><Chips label={t('housings:print.material')} value={material} onPick={setMaterial} items={Object.keys(catalog.filaments).map((id) => ({ id, label: id }))} /></div>
        <div className="divide-y divide-subtle text-xs">
          {row(t('housings:print.nozzle'), t('housings:print.mm', { n: catalog.nozzle }))}
          {row(t('housings:print.layer'), t('housings:print.mm', { n: LAYER_MM }))}
          {row(t('housings:print.walls'), String(walls))}
          {row(t('housings:print.infill'), t('housings:print.infillValue', { n: infill, pattern: 'gyroid' }))}
          {row(t('housings:print.supports'), t('housings:print.none'))}
          {row(t('housings:print.temps'), t('housings:print.tempsValue', { nozzle: fil.nozzle_c, bed: fil.bed_c }))}
          {row(material, t('housings:print.grams', { n: grams(rigid, fil.density) }))}
          {row('TPU 95A', t('housings:print.grams', { n: grams(soft, TPU_DENSITY) }))}
        </div>
        {material === 'PLA' && <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">{t('housings:mount.print.pla')}</p>}
        {fil.note && <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">{t('housings:print.enclosure')}</p>}
        <p className="mt-2 text-[11px] text-content-secondary">{t('housings:mount.print.light')}</p>
        <p className="mt-1 text-[11px] text-content-tertiary">{t('housings:mount.print.tpu')}</p>
      </section>

    </div>
  );
}
