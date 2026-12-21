/** ax stick or dial, bt button, tr trigger, pd pedal, s2 s3 s6 switches by position count, gr gear lever. */
export type PartKind = 'ax' | 'bt' | 'tr' | 'pd' | 's2' | 's3' | 's6' | 'gr';

/**
 * Which raw input a control reads: a axis, b button, t analog button, p pedal axis, d a pair of buttons making a
 * three-way switch, g seven gear buttons, h hat axis and direction (up, right, down, left), x not identified yet.
 */
export type PartBind =
  | ['x', 0]
  | ['a' | 'b' | 't' | 'p' | 'g', number]
  | ['d' | 'h', number, number];

export interface PartExtra {
  /** The raw input differs between units, so a plugged-in one starts unidentified. */
  u?: 1;
  rev?: 1;
  /** Moves with a turning or sliding section of the drawing; a letter names the section. */
  rot?: 1 | 'G' | 'F' | 'L' | 'R' | 'T';
  mode?: string;
  modes?: string[];
}

export interface Part extends PartExtra {
  id: string;
  name: string;
  kind: PartKind;
  bind: PartBind;
  /** Where its label line ends, in drawing units. */
  x: number;
  y: number;
  fn: string;
}

export interface DrawnController {
  name: string;
  viewBox: string;
  tx?: boolean;
  rover?: boolean;
  stickModes?: boolean;
  parts: Part[];
}

/** What an unknown controller reports, enough to draw a typical one. */
export interface DeviceShape { axes: number; hat: number; buttons: number }

export type GenericId = 'wheel' | 'flightstick' | 'joystick' | 'gamepad';
