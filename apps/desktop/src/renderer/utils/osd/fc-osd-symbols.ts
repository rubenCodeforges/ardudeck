import type { FcOsdSymbols } from '../../../shared/fc-osd-types';
import { arrowGlyph } from './element-renderers';
import { SYM } from './osd-symbols';

/**
 * Our fonts carry INAV's symbols. ArduPilot and Betaflight number theirs differently, so their numbers are
 * translated to the nearest one here. ArduPilot's list is its own ap_to_inav_symbols_map (AP_OSD_MSP_DisplayPort.cpp).
 */
const ARDUPILOT: readonly number[] = (
  '000 001 002 003 004 005 01f 099 008 03e 03c 00b 00c 096 097 074 010 12e 131 12e 131 12e 016 017 04e 053 045 057 07c 07c 009 0e0 ' +
  '020 021 075 0d0 024 025 15f 15a 028 029 02a 02b 02c 0ae 02e 02f 030 031 032 033 034 035 036 037 038 039 03a 03b 03c 03d 03e 03f ' +
  '040 041 042 043 044 045 046 047 048 049 04a 04b 04c 04d 04e 04f 050 051 052 053 054 055 056 057 058 059 05a 05b 05c 05d 05e 05f ' +
  '13c 13d 13e 13f 140 141 142 143 144 145 146 147 148 149 14a 14b 070 071 072 073 074 075 076 077 078 079 020 07b 0ae 07d 166 07f ' +
  '14c 14d 14e 14f 150 151 152 153 154 00c 08a 08b 08c 08d 08e 08f 063 064 065 066 067 068 069 0dd 098 08d 06a 09b 09f 09d 09e 08f ' +
  '0a0 090 155 156 157 158 003 004 00b 052 020 06d 0ac 0ad 071 050 091 076 0b2 078 0b4 0b5 0b6 0b7 0b8 082 083 084 0a0 00e 00f 010 ' +
  '0a1 0a2 0a3 0a4 0a5 0a6 0a7 0a8 0a9 0aa 15a 15a 15a 15a 15a 15a 0b1 0b2 0b3 0b4 0b5 0b6 0b7 0b8 0b9 0ba 12e 12e 131 131 131 0bc ' +
  '08b 08c 020 086 05e 057 020 020 08e 165 0af 0ad 015 016 0dc 159 092 085 020 0d3 072 191 020 1ba 002 012 013 014 059 140 148 0ff'
).split(' ').map((h) => parseInt(h, 16));

function betaflightTable(): number[] {
  const out = Array.from({ length: 256 }, (_, i) => (i < 0x20 || i >= 0x60 ? SYM.BLANK : i));
  const set = (at: number, ...glyphs: number[]): void => glyphs.forEach((g, i) => { out[at + i] = g; });
  const ch = (s: string): number => s.charCodeAt(0);
  set(0x01, SYM.RSSI, SYM.AH_RIGHT, SYM.AH_LEFT, SYM.THR, SYM.HOME, SYM.VOLT, SYM.MAH, SYM.DEGREES);
  set(0x0c, SYM.M, SYM.TEMP_F, SYM.TEMP_C, 0x74, SYM.BLACKBOX, SYM.HOME);
  set(0x13, SYM.AH_DECORATION, SYM.ROLL_LEVEL, SYM.PITCH_UP);
  set(0x18, ch('N'), ch('S'), ch('E'), ch('W'), SYM.HEADING_DIVIDED_LINE, SYM.HEADING_LINE, SYM.GPS_SAT1, SYM.GPS_SAT2);
  // First arrow points down, and they turn anticlockwise.
  for (let i = 0; i < 16; i++) out[0x60 + i] = arrowGlyph((180 - 22.5 * i + 360) % 360);
  set(0x71, SYM.TRIP_DIST, SYM.AH_CENTER_LINE, 0x166, SYM.AH_CENTER_LINE_RIGHT, 0x156, 0x157);
  set(0x7a, SYM.TEMP, SYM.LQ);
  set(0x7d, SYM.KM, SYM.MI, SYM.ALT_M);
  for (let i = 0; i < 9; i++) out[0x80 + i] = SYM.AH_BAR9_0 + i;
  set(0x89, SYM.LAT, ch('['), ch('='), ch('-'), ch(' '), ch(']'), ch(']'));
  for (let i = 0; i < 7; i++) out[0x90 + i] = SYM.BATT + i;
  set(0x97, SYM.BATT, SYM.LON, SYM.FT_S, SYM.AMP, SYM.ON_M, SYM.FLY_M, SYM.MPH, SYM.KMH, SYM.M_S);
  return out;
}

let betaflight: number[] | null = null;

/** The glyph of our fonts for one received cell. */
export function fcOsdGlyph(cell: number, symbols: FcOsdSymbols): number {
  const page = (cell >> 8) & 3;
  // Only INAV puts symbols on a second page. Betaflight's pages are colours of the same letters.
  if (symbols === 'inav') return (cell & 0xff) | ((page & 1) << 8);
  const table = symbols === 'ardupilot' ? ARDUPILOT : (betaflight ??= betaflightTable());
  return table[cell & 0xff]!;
}
