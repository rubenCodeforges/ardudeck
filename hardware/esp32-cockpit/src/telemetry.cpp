#include "telemetry.h"
#include <Arduino.h>
#include <Preferences.h>
#include <ardupilotmega/mavlink.h>
#include "bridge.h"
#include "modes.h"

static const uint32_t LIVE_MS = 1500;
static const uint32_t STEADY_MS = 2000;  // a better input that comes back must hold this long, so a bad wire does not make the panels jump
static const uint32_t BAUDS[] = {115200, 57600, 921600, 460800, 230400, 38400};
static const uint32_t BAUD_TRY_MS = 2300;    // two heartbeats fit, one may be cut off by the switch
static const uint32_t BAUD_LOST_MS = 10000;  // bytes but nothing readable for this long: search again
static const uint32_t ASK_AGAIN_MS = 5000;
static const uint32_t SAME_FLIGHT_MS = 10000;
static const uint32_t ROI_MS = 6000, TARGET_MS = 5000;
static const float TOO_NEAR_M = 3;  // this close to a place its direction is noise
static const float WANTED_ATTITUDE_HZ = 50;
static const float BRIDGE_ATTITUDE_HZ = 25;  // that port is shared with the ground stations

extern Preferences prefs;

const char *const SOURCE_IDS[SOURCES] = {"fc", "usb", "bridge", "net"};

struct GeoPoint { int32_t lat, lon; };
static const int SERVOS = 16;
static const float TRAIL_STEP_M = 8, TRAFFIC_REACH_M = 20000;
static const uint32_t TRAFFIC_MS = 15000;

struct SourceState {
  Flight flight;  // without what depends on home; currentFlight() fills that in
  AttitudeFilter attitude;
  Glide airspeed, altitude, climb;
  uint8_t vehicle = 0, autopilot = 0, type = 0;
  uint32_t lastMs = 0, sinceMs = 0, attitudeMs = 0, armedAtMs = 0, attitudeCount = 0;  // sinceMs: alive without a gap from here
  float attitudeHz = 0;
  GeoPoint home = {}, here = {}, trail[MAX_TRAIL] = {};
  float altMsl = 0;
  int trailStart = 0, trailCount = 0;
  // Mission
  GeoPoint points[MAX_WAYPOINTS] = {};
  uint16_t numbers[MAX_WAYPOINTS] = {};
  int pointCount = 0;
  int currentItem = -1;
  float targetBearing = 0;  // where the autopilot flies to
  uint32_t targetMs = 0;    // 0 = nowhere
  // Aircraft nearby
  struct Other { uint32_t icao, ms; GeoPoint at; float heading, alt; } others[MAX_TRAFFIC] = {};
  // Servo outputs, for flaps and landing gear
  uint8_t function[SERVOS] = {};
  uint16_t pwm[SERVOS] = {}, pwmMin[SERVOS] = {}, pwmMax[SERVOS] = {};
  bool reversed[SERVOS] = {};
  uint32_t heartbeatMs = 0, rangeMs = 0, proximityMs = 0, photoMs = 0;
  void heard(uint32_t now) {
    if (!lastMs || now - lastMs >= LIVE_MS) sinceMs = now;
    lastMs = now;
  }
};
static SourceState sources[SOURCES];
static GeoPoint roi = {};
static uint32_t roiMs = 0;  // 0 = none
static uint8_t wantedVehicle = 0;
static uint8_t sourceOrder[SOURCES] = {SOURCE_FC, SOURCE_USB, SOURCE_BRIDGE, SOURCE_NET};
static bool sourceOff[SOURCES] = {};
static const uint32_t SENSOR_MS = 5000, CAMERA_MS = 10000;  // silent for longer: gone
static int shown = SOURCE_FC;  // the input on the panels, also after it fell silent
// Screens may be drawn by two tasks while messages come in.
static SemaphoreHandle_t stateLock = xSemaphoreCreateMutex();
struct Locked {
  Locked() { xSemaphoreTake(stateLock, portMAX_DELAY); }
  ~Locked() { xSemaphoreGive(stateLock); }
};

static HardwareSerial &fc = Serial1;
static uint32_t baud = 0, baudSinceMs = 0, readableMs = 0, unreadBytes = 0;
static size_t baudIndex = 0;
static bool baudFound = false;

static float northMetres(GeoPoint a, GeoPoint from) { return (a.lat - from.lat) * 0.011131949f; }
static float eastMetres(GeoPoint a, GeoPoint from) { return (a.lon - from.lon) * 0.011131949f * cosf(from.lat * 1e-7f * DEG_TO_RAD); }
static float apart(GeoPoint a, GeoPoint b) { return hypotf(northMetres(a, b), eastMetres(a, b)); }
static bool isFlap(uint8_t function) { return function == 2 || function == 3; }  // k_flap, k_flap_auto
static bool isGear(uint8_t function) { return function == 29; }                  // k_landing_gear_control

/** The input that questions go out on: only these two have a way back. */
static Source talkTo = SOURCE_FC;
static void heard(uint32_t id);
static void missionMessage(const mavlink_message_t &msg);
static void parameterArrived(SourceState &s, const char *name);

void setVehicle(uint8_t sysid) {
  if (sysid == wantedVehicle) return;
  Locked lock;
  wantedVehicle = sysid;
  for (SourceState &s : sources) s = SourceState();
}

/** Accelerations in g, y to the right and z down, as the sensor feels them. */
static void accelerated(Flight &f, float y, float z) {
  const float blend = f.hasAccel ? 0.25f : 1;
  f.load += (-z - f.load) * blend;
  // The ball rolls away from the side force and reaches the end of its tube at about ten degrees.
  f.slip += (constrain(-y / max(fabsf(z), 0.3f) * 5.7f, -1.0f, 1.0f) - f.slip) * blend;
  f.hasAccel = true;
}

static void estimated(Flight &f, float velocity, float across, float up, float compass, float terrain) {
  const float v[5] = {velocity, across, up, compass, terrain};
  for (int i = 0; i < 5; ++i) f.ekf[i] = isfinite(v[i]) ? v[i] : 0;
}

