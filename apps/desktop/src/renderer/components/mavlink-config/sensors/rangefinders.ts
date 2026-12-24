/** Which rangefinders a vehicle has and what each one can be set to, read from its parameters. */

type Lookup = (name: string) => { value: number; originalValue?: number } | undefined;

/** ArduPilot numbers the tenth instance A. */
const INSTANCES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A'];
const PROTOCOL_RANGEFINDER = 9;

/** Shown up front, in this order; everything else the firmware offers sits under More settings. */
const MAIN_FIELDS = ['TYPE', 'ORIENT', 'MIN', 'MIN_CM', 'MAX', 'MAX_CM'];
/** Drawn by their own controls, never as bare fields. */
const DRAWN_FIELDS = ['GNDCLR', 'GNDCLEAR', 'POS_X', 'POS_Y', 'POS_Z'];
/** GNDCLEAR is one signed byte of centimetres. */
const GNDCLEAR_MAX_CM = 127;

export interface LandedParam {
  name: string;
  /** What one metre is in this parameter: older firmware counts centimetres. */
  perMetre: 1 | 100;
  maxM: number | null;
}

export interface PositionParams { x: string; y: string; z: string }

export interface FittedRangefinder {
  id: string;
  typeParam: string;
  type: number;
  orientation: number | null;
  /** Sensor to ground with the vehicle landed. */
  landed: LandedParam | null;
  position: PositionParams | null;
  main: string[];
  more: string[];
  /** The vehicle still runs another type: the rest of this device's settings appear after a restart. */
  typeChanged: boolean;
}

function landedParam(prefix: string, get: Lookup): LandedParam | null {
  if (get(`${prefix}GNDCLR`)) return { name: `${prefix}GNDCLR`, perMetre: 1, maxM: null };
  if (get(`${prefix}GNDCLEAR`)) return { name: `${prefix}GNDCLEAR`, perMetre: 100, maxM: GNDCLEAR_MAX_CM / 100 };
  return null;
}

export function positionParams(prefix: string, get: Lookup): PositionParams | null {
  const ids = { x: `${prefix}X`, y: `${prefix}Y`, z: `${prefix}Z` };
  return get(ids.x) && get(ids.y) && get(ids.z) ? ids : null;
}

export function readRangefinders(names: Iterable<string>, get: Lookup): FittedRangefinder[] {
  const all = [...names];
  const out: FittedRangefinder[] = [];
  for (const id of INSTANCES) {
    const prefix = `RNGFND${id}_`;
    const type = get(`${prefix}TYPE`);
    if (!type) continue;
    const before = type.originalValue ?? type.value;
    // a sensor being switched off stays listed until that is written
    if (type.value === 0 && before === 0) continue;
    const own = all.filter((n) => n.startsWith(prefix));
    const main = MAIN_FIELDS.map((f) => prefix + f).filter((n) => own.includes(n));
    out.push({
      id,
      typeParam: `${prefix}TYPE`,
      type: type.value,
      orientation: get(`${prefix}ORIENT`)?.value ?? null,
      landed: landedParam(prefix, get),
      position: positionParams(`${prefix}POS_`, get),
      main,
      more: own.filter((n) => !main.includes(n) && !DRAWN_FIELDS.includes(n.slice(prefix.length))).sort(),
      typeChanged: type.value !== before,
    });
  }
  return out;
}

/** Serial ports set to listen to a rangefinder. */
export function rangefinderPorts(get: Lookup): number[] {
  const out: number[] = [];
  for (let n = 0; n <= 9; n++) if (get(`SERIAL${n}_PROTOCOL`)?.value === PROTOCOL_RANGEFINDER) out.push(n);
  return out;
}

/** The setting without its instance and unit, e.g. RNGFND2_MIN_CM is MIN: the key of our own wording for it. */
export function fieldKey(name: string): string | null {
  const m = /^RNGFND[1-9A]_(\w+?)(_CM)?$/.exec(name);
  return m ? m[1]! : null;
}

/** PX4 has one switch per driver instead of numbered instances. */
const PX4_PARAMS = /^(SENS_EN_(LL40LS|SF0X|SF1XX|MB12XX|SR05|TRANGER|VL53L0X|VL53L1X|TF02PRO|PGA460|SF45)\w*|SENS_(TFMINI|SF0X|ULAND|LEDDAR1|CM8JL65|SF45|TF02PRO)_\w+|SENS_MB12_\w+_ROT|UAVCAN_SUB_RNG|UAVCAN_RNG_(MIN|MAX)|EKF2_RNG_\w+|EKF2_MIN_RNG)$/;

export function px4RangefinderParams(names: Iterable<string>): string[] {
  return [...names].filter((n) => PX4_PARAMS.test(n)).sort();
}
