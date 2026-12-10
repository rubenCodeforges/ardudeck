/**
 * ArduPilot-flavoured OSD element rendering.
 *
 * ArduPilot's own OSD renderer (libraries/AP_OSD/AP_OSD_Screen.cpp, 4.7.x)
 * places and pads elements differently from Betaflight/iNav: no leading icon on
 * ALTITUDE/THROTTLE/HEADING, right-aligned printf widths ("%4d", "%3d"), a
 * centred 9-cell compass, a combined HOME (icon + arrow + distance), etc. When
 * the layout comes from an ArduPilot board the preview uses these renderers so
 * every character lands in the same cell the goggles show.
 *
 * Glyphs still come from the editor's (iNav-layout) font, so icons are the
 * nearest equivalent; only the cell positions, widths and padding are ported.
 * Each renderer cites the draw_* function and format string it mirrors.
 */

import { SYM } from './osd-symbols';
import type { OsdScreenBuffer } from './font-renderer';
import type { OsdElementKey } from './element-registry';
import { renderElement, arrowGlyph, type DemoTelemetry } from './element-renderers';

type Cell = string | number;

/** Write a run of cells: strings are drawn as text, numbers as glyph indices. */
function write(buffer: OsdScreenBuffer, x: number, y: number, ...cells: Cell[]): number {
  let col = x;
  for (const c of cells) {
    if (typeof c === 'number') {
      buffer.setChar(col, y, c);
      col += 1;
    } else {
      buffer.drawString(col, y, c);
      col += c.length;
    }
  }
  return col;
}

/** printf("%Nd") for a C int cast (truncates toward zero). */
const d = (v: number, width: number) => Math.trunc(v).toString().padStart(width, ' ');

/** draw_distance(): "%4.0f" m below 10 km ("% 3.1f" under 10 m), else km. */
export function apDistanceCells(meters: number): Cell[] {
  if (meters > 9999) {
    const km = meters / 1000;
    const s = km < 9 ? km.toFixed(3) : km < 99 ? km.toFixed(2) : km < 999 ? km.toFixed(1) : km.toFixed(0).padStart(4, ' ');
    return [s, SYM.DIST_KM];
  }
  if (meters < 10) return [` ${meters.toFixed(1)}`.padStart(4, ' '), SYM.M];
  return [meters.toFixed(0).padStart(4, ' '), SYM.M];
}

/** draw_gps_latitude/longitude(): "%c%4ld.%07ld" from the 1e7 integer. */
function apCoord(deg: number): string {
  const e7 = Math.round(deg * 1e7);
  const dec = Math.trunc(e7 / 1e7);
  const frac = Math.abs(e7) - Math.abs(dec) * 1e7;
  return `${dec.toString().padStart(4, ' ')}.${frac.toString().padStart(7, '0')}`;
}

/** draw_compass(): 16-sector circle, 9 cells centred on X (x-4 .. x+4). */
const COMPASS_CIRCLE: Cell[] = [
  SYM.HEADING_N, SYM.HEADING_LINE, SYM.HEADING_DIVIDED_LINE, SYM.HEADING_LINE,
  SYM.HEADING_E, SYM.HEADING_LINE, SYM.HEADING_DIVIDED_LINE, SYM.HEADING_LINE,
  'S', SYM.HEADING_LINE, SYM.HEADING_DIVIDED_LINE, SYM.HEADING_LINE,
  SYM.HEADING_W, SYM.HEADING_LINE, SYM.HEADING_DIVIDED_LINE, SYM.HEADING_LINE,
];

function renderCompass(buffer: OsdScreenBuffer, x: number, y: number, heading: number): void {
  const yawCd = Math.trunc((((heading % 360) + 360) % 360) * 100);
  const interval = 36000 / 16;
  const center = Math.trunc((yawCd + interval / 2) / interval) % 16;
  for (let i = -4; i <= 4; i++) {
    write(buffer, x + i, y, COMPASS_CIRCLE[(center + i + 16) % 16]!);
  }
}

/**
 * Render one element the way ArduPilot's onboard OSD does. Elements without an
 * ArduPilot-specific layout fall through to the generic renderer.
 */
