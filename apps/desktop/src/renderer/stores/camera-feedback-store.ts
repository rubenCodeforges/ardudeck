import { create } from 'zustand';
import type { CameraFeedbackIpc } from '../../shared/ipc-channels';

const MAV_CMD_DO_SET_CAM_TRIGG_DIST = 206;
/** A photo is missed when the next one is this many trigger distances late. */
const MISSED_AFTER = 1.5;
/** "Photos stopped" once this many in a row are missing. */
const STOPPED_AFTER_MISSED = 2;
/** Below this ground speed the aircraft is not covering ground, so no photos are due. */
const MIN_SPEED_MS = 1.5;
/** Off the planned leg by more than this (m, or half a trigger distance if larger) means a turn: no photos are due. */
const LEG_CORRIDOR_M = 12;
const NAV_COMMANDS = new Set([16, 82]);

export type CameraPhotoKind = 'confirmed' | 'triggered' | 'bad';

export interface CameraPhoto {
  id: string;
  kind: CameraPhotoKind;
  lat: number;
  lng: number;
  altRel: number;
  altMsl: number;
  roll: number;
  pitch: number;
  at: number;
  imgIdx: number;
}

export interface MissedPhoto {
  id: string;
  lat: number;
  lng: number;
  at: number;
  /** Trigger distance it was expected at. */
  spacingM: number;
}

export interface PhotosStopped {
  sinceAt: number;
  distanceM: number;
  spacingM: number;
  /** Mission item the aircraft was flying to, 1-based as the planner numbers them. */
  wp: number | null;
  missed: number;
}

interface LatLng { lat: number; lng: number }

export interface MissionLeg { a: LatLng; b: LatLng }

interface GapTracker {
  /** Where the camera last fired, or where triggering was switched on. */
  anchor: LatLng | null;
  /** Positions flown since the anchor, about once a second. */
  track: LatLng[];
  spacingM: number;
}

interface CameraFeedbackState {
  photos: CameraPhoto[];
  /** Missed photos that are settled: the camera fired again afterwards. */
  missed: MissedPhoto[];
  /** Expected photos the camera has not delivered yet (it may still be dead). */
  pendingMissed: MissedPhoto[];
  stopped: PhotosStopped | null;
  hidden: Partial<Record<CameraPhotoKind | 'missed', boolean>>;
  /** The Survey instrument was brought up once this flight; a pilot who hides it again keeps it hidden. */
  autoShown: boolean;
  gap: GapTracker;
  lastKey: string | null;
  addFeedback: (f: CameraFeedbackIpc) => void;
  /** About once a second while connected: follows the flight to notice photos that never came. */
  tick: (s: { armed: boolean; pos: LatLng | null; groundspeed: number; spacingM: number; wp: number | null; leg: MissionLeg | null; now: number }) => void;
  toggleKind: (k: CameraPhotoKind | 'missed') => void;
  markAutoShown: () => void;
  clear: () => void;
}

const EMPTY_GAP: GapTracker = { anchor: null, track: [], spacingM: 0 };

function distM(a: LatLng, b: LatLng): number {
  const r = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q));
}

