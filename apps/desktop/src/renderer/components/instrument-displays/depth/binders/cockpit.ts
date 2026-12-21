import scales from '../cockpit-scales.json';
import { arcPath, attr, clamp, pad3, rotate, show, text, translate, wrap360, type Binder } from '../bind';

// Needles and hands are drawn at 12 o'clock, so every rotation below is the dial angle itself.
interface Dial { min: number; max: number; from: number; to: number; perMs?: number }
type Style = 'warbird' | 'sixpack' | 'jet';

const FT_PER_M = 3.28084;
const LOW_FUEL = 20;

const onDial = (s: Dial, v: number) => s.from + ((clamp(v, s.min, s.max) - s.min) / (s.max - s.min)) * (s.to - s.from);
const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v)}`;
const volts = (v: number) => `${v.toFixed(1)} V`;

const attitude: Binder = (svg, d) => {
  rotate(svg, 'roll', -clamp(d.roll, -180, 180));
  translate(svg, 'pitch', 0, clamp(d.pitch, -40, 40) * scales.pitchPxPerDeg);
};

/** Long hand one turn per 1000 ft, short hand one turn per 10 000 ft. */
const altimeter: Binder = (svg, d) => {
  const ft = d.rel * FT_PER_M;
  rotate(svg, 'hundreds', wrap360(ft * 0.36));
  rotate(svg, 'thousands', wrap360(ft * 0.036));
};

/** Zero at 9 o'clock, climb goes up. */
const vsiAngle = (climb: number) => -90 + clamp(climb * scales.vsi.perMs, -scales.vsi.max, scales.vsi.max) * scales.vsi.degPerUnit;
const vsi: Binder = (svg, d) => rotate(svg, 'needle', vsiAngle(d.climb));

const asi = (style: Style): Binder => (svg, d) => rotate(svg, 'needle', onDial(scales[style].asi, d.spd * scales[style].asi.perMs));
const power = (style: Style): Binder => (svg, d) => rotate(svg, 'needle', onDial(scales[style].power, d.thr));
const fuel = (style: Style): Binder => (svg, d) => {
  rotate(svg, 'needle', onDial(scales[style].fuel, d.batt));
  text(svg, 'volts', volts(d.volt));
};

/** Glass dials: an arc from the zero mark, a caret at its end and the number in the middle. */
function glass(svg: SVGSVGElement, s: Dial, v: number): void {
  const a = onDial(s, v);
  rotate(svg, 'caret', a);
  attr(svg, 'arc', 'd', arcPath(86, s.from, Math.max(a, s.from + 0.1)));
  show(svg, 'arc', a > s.from + 0.5);
}

export const COCKPIT_BINDERS: Record<string, Binder> = {
  'warbird-asi': asi('warbird'),
  'warbird-attitude': attitude,
  'warbird-altimeter': altimeter,
  'warbird-vsi': vsi,
  'warbird-heading': (svg, d) => rotate(svg, 'needle', wrap360(d.hdg)),
  'warbird-power': power('warbird'),
  'warbird-fuel': fuel('warbird'),

  'sixpack-asi': asi('sixpack'),
  'sixpack-attitude': attitude,
  'sixpack-altimeter': altimeter,
  'sixpack-vsi': vsi,
  'sixpack-heading': (svg, d) => rotate(svg, 'card', -wrap360(d.hdg)),
  'sixpack-power': power('sixpack'),
  'sixpack-fuel': fuel('sixpack'),

  'jet-asi': (svg, d) => {
    const kt = d.spd * scales.jet.asi.perMs;
    glass(svg, scales.jet.asi, kt);
    text(svg, 'value', String(Math.round(kt)));
  },
  'jet-attitude': (svg, d) => {
    attitude(svg, d);
    text(svg, 'heading', pad3(d.hdg));
  },
  'jet-altimeter': (svg, d) => {
    const ft = d.rel * FT_PER_M;
    const a = wrap360(ft * 0.36);
    rotate(svg, 'caret', a);
    attr(svg, 'arc', 'd', arcPath(86, 0, Math.max(a, 0.1)));
    show(svg, 'arc', a > 0.5 && ft > 0);
    text(svg, 'value', String(Math.round(ft)).replace('-', '−'));
  },
  'jet-vsi': (svg, d) => {
    const a = vsiAngle(d.climb);
    rotate(svg, 'caret', a);
    attr(svg, 'arc', 'd', a < -90 ? arcPath(86, a, -90) : arcPath(86, -90, Math.max(a, -89.9)));
    show(svg, 'arc', Math.abs(a + 90) > 0.5);
    text(svg, 'value', signed(Math.round((d.climb * scales.vsi.perMs * 100) / 10) * 10));
  },
  'jet-heading': (svg, d) => {
    rotate(svg, 'card', -wrap360(d.hdg));
    rotate(svg, 'bug', wrap360(d.wpBrg - d.hdg));
    show(svg, 'bug-mark', d.wpDist !== null);
    text(svg, 'value', pad3(d.hdg));
  },
  'jet-power': (svg, d) => {
    glass(svg, scales.jet.power, d.thr);
    text(svg, 'value', String(Math.round(d.thr)));
  },
  'jet-fuel': (svg, d) => {
    const left = Math.max(0, d.batt);
    const color = left <= LOW_FUEL ? '#ffb52e' : '#43f08a';
    glass(svg, scales.jet.fuel, left);
    attr(svg, 'arc', 'stroke', color);
    attr(svg, 'value', 'fill', color);
    text(svg, 'value', String(Math.round(left)));
    text(svg, 'volts', volts(d.volt));
  },
};
