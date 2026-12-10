/**
 * Pins the ArduPilot preview against a real board: ArduPlane 4.7.3, Matek
 * F405-Wing, OSD_TYPE=5 (MSP DisplayPort), 60x22 canvas, DJI goggles + WTFOS.
 * Expected cells were mapped from photos of the goggles.
 */
import { describe, it, expect } from 'vitest';
import { OsdScreenBuffer } from './font-renderer';
import { SYM } from './osd-symbols';
import { DEFAULT_DEMO_VALUES, type DemoTelemetry } from './element-renderers';
import { ELEMENT_REGISTRY, buildDefaultPositions } from './element-registry';
import { readArdupilotOsd, applyArdupilotLayout, type OsdParamLike } from './ardupilot-osd';
import { renderArdupilotElement, apDistanceCells } from './ardupilot-osd-render';

function paramMap(entries: Record<string, number>): Map<string, OsdParamLike> {
  return new Map(Object.entries(entries).map(([k, v]) => [k, { value: v, type: 9 }]));
}

/** Screen-1 panel -> [enabled, x, y], as read from the board. */
const PANELS: Record<string, [number, number, number]> = {
  HOME: [1, 16, 1],
  COMPASS: [1, 29, 1],
  SATS: [1, 53, 1],
  HDOP: [1, 53, 2],
  WAYPOINT: [1, 24, 3],
  ALTITUDE: [1, 35, 9],
  RSSI: [1, 54, 9],
  LINK_Q: [1, 54, 10],
  FENCE: [1, 14, 9],
  GSPEED: [1, 15, 10],
  ASPEED: [1, 15, 11],
  THROTTLE: [1, 3, 11],
  VSPEED: [1, 37, 11],
  FLTMODE: [1, 27, 16],
  BATUSED: [1, 23, 18],
  BAT_VOLT: [1, 30, 18],
  FLTIME: [1, 52, 18],
  MESSAGE: [1, 18, 19],
  GPSLAT: [1, 15, 21],
  GPSLONG: [1, 28, 21],
  // MSP-only panels: enabled at 1,1 by default, never drawn with OSD_TYPE=5.
  HOMEDIST: [1, 1, 1],
  HOMEDIR: [1, 1, 1],
  POWER: [1, 1, 1],
  CELLVOLT: [1, 1, 1],
  BATTBAR: [1, 1, 1],
  ARMING: [1, 1, 1],
  CRSSHAIR: [0, 0, 0],
  // Present but disabled on this board.
  AVGCELLV: [0, 24, 3],
  DIST: [0, 22, 11],
  CURRENT: [0, 25, 2],
  HEADING: [0, 13, 2],
  HORIZON: [0, 14, 8],
};

function boardParams(osdType: number) {
  const entries: Record<string, number> = { OSD_TYPE: osdType, OSD1_TXT_RES: 3 };
  for (const [panel, [en, x, y]] of Object.entries(PANELS)) {
    entries[`OSD1_${panel}_EN`] = en;
    entries[`OSD1_${panel}_X`] = x;
    entries[`OSD1_${panel}_Y`] = y;
  }
  return paramMap(entries);
}

/** On the bench: armed=false, at home, stick down, strong link, bench current offset. */
const BENCH: DemoTelemetry = {
  ...DEFAULT_DEMO_VALUES,
  altitude: 0,
  throttle: 0,
  heading: 0,
  rssi: 100,
  linkQuality: 100,
  distance: 0,
  homeDirection: 0,
  batteryPercent: 101, // ArduPilot reports >100 when consumed_mah is slightly negative
  wpNumber: 0,
  wpDistance: 0,
};

function renderBoard(osdType = 5, values = BENCH) {
  const { positions } = readArdupilotOsd(boardParams(osdType), 1);
  // Start from defaults with everything a fresh install enables.
  const layout = applyArdupilotLayout(buildDefaultPositions(), positions, ELEMENT_REGISTRY.map((d) => d.id));
  const buffer = new OsdScreenBuffer('DJIWTF');
  for (const [id, pos] of Object.entries(layout)) {
    if (pos.enabled) renderArdupilotElement(buffer, id, pos.x, pos.y, values);
  }
  return { buffer, layout };
}

const BLANK = 0x20;
const ch = (c: string) => c.charCodeAt(0);
function text(buffer: OsdScreenBuffer, x: number, y: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    const c = buffer.getChar(x + i, y);
    s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '#';
  }
  return s;
}