static void freshProximity(SourceState &s, uint32_t now) {
  if (!s.proximityMs || now - s.proximityMs > SENSOR_MS) for (float &cm : s.flight.proximity) cm = -1;
  s.proximityMs = max(now, (uint32_t)1);
}

static void photographed(SourceState &s, int count, uint32_t now) {
  s.flight.photos = max(s.flight.photos, count);
  s.photoMs = max(now, (uint32_t)1);
}

static void apply(Source source, const mavlink_message_t &msg) {
  Locked lock;
  SourceState &s = sources[source];
  Flight &f = s.flight;
  const uint32_t now = millis();
  if (msg.msgid == MAVLINK_MSG_ID_HEARTBEAT) {
    mavlink_heartbeat_t m;
    mavlink_msg_heartbeat_decode(&msg, &m);
    if (m.autopilot == MAV_AUTOPILOT_INVALID || m.type == MAV_TYPE_GCS) return;
    if (wantedVehicle ? msg.sysid != wantedVehicle : s.vehicle && msg.sysid != s.vehicle && now - s.lastMs < LIVE_MS) return;
    if (s.vehicle && s.vehicle != msg.sysid) s = SourceState();
    s.vehicle = msg.sysid;
    s.autopilot = m.autopilot;
    s.type = m.type;
    modeName(f.mode, sizeof(f.mode), m.autopilot, m.type, m.custom_mode);
    f.armed = m.base_mode & MAV_MODE_FLAG_SAFETY_ARMED;
    if (f.armed && !s.armedAtMs) s.armedAtMs = max(now, (uint32_t)1);
    if (!f.armed) s.armedAtMs = 0;
    s.heartbeatMs = now;
    s.heard(now);
    return;
  }
  if (!s.vehicle || msg.sysid != s.vehicle) return;
  if (source == talkTo) heard(msg.msgid);
  switch (msg.msgid) {
    case MAVLINK_MSG_ID_ATTITUDE: {
      mavlink_attitude_t m;
      mavlink_msg_attitude_decode(&msg, &m);
      s.attitude.measured(m.roll * RAD_TO_DEG, m.pitch * RAD_TO_DEG, m.yaw * RAD_TO_DEG,
                          m.rollspeed * RAD_TO_DEG, m.pitchspeed * RAD_TO_DEG, m.yawspeed * RAD_TO_DEG, now);
      ++s.attitudeCount;
      s.attitudeMs = now;
      f.hasAttitude = true;
      break;
    }
    case MAVLINK_MSG_ID_VFR_HUD: {
      mavlink_vfr_hud_t m;
      mavlink_msg_vfr_hud_decode(&msg, &m);
      f.airspeed = m.airspeed > 0 ? m.airspeed : m.groundspeed;
      f.groundspeed = m.groundspeed;
      f.climb = m.climb;
      f.throttle = m.throttle;
      f.hasAir = true;
      break;
    }
    case MAVLINK_MSG_ID_GLOBAL_POSITION_INT: {
      mavlink_global_position_int_t m;
      mavlink_msg_global_position_int_decode(&msg, &m);
      f.altitude = m.relative_alt * 0.001f;
      f.hasAltitude = true;
      s.altMsl = f.altitudeMsl = m.alt * 0.001f;
      const float north = m.vx * 0.01f, east = m.vy * 0.01f, up = -m.vz * 0.01f, ground = hypotf(north, east);
      f.groundspeed = ground;
      f.track = fmodf(atan2f(east, north) * RAD_TO_DEG + 360, 360);
      f.pathAngle = atan2f(up, ground) * RAD_TO_DEG;
      // Slower than this the direction is noise.
      f.hasVelocity = hypotf(ground, up) > 2;
      f.hasPosition = m.lat || m.lon;
      if (!f.hasPosition) break;
      s.here = {m.lat, m.lon};
      const float moved = s.trailCount ? apart(s.here, s.trail[(s.trailStart + s.trailCount - 1) % MAX_TRAIL]) : TRAIL_STEP_M;
      if (moved > 2000) s.trailCount = 0;  // a new place, not a flight
      if (moved < TRAIL_STEP_M) break;
      if (s.trailCount < MAX_TRAIL) s.trail[(s.trailStart + s.trailCount++) % MAX_TRAIL] = s.here;
      else { s.trail[s.trailStart] = s.here; s.trailStart = (s.trailStart + 1) % MAX_TRAIL; }
      break;
    }
    case MAVLINK_MSG_ID_HOME_POSITION: {
      mavlink_home_position_t m;
      mavlink_msg_home_position_decode(&msg, &m);
      f.hasHome = m.latitude || m.longitude;
      s.home = {m.latitude, m.longitude};
      break;
    }
    case MAVLINK_MSG_ID_GPS_RAW_INT: {
      mavlink_gps_raw_int_t m;
      mavlink_msg_gps_raw_int_decode(&msg, &m);
      f.hasGps = m.satellites_visible != UINT8_MAX;
      f.sats = f.hasGps ? m.satellites_visible : 0;
      f.gpsFix = m.fix_type;
      f.hdop = m.eph != UINT16_MAX ? m.eph * 0.01f : 0;
      break;
    }
    case MAVLINK_MSG_ID_SYS_STATUS: {
      mavlink_sys_status_t m;
      mavlink_msg_sys_status_decode(&msg, &m);
      f.hasBattery = m.voltage_battery != UINT16_MAX && m.voltage_battery > 0;
      f.volts = f.hasBattery ? m.voltage_battery * 0.001f : 0;
      f.amps = m.current_battery >= 0 ? m.current_battery * 0.01f : 0;
      f.hasPercent = m.battery_remaining >= 0;
      f.percent = f.hasPercent ? m.battery_remaining : 0;
      break;
    }
    case MAVLINK_MSG_ID_BATTERY_STATUS: {
      mavlink_battery_status_t m;
      mavlink_msg_battery_status_decode(&msg, &m);
      if (m.id < 9) f.packs = max(f.packs, m.id + 1);
      if (m.id == 1 || m.id == 2) f.otherPack[m.id - 1] = max(0, (int)m.battery_remaining);
      if (m.id) break;
      f.hasUsed = m.current_consumed >= 0;
      f.usedMah = f.hasUsed ? m.current_consumed : 0;
      break;
    }
    case MAVLINK_MSG_ID_RC_CHANNELS: {
      const uint8_t rssi = mavlink_msg_rc_channels_get_rssi(&msg);
      f.hasLink = rssi != UINT8_MAX;
      f.link = f.hasLink ? rssi / 2.54f : 0;
      break;
    }
    case MAVLINK_MSG_ID_RAW_IMU: {
      mavlink_raw_imu_t m;
      mavlink_msg_raw_imu_decode(&msg, &m);
      if (s.autopilot == MAV_AUTOPILOT_ARDUPILOTMEGA) accelerated(f, m.yacc * 0.001f, m.zacc * 0.001f);
      break;
    }
    case MAVLINK_MSG_ID_HIGHRES_IMU: {
      mavlink_highres_imu_t m;
      mavlink_msg_highres_imu_decode(&msg, &m);
      accelerated(f, m.yacc / 9.80665f, m.zacc / 9.80665f);
      break;
    }
    case MAVLINK_MSG_ID_EKF_STATUS_REPORT: {
      mavlink_ekf_status_report_t m;
      mavlink_msg_ekf_status_report_decode(&msg, &m);
      f.hasEkf = true;
      f.ekfOk = (m.flags & EKF_ATTITUDE) && !(m.flags & EKF_UNINITIALIZED) && m.velocity_variance < 0.8f && m.pos_horiz_variance < 0.8f &&
                m.pos_vert_variance < 0.8f && m.compass_variance < 0.8f;
      estimated(f, m.velocity_variance, m.pos_horiz_variance, m.pos_vert_variance, m.compass_variance, m.terrain_alt_variance);
      break;
    }
    case MAVLINK_MSG_ID_ESTIMATOR_STATUS: {
      mavlink_estimator_status_t m;
      mavlink_msg_estimator_status_decode(&msg, &m);
      f.hasEkf = true;
      f.ekfOk = (m.flags & ESTIMATOR_ATTITUDE) && !(m.flags & (ESTIMATOR_GPS_GLITCH | ESTIMATOR_ACCEL_ERROR)) && m.vel_ratio < 1 &&
                m.pos_horiz_ratio < 1 && m.pos_vert_ratio < 1 && m.mag_ratio < 1;
      estimated(f, m.vel_ratio, m.pos_horiz_ratio, m.pos_vert_ratio, m.mag_ratio, m.hagl_ratio);
      break;
    }
    case MAVLINK_MSG_ID_SERVO_OUTPUT_RAW: {
      mavlink_servo_output_raw_t m;
      mavlink_msg_servo_output_raw_decode(&msg, &m);
      if (m.port) break;
      const uint16_t v[SERVOS] = {m.servo1_raw, m.servo2_raw, m.servo3_raw, m.servo4_raw, m.servo5_raw, m.servo6_raw, m.servo7_raw, m.servo8_raw,
                                  m.servo9_raw, m.servo10_raw, m.servo11_raw, m.servo12_raw, m.servo13_raw, m.servo14_raw, m.servo15_raw, m.servo16_raw};
      memcpy(s.pwm, v, sizeof(v));
      f.hasSteer = v[0] >= 800 && v[0] <= 2200;
      f.steer = (v[0] - 1500.0f) / 5;
      break;
    }
    case MAVLINK_MSG_ID_ADSB_VEHICLE: {
      mavlink_adsb_vehicle_t m;
      mavlink_msg_adsb_vehicle_decode(&msg, &m);
      if (!(m.flags & ADSB_FLAGS_VALID_COORDS) || !(m.flags & ADSB_FLAGS_VALID_ALTITUDE) || !f.hasPosition) break;
      const GeoPoint at = {m.lat, m.lon};
      const float distance = apart(at, s.here);
      // Its own place again, else a free one, else that of the farthest.
      int place = -1, farthest = 0;
      float most = -1;
      for (int i = 0; i < MAX_TRAFFIC; ++i) if (s.others[i].ms && s.others[i].icao == m.ICAO_address) place = i;
      for (int i = 0; i < MAX_TRAFFIC && place < 0; ++i) {
        if (!s.others[i].ms || now - s.others[i].ms > TRAFFIC_MS) { place = i; break; }
        const float d = apart(s.others[i].at, s.here);
        if (d > most) { most = d; farthest = i; }
      }
      if (distance > TRAFFIC_REACH_M || (place < 0 && distance > most)) break;
      if (place < 0) place = farthest;
      s.others[place] = {m.ICAO_address, max(now, (uint32_t)1), at, (m.flags & ADSB_FLAGS_VALID_HEADING) ? m.heading * 0.01f : 0, m.altitude * 0.001f};
      break;
    }
    case MAVLINK_MSG_ID_PARAM_VALUE: {
      mavlink_param_value_t m;
      mavlink_msg_param_value_decode(&msg, &m);
      char name[17] = {};
      memcpy(name, m.param_id, 16);
      int servo = 0, used = 0;
      if (!strcmp(name, "AIRSPEED_MIN") || !strcmp(name, "ARSPD_FBW_MIN") || !strcmp(name, "FW_AIRSPD_MIN")) f.speedMin = m.param_value;
      else if (!strcmp(name, "AIRSPEED_MAX") || !strcmp(name, "ARSPD_FBW_MAX") || !strcmp(name, "FW_AIRSPD_MAX")) f.speedMax = m.param_value;
      else if (sscanf(name, "SERVO%d_%n", &servo, &used) == 1 && used && servo >= 1 && servo <= SERVOS) {
        const char *what = name + used;
        if (!strcmp(what, "FUNCTION")) s.function[servo - 1] = m.param_value >= 0 && m.param_value < 256 ? (uint8_t)m.param_value : 0;
        else if (!strcmp(what, "MIN")) s.pwmMin[servo - 1] = (uint16_t)m.param_value;
        else if (!strcmp(what, "MAX")) s.pwmMax[servo - 1] = (uint16_t)m.param_value;
        else if (!strcmp(what, "REVERSED")) s.reversed[servo - 1] = m.param_value > 0;
      }
      if (source == talkTo) parameterArrived(s, name);
      break;
    }
    case MAVLINK_MSG_ID_NAV_CONTROLLER_OUTPUT: {
      mavlink_nav_controller_output_t m;
      mavlink_msg_nav_controller_output_decode(&msg, &m);
      s.targetBearing = m.target_bearing;
      s.targetMs = m.wp_dist ? max(now, (uint32_t)1) : 0;
      f.hasNav = true;
      f.waypointDistance = m.wp_dist;
      f.waypointBearing = m.target_bearing;
      f.crossTrack = m.xtrack_error;
      break;
    }
    case MAVLINK_MSG_ID_MISSION_CURRENT: {
      mavlink_mission_current_t m;
      mavlink_msg_mission_current_decode(&msg, &m);
      s.currentItem = f.missionItem = m.seq;
      if (m.total && m.total != UINT16_MAX) f.missionCount = m.total;
      break;
    }
    case MAVLINK_MSG_ID_GPS2_RAW: {
      mavlink_gps2_raw_t m;
      mavlink_msg_gps2_raw_decode(&msg, &m);
      f.hasGps2 = true;
      f.gps2Fix = m.fix_type;
      f.gps2Sats = m.satellites_visible != UINT8_MAX ? m.satellites_visible : 0;
      break;
    }
    case MAVLINK_MSG_ID_WIND: {
      mavlink_wind_t m;
      mavlink_msg_wind_decode(&msg, &m);
      if (!isfinite(m.direction) || !isfinite(m.speed)) break;
      f.windFrom = fmodf(m.direction + 360, 360);
      f.windSpeed = m.speed;
      break;
    }
    case MAVLINK_MSG_ID_WIND_COV: {
      mavlink_wind_cov_t m;
      mavlink_msg_wind_cov_decode(&msg, &m);
      if (!isfinite(m.wind_x) || !isfinite(m.wind_y)) break;
      f.windFrom = fmodf(atan2f(m.wind_y, m.wind_x) * RAD_TO_DEG + 540, 360);  // it tells where the wind blows to
      f.windSpeed = hypotf(m.wind_x, m.wind_y);
      break;
    }
    case MAVLINK_MSG_ID_STATUSTEXT: {
      mavlink_statustext_t m;
      mavlink_msg_statustext_decode(&msg, &m);
      if (m.chunk_seq) break;  // the rest of a long one
      memcpy(f.message, m.text, sizeof(m.text));
      f.message[sizeof(m.text)] = '\0';
      f.severity = m.severity;
      break;
    }
    case MAVLINK_MSG_ID_DISTANCE_SENSOR: {
      mavlink_distance_sensor_t m;
      mavlink_msg_distance_sensor_decode(&msg, &m);
      // One that looks around, like ArduPilot's proximity sensors.
      if (m.orientation < 8) {
        freshProximity(s, now);
        f.proximity[m.orientation] = m.current_distance && m.current_distance < m.max_distance ? m.current_distance : -1;
        break;
      }
      if (m.orientation != MAV_SENSOR_ROTATION_PITCH_270) break;
      s.rangeMs = max(now, (uint32_t)1);
      f.range = m.current_distance * 0.01f;
      f.rangeMin = m.min_distance * 0.01f;
      f.rangeMax = m.max_distance * 0.01f;
      break;
    }
    case MAVLINK_MSG_ID_OBSTACLE_DISTANCE: {
      mavlink_obstacle_distance_t m;
      mavlink_msg_obstacle_distance_decode(&msg, &m);
      freshProximity(s, now);
      const float step = m.increment_f != 0 ? m.increment_f : m.increment;
      for (float &cm : f.proximity) cm = -1;
      for (int i = 0; i < 72; ++i) {
        const uint16_t cm = m.distances[i];
        if (cm > m.max_distance) continue;  // also "not used"
        const int sector = (int)floorf((m.angle_offset + i * step + 22.5f) / 45) & 7;
        if (f.proximity[sector] < 0 || cm < f.proximity[sector]) f.proximity[sector] = cm;
      }
      break;
    }
    case MAVLINK_MSG_ID_CAMERA_FEEDBACK: photographed(s, mavlink_msg_camera_feedback_get_img_idx(&msg), now); break;
    case MAVLINK_MSG_ID_CAMERA_IMAGE_CAPTURED:
      if (mavlink_msg_camera_image_captured_get_capture_result(&msg) == 1) photographed(s, mavlink_msg_camera_image_captured_get_image_index(&msg) + 1, now);
      break;
    case MAVLINK_MSG_ID_MISSION_COUNT: case MAVLINK_MSG_ID_MISSION_ITEM_INT: if (source == talkTo) missionMessage(msg); break;
    default: break;
  }
  s.heard(now);
}

