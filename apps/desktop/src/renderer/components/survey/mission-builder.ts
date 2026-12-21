/**
 * Mission Builder - Convert SurveyResult into MissionItem[] for insertion.
 *
 * Camera/aircraft mode emits: NAV_TAKEOFF → NAV_WAYPOINT(1st) → DO_CHANGE_SPEED
 * → DO_SET_CAM_TRIGG_DIST → NAV_WAYPOINT× → cam-off → NAV_RETURN_TO_LAUNCH.
 *
 * Ground / manual mode (mower, rover) emits: NAV_WAYPOINT(1st) → DO_CHANGE_SPEED
 * → optional DO_SET_REVERSE between line pairs → NAV_WAYPOINT× →
 * NAV_RETURN_TO_LAUNCH. No takeoff, no camera trigger.
 *
 * Both ends are optional (config.start / config.finish): a mission that neither
 * takes off nor returns is what a second survey in the same flight needs.
 *
 * DO_CHANGE_SPEED / DO_SET_CAM_TRIGG_DIST follow the first waypoint because
 * ArduPilot does not execute DO_* commands placed before the first
 * NAV_WAYPOINT (issue #83).
 *
 * Reverse-alternating pattern: rover drives forward on odd lines and reverses
 * on even lines (no U-turns). The waypoint geometry is the same boustrophedon
 * layout; we just insert DO_SET_REVERSE between line endpoints to flip
 * direction without a 180° turn. Each "line" is a pair of waypoints (start,
 * end), so waypoints come in groups of two — toggle reverse after every pair.
 */
import type { MissionItem } from '../../../shared/mission-types';
import { MAV_CMD, MAV_FRAME } from '../../../shared/mission-types';
import type { FirmwareSource } from '../../../shared/firmware-types';
import type { SurveyConfig, SurveyResult } from './survey-types';
import { resolveAirframe, startCommand, finishCommand, autoTakeoffAltitude } from './survey-vehicle';
import { useSettingsStore } from '../../stores/settings-store';

/**
 * Convert survey result into a complete mission ready for upload.
 *
 * `firmware` only changes vendor-specific param conventions, never the command
 * stream itself: all emitted MAV_CMDs (NAV_TAKEOFF, NAV_WAYPOINT,
 * DO_CHANGE_SPEED, DO_SET_CAM_TRIGG_DIST, NAV_RETURN_TO_LAUNCH) are standard and
 * accepted by both ArduPilot and PX4. The single divergence is DO_CHANGE_SPEED
 * speed-type (param1): ArduPilot uses airspeed (0) for aircraft, but PX4 only
 * acts on groundspeed (1) for that command, so we send 1 for PX4 aircraft.
 * Omitting `firmware` (or any non-px4 value) preserves ArduPilot behavior.
 */
