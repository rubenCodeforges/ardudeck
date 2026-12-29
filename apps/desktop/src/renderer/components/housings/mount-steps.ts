import type { HousingItem } from '../../../shared/instrument-display-types';

/** One step of a fit guide: the parts on the radio so far, the new ones marked. Names are matched by their start. */
export interface Stage { show: string[]; mark: string[]; radio: boolean; phone: boolean }
export interface Step { id: string; stage: Stage }

export function stepsOf(fixing: NonNullable<HousingItem['fixing']>): Step[] {
  const show: string[] = [];
  const step = (id: string, mark: string[], radio = true, phone = false): Step => {
    const stage = { show: [...show], mark, radio, phone };
    show.push(...mark);
    return { id, stage };
  };
  /** Shown on their own, before anything is on the radio. */
  const apart = (id: string, mark: string[], radio: boolean): Step => ({ id, stage: { show: [], mark, radio, phone: false } });
  const knobs = apart('knobs', ['Knob'], false);
  const holds = fixing === 'handle'
    ? [apart('gaugeHandle', ['Fit gauge'], true), knobs, step('pads', ['Pad left', 'Pad right', 'Pad gasket']), step('portal', ['Portal', 'Knob M4'])] // i18n-exempt: part names in the model file
    : fixing === 'nano'
      ? [apart('gaugeNano', ['Fit gauge'], true), apart('metal', ['Nano shoe'], false), knobs, step('mastNano', ['Bay mast', 'Nano shoe'], false), step('slideOn', ['Nano shoe'])] // i18n-exempt: part names in the model file
      : [apart('gaugeJr', ['Fit gauge'], true), knobs, step('mastJr', ['Bay mast', 'JR shoe', 'Bay gasket'], false), step('clickIn', ['JR shoe'])]; // i18n-exempt: part names in the model file
  return [
    ...holds,
    step('head', ['Tilt head', 'Tilt friction', 'Knob M5 tilt']), // i18n-exempt: part names in the model file
    step('cradle', ['Cradle', 'Sliding jaw', 'Knob M5 cradle']), // i18n-exempt: part names in the model file
    step('jaws', ['Lower jaw pad', 'Upper jaw pad']), // i18n-exempt: part names in the model file
    step('phone', [], true, true),
  ];
}