static bool parse(Source source, uint8_t byte, int stream = 0) {
  static mavlink_message_t msg;
  static mavlink_status_t status;
  if (!mavlink_parse_char((mavlink_channel_t)(source + stream), byte, &msg, &status)) return false;
  if (!sourceOff[source]) apply(source, msg);
  return true;
}

void feedMavlink(Source source, uint8_t byte, int stream) { parse(source, byte, stream); }

void setSources(const uint8_t order[SOURCES], const bool off[SOURCES]) {
  Locked lock;
  memcpy(sourceOrder, order, sizeof(sourceOrder));
  memcpy(sourceOff, off, sizeof(sourceOff));
}

// --- Flight controller port -------------------------------------------------

static void useBaud(uint32_t rate) {
  fc.updateBaudRate(rate);
  mavlink_reset_channel_status((mavlink_channel_t)SOURCE_FC);
  baud = rate;
  baudSinceMs = millis();
}

void startFcPort() {
  fc.setRxBufferSize(4096);
  baud = prefs.getUInt("fcBaud", BAUDS[0]);
  fc.begin(baud, SERIAL_8N1, PIN_FC_RX, PIN_FC_TX);
  pinMode(PIN_FC_RX, INPUT_PULLUP);  // quiet while nothing is wired
  baudSinceMs = readableMs = millis();
}