export function renderArdupilotElement(
  buffer: OsdScreenBuffer,
  id: OsdElementKey,
  x: number,
  y: number,
  v: DemoTelemetry,
): void {
  switch (id) {
    case 'altitude': // draw_altitude: "%4d%c"
      write(buffer, x, y, d(v.altitude, 4), SYM.M);
      return;
    case 'throttle': // draw_throttle: "%3d%c"
      write(buffer, x, y, d(v.throttle, 3), '%');
      return;
    case 'heading': // draw_heading: "%3d%c"
      write(buffer, x, y, d(((v.heading % 360) + 360) % 360, 3), SYM.DEGREES);
      return;
    case 'heading_graph': // draw_compass
      renderCompass(buffer, x, y, v.heading);
      return;
    case 'home_direction': { // draw_home: "%c%c" + draw_distance(x+2)
      const arrow = arrowGlyph(v.distance < 2 ? 0 : v.homeDirection);
      write(buffer, x, y, SYM.HOME, arrow, ...apDistanceCells(v.distance));
      return;
    }
    case 'waypoint': { // draw_waypoint: "%c%2u%c" + draw_distance(x+4)
      const arrow = arrowGlyph(v.wpDistance < 2 ? 0 : v.wpRelBearing);
      write(buffer, x, y, 'W', d(v.wpNumber, 2), arrow, ...apDistanceCells(v.wpDistance));
      return;
    }
    case 'rssi': // draw_rssi: "%c%2d"
      write(buffer, x, y, SYM.RSSI, d(v.rssi, 2));
      return;
    case 'link_quality': // draw_link_quality: "%c--" or "%c%2d"
      write(buffer, x, y, SYM.LQ, v.linkQuality < 0 ? '--' : d(v.linkQuality, 2));
      return;
    case 'battery_voltage': // draw_bat_volt: ["%c"] "%2.1f%c" (icon only when % known)
      if (v.batteryPercent >= 0) write(buffer, x, y, SYM.BATT, v.batteryVoltage.toFixed(1), SYM.VOLT);
      else write(buffer, x, y, v.batteryVoltage.toFixed(1), SYM.VOLT);
      return;
    case 'battery_cell_voltage': // AVGCELLV -> draw_bat_volt(AVG_CELL): ["%c"] "%1.2f%c"
      if (v.batteryPercent >= 0) write(buffer, x, y, SYM.BATT, v.cellVoltage.toFixed(2), SYM.VOLT);
      else write(buffer, x, y, v.cellVoltage.toFixed(2), SYM.VOLT);
      return;
    case 'current_draw': // draw_current: "%2.2f%c" under 10 A, else "%2.1f%c"
      write(buffer, x, y, v.batteryCurrent < 10 ? v.batteryCurrent.toFixed(2) : v.batteryCurrent.toFixed(1), SYM.AMP);
      return;
    case 'mah_drawn': // draw_batused: "%4d%c" (Ah above 9999 mAh)
      if (v.mahDrawn <= 9999) write(buffer, x, y, d(v.mahDrawn, 4), SYM.MAH);
      else write(buffer, x, y, (v.mahDrawn / 1000).toFixed(2), 'A', 'h');
      return;
    case 'gps_hdop': // draw_hdop: "%c%c%3.2f"
      write(buffer, x, y, SYM.GPS_HDP1, SYM.GPS_HDP2, v.gpsHdop.toFixed(2));
      return;
    case 'latitude':
      write(buffer, x, y, SYM.LAT, apCoord(v.latitude));
      return;
    case 'longitude':
      write(buffer, x, y, SYM.LON, apCoord(v.longitude));
      return;
    case 'pitch': { // draw_pitch_angle: "%c%3d%c" of |pitch|
      write(buffer, x, y, v.pitch < -0.5 ? SYM.PITCH_DOWN : SYM.PITCH_UP, d(Math.abs(v.pitch), 3), SYM.DEGREES);
      return;
    }
    case 'roll': { // draw_roll_angle: "%c%3d%c" of |roll|
      const sym = v.roll > 0.5 ? SYM.ROLL_RIGHT : v.roll < -0.5 ? SYM.ROLL_LEFT : SYM.ROLL_LEVEL;
      write(buffer, x, y, sym, d(Math.abs(v.roll), 3), SYM.DEGREES);
      return;
    }
    case 'flight_time': { // draw_flightime: "%c%3u:%02u"
      const t = Math.max(0, Math.floor(v.flightTime));
      write(buffer, x, y, SYM.FLY_M, `${d(t / 60, 3)}:${(t % 60).toString().padStart(2, '0')}`);
      return;
    }
    case 'airspeed': // draw_aspeed: "%c%4d%c" (metric: km/h)
      write(buffer, x, y, SYM.AIR, d(v.airspeed * 3.6, 4), SYM.KMH);
      return;
    default:
      renderElement(buffer, id, x, y, v);
  }
}
