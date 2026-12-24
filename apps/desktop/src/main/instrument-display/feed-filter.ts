// Cuts the raw vehicle stream into whole MAVLink packets and keeps the ones a display board reads.
// The USB link is only 115200 baud: everything else would queue up in front of commands like HELLO.

/** The messages hardware/esp32-display/src/main.cpp and hardware/esp32-cockpit/src/telemetry.cpp decode. A new one there needs its id here. */
export const DISPLAY_MESSAGE_IDS: ReadonlySet<number> = new Set([
  0, // HEARTBEAT
  1, // SYS_STATUS
  24, // GPS_RAW_INT
  30, // ATTITUDE
  33, // GLOBAL_POSITION_INT
  35, // RC_CHANNELS_RAW
  36, // SERVO_OUTPUT_RAW
  42, // MISSION_CURRENT
  62, // NAV_CONTROLLER_OUTPUT
  65, // RC_CHANNELS
  74, // VFR_HUD
  109, // RADIO_STATUS
  124, // GPS2_RAW
  132, // DISTANCE_SENSOR
  147, // BATTERY_STATUS
  168, // WIND
  180, // CAMERA_FEEDBACK
  193, // EKF_STATUS_REPORT
  231, // WIND_COV
  242, // HOME_POSITION
  253, // STATUSTEXT
  263, // CAMERA_IMAGE_CAPTURED
  330, // OBSTACLE_DISTANCE
]);

const V1 = 0xfe;
const V2 = 0xfd;
const SIGNED = 0x01;

/** Takes chunks cut anywhere and returns the complete packets worth sending; a partial one waits for the next chunk. */
export class FeedFilter {
  private pending: Buffer = Buffer.alloc(0);

  take(chunk: Uint8Array): Buffer {
    const data = Buffer.concat([this.pending, chunk]);
    const out: Buffer[] = [];
    let at = 0;
    while (at < data.length) {
      const v2 = data[at] === V2;
      if (!v2 && data[at] !== V1) { at++; continue; }
      if (data.length - at < (v2 ? 10 : 6)) break;
      const size = data[at + 1]! + (v2 ? 12 + (data[at + 2]! & SIGNED ? 13 : 0) : 8);
      if (data.length - at < size) break;
      const id = v2 ? data.readUIntLE(at + 7, 3) : data[at + 5]!;
      if (DISPLAY_MESSAGE_IDS.has(id)) out.push(data.subarray(at, at + size));
      at += size;
    }
    this.pending = Buffer.from(data.subarray(at));
    return Buffer.concat(out);
  }
}
