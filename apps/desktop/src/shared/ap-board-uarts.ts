/**
 * UART number behind SERIAL1, SERIAL2, ... of each board in board-ids.ts: 0 is no port, -1 a second USB.
 * From SERIAL_ORDER in ArduPilot's libraries/AP_HAL_ChibiOS/hwdef at fce586f.
 */
export const AP_BOARD_UARTS: Record<string, number[]> = {
  'Pixhawk4': [2, 3, 1, 4, 6, 7, -1],
  'Pixhawk6X': [7, 5, 1, 8, 2, 4, 3, -1],
  'Pixhawk6C': [7, 5, 1, 8, 2, 3, -1],
  'CubeYellow': [2, 3, 4, 8, 7, -1],
  'CubeOrange': [2, 3, 4, 8, 7, -1],
  'CubeOrangePlus': [2, 3, 4, 8, 7, -1],
  'CubeOrange-joey': [2, 3, 4, 8, 7, -1],
  'MatekF405': [3, 4, 1, 5, 2],
  'MatekF405-Wing': [1, 0, 3, 4, 5, 6, 2],
  'MatekF765-Wing': [7, 1, 2, 3, 8, 4, 6, 5],
  'MatekH743': [7, 1, 2, 3, 8, 4, 6, -1],
  'MatekF405-TE': [1, 3, 5, 4, 6, 2],
  'MatekH7A3': [1, 2, 3, 4, 5, 6],
  'KakuteF4': [6, 1, 4, 5, 3],
  'KakuteF7': [1, 2, 3, 4, 7, 6],
  'KakuteF7Mini': [1, 2, 3, 4, 0, 6, 7],
  'KakuteH7': [1, 2, 3, 4, 0, 6, 7],
  'KakuteH7Mini': [1, 2, 3, 4, 0, 6, 7],
  'KakuteH7-Wing': [7, 2, 1, 3, 5, 6, 8, -1],
  'KakuteF4-Wing': [1, 2, 3, 0, 5, 6],
  'SpeedyBeeF4': [1, 4, 3, 5],
  'SpeedyBeeF4V3': [1, 2, 3, 4, 5, 6],
  'SpeedyBeeF405Wing': [1, 2, 3, 4, 5, 6],
  'SpeedyBeeF4V4': [1, 2, 3, 4, 5, 6],
  'SpeedyBeeF405AIO': [1, 2, 3, 4, 5, 6],
  'mRoPixracerPro': [2, 3, 4, 8, 1, 7, -1],
  'mRoNexus': [7, -1, 4],
  'mRoControlZeroH7': [2, 3, 4, 8, 7, -1],
  'CUAV-Nora': [2, 6, 1, 4, 8, 7, 3, -1],
  'CUAV-7-Nano': [7, 5, 1, 8, 3, -1],
  'CUAV-V6X-V2': [7, 5, 1, 8, 2, 4, 3, -1],
  'OmnibusF4Pro': [1, 3, 6, 4],
  'OmnibusF7V2': [1, 3, 6, 2, 7],
  'OmnibusF4': [1, 3, 6, 4],
  'OmnibusNanoV6': [1, 4, 6, 3],
  'FlywooF745': [1, 2, 3, 4, 5, 6, 7],
  'FlywooF745Nano': [1, 2, 3, 4, 5, 6, 7],
  'FlywooF405S-AIO': [1, 2, 3, 4, 5, 6],
  'FlywooF405Pro': [1, 2, 3, 4, 5, 6],
  'FlywooF405HD-AIOv2': [1, 2, 3, 4, 5, 6],
  'FlywooH743Pro': [1, 2, 3, 4, 0, 6, 7, 8],
  'BeastH7': [1, 2, 3, 4, 0, 0, 7],
  'BeastF7': [1, 2, 3, 4, 0, 0, 7],
  'BeastH7v2': [1, 2, 3, 4, 0, 0, 7],
  'BeastF7v2': [1, 2, 3, 4, 0, 0, 7],
  'Durandal': [2, 3, 1, 4, 6, 7, -1],
  'SPRacingH7': [1, 2, 3, 4, 5, 6, 0, 8],
  'SPRacingH7RF': [0, 2, 3, 4, 5, 0, 0, 8],
  'JHEMCU-GSF405A': [1, 2, 3, 4, 0, 6],
  'JHEMCU-H743HD': [1, 2, 3, 4, 5, 6, 7, 8, -1],
  'BetaFPV-F405': [1, 0, 3, 4, 5, 6],
  'QioTekZealotF427': [1, 2, 3, 4, 5],
  'QioTekZealotH743': [1, 2, 3, 4, 7, -1],
  'QioTekAdeptF407': [6, 3, 1, 4, 2],
  'SkystarsH7HD': [1, 2, 3, 4, 5, 6, 7, 8],
  'SkystarsF405V2': [1, 2, 3, 4, 5, 6],
  'MicoAir405v2': [1, 2, 3, 4, 5, 6],
  'MicoAir405Mini': [1, 2, 3, 4, 5, 6],
  'MicoAir743': [1, 2, 3, 4, 6, 7, 8],
  'MicoAir743-AIO': [1, 2, 3, 4, 6, 7, 8],
  'MicoAir743v2': [1, 2, 3, 4, 5, 6, 7, 8],
  'MicoAir743-Lite': [1, 2, 3, 4, 5, 6, 7, 8],
  'GEPRCF745BTHD': [1, 2, 3, 4, 0, 6, 7, 8],
  'revo-mini': [1, 0, 3],
  'AirbotF4': [1, 0, 6],
  'RadiolinkPIX6': [2, 3, 1, 4, 7, -1],
  'RadiolinkF405': [1, 2, 3, 4, 5],
  'HeeWing-F405': [3, 1, 5, 4, 6, 2],
};

/** Autopilots with named sockets instead of numbered pads. */
const SOCKETS = /^(fmuv|Pixhawk|Cube|mRo(?!Nexus)|CUAV|Durandal|RadiolinkPIX6)/;
const SOCKET_NAMES: Record<number, string> = { 1: 'TELEM1', 2: 'TELEM2', 3: 'GPS1', 4: 'GPS2' };
/** Makers who shorten TX4 to T4. */
const SHORT_PADS = /^(Matek|SpeedyBee|Kakute|Mamba)/;

export interface BoardPort { serial: number; /** Name on the board; null when it is not known. */ name: string | null; tx: string; rx: string; socket: boolean }

/** What the board prints next to SERIALn, or null when that port is not on the board. */
export function boardPort(board: string | undefined, serial: number): BoardPort | null {
  const uart = board ? AP_BOARD_UARTS[board]?.[serial - 1] : undefined;
  if (uart !== undefined && uart <= 0) return null;
  if (!board || SOCKETS.test(board)) {
    const name = SOCKET_NAMES[serial] ?? (uart ? `UART${uart}` : null);
    return { serial, name, tx: 'TX', rx: 'RX', socket: true };
  }
  if (!uart) return { serial, name: null, tx: 'TX', rx: 'RX', socket: false };
  const short = SHORT_PADS.test(board);
  return { serial, name: `UART${uart}`, tx: `${short ? 'T' : 'TX'}${uart}`, rx: `${short ? 'R' : 'RX'}${uart}`, socket: false };
}