static void send(const mavlink_message_t &msg) {
  uint8_t bytes[MAVLINK_MAX_PACKET_LEN];
  const uint16_t len = mavlink_msg_to_send_buffer(bytes, &msg);
  if (talkTo == SOURCE_BRIDGE) { sendToBridge(bytes, len); return; }
  if (fc.availableForWrite() >= len) fc.write(bytes, len);
  fc.flush();
}

struct Heard { uint16_t id; uint8_t asked; uint32_t ms; };
static Heard heardMessages[] = {
  {MAVLINK_MSG_ID_ATTITUDE}, {MAVLINK_MSG_ID_VFR_HUD}, {MAVLINK_MSG_ID_GLOBAL_POSITION_INT}, {MAVLINK_MSG_ID_GPS_RAW_INT}, {MAVLINK_MSG_ID_SYS_STATUS},
  {MAVLINK_MSG_ID_BATTERY_STATUS}, {MAVLINK_MSG_ID_RC_CHANNELS}, {MAVLINK_MSG_ID_MISSION_CURRENT}, {MAVLINK_MSG_ID_HOME_POSITION},
  {MAVLINK_MSG_ID_SERVO_OUTPUT_RAW}, {MAVLINK_MSG_ID_ADSB_VEHICLE}, {MAVLINK_MSG_ID_RAW_IMU}, {MAVLINK_MSG_ID_EKF_STATUS_REPORT},
  {MAVLINK_MSG_ID_HIGHRES_IMU}, {MAVLINK_MSG_ID_ESTIMATOR_STATUS}, {MAVLINK_MSG_ID_NAV_CONTROLLER_OUTPUT},
  {MAVLINK_MSG_ID_GPS2_RAW}, {MAVLINK_MSG_ID_DISTANCE_SENSOR}, {MAVLINK_MSG_ID_OBSTACLE_DISTANCE}, {MAVLINK_MSG_ID_WIND}, {MAVLINK_MSG_ID_WIND_COV}};