/** Distance (m) from p to the segment a-b, on a local flat projection. */
function distToLegM(p: LatLng, leg: MissionLeg): number {
  const k = Math.cos((p.lat * Math.PI) / 180) * 111320;
  const ax = (leg.a.lng - p.lng) * k;
  const ay = (leg.a.lat - p.lat) * 110540;
  const bx = (leg.b.lng - p.lng) * k;
  const by = (leg.b.lat - p.lat) * 110540;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Points every `spacing` metres along the flown path from the anchor, past the photo that should have come first. */
function expectedPoints(gap: GapTracker, now: number): MissedPhoto[] {
  if (!gap.anchor || gap.spacingM <= 0) return [];
  const path = [gap.anchor, ...gap.track];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distM(path[i - 1]!, path[i]!);
  const out: MissedPhoto[] = [];
  let next = gap.spacingM;
  let walked = 0;
  for (let i = 1; i < path.length && next + gap.spacingM * (MISSED_AFTER - 1) <= total; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const seg = distM(a, b);
    while (seg > 0 && next <= walked + seg && next + gap.spacingM * (MISSED_AFTER - 1) <= total) {
      const f = (next - walked) / seg;
      out.push({ id: `pending-${out.length}`, lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, at: now, spacingM: gap.spacingM });
      next += gap.spacingM;
    }
    walked += seg;
  }
  return out;
}

function pathLength(gap: GapTracker): number {
  const path = gap.anchor ? [gap.anchor, ...gap.track] : [];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distM(path[i - 1]!, path[i]!);
  return total;
}

export const useCameraFeedbackStore = create<CameraFeedbackState>((set, get) => ({
  photos: [],
  missed: [],
  pendingMissed: [],
  stopped: null,
  hidden: {},
  autoShown: false,
  gap: EMPTY_GAP,
  lastKey: null,

  addFeedback: (f) => {
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng) || (f.lat === 0 && f.lng === 0)) return;
    // ArduPilot sends one message per photo per link; the same image arriving twice is one photo.
    const key = `${f.camIdx}:${f.imgIdx}:${f.completedCaptures}`;
    const s = get();
    if (key === s.lastKey) return;
    const kind: CameraPhotoKind = f.flags === 2 ? 'bad' : f.completedCaptures > 0 || f.flags === 4 ? 'confirmed' : 'triggered';
    const photo: CameraPhoto = {
      id: `p${f.at}-${f.imgIdx}`, kind, lat: f.lat, lng: f.lng, altRel: f.altRel, altMsl: f.altMsl,
      roll: f.roll, pitch: f.pitch, at: f.at, imgIdx: kind === 'confirmed' && f.completedCaptures > 0 ? f.completedCaptures : f.imgIdx,
    };
    set({
      photos: [...s.photos, photo],
      // The camera fired again: what was still pending in the gap is now a settled miss.
      missed: s.pendingMissed.length > 0 ? [...s.missed, ...s.pendingMissed.map((m, i) => ({ ...m, id: `m${f.at}-${i}` }))] : s.missed,
      pendingMissed: [],
      stopped: null,
      gap: { anchor: { lat: f.lat, lng: f.lng }, track: [], spacingM: s.gap.spacingM },
      lastKey: key,
    });
  },

  tick: ({ armed, pos, groundspeed, spacingM, wp, leg, now }) => {
    const s = get();
    if (!armed) {
      if (s.gap.anchor || s.pendingMissed.length > 0 || s.stopped) set({ gap: { ...EMPTY_GAP, spacingM }, pendingMissed: [], stopped: null });
      return;
    }
    if (!pos || spacingM <= 0 || !leg || distToLegM(pos, leg) > Math.max(LEG_CORRIDOR_M, spacingM / 2)) {
      // Turning between legs (off the planned line, or triggering switched off for the turn): no photo is due here.
      // What was still pending on the leg just flown is settled, a stopped camera stays reported, the next leg counts afresh.
      if (s.gap.anchor || s.pendingMissed.length > 0) {
        set({
          missed: s.pendingMissed.length > 0 ? [...s.missed, ...s.pendingMissed.map((m, i) => ({ ...m, id: `m${now}-${i}` }))] : s.missed,
          pendingMissed: [],
          gap: { ...EMPTY_GAP, spacingM },
        });
      }
      return;
    }
    let gap = s.gap;
    if (!gap.anchor || gap.spacingM !== spacingM) {
      // Triggering just came on (or changed): count from here.
      gap = { anchor: pos, track: [], spacingM };
    } else if (groundspeed >= MIN_SPEED_MS) {
      gap = { ...gap, track: [...gap.track, pos] };
    }
    const pendingMissed = expectedPoints(gap, now);
    // Once stopped it stays stopped until a photo arrives, also across turns; the distance grows by what this tick added.
    const grown = pathLength(gap) - pathLength(s.gap);
    let stopped: PhotosStopped | null = null;
    if (s.stopped) {
      const settled = s.missed.filter((m) => m.at >= s.stopped!.sinceAt).length;
      stopped = { ...s.stopped, distanceM: s.stopped.distanceM + Math.max(0, grown), spacingM, wp, missed: settled + pendingMissed.length };
    } else if (pendingMissed.length >= STOPPED_AFTER_MISSED) {
      stopped = { sinceAt: s.photos.at(-1)?.at ?? now, distanceM: pathLength(gap), spacingM, wp, missed: pendingMissed.length };
    }
    set({ gap, pendingMissed, stopped });
  },

  toggleKind: (k) => set((s) => ({ hidden: { ...s.hidden, [k]: !s.hidden[k] } })),
  markAutoShown: () => set({ autoShown: true }),
  clear: () => set({ photos: [], missed: [], pendingMissed: [], stopped: null, gap: EMPTY_GAP, lastKey: null, autoShown: false }),
}));

/** The leg being flown: from the last positioned waypoint before the current item to the current one. */
export function activeLeg(items: { command: number; seq: number; latitude: number; longitude: number }[], currentSeq: number | null): MissionLeg | null {
  if (currentSeq === null) return null;
  const nav = items.filter((it) => NAV_COMMANDS.has(it.command) && (it.latitude !== 0 || it.longitude !== 0));
  const b = nav.find((it) => it.seq === currentSeq);
  const a = [...nav].reverse().find((it) => it.seq < currentSeq);
  if (!a || !b) return null;
  return { a: { lat: a.latitude, lng: a.longitude }, b: { lat: b.latitude, lng: b.longitude } };
}

/** Trigger distance in force at the current mission item: the last DO_SET_CAM_TRIGG_DIST the vehicle has passed. */
export function triggerSpacingAt(items: { command: number; param1: number; seq: number }[], currentSeq: number | null): number {
  if (currentSeq === null) return 0;
  let spacing = 0;
  for (const it of items) {
    if (it.seq >= currentSeq) break;
    if (it.command === MAV_CMD_DO_SET_CAM_TRIGG_DIST) spacing = it.param1 > 0 ? it.param1 : 0;
  }
  return spacing;
}
