import type { Area } from './areas';
import type { BearingId } from './flight';
import { isDial, type DialId } from './dials';
import { areasOf, baseOf, formOf, spotOf, type BaseFace, type FaceId, type HudId } from './faces';

/** live: as the aircraft sends it. computed: worked out from what it sends. decoration: no data behind it. */
export type Kind = 'live' | 'computed' | 'decoration';
/** What hardware/esp32-cockpit/src/telemetry.cpp reads for each element. */
const ELEMENTS = {
  attitude: ['live', 'ATTITUDE'], heading: ['live', 'ATTITUDE'], airspeed: ['live', 'VFR_HUD'], climb: ['live', 'VFR_HUD'], throttle: ['live', 'VFR_HUD'],
  altitude: ['live', 'GLOBAL_POSITION_INT'], mode: ['live', 'HEARTBEAT'], armed: ['live', 'HEARTBEAT'], voltage: ['live', 'SYS_STATUS'], current: ['live', 'SYS_STATUS'], percent: ['live', 'SYS_STATUS'],
  used: ['live', 'BATTERY_STATUS'], rc: ['live', 'RC_CHANNELS'], sats: ['live', 'GPS_RAW_INT'], waypoints: ['live', 'MISSION_ITEM_INT'], traffic: ['live', 'ADSB_VEHICLE'], speedArcs: ['live', 'PARAM_VALUE'],
  packBar: ['computed', 'SYS_STATUS'], ekf: ['computed', 'EKF_STATUS_REPORT'], gLoad: ['computed', 'RAW_IMU'], ball: ['computed', 'RAW_IMU'], bankNeedle: ['computed', 'ATTITUDE'], pathMarker: ['computed', 'GLOBAL_POSITION_INT'],
  home: ['computed', 'HOME_POSITION'], waypointDistance: ['computed', 'MISSION_CURRENT'], course: ['computed', 'MISSION_CURRENT'], trail: ['computed', 'GLOBAL_POSITION_INT'], grid: ['computed', 'GLOBAL_POSITION_INT'],
  time: ['computed', 'HEARTBEAT'], flapsGear: ['computed', 'SERVO_OUTPUT_RAW'], sweep: ['decoration', ''],
  heartbeat: ['computed', 'HEARTBEAT'], gpsFix: ['live', 'GPS_RAW_INT'], secondGps: ['live', 'GPS2_RAW'], packs: ['live', 'BATTERY_STATUS'], wind: ['live', 'WIND'], ekfValues: ['live', 'EKF_STATUS_REPORT'], missionItem: ['live', 'MISSION_CURRENT'], crossTrack: ['live', 'NAV_CONTROLLER_OUTPUT'],
  range: ['live', 'DISTANCE_SENSOR'], obstacles: ['live', 'OBSTACLE_DISTANCE'], steering: ['live', 'SERVO_OUTPUT_RAW'], photos: ['live', 'CAMERA_FEEDBACK'], message: ['live', 'STATUSTEXT'],
  toWp: ['live', 'NAV_CONTROLLER_OUTPUT'], toHome: ['computed', 'HOME_POSITION'], toRoi: ['computed', 'DO_SET_ROI'],
} as const satisfies Record<string, readonly [Kind, string]>;
export type ElementId = keyof typeof ELEMENTS;
export interface Source { id: ElementId; kind: Kind; from: string }