static void heard(uint32_t id) {
  for (Heard &h : heardMessages) if (h.id == id) h.ms = max(millis(), 1UL);
}

/**
 * Asks for the messages the panels draw. The autopilot keeps these rates only until it restarts and changes no
 * parameters, so nothing has to be set up on the flight controller besides the port itself.
 */
static void askForMessages(uint8_t vehicle) {
  static const struct { uint16_t id; float hz; } wanted[] = {
    {MAVLINK_MSG_ID_ATTITUDE, WANTED_ATTITUDE_HZ}, {MAVLINK_MSG_ID_VFR_HUD, 10}, {MAVLINK_MSG_ID_GLOBAL_POSITION_INT, 10},
    {MAVLINK_MSG_ID_GPS_RAW_INT, 2}, {MAVLINK_MSG_ID_SYS_STATUS, 2}, {MAVLINK_MSG_ID_BATTERY_STATUS, 1}, {MAVLINK_MSG_ID_RC_CHANNELS, 2},
    {MAVLINK_MSG_ID_MISSION_CURRENT, 2}, {MAVLINK_MSG_ID_HOME_POSITION, 0.2f}, {MAVLINK_MSG_ID_SERVO_OUTPUT_RAW, 2}, {MAVLINK_MSG_ID_ADSB_VEHICLE, 2},
    {MAVLINK_MSG_ID_NAV_CONTROLLER_OUTPUT, 4}, {MAVLINK_MSG_ID_GPS2_RAW, 1}, {MAVLINK_MSG_ID_DISTANCE_SENSOR, 4}, {MAVLINK_MSG_ID_OBSTACLE_DISTANCE, 2}};
  static const struct { uint16_t id; float hz; } ardupilot[] = {{MAVLINK_MSG_ID_RAW_IMU, 10}, {MAVLINK_MSG_ID_EKF_STATUS_REPORT, 1}, {MAVLINK_MSG_ID_WIND, 1}},
    px4[] = {{MAVLINK_MSG_ID_HIGHRES_IMU, 10}, {MAVLINK_MSG_ID_ESTIMATOR_STATUS, 1}, {MAVLINK_MSG_ID_WIND_COV, 1}};
  // Part of the aircraft, so it speaks with the aircraft's own number.
  const auto ask = [vehicle](uint16_t id, float hz) {
    mavlink_message_t msg;
    mavlink_msg_command_long_pack(vehicle, MAV_COMP_ID_OSD, &msg, vehicle, MAV_COMP_ID_AUTOPILOT1, MAV_CMD_SET_MESSAGE_INTERVAL, 0,
                                  id, 1e6f / hz, 0, 0, 0, 0, 0);
    send(msg);
  };
  // Over a bridge others use the same port, so there only what is missing is asked for, and not for ever.
  const bool shared = talkTo == SOURCE_BRIDGE;
  const auto askFor = [&](uint16_t id, float hz) {
    if (!shared) { ask(id, hz); return; }
    for (Heard &h : heardMessages) {
      if (h.id != id) continue;
      const bool arriving = h.ms && millis() - h.ms < 12000 && (id != MAVLINK_MSG_ID_ATTITUDE || sources[talkTo].attitudeHz > BRIDGE_ATTITUDE_HZ * 0.6f);
      if (arriving || h.asked >= 3) return;
      ++h.asked;
      ask(id, id == MAVLINK_MSG_ID_ATTITUDE ? BRIDGE_ATTITUDE_HZ : id == MAVLINK_MSG_ID_HOME_POSITION ? hz : min(hz, 5.0f));
    }
  };
  for (const auto &w : wanted) askFor(w.id, w.hz);
  for (const auto &w : sources[talkTo].autopilot == MAV_AUTOPILOT_PX4 ? px4 : ardupilot) askFor(w.id, w.hz);
}

// --- Parameters and mission, read over the flight controller port or the bridge ---

static const uint32_t ANSWER_MS = 600, MISSION_AGAIN_MS = 60000;
static const int ASK_TIMES = 3;

/** Reads the few parameters the panels need, one after the other, once per connection. */
static struct { int step = 0, tries = 0; uint32_t askedMs = 0; char name[17] = ""; } params;