export function surveyToMissionItems(
  result: SurveyResult,
  config: SurveyConfig,
  firmware?: FirmwareSource,
): MissionItem[] {
  if (result.waypoints.length === 0) return [];

  // From the survey's own airframe, never the live connection: the mission has
  // to rebuild the same way on regen, at the desk, with nothing plugged in.
  const airframe = resolveAirframe(config.airframe, undefined);
  const openWith = startCommand(config.start, config.launch, airframe);
  const closeWith = finishCommand(config.finish, config.launch, airframe);

  const items: MissionItem[] = [];
  let seq = 0;

  const isManual = !!(config.camera.manualCorridorWidth && config.camera.manualCorridorWidth > 0);
  const isReverseAlt = isManual && config.groundPattern === 'reverse-alternating';
  // Point sensor (magnetometer): an aircraft survey with no camera to trigger.
  const noCamera = isManual || !!(config.camera.lineSpacing && config.camera.lineSpacing > 0);
  const isPx4 = firmware === 'px4';

  // Camera-off-outside: trigger only along the scan lines, off in the turns. A line is its start waypoint
  // and the next one; the starts come from the generator, because a lead-in, a hole detour or a sortie
  // split shifts every index and an even/odd guess then flips the camera. No starts: trigger throughout.
  const starts = result.legStarts ?? [];
  const ends = result.legEnds && result.legEnds.length === starts.length ? result.legEnds : starts.map((i) => i + 1);
  const lineStarts = new Set(starts);
  const lineEnds = new Set(ends.filter((e, k) => e > starts[k]!));
  const bracketCamera =
    !noCamera &&
    !!config.cameraOffOutside &&
    (config.pattern === 'grid' || config.pattern === 'crosshatch' || config.pattern === 'corridor') &&
    lineStarts.size > 0;
  // Trigger-throughout still waits for the first line: the lead-in ("Anlauf") is not survey area.
  const firstLineStart = starts.length > 0 ? Math.min(...starts) : 0;
  // Whether the last trigger command left the camera on, so the closing OFF is written only when it is needed.
  let cameraOn = false;
  const triggerDist = result.stats.photoSpacing > 0 ? result.stats.photoSpacing : 10;
  const camTrigg = (dist: number): MissionItem => ({
    seq: 0, // re-stamped below via seq++
    frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
    command: MAV_CMD.DO_SET_CAM_TRIGG_DIST,
    current: false,
    autocontinue: true,
    param1: dist,
    param2: 0,
    param3: dist > 0 ? 1 : 0, // trigger once immediately when arming
    param4: 0,
    latitude: 0,
    longitude: 0,
    altitude: 0,
  });

  // 0. Takeoff — aircraft only, and only when the mission opens itself.
  if (!isManual && openWith !== null) {
    items.push({
      seq: seq++,
      frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
      command: openWith,
      current: false,
      autocontinue: true,
      param1: 15,               // Minimum pitch (degrees)
      param2: 0,
      param3: 0,
      param4: 0,                // Yaw (0 = keep current)
      latitude: 0,
      longitude: 0,
      altitude: autoTakeoffAltitude(useSettingsStore.getState().missionDefaults.defaultTakeoffAltitude, config.altitude),
    });
  }

  // DO_CHANGE_SPEED / DO_SET_CAM_TRIGG_DIST are emitted after the first
  // waypoint (in the loop below): ArduPilot ignores DO_* before the first
  // NAV_WAYPOINT, so they'd never take effect otherwise. See issue #83.

  // 3. NAV_WAYPOINT for each flight path point. In reverse-alternating mode
  // we insert DO_SET_REVERSE between line pairs (waypoints come as start/end
  // pairs from grid-generator, so every 2 waypoints = one line). Lines 0,2,4
  // go forward; lines 1,3,5 go reverse.
  // Commanded camera heading so far (panorama) - deltas below ~2° emit nothing.
  let currentYaw: number | null = null;

  const frame = isManual
    ? MAV_FRAME.GLOBAL_RELATIVE_ALT  // rover ignores altitude anyway
    // Continuous terrain-follow bakes absolute (MSL) ground+AGL altitudes into
    // result.altitudes, so those waypoints must emit in the GLOBAL (ASL) frame
    // regardless of the altitudeReference toggle.
    : config.terrainFollow && result.altitudes
      ? MAV_FRAME.GLOBAL
      : config.altitudeReference === 'terrain'
        ? MAV_FRAME.GLOBAL_TERRAIN_ALT
        : config.altitudeReference === 'asl'
          ? MAV_FRAME.GLOBAL
          : MAV_FRAME.GLOBAL_RELATIVE_ALT;

  // P3 means an orbit on PX4, not a pass-by distance, so PX4 gets the acceptance radius only.
  const navAt = new Map((result.waypointNav ?? []).map((n) => [n.index, n]));

  for (let i = 0; i < result.waypoints.length; i++) {
    const wp = result.waypoints[i]!;
    const nav = isManual ? undefined : navAt.get(i);
    // Before the start of each new line (other than the first), insert a
    // DO_SET_REVERSE that flips direction. lineIndex = floor(i / 2). Toggle
    // happens when i is the first waypoint of a new even-indexed (1, 3, 5…)
    // line, i.e. i % 2 === 0 && i > 0.
    if (isReverseAlt && i > 0 && i % 2 === 0) {
      const lineIdx = i / 2;
      const reverseFlag = lineIdx % 2 === 1 ? 1 : 0; // odd lines reverse, even forward
      items.push({
        seq: seq++,
        frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
        command: MAV_CMD.DO_SET_REVERSE,
        current: false,
        autocontinue: true,
        param1: reverseFlag,    // 0 = forward, 1 = reverse
        param2: 0,
        param3: 0,
        param4: 0,
        latitude: 0,
        longitude: 0,
        altitude: 0,
      });
    }

    items.push({
      seq: seq++,
      frame,
      command: MAV_CMD.NAV_WAYPOINT,
      current: false,
      autocontinue: true,
      param1: 0,              // Hold time: 0 = pass through
      param2: nav?.acceptRadius ?? 0, // Acceptance radius
      param3: isPx4 ? 0 : nav?.passBy ?? 0, // Pass by distance
      param4: 0,              // Yaw angle: 0 = auto
      latitude: wp.lat,
      longitude: wp.lng,
      // Per-waypoint altitude when the pattern flies at more than one height
      // (e.g. crosshatch second-pass offset); otherwise the flat config value.
      altitude: isManual ? 0 : (result.altitudes?.[i] ?? config.altitude),
    });

    // Panorama: the camera pans SMOOTHLY because each leg gets one
    // CONDITION_YAW whose turn RATE is sized so the rotation spreads across
    // the entire leg (delta / leg time). The vehicle therefore rotates
    // continuously from this waypoint's heading to the next one's instead of
    // snapping - mission-level smooth panning, no ROI target-jump sawtooth.
    if (!isManual && result.waypointYaws) {
      // First leg: aim at the subject FAST (firmware default rate). Without
      // this the spread-rate math below assumes the camera already faces the
      // subject, and a vehicle that took off facing along-track would creep
      // toward it for half the flight.
      if (i === 0 && typeof result.waypointYaws[0] === 'number') {
        items.push({
          seq: seq++,
          frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
          command: MAV_CMD.CONDITION_YAW,
          current: false,
          autocontinue: true,
          param1: Math.round(((result.waypointYaws[0] % 360) + 360) % 360 * 10) / 10,
          param2: 0, // default (fast) rate
          param3: 0, // shortest direction
          param4: 0, // absolute
          latitude: 0,
          longitude: 0,
          altitude: 0,
        });
        currentYaw = result.waypointYaws[0];
      }
      const targetYaw = i === 0 ? null : result.waypointYaws[i + 1];
      const next = result.waypoints[i + 1];
      if (typeof targetYaw === 'number') {
        const fromYaw: number = currentYaw ?? result.waypointYaws[i] ?? targetYaw;
        const delta = ((targetYaw - fromYaw + 540) % 360) - 180;
        if (Math.abs(delta) >= 2) {
          const legM = next
            ? Math.hypot(
                (next.lat - wp.lat) * 111320,
                (next.lng - wp.lng) * 111320 * Math.cos((wp.lat * Math.PI) / 180),
              )
            : 0;
          const legS = legM / Math.max(0.5, config.speed);
          // Spread the turn over the leg; floor keeps crawling turns alive,
          // cap keeps the command sane on very short legs (0 = firmware default).
          const rate = legS > 0.3 ? Math.min(90, Math.max(1.5, Math.abs(delta) / legS)) : 0;
          items.push({
            seq: seq++,
            frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
            command: MAV_CMD.CONDITION_YAW,
            current: false,
            autocontinue: true,
            param1: Math.round(((targetYaw % 360) + 360) % 360 * 10) / 10,
            param2: Math.round(rate * 10) / 10, // deg/s; 0 = default rate
            param3: Math.sign(delta),           // turn direction
            param4: 0,                          // absolute angle
            latitude: 0,
            longitude: 0,
            altitude: 0,
          });
          currentYaw = targetYaw;
        } else if (currentYaw === null) {
          currentYaw = fromYaw;
        }
      }
    }

    if (i === 0) {
      // DO_CHANGE_SPEED — applies to both aircraft (airspeed) and rovers (ground speed).
      items.push({
        seq: seq++,
        frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
        command: MAV_CMD.DO_CHANGE_SPEED,
        current: false,
        autocontinue: true,
        // Speed type: 0 = airspeed (aircraft), 1 = ground speed (rover).
        // ArduRover ignores type 0 and falls back to ground speed, so either works
        // for rovers in practice, but we set it correctly for clarity.
        // PX4 aircraft only honor ground speed (1) for DO_CHANGE_SPEED, so use 1
        // there too; ArduPilot aircraft keep airspeed (0) unchanged.
        param1: isManual || isPx4 ? 1 : 0,
        param2: config.speed,
        param3: -1,               // Throttle: -1 = no change
        param4: 0,
        latitude: 0,
        longitude: 0,
        altitude: 0,
      });
    }

    if (i === firstLineStart && !noCamera && !bracketCamera) {
      // DO_SET_CAM_TRIGG_DIST — aircraft only, from the first line on.
      // Skipped when bracketing per-line (the brackets below own the trigger).
      items.push({ ...camTrigg(triggerDist), seq: seq++ });
    }

    // Per-line camera bracketing: on after each line start, off after each line end. Lead-in and
    // detour waypoints get neither, so the camera stays off on them.
    if (bracketCamera) {
      if (lineEnds.has(i)) { items.push({ ...camTrigg(0), seq: seq++ }); cameraOn = false; }
      if (lineStarts.has(i)) { items.push({ ...camTrigg(triggerDist), seq: seq++ }); cameraOn = true; }
    }
  }

  // 3b. If we ended in reverse, flip back to forward so the rover can drive
  // home normally for any return-to-launch behavior.
  if (isReverseAlt) {
    const totalLines = Math.ceil(result.waypoints.length / 2);
    if (totalLines % 2 === 0) {
      // Last line was reverse — restore forward.
      items.push({
        seq: seq++,
        frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
        command: MAV_CMD.DO_SET_REVERSE,
        current: false,
        autocontinue: true,
        param1: 0,
        param2: 0,
        param3: 0,
        param4: 0,
        latitude: 0,
        longitude: 0,
        altitude: 0,
      });
    }
  }

  // 4. DO_SET_CAM_TRIGG_DIST — disable trigger. Aircraft only. Per-line bracketing already turned it off at the last line's end.
  if (!noCamera && (!bracketCamera || cameraOn)) {
    items.push({
      seq: seq++,
      frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
      command: MAV_CMD.DO_SET_CAM_TRIGG_DIST,
      current: false,
      autocontinue: true,
      param1: 0,                // Distance 0 = disable
      param2: 0,
      param3: 0,
      param4: 0,
      latitude: 0,
      longitude: 0,
      altitude: 0,
    });
  }

  // 5. Finish. 'none' ends on the last line so another survey can follow in
  // the same mission; a Land item sits where the survey ended.
  if (closeWith !== null) {
    const last = result.waypoints[result.waypoints.length - 1]!;
    const landsHere = closeWith === MAV_CMD.NAV_LAND || closeWith === MAV_CMD.NAV_VTOL_LAND;
    items.push({
      seq: seq++,
      frame: MAV_FRAME.GLOBAL_RELATIVE_ALT,
      command: closeWith,
      current: false,
      autocontinue: true,
      param1: 0,
      param2: 0,
      param3: 0,
      param4: 0,
      latitude: landsHere ? last.lat : 0,
      longitude: landsHere ? last.lng : 0,
      altitude: 0,
    });
  }

  return items;
}
