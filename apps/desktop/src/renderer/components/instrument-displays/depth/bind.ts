/** Moves the parts of the approved page art marked data-bind="<key>"; the art itself is never redrawn. */

export interface DepthData {
  /** False while no vehicle is connected: the values are a gentle demo. */
  live: boolean;
  roll: number; pitch: number; hdg: number;
  /** Speed m/s (airspeed when known, else ground speed), climb m/s. */
  spd: number; gspd: number; climb: number;
  /** Altitude above home and AMSL, metres. */
  rel: number; alt: number;
  batt: number; volt: number; amps: number;
  fix: number; sats: number; hdop: number; fix2: number; sats2: number; hasGps2: boolean;
  homeDist: number | null; homeBrg: number;
  windSpd: number; windDir: number;
  mode: string; armed: boolean;
  rssi: number | null; hbMs: number | null;
  ekf: number[] | null;
  missionCur: number; missionTotal: number; wpDist: number | null; wpBrg: number; xtrack: number | null;
  flightS: number;
  range: { d: number; min: number; max: number } | null;
  prox: (number | null)[];
  steer: number | null; thr: number;
  photos: number;
  message: string; sev: number;
}

export type Binder = (svg: SVGSVGElement, d: DepthData) => void;

const all = (svg: SVGSVGElement, key: string) => Array.from(svg.querySelectorAll<SVGElement>(`[data-bind="${key}"]`));

/** Replaces the text of every element marked key. */
export function text(svg: SVGSVGElement, key: string, value: string): void {
  for (const el of all(svg, key)) el.textContent = value;
}

/** Rotates the marked group about (cx, cy) by deg, on top of where the art drew it. */
export function rotate(svg: SVGSVGElement, key: string, deg: number, cx = 120, cy = 120): void {
  for (const el of all(svg, key)) el.setAttribute('transform', `rotate(${deg.toFixed(2)} ${cx} ${cy})`);
}

export function translate(svg: SVGSVGElement, key: string, dx: number, dy: number): void {
  for (const el of all(svg, key)) el.setAttribute('transform', `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
}

/** Sets an attribute (fill, stroke, opacity, d, width...) on the marked elements. */
export function attr(svg: SVGSVGElement, key: string, name: string, value: string | number): void {
  for (const el of all(svg, key)) el.setAttribute(name, String(value));
}

export function show(svg: SVGSVGElement, key: string, on: boolean): void {
  for (const el of all(svg, key)) el.setAttribute('display', on ? 'inline' : 'none');
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const wrap360 = (v: number) => ((v % 360) + 360) % 360;
export const pad3 = (v: number) => String(Math.round(wrap360(v)) % 360).padStart(3, '0');
export const clock = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Point at radius r and angle a (degrees clockwise from 12 o'clock) around (120, 120). */
export const pt = (r: number, a: number): [number, number] => [120 + Math.sin(rad(a)) * r, 120 - Math.cos(rad(a)) * r];
/** Clockwise arc path from a0 to a1 at radius r, same convention as pt. */
export function arcPath(r: number, a0: number, a1: number): string {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
