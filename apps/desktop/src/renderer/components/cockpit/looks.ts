/** Colours and letters of a cockpit. hardware/esp32-cockpit draws with the same table. Warnings stay amber and red in every one. */
export interface Look {
  white: string; black: string; green: string; cyan: string; magenta: string; yellow: string; red: string; amber: string; grey: string; box: string;
  sky: string; skyTop: string; ground: string; groundLow: string;
  /** Behind and between the instruments. */ panel: string;
  map: string; grid: string; route: string; routeDim: string; rose: string; roseDim: string;
  scope: string; scopeDim: string; scopeText: string; scopeBack: string; scopePale: string; /** Red, green, blue. */ scopeSweep: string;
  /** The empty part of a gauge or bar. */ track: string;
  lume: string; lumeDim: string; dial: string; dialRing: string; cap: string; dialSky: string; dialGround: string; pointer: string; cardinal: string;
  letters: 'mono' | 'sans';
  /** Gauges with needles, and every dial in a worn metal rim. */ aged: boolean;
}
export type LookId = 'plain' | 'fighter' | 'cessna' | 'warbird' | 'apache';

const PLAIN: Look = {
  white: '#f4f7f8', black: '#000', green: '#2bff6a', cyan: '#39e0ff', magenta: '#ff5af1', yellow: '#ffd800', red: '#ff3b30', amber: '#ffae00', grey: '#8b98a2', box: '#05080a',
  sky: '#1d6fe0', skyTop: '#0b3fa8', ground: '#8a5420', groundLow: '#5d3511', panel: '#000',
  map: '#04141c', grid: '#123744', route: '#b2358f', routeDim: '#7a2463', rose: '#d7e2e6', roseDim: '#b9c7cd',
  scope: '#18e05a', scopeDim: '#0b6b2d', scopeText: '#12a846', scopeBack: '#010a04', scopePale: '#d6ffe3', scopeSweep: '24,224,90', track: '#26323a',
  lume: '#e9e3c4', lumeDim: '#a8a38c', dial: '#151513', dialRing: '#3a3934', cap: '#2a2925', dialSky: '#3f7c9c', dialGround: '#211a12', pointer: '#ff9a2e', cardinal: '#ffb85c', letters: 'mono', aged: false,
};
export const LOOKS: Record<LookId, Look> = {
  plain: PLAIN,
  // Multifunction displays: green lettering on black.
  fighter: {
    ...PLAIN, white: '#4dff86', green: '#2bff6a', cyan: '#1fc455', magenta: '#d8ffe4', yellow: '#eafff0', grey: '#1c9a45', box: '#000', sky: '#0a4722', skyTop: '#052a13', ground: '#031207', groundLow: '#000',
    map: '#000', grid: '#0b3018', route: '#1fae4d', routeDim: '#116b2e', rose: '#2bff6a', roseDim: '#1fc455', track: '#0d3519',
    lume: '#37f574', lumeDim: '#1c9a45', dial: '#020a05', dialRing: '#14803a', cap: '#0d3519', dialSky: '#0a4722', dialGround: '#031207', pointer: '#eafff0', cardinal: '#eafff0',
  },
  // Garmin: deep blue over brown, white sans letters, magenta course, cyan labels.
  cessna: {
    ...PLAIN, white: '#fff', green: '#00e650', cyan: '#3fd8ff', magenta: '#ff3df0', yellow: '#ffe100', grey: '#b3bdc4', box: '#000', sky: '#2b86ee', skyTop: '#0a4ac4', ground: '#83592b', groundLow: '#4f3214',
    map: '#0c1d15', grid: '#1e3d2e', route: '#b627aa', routeDim: '#7a1a72', rose: '#fff', roseDim: '#c9d2d7',
    scope: '#3fd8ff', scopeDim: '#17546b', scopeText: '#b3bdc4', scopeBack: '#01070b', scopePale: '#fff', scopeSweep: '63,216,255', track: '#333c43',
    lume: '#fff', lumeDim: '#b3bdc4', dial: '#0d1013', dialRing: '#59636a', cap: '#3a4248', dialSky: '#2b86ee', dialGround: '#83592b', pointer: '#ffe100', cardinal: '#fff', letters: 'sans',
  },
  // Cream paint on black dials.
  warbird: {
    ...PLAIN, white: '#e9e3c4', green: '#cfc79d', cyan: '#a8a38c', magenta: '#f0603c', yellow: '#ff9a2e', grey: '#948e76', box: '#11110e', sky: '#447f9c', skyTop: '#2b586f', ground: '#3c2b18', groundLow: '#211a12', panel: '#171714',
    map: '#191712', grid: '#37332a', route: '#a8472d', routeDim: '#6b301f', rose: '#e9e3c4', roseDim: '#a8a38c',
    scope: '#d9a441', scopeDim: '#5d4418', scopeText: '#a07a32', scopeBack: '#0c0803', scopePale: '#ffe2a6', scopeSweep: '217,164,65', track: '#35322a', letters: 'sans', aged: true,
  },
  // Night vision: flight symbols over the picture of a heat camera.
  apache: {
    ...PLAIN, white: '#c4ff8f', green: '#9dff4a', cyan: '#78c43a', magenta: '#f4ffb8', yellow: '#f0ffd9', grey: '#68a336', box: '#040802', sky: '#14260c', skyTop: '#081005', ground: '#4a6b33', groundLow: '#1f3313', panel: '#030602',
    map: '#081106', grid: '#1e3613', route: '#7cbf3a', routeDim: '#466f1f', rose: '#9dff4a', roseDim: '#78c43a',
    scope: '#9dff4a', scopeDim: '#3c661d', scopeText: '#68a336', scopeBack: '#040802', scopePale: '#f0ffd9', scopeSweep: '157,255,74', track: '#20381a',
    lume: '#b4f87a', lumeDim: '#68a336', dial: '#060c03', dialRing: '#4a7a26', cap: '#20381a', dialSky: '#14260c', dialGround: '#4a6b33', pointer: '#f0ffd9', cardinal: '#f0ffd9',
  },
};
