// Component side up, antenna left, USB right; silk is what the board prints, shown false when the front has no label (sources: Espressif DevKitC V4 pin layout, Seeed XIAO ESP32-S3 front pinout, C3 SuperMini front photo, DOIT DevKit V1 front photo, Ai-Thinker NodeMCU-32S datasheet, MH-ET LIVE D1 mini ESP32 pinout, Wemos S2 Mini back photo, Espressif S3 and C6 DevKitC-1 header tables).
export interface Pin { silk: string; gpio?: number; power?: '3V3' | 'GND' | '5V'; shown: boolean; /** Beside the printed name, when it is not the GPIO. */ note?: string }
/** Boards with two rows per side have the rows nearer the chip in topInner and bottomInner. */
export interface Layout { top: Pin[]; bottom: Pin[]; topInner?: Pin[]; bottomInner?: Pin[]; noteKey: string }

const io = (gpio: number, silk = String(gpio), shown = true): Pin => ({ silk, gpio, shown });
const pw = (power: Pin['power'] & string, silk: string, shown = true): Pin => ({ silk, power, shown });
const other = (silk: string): Pin => ({ silk, shown: true });

// i18n-exempt: pin names are printed on the hardware
export const LAYOUTS: Record<string, Layout> = {
  devkitc38: {
    top: [pw('GND', 'GND'), io(23), io(22), io(1, 'TX'), io(3, 'RX'), io(21), pw('GND', 'GND'), io(19), io(18), io(5), io(17), io(16), io(4), io(0), io(2), io(15), other('D1'), other('D0'), other('CLK')],
    bottom: [pw('3V3', '3V3'), other('EN'), io(36, 'VP'), io(39, 'VN'), io(34), io(35), io(32), io(33), io(25), io(26), io(27), io(14), io(12), pw('GND', 'GND'), io(13), other('D2'), other('D3'), other('CMD'), pw('5V', '5V')],
    noteKey: 'displays:pinout.devkit',
  },
  'c3-supermini': {
    top: [io(21), io(20, '20', false), io(10, '10', false), io(9, '9', false), io(8, '8', false), io(7, '7', false), io(6, '6', false), io(5, '5', false)],
    bottom: [io(0), io(1, '1', false), io(2, '2', false), io(3, '3', false), io(4, '4', false), pw('3V3', '3.3'), pw('GND', 'G'), pw('5V', '5V')],
    noteKey: 'displays:pinout.c3',
  },
  'xiao-s3': {
    top: [io(43, 'D6', false), io(6, 'D5', false), io(5, 'D4', false), io(4, 'D3', false), io(3, 'D2', false), io(2, 'D1', false), io(1, 'D0', false)],
    bottom: [io(44, 'D7', false), io(7, 'D8', false), io(8, 'D9', false), io(9, 'D10', false), pw('3V3', '3V3', false), pw('GND', 'GND', false), pw('5V', 'VUSB', false)],
    noteKey: 'displays:pinout.xiao',
  },
  'devkit30': {
    top: [io(23, 'D23'), io(22, 'D22'), io(1, 'TX0'), io(3, 'RX0'), io(21, 'D21'), io(19, 'D19'), io(18, 'D18'), io(5, 'D5'), io(17, 'TX2'), io(16, 'RX2'), io(4, 'D4'), io(2, 'D2'), io(15, 'D15'), pw('GND', 'GND'), pw('3V3', '3V3')],
    bottom: [{ silk: 'EN', shown: true }, io(36, 'VP'), io(39, 'VN'), io(34, 'D34'), io(35, 'D35'), io(32, 'D32'), io(33, 'D33'), io(25, 'D25'), io(26, 'D26'), io(27, 'D27'), io(14, 'D14'), io(12, 'D12'), io(13, 'D13'), pw('GND', 'GND'), pw('5V', 'VIN')],
    noteKey: 'companion:wire.note.front',
  },
  'nodemcu32s': {
    top: [pw('GND', 'GND'), io(23, 'P23'), io(22, 'P22'), io(1, 'TX'), io(3, 'RX'), io(21, 'P21'), pw('GND', 'GND'), io(19, 'P19'), io(18, 'P18'), io(5, 'P5'), io(17, 'P17'), io(16, 'P16'), io(4, 'P4'), io(0, 'P0'), io(2, 'P2'), io(15, 'P15'), { silk: 'SD1', shown: true }, { silk: 'SD0', shown: true }, { silk: 'CLK', shown: true }],
    bottom: [pw('3V3', '3.3V'), { silk: 'EN', shown: true }, io(36, 'SVP'), io(39, 'SVN'), io(34, 'P34'), io(35, 'P35'), io(32, 'P32'), io(33, 'P33'), io(25, 'P25'), io(26, 'P26'), io(27, 'P27'), io(14, 'P14'), io(12, 'P12'), pw('GND', 'GND'), io(13, 'P13'), { silk: 'SD2', shown: true }, { silk: 'SD3', shown: true }, { silk: 'CMD', shown: true }, pw('5V', '5V')],
    noteKey: 'companion:wire.note.front',
  },
  'd1mini32': {
    top: [pw('GND', 'GND', false), io(27, 'IO27', false), io(25, 'IO25', false), io(32, 'IO32', false), io(12, 'TDI', false), io(4, 'IO4', false), io(0, 'IO0', false), io(2, 'IO2', false), { silk: 'SD1', shown: false }, { silk: 'CLK', shown: false }],
    topInner: [io(1, 'TXD', false), io(3, 'RXD', false), io(22, 'IO22', false), io(21, 'IO21', false), io(17, 'IO17', false), io(16, 'IO16', false), pw('GND', 'GND', false), pw('5V', 'VCC', false), io(15, 'TDO', false), { silk: 'SD0', shown: false }],
    bottomInner: [{ silk: 'RST', shown: false }, io(36, 'SVP', false), io(26, 'IO26', false), io(18, 'IO18', false), io(19, 'IO19', false), io(23, 'IO23', false), io(5, 'IO5', false), pw('3V3', '3V3', false), io(13, 'TCK', false), { silk: 'SD3', shown: false }],
    bottom: [pw('GND', 'GND', false), { silk: 'NC', shown: false }, io(39, 'SVN', false), io(35, 'IO35', false), io(33, 'IO33', false), io(34, 'IO34', false), io(14, 'TMS', false), { silk: 'NC', shown: false }, { silk: 'SD2', shown: false }, { silk: 'CMD', shown: false }],
    noteKey: 'companion:wire.note.back',
  },
  's3-devkitc1': {
    top: [pw('GND', 'G'), io(43, 'TX'), io(44, 'RX'), io(1), io(2), io(42), io(41), io(40), io(39), io(38), io(37), io(36), io(35), io(0), io(45), io(48), io(47), io(21), io(20), io(19), pw('GND', 'G'), pw('GND', 'G')],
    bottom: [pw('3V3', '3V3'), pw('3V3', '3V3'), { silk: 'RST', shown: true }, io(4), io(5), io(6), io(7), io(15), io(16), io(17), io(18), io(8), io(3), io(46), io(9), io(10), io(11), io(12), io(13), io(14), pw('5V', '5V'), pw('GND', 'G')],
    noteKey: 'companion:wire.note.front',
  },
  'c6-devkit': {
    top: [pw('GND', 'G'), io(16, 'TX'), io(17, 'RX'), io(15), io(23), io(22), io(21), io(20), io(19), io(18), io(9), pw('GND', 'G'), io(13), io(12), pw('GND', 'G'), { silk: 'NC', shown: true }],
    bottom: [pw('3V3', '3V3'), { silk: 'RST', shown: true }, io(4), io(5), io(6), io(7), io(0), io(1), io(8), io(10), io(11), io(2), io(3), pw('5V', '5V'), pw('GND', 'G'), { silk: 'NC', shown: true }],
    noteKey: 'companion:wire.note.front',
  },
  's2-mini': {
    top: [io(39, '39', false), io(37, '37', false), io(35, '35', false), io(33, '33', false), io(18, '18', false), io(16, '16', false), pw('GND', 'GND', false), pw('5V', 'VBUS', false)],
    topInner: [io(40, '40', false), io(38, '38', false), io(36, '36', false), io(34, '34', false), io(21, '21', false), io(17, '17', false), pw('GND', 'GND', false), io(15, '15', false)],
    bottomInner: [io(1, '1', false), io(2, '2', false), io(4, '4', false), io(6, '6', false), io(8, '8', false), io(10, '10', false), io(13, '13', false), io(14, '14', false)],
    bottom: [{ silk: 'EN', shown: false }, io(3, '3', false), io(5, '5', false), io(7, '7', false), io(9, '9', false), io(11, '11', false), io(12, '12', false), pw('3V3', '3V3', false)],
    noteKey: 'companion:wire.note.back',
  },
  pi: {
    top: [pw('5V', '2', false), pw('5V', '4', false), pw('GND', '6', false), io(14, '8', false), io(15, '10', false), io(18, '12', false), pw('GND', '14', false), io(23, '16', false), io(24, '18', false), pw('GND', '20', false), io(25, '22', false), io(8, '24', false), io(7, '26', false), io(1, '28', false), pw('GND', '30', false), io(12, '32', false), pw('GND', '34', false), io(16, '36', false), io(20, '38', false), io(21, '40', false)],
    topInner: [pw('3V3', '1', false), io(2, '3', false), io(3, '5', false), io(4, '7', false), pw('GND', '9', false), io(17, '11', false), io(27, '13', false), io(22, '15', false), pw('3V3', '17', false), io(10, '19', false), io(9, '21', false), io(11, '23', false), pw('GND', '25', false), io(0, '27', false), io(5, '29', false), io(6, '31', false), io(13, '33', false), io(19, '35', false), io(26, '37', false), pw('GND', '39', false)],
    bottom: [],
    noteKey: 'companion:wire.note.pi',
  },
  jetson: {
    top: [pw('5V', '2', false), pw('5V', '4', false), pw('GND', '6', false), { silk: '8', gpio: 8, shown: false, note: 'UART1 TX' }, { silk: '10', gpio: 10, shown: false, note: 'UART1 RX' }, { silk: '12', shown: false }, pw('GND', '14', false), { silk: '16', shown: false }, { silk: '18', shown: false }, pw('GND', '20', false), { silk: '22', shown: false }, { silk: '24', shown: false }, { silk: '26', shown: false }, { silk: '28', shown: false }, pw('GND', '30', false), { silk: '32', shown: false }, pw('GND', '34', false), { silk: '36', shown: false }, { silk: '38', shown: false }, { silk: '40', shown: false }], // i18n-exempt: pin names
    topInner: [pw('3V3', '1', false), { silk: '3', shown: false }, { silk: '5', shown: false }, { silk: '7', shown: false }, pw('GND', '9', false), { silk: '11', shown: false }, { silk: '13', shown: false }, { silk: '15', shown: false }, pw('3V3', '17', false), { silk: '19', shown: false }, { silk: '21', shown: false }, { silk: '23', shown: false }, pw('GND', '25', false), { silk: '27', shown: false }, { silk: '29', shown: false }, { silk: '31', shown: false }, { silk: '33', shown: false }, { silk: '35', shown: false }, { silk: '37', shown: false }, pw('GND', '39', false)],
    bottom: [],
    noteKey: 'companion:wire.note.jetson',
  },
};

/** A pin by GPIO number or supply, with its row. */
export function pinAt(layout: Layout, want: number | 'GND' | '5V' | '3V3'): Pin | undefined {
  return [layout.top, layout.topInner ?? [], layout.bottom, layout.bottomInner ?? []].flat().find((p) => (typeof want === 'number' ? p.gpio === want : p.power === want));
}