/** The parameter to read in a step: 1 asks for it, 0 skips the step, -1 means all are read. */
static int parameterFor(const SourceState &s, int step, char *name) {
  const bool px4 = s.autopilot == MAV_AUTOPILOT_PX4;
  static const char *const SPEED[] = {"AIRSPEED_MIN", "AIRSPEED_MAX", "ARSPD_FBW_MIN", "ARSPD_FBW_MAX"};
  static const char *const PX4_SPEED[] = {"FW_AIRSPD_MIN", "FW_AIRSPD_MAX"};
  static const char *const DETAIL[] = {"MIN", "MAX", "REVERSED"};
  if (step < 4) {
    if (px4) { if (step > 1) return 0; strcpy(name, PX4_SPEED[step]); return 1; }
    const bool wings = s.type == MAV_TYPE_FIXED_WING || (s.type >= MAV_TYPE_VTOL_TAILSITTER_DUOROTOR && s.type <= MAV_TYPE_VTOL_RESERVED5);
    if (!wings || (step & 1 ? s.flight.speedMax : s.flight.speedMin) > 0) return 0;  // the last two are the names before 4.5
    strcpy(name, SPEED[step]);
    return 1;
  }
  if (px4) return -1;
  step -= 4;
  if (step < SERVOS) { snprintf(name, 17, "SERVO%d_FUNCTION", step + 1); return 1; }
  step -= SERVOS;
  if (step >= SERVOS * 3) return -1;
  const uint8_t function = s.function[step / 3];
  if (!isFlap(function) && !isGear(function)) return 0;
  snprintf(name, 17, "SERVO%d_%s", step / 3 + 1, DETAIL[step % 3]);
  return 1;
}

static void parameterArrived(SourceState &, const char *name) {
  if (!params.name[0] || strcmp(name, params.name)) return;
  params.name[0] = '\0';
  params.tries = 0;
  ++params.step;
}

static void pollParameters(const SourceState &s) {
  if (params.step < 0 || (params.askedMs && params.name[0] && millis() - params.askedMs < ANSWER_MS)) return;
  if (params.tries >= ASK_TIMES) { params.tries = 0; params.name[0] = '\0'; ++params.step; }
  int found;
  while ((found = parameterFor(s, params.step, params.name)) == 0) { ++params.step; params.name[0] = '\0'; }
  if (found < 0) { params.step = -1; params.name[0] = '\0'; return; }
  mavlink_message_t msg;
  mavlink_msg_param_request_read_pack(s.vehicle, MAV_COMP_ID_OSD, &msg, s.vehicle, MAV_COMP_ID_AUTOPILOT1, params.name, -1);
  send(msg);
  ++params.tries;
  params.askedMs = millis();
}

/** Reads the waypoints around the current one, again every minute because the mission may have been changed. */
static struct {
  int count = 0, item = -1, first = 0, tries = 0, found = 0;  // item: the one asked for, -1 = none
  bool active = false, again = true;
  uint32_t askedMs = 0, doneMs = 0;
  GeoPoint points[MAX_WAYPOINTS];
  uint16_t numbers[MAX_WAYPOINTS];
} mission;

static void missionDone(bool complete) {
  SourceState &s = sources[talkTo];
  mission.active = false;
  mission.again = false;
  mission.doneMs = millis();
  if (!complete) return;
  memcpy(s.points, mission.points, sizeof(s.points));
  memcpy(s.numbers, mission.numbers, sizeof(s.numbers));
  s.pointCount = mission.found;
}

static void askMission(const SourceState &s) {
  mavlink_message_t msg;
  if (mission.item < 0) mavlink_msg_mission_request_list_pack(s.vehicle, MAV_COMP_ID_OSD, &msg, s.vehicle, MAV_COMP_ID_AUTOPILOT1, MAV_MISSION_TYPE_MISSION);
  else mavlink_msg_mission_request_int_pack(s.vehicle, MAV_COMP_ID_OSD, &msg, s.vehicle, MAV_COMP_ID_AUTOPILOT1, mission.item, MAV_MISSION_TYPE_MISSION);
  send(msg);
  ++mission.tries;
  mission.askedMs = millis();
}

/** Called with the state locked. */
static void missionMessage(const mavlink_message_t &msg) {
  const SourceState &s = sources[talkTo];
  if (!mission.active) return;
  if (msg.msgid == MAVLINK_MSG_ID_MISSION_COUNT) {
    mavlink_mission_count_t m;
    mavlink_msg_mission_count_decode(&msg, &m);
    if (mission.item >= 0 || m.mission_type != MAV_MISSION_TYPE_MISSION) return;
    mission.count = m.count;
    // Older firmware does not tell the number with the current item. ArduPilot's home is no waypoint.
    if (m.count) sources[talkTo].flight.missionCount = m.count - (s.autopilot == MAV_AUTOPILOT_PX4 ? 0 : 1);
    // ArduPilot keeps home as item 0.
    const int lowest = s.autopilot == MAV_AUTOPILOT_PX4 ? 0 : 1;
    mission.first = m.count > MAX_WAYPOINTS ? max(lowest, s.currentItem - MAX_WAYPOINTS / 4) : lowest;
    mission.item = mission.first;
  } else {
    mavlink_mission_item_int_t m;
    mavlink_msg_mission_item_int_decode(&msg, &m);
    if (m.mission_type != MAV_MISSION_TYPE_MISSION || (int)m.seq != mission.item) return;
    // Commands up to 95 fly somewhere; conditions and actions are no places.
    const bool place = m.command <= MAV_CMD_NAV_LAST && m.command != MAV_CMD_NAV_RETURN_TO_LAUNCH && (m.x || m.y) &&
                       m.frame != MAV_FRAME_MISSION && m.frame != MAV_FRAME_LOCAL_NED && m.frame != MAV_FRAME_LOCAL_ENU;
    if (place) {
      mission.points[mission.found] = {m.x, m.y};
      mission.numbers[mission.found++] = m.seq + (s.autopilot == MAV_AUTOPILOT_PX4 ? 1 : 0);
    }
    ++mission.item;
  }
  if (mission.item >= mission.count || mission.found >= MAX_WAYPOINTS) { missionDone(true); return; }
  mission.tries = 0;
  askMission(s);
}