const BASE = ['attitude', 'heading', 'airspeed', 'altitude'] as const;
/** The modern dials by their page; the three old panels below by their gauge. */
const DIAL: Record<string, readonly ElementId[]> = {
  attitude: ['attitude'], heading: ['heading', 'toWp'], speed: ['airspeed'], altitude: ['altitude'], vsi: ['climb'], 'battery-pack': ['percent', 'voltage', 'packs'], gps: ['sats', 'gpsFix'], home: ['home'], wind: ['wind'], 'flight-mode': ['mode', 'armed'], link: ['rc', 'heartbeat'], ekf: ['ekfValues'],
  mission: ['missionItem', 'waypointDistance'], 'flight-data': ['airspeed', 'altitude', 'heading'], 'flight-timer': ['time', 'armed', 'percent'], annunciator: ['heartbeat', 'gpsFix', 'percent', 'ekfValues', 'armed'], rtk: ['sats', 'gpsFix', 'secondGps'], messages: ['message'], rangefinder: ['range'], proximity: ['obstacles'],
  tilt: ['attitude'], steer: ['steering', 'throttle'], xtrack: ['crossTrack', 'waypointDistance'], survey: ['photos', 'missionItem'], asi: ['airspeed'], altimeter: ['altitude'], power: ['throttle'], fuel: ['percent', 'voltage'],
};
const dialSources = (id: DialId): readonly ElementId[] => { const page = id.slice(2); return DIAL[page] ?? DIAL[page.slice(page.indexOf('-') + 1)] ?? []; };
const FACE: Record<Exclude<BaseFace, DialId> | HudId, readonly ElementId[]> = {
  fighter: [...BASE, 'climb', 'throttle', 'mode', 'voltage', 'sats', 'pathMarker', 'ball', 'gLoad', 'home', 'time'],
  glass: [...BASE, 'climb', 'throttle', 'mode', 'voltage', 'current', 'rc', 'sats', 'speedArcs', 'course', 'waypointDistance', 'home', 'ball', 'gLoad'],
  map: ['heading', 'airspeed', 'waypoints', 'traffic', 'home', 'waypointDistance', 'trail', 'grid'],
  radar: ['heading', 'altitude', 'waypoints', 'traffic', 'home', 'sweep'],
  systems: ['percent', 'current', 'throttle', 'voltage', 'rc', 'mode', 'used', 'sats', 'armed', 'packBar', 'ekf', 'home', 'flapsGear', 'time'],
  heli: [...BASE, 'climb', 'throttle', 'mode', 'voltage', 'pathMarker', 'ball', 'home'],
  sixpack: [...BASE, 'climb', 'bankNeedle', 'ball'],
  asi: ['airspeed'], adi: ['attitude'], alt: ['altitude'], turn: ['bankNeedle', 'ball'], hsi: ['heading'], vsi: ['climb'], 'gauge-batt': ['percent'], 'gauge-curr': ['current'], 'gauge-thr': ['throttle'], 'gauge-rc': ['rc'], boxes: ['sats', 'ekf', 'armed', 'mode'], 'arc-batt': ['percent'], 'arc-curr': ['current'], 'arc-thr': ['throttle'], 'arc-rc': ['rc'],
  fighterHud: [...BASE, 'climb', 'mode', 'armed', 'voltage', 'pathMarker', 'gLoad', 'home'],
  heliHud: [...BASE, 'climb', 'throttle', 'mode', 'voltage', 'pathMarker', 'ball', 'home'],
};
/** On these sizes a layout leaves some of it out. */
const ROUND: Partial<Record<BaseFace, readonly ElementId[]>> = {
  fighter: [...BASE, 'mode', 'voltage', 'pathMarker', 'ball'], map: ['heading', 'waypoints', 'traffic', 'home', 'trail', 'grid'], radar: ['heading', 'waypoints', 'traffic', 'home', 'sweep'],
  systems: ['percent', 'throttle', 'voltage', 'current', 'sats', 'armed', 'mode'], sixpack: BASE,
};
const MINI: Partial<Record<BaseFace, readonly ElementId[]>> = {
  fighter: [...BASE, 'mode', 'voltage', 'throttle', 'home', 'ball'], heli: [...BASE, 'climb', 'throttle', 'mode', 'voltage', 'pathMarker'], glass: [...BASE, 'mode', 'voltage', 'course', 'waypointDistance', 'ball'], map: ['heading', 'waypoints', 'traffic', 'home', 'trail'],
  radar: ['heading', 'altitude', 'waypoints', 'traffic', 'home', 'sweep'], systems: ['percent', 'voltage', 'current', 'rc', 'sats', 'ekf', 'armed', 'mode'],
};
const POINTER: Record<BearingId, ElementId> = { wp: 'toWp', roi: 'toRoi', home: 'toHome' };
/** Has a compass to put pointers on. The compact flight pages only give the heading as a number. */
export const hasCompass = (id: FaceId | HudId, at: { w: number; h: number; round: boolean }): boolean => { const face = baseOf(id); const on = { ...at, round: at.round || formOf(id) === 'round' }; return ['map', 'radar', 'hsi', 'sixpack'].includes(face) || (['fighter', 'glass', 'heli'].includes(face) && (on.round || Math.min(on.w, on.h) >= MINI_PX)); };
export function sourcesOf(id: FaceId | HudId, at: { w: number; h: number; round: boolean }, bearings: readonly BearingId[] = []): Source[] {
  const face = baseOf(id); const on = { ...at, round: at.round || formOf(id) === 'round' };
  const short = Math.min(on.w, on.h) < MINI_PX; const tall = on.h > on.w; const tallGlass = on.h > on.w * 1.1;
  let ids = (on.round ? ROUND[face as BaseFace] : short ? MINI[face as BaseFace] : undefined) ?? (isDial(face) ? dialSources(face) : FACE[face]);
  if (ids === FACE.fighter && !tall) ids = ids.filter((i) => i !== 'sats' && i !== 'time' && (i !== 'home' || on.w >= 300));
  if (ids === FACE.systems && !(on.h > on.w * 1.1)) ids = ids.filter((i) => i !== 'used' && i !== 'time');
  if (ids === FACE.glass && tallGlass) ids = ids.filter((i) => i !== 'current' && i !== 'rc' && i !== 'gLoad');
  return [...ids, ...(hasCompass(face, on) ? bearings.map((b) => POINTER[b]) : [])].map((e) => ({ id: e, kind: ELEMENTS[e][0], from: ELEMENTS[e][1] }));
}
/** Everything a display shows, each once. */
export function sourcesOfPicture(p: { face: FaceId | HudId; areas?: Area[] }, on: { w: number; h: number; round: boolean }, bearings: readonly BearingId[] = []): Source[] {
  const areas = p.areas ?? (formOf(p.face) ? areasOf({ face: p.face as FaceId }, on.w, on.h, on.round) : undefined); if (!areas) return sourcesOf(p.face, on, bearings);
  const all = areas.flatMap((a) => { const p = spotOf(a, on.w, on.h, on.round); return p.fitted ? sourcesOf(`${p.fitted.page}`, p.fitted.more ? { w: 240, h: 320, round: false } : { w: 320, h: 240, round: false }, bearings) : sourcesOf(a.face, { w: p.w / p.zoom, h: p.h / p.zoom, round: false }, bearings); }); return all.filter((s, i) => all.findIndex((x) => x.id === s.id) === i);
}
/** Screens narrower than this get the compact layouts. */
export const MINI_PX = 170;
