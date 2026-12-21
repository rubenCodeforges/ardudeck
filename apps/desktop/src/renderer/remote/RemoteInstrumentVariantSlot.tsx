/**
 * Renders either the detached Panel variant or any registered Map Instrument
 * display variant (analog round gauge, numeric card, strip, cell, inline, used)
 * for a Remote Deck slot, with a subtle bottom-right variant switcher and
 * ResizeObserver auto-scaling for compact/round instruments.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  defaultDisplayOption,
  findMapInstrument,
  isRoundInMode,
  resolveInstrumentComponent,
  type MapInstrumentDef,
} from '../components/map/instruments/registry';
import { useMapInstrumentsStore } from '../stores/map-instruments-store';

const VARIANT_STORAGE_PREFIX = 'ardudeck-remote-variant:v1:';

interface VariantOption {
  id: string;
  labelKey: string;
}

function variantOptionsFor(def: MapInstrumentDef): VariantOption[] {
  const opts: VariantOption[] = [
    { id: 'panel', labelKey: 'map:remoteDeck.phone.panelVariant' },
    { id: 'analog', labelKey: defaultDisplayOption(def).labelKey },
  ];
  if (def.NumericComponent) {
    opts.push({ id: 'numeric', labelKey: 'map:instrumentDisplay.numeric' });
  }
  for (const v of def.variants ?? []) {
    opts.push({ id: v.id, labelKey: v.labelKey });
  }
  return opts;
}

function readStoredVariant(viewId: string): string | null {
  try {
    return localStorage.getItem(VARIANT_STORAGE_PREFIX + viewId);
  } catch {
    return null;
  }
}

function writeStoredVariant(viewId: string, mode: string): void {
  try {
    localStorage.setItem(VARIANT_STORAGE_PREFIX + viewId, mode);
  } catch {
    // Ignore storage errors.
  }
}

/** Centers a map-instrument widget inside a resizable phone slot and scales round gauges cleanly. */
function ScaledInstrumentHost({
  round,
  children,
}: {
  round: boolean;
  children: ReactNode;
}): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      // Round gauges are ~104px natural diameter; scale smoothly to fit slot with padding.
      if (round) {
        const fit = Math.min(width - 28, height - 36) / 108;
        setScale(Math.max(0.75, Math.min(1.85, fit)));
      } else {
        const fit = Math.min(width / 190, height / 110);
        setScale(Math.max(0.85, Math.min(1.35, fit)));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [round]);

  return (
    <div
      ref={boxRef}
      className="h-full w-full flex items-center justify-center overflow-hidden bg-surface-base p-2"
    >
      <div
        className="flex items-center justify-center origin-center"
        style={{ transform: `scale(${scale.toFixed(3)})` }}
      >
        {children}
      </div>
    </div>
  );
}

interface RemoteInstrumentVariantSlotProps {
  viewId: string;
  renderPanel: () => JSX.Element;
}

export function RemoteInstrumentVariantSlot({
  viewId,
  renderPanel,
}: RemoteInstrumentVariantSlotProps): JSX.Element {
  const { t } = useTranslation();
  const def = useMemo(() => findMapInstrument(viewId), [viewId]);
  const options = useMemo(() => (def ? variantOptionsFor(def) : []), [def]);
  const mirroredMode = useMapInstrumentsStore((s) => s.displayMode[viewId]);
  const [localMode, setLocalMode] = useState<string | null>(() => readStoredVariant(viewId));

  // If there is no matching map instrument with variants, just render the panel directly.
  if (!def || options.length <= 1) {
    return renderPanel();
  }

  const validIds = new Set(options.map((o) => o.id));
  const resolvedMode =
    localMode && validIds.has(localMode)
      ? localMode
      : mirroredMode && validIds.has(mirroredMode)
        ? mirroredMode
        : 'panel';

  const handleChange = (next: string) => {
    setLocalMode(next);
    writeStoredVariant(viewId, next);
  };

  let body: JSX.Element;
  if (resolvedMode === 'panel') {
    body = renderPanel();
  } else {
    const VariantComponent = resolveInstrumentComponent(def, resolvedMode);
    body = (
      <ScaledInstrumentHost round={isRoundInMode(def, resolvedMode)}>
        <VariantComponent />
      </ScaledInstrumentHost>
    );
  }

  return (
    <div className="h-full w-full relative overflow-hidden">
      {body}
      <select
        aria-label={t('map:remoteDeck.phone.displayStyle')}
        value={resolvedMode}
        onChange={(e) => handleChange(e.target.value)}
        className="absolute bottom-1.5 right-1.5 z-[1100] h-6 px-1.5 rounded bg-surface-raised/80 text-content-secondary hover:text-content text-[10px] font-medium backdrop-blur-sm border border-subtle/80 outline-none cursor-pointer"
      >
        {options.map((opt) => (
          <option key={opt.id} value={opt.id} className="bg-surface text-content">
            {t(opt.labelKey)}
          </option>
        ))}
      </select>
    </div>
  );
}