static void pollMission(const SourceState &s) {
  const uint32_t now = millis();
  if (mission.active) {
    if (now - mission.askedMs < ANSWER_MS) return;
    if (mission.tries >= ASK_TIMES) missionDone(false); else askMission(s);
    return;
  }
  // A long mission is read in parts, so a waypoint outside this part asks for the next one.
  const int number = s.currentItem + (s.autopilot == MAV_AUTOPILOT_PX4 ? 1 : 0);
  const bool outside = s.pointCount == MAX_WAYPOINTS && (number > s.numbers[s.pointCount - 1] || number < s.numbers[0]);
  if (!mission.again && now - mission.doneMs < (outside ? 5000 : MISSION_AGAIN_MS)) return;
  mission.active = true;
  mission.item = -1;
  mission.count = mission.tries = mission.found = 0;
  askMission(s);
}

static void pollRates() {
  static uint32_t lastMs = 0, lastCount[SOURCES] = {}, askedMs = 0;
  const uint32_t now = millis();
  if (now - lastMs >= 1000) {
    for (int i = 0; i < SOURCES; ++i) {
      sources[i].attitudeHz = (sources[i].attitudeCount - lastCount[i]) * 1000.0f / (now - lastMs);
      lastCount[i] = sources[i].attitudeCount;
    }
    lastMs = now;
  }
  static bool connected = false;
  const auto usable = [&](uint8_t i) {
    return (i == SOURCE_FC ? baudFound : i == SOURCE_BRIDGE) && !sourceOff[i] && sources[i].vehicle && now - sources[i].lastMs <= LIVE_MS;
  };
  // The input on the panels, or else the first one that can answer.
  Source next = talkTo;
  if (usable(shown)) next = (Source)shown;
  else if (!usable(talkTo)) for (uint8_t i : sourceOrder) if (usable(i)) { next = (Source)i; break; }
  if (next != talkTo) {
    Locked lock;
    talkTo = next;
    connected = false;
  }
  const SourceState &s = sources[talkTo];
  if (!usable(talkTo)) { connected = connected && now - s.lastMs < 5000; return; }
  if (!connected) {  // also after the flight controller was away: another model or other settings
    for (Heard &h : heardMessages) h.ms = h.asked = 0;
    connected = true;
    params = {};
    mission.active = false;
    mission.again = true;
    askedMs = talkTo == SOURCE_BRIDGE ? now : 0;  // first listen to what comes by itself
  }
  // One question at a time, so the answers do not crowd out the attitude.
  if (params.step >= 0) pollParameters(s); else pollMission(s);
  if ((talkTo == SOURCE_FC && s.attitudeHz > WANTED_ATTITUDE_HZ * 0.6f) || (askedMs && now - askedMs < ASK_AGAIN_MS)) return;
  askedMs = now;
  askForMessages(s.vehicle);
}

void pollFcPort() {
  const uint32_t now = millis();
  while (fc.available()) {
    ++unreadBytes;
    if (!parse(SOURCE_FC, (uint8_t)fc.read())) continue;
    readableMs = now;
    unreadBytes = 0;
    if (!baudFound) {
      baudFound = true;
      if (prefs.getUInt("fcBaud", 0) != baud) prefs.putUInt("fcBaud", baud);
    }
  }
  // A silent line is a flight controller without power, so the rate stays. Noise means the rate changed.
  if (baudFound && now - readableMs > BAUD_LOST_MS && unreadBytes > 200) baudFound = false;
  if (!baudFound && now - baudSinceMs > BAUD_TRY_MS) {
    const size_t count = sizeof(BAUDS) / sizeof(BAUDS[0]);
    if (BAUDS[baudIndex] == baud) baudIndex = (baudIndex + 1) % count;
    useBaud(BAUDS[baudIndex]);
    baudIndex = (baudIndex + 1) % count;
  }
  pollRates();
}

// --- What the panels see ----------------------------------------------------

static bool alive(int i, uint32_t now) { return !sourceOff[i] && sources[i].vehicle && now - sources[i].lastMs < LIVE_MS; }

/** The first input in the order that is alive. One that brings no attitude gives way to one that does. */
static int liveIndex() {
  const uint32_t now = millis();
  const bool held = alive(shown, now);
  const bool heldFlies = held && sources[shown].attitudeMs && now - sources[shown].attitudeMs < LIVE_MS;
  int any = -1;
  for (uint8_t i : sourceOrder) {
    if (!alive(i, now)) continue;
    const SourceState &s = sources[i];
    const bool flies = s.attitudeMs && now - s.attitudeMs < LIVE_MS;
    if (i != shown && held && (heldFlies || !flies) && now - s.sinceMs < STEADY_MS) continue;
    if (flies) return i;
    if (any < 0) any = i;
  }
  return any;
}

/** After a change of input: what the new one has not told yet about the same aircraft comes from the old one. */
static void carryOver(const SourceState &from, SourceState &to, uint32_t now) {
  if (from.vehicle != to.vehicle || from.autopilot != to.autopilot || !from.lastMs || now - from.lastMs > SAME_FLIGHT_MS) return;
  const Flight &a = from.flight;
  Flight &b = to.flight;
  if (a.hasHome && !b.hasHome) { b.hasHome = true; to.home = from.home; }
  if (from.trailCount > to.trailCount) {
    memcpy(to.trail, from.trail, sizeof(to.trail));
    to.trailStart = from.trailStart;
    to.trailCount = from.trailCount;
  }
  if (from.pointCount && !to.pointCount) {
    memcpy(to.points, from.points, sizeof(to.points));
    memcpy(to.numbers, from.numbers, sizeof(to.numbers));
    to.pointCount = from.pointCount;
  }
  if (to.currentItem < 0) to.currentItem = from.currentItem;
  if (!b.missionCount) b.missionCount = a.missionCount;
  if (!b.message[0]) { memcpy(b.message, a.message, sizeof(b.message)); b.severity = a.severity; }
  b.photos = max(a.photos, b.photos);
  if (b.speedMin <= 0) b.speedMin = a.speedMin;
  if (b.speedMax <= 0) b.speedMax = a.speedMax;
  for (int i = 0; i < SERVOS; ++i) {
    if (to.function[i] || !from.function[i]) continue;
    to.function[i] = from.function[i];
    to.pwmMin[i] = from.pwmMin[i];
    to.pwmMax[i] = from.pwmMax[i];
    to.reversed[i] = from.reversed[i];
    if (!to.pwm[i]) to.pwm[i] = from.pwm[i];
  }
  // The flight timer goes on.
  if (b.armed && from.armedAtMs && (int32_t)(from.armedAtMs - to.armedAtMs) < 0) to.armedAtMs = from.armedAtMs;
}