describe('ArduPilot preview vs goggles (OSD_TYPE=5)', () => {
  it('does not draw the MSP-only panels at 1,1', () => {
    const { buffer, layout } = renderBoard();
    for (const id of ['distance', 'home_direction', 'power_watts', 'armed_status', 'crosshairs'] as const) {
      // home_direction is still drawn, but from HOME at 16,1, not HOMEDIR.
      if (id === 'home_direction') expect(layout[id]).toMatchObject({ x: 16, y: 1, enabled: true });
      else expect(layout[id]?.enabled ?? false).toBe(false);
    }
    expect(text(buffer, 0, 1, 14)).toBe(' '.repeat(14));
  });

  it('draws HOME at 16,1 as icon + arrow + distance', () => {
    const { buffer } = renderBoard();
    expect(buffer.getChar(16, 1)).toBe(SYM.HOME);
    expect(buffer.getChar(17, 1)).toBe(SYM.DIRECTION); // arrow (straight ahead at home)
    expect(text(buffer, 18, 1, 4)).toBe(' 0.0');
    expect(buffer.getChar(22, 1)).toBe(SYM.M);
  });

  it('draws COMPASS as 9 cells centred on X=29 (cols 25..33)', () => {
    const { buffer } = renderBoard();
    expect(buffer.getChar(24, 1)).toBe(BLANK);
    expect(buffer.getChar(25, 1)).not.toBe(BLANK);
    expect(buffer.getChar(29, 1)).toBe(SYM.HEADING_N); // heading 0 -> N under X
    expect(buffer.getChar(33, 1)).toBe(SYM.HEADING_E);
    expect(buffer.getChar(34, 1)).toBe(BLANK);
  });

  it('draws SATS/HDOP at 53,1 / 53,2', () => {
    const { buffer } = renderBoard();
    expect(buffer.getChar(53, 1)).toBe(SYM.GPS_SAT1);
    expect(buffer.getChar(53, 2)).toBe(SYM.GPS_HDP1);
    expect(text(buffer, 55, 2, 4)).toBe('0.90');
  });

  it('draws WAYPOINT at 24,3', () => {
    const { buffer } = renderBoard();
    expect(text(buffer, 24, 3, 3)).toBe('W 0');
    expect(buffer.getChar(27, 3)).toBe(SYM.DIRECTION);
    expect(text(buffer, 28, 3, 4)).toBe(' 0.0');
  });

  it('right-aligns ALTITUDE "%4d" at 35,9 (first visible char col 38)', () => {
    const { buffer } = renderBoard();
    expect(text(buffer, 35, 9, 4)).toBe('   0');
    expect(buffer.getChar(39, 9)).toBe(SYM.M);
  });

  it('right-aligns THROTTLE "%3d%%" at 3,11 (first visible char col 5)', () => {
    const { buffer } = renderBoard();
    expect(text(buffer, 3, 11, 4)).toBe('  0%');
  });

  it('draws RSSI and LINK_Q alike: icon + "100"', () => {
    const { buffer } = renderBoard();
    expect(buffer.getChar(54, 9)).toBe(SYM.RSSI);
    expect(text(buffer, 55, 9, 3)).toBe('100');
    expect(buffer.getChar(54, 10)).toBe(SYM.LQ);
    expect(text(buffer, 55, 10, 3)).toBe('100');
  });

  it('shows "--" for LINK_Q when the link reports no LQ', () => {
    const { buffer } = renderBoard(5, { ...BENCH, linkQuality: -1 });
    expect(text(buffer, 55, 10, 2)).toBe('--');
  });

  it('places BATUSED/BAT_VOLT/FLTIME and GPS coords at their params', () => {
    const { buffer } = renderBoard(5, { ...BENCH, mahDrawn: 0, batteryVoltage: 12.6, flightTime: 0 });
    expect(text(buffer, 23, 18, 4)).toBe('   0');
    expect(buffer.getChar(27, 18)).toBe(SYM.MAH);
    expect(buffer.getChar(30, 18)).toBe(SYM.BATT);
    expect(text(buffer, 31, 18, 4)).toBe('12.6');
    expect(buffer.getChar(52, 18)).toBe(SYM.FLY_M);
    expect(text(buffer, 53, 18, 6)).toBe('  0:00');
    expect(buffer.getChar(15, 21)).toBe(SYM.LAT);
    expect(text(buffer, 16, 21, 12)).toBe('  37.7749000');
    expect(buffer.getChar(28, 21)).toBe(SYM.LON);
    expect(text(buffer, 29, 21, 12)).toBe('-122.4194000');
  });

  it('draws nothing on the top row (no stray battery % element)', () => {
    const { buffer, layout } = renderBoard();
    expect(layout.battery_percent?.enabled).toBe(false);
    expect(text(buffer, 0, 0, 60)).toBe(' '.repeat(60));
    expect(text(buffer, 0, 1, 60)).not.toContain('101');
  });
});

describe('ArduPilot preview with DJI native MSP OSD (OSD_TYPE=3)', () => {
  it('keeps the MSP-only panels, since the air unit draws them', () => {
    const { layout } = renderBoard(3);
    expect(layout.distance).toMatchObject({ x: 1, y: 1, enabled: true });
    expect(layout.home_direction).toMatchObject({ x: 1, y: 1, enabled: true });
    expect(layout.armed_status).toMatchObject({ x: 1, y: 1, enabled: true });
  });
});

describe('draw_distance formats', () => {
  it('matches the printf widths', () => {
    expect(apDistanceCells(0)).toEqual([' 0.0', SYM.M]);
    expect(apDistanceCells(7.5)).toEqual([' 7.5', SYM.M]);
    expect(apDistanceCells(350)).toEqual([' 350', SYM.M]);
    expect(apDistanceCells(12345)).toEqual(['12.35', SYM.DIST_KM]);
  });
});