/** Metres from home, or from the oldest known place while home is unknown. */
static void placeAll(const SourceState &s, Flight &f, uint32_t now) {
  const GeoPoint origin = f.hasHome ? s.home : s.trailCount ? s.trail[s.trailStart] : s.here;
  const float perLon = 0.011131949f * cosf(origin.lat * 1e-7f * DEG_TO_RAD);
  const auto metres = [&](GeoPoint p) { return Place{(p.lon - origin.lon) * perLon, (p.lat - origin.lat) * 0.011131949f}; };
  f.here = metres(s.here);
  f.trailCount = 0;
  for (int i = 0; i < s.trailCount; ++i) f.trail[f.trailCount++] = metres(s.trail[(s.trailStart + i) % MAX_TRAIL]);
  if (f.trailCount) f.trail[f.trailCount - 1] = f.here;
  const bool flyingIt = !strcmp(f.mode, "AUTO");
  const int number = s.currentItem + (s.autopilot == MAV_AUTOPILOT_PX4 ? 1 : 0);
  f.next = -1;
  f.waypointCount = s.pointCount;
  for (int i = 0; i < s.pointCount; ++i) {
    const Place p = metres(s.points[i]);
    f.waypoints[i] = {p.x, p.y, s.numbers[i]};
    if (flyingIt && f.next < 0 && s.currentItem >= 0 && s.numbers[i] >= number) f.next = i;
  }
  f.trafficCount = 0;
  for (const SourceState::Other &o : s.others) {
    if (!o.ms || now - o.ms > TRAFFIC_MS) continue;
    const Place p = metres(o.at);
    f.traffic[f.trafficCount++] = {p.x, p.y, o.heading, o.alt - s.altMsl};
  }
}

void setRoi(bool known, double lat, double lon) {
  Locked lock;
  roi = {(int32_t)lround(lat * 1e7), (int32_t)lround(lon * 1e7)};
  roiMs = known ? max(millis(), 1UL) : 0;
}

void setUsbMission(const MissionPoint *points, int count) {
  Locked lock;
  SourceState &s = sources[SOURCE_USB];
  s.pointCount = min(count, MAX_WAYPOINTS);
  for (int i = 0; i < s.pointCount; ++i) { s.points[i] = {points[i].lat, points[i].lon}; s.numbers[i] = points[i].number; }
}

/** The directions compasses point out. */
static void readBearings(const SourceState &s, Flight &f, uint32_t now) {
  // In other modes the autopilot goes on telling its last target.
  static const char *const FLIES_THERE[] = {"AUTO", "GUIDED", "RTL", "SMRTL", "AUTRTL", "QRTL"};
  bool there = false;
  for (const char *mode : FLIES_THERE) there |= !strcmp(f.mode, mode);
  const auto towards = [&](GeoPoint p) {
    return f.hasPosition && apart(p, s.here) > TOO_NEAR_M ? atan2f(eastMetres(p, s.here), northMetres(p, s.here)) * RAD_TO_DEG : NAN;
  };
  f.bearing[TO_WAYPOINT] = there && s.targetMs && now - s.targetMs < TARGET_MS ? s.targetBearing : NAN;
  f.bearing[TO_ROI] = roiMs && now - roiMs < ROI_MS ? towards(roi) : NAN;
  f.bearing[TO_HOME] = f.hasHome ? towards(s.home) : NAN;
}

static void readServos(const SourceState &s, Flight &f) {
  f.hasFlaps = f.hasGear = false;
  for (int i = 0; i < SERVOS; ++i) {
    const bool flap = isFlap(s.function[i]), gear = isGear(s.function[i]);
    if ((!flap && !gear) || !s.pwm[i] || s.pwmMax[i] <= s.pwmMin[i]) continue;
    float part = constrain((s.pwm[i] - s.pwmMin[i]) / (float)(s.pwmMax[i] - s.pwmMin[i]), 0.0f, 1.0f);
    if (s.reversed[i]) part = 1 - part;
    if (flap) { f.hasFlaps = true; f.flaps = part * 100; }
    else { f.hasGear = true; f.gearDown = part > 0.5f; }  // ArduPilot drives the gear servo to its maximum to deploy
  }
}

void currentFlight(Flight &out) {
  Locked lock;
  const int live = liveIndex();
  const uint32_t now = millis();
  if (live >= 0 && live != shown) {
    carryOver(sources[shown], sources[live], now);
    shown = live;
  }
  SourceState &s = sources[shown];
  Flight &f = s.flight;
  s.attitude.at(now, f.roll, f.pitch, f.heading);
  f.live = live >= 0;
  f.ms = now;
  if (s.armedAtMs) f.flightSeconds = (now - s.armedAtMs) / 1000;  // stands still after landing
  f.heartbeatAge = now - s.heartbeatMs;
  f.hasRange = s.rangeMs && now - s.rangeMs < SENSOR_MS;
  f.hasProximity = s.proximityMs && now - s.proximityMs < SENSOR_MS;
  f.cameraOn = s.photoMs && now - s.photoMs < CAMERA_MS;
  placeAll(s, f, now);
  readServos(s, f);
  readBearings(s, f, now);
  out = f;
  if (f.hasAir) { out.airspeed = s.airspeed.to(f.airspeed, 20, now); out.climb = s.climb.to(f.climb, 10, now); }
  if (f.hasAltitude) out.altitude = s.altitude.to(f.altitude, 50, now);
}

const char *liveSource() { const int i = liveIndex(); return i < 0 ? "none" : SOURCE_IDS[i]; }
bool isAlive(Source source) { return alive(source, millis()); }
uint8_t vehicleOn(Source source) { return sources[source].vehicle; }
uint32_t fcBaud() { return baudFound ? baud : 0; }
float attitudeRate() { const int i = liveIndex(); return i < 0 ? 0 : sources[i].attitudeHz; }
