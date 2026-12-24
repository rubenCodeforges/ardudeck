#pragma once
#include <math.h>
#include <stdint.h>

struct Place { float x, y; };  // metres east and north of home
struct Waypoint { float x, y; uint16_t number; };
struct Traffic { float x, y, heading, above; };  // degrees, metres above this aircraft

/** Directions a compass can point out. */
enum Bearing : uint8_t { TO_WAYPOINT, TO_ROI, TO_HOME, BEARINGS };

static const int MAX_TRAIL = 61, MAX_WAYPOINTS = 48, MAX_TRAFFIC = 6;

/** Everything the panels show: degrees, metres, m/s. A "has" flag says the value is known; unknown ones are not drawn. */
struct Flight {
  bool live = false;  // telemetry is arriving now
  bool hasAttitude = false, hasAir = false, hasAltitude = false, hasPosition = false, hasVelocity = false, hasGps = false, hasHome = false,
       hasBattery = false, hasPercent = false, hasUsed = false, hasLink = false, hasEkf = false, hasAccel = false, hasFlaps = false, hasGear = false;
  float roll = 0, pitch = 0, heading = 0;
  float airspeed = 0, groundspeed = 0, climb = 0, throttle = 0, altitude = 0;  // altitude above home
  float track = 0, pathAngle = 0;  // where the aircraft really goes: over ground, and up or down
  float load = 1, slip = 0;        // g; ball: 1 = one width to the right
  int sats = 0;
  float volts = 0, amps = 0, percent = 0, usedMah = 0, link = 0;
  float flaps = 0;  // percent
  float speedMin = 0, speedMax = 0;  // the aircraft's own airspeed limits, 0 = not known
  bool gearDown = false, ekfOk = false, armed = false;
  char mode[12] = "";
  uint32_t flightSeconds = 0, ms = 0;
  // For the dials of the instrument displays.
  bool hasNav = false, hasGps2 = false, hasRange = false, hasProximity = false, hasSteer = false, cameraOn = false;
  float altitudeMsl = 0, hdop = 0, windSpeed = 0, windFrom = 0, waypointDistance = 0, waypointBearing = 0, crossTrack = 0;  // to the right is positive
  float range = 0, rangeMin = 0, rangeMax = 0, steer = 0;  // steer: -100 left to 100 right
  float ekf[5] = {};            // variances: velocity, position across, position up, compass, terrain
  float proximity[8] = {};      // cm, clockwise from ahead, negative = nothing seen
  int gpsFix = 0, gps2Fix = 0, gps2Sats = 0, missionItem = 0, missionCount = 0, photos = 0, severity = 6, packs = 0;
  float otherPack[2] = {};      // what is left in the second and third battery, percent
  uint32_t heartbeatAge = 0;    // ms
  char message[51] = "";
  float bearing[BEARINGS] = {NAN, NAN, NAN};  // degrees from north, NAN = not known
  Place here = {0, 0};
  Place trail[MAX_TRAIL];
  int trailCount = 0;
  Waypoint waypoints[MAX_WAYPOINTS];
  int waypointCount = 0, next = -1;  // next: index of the one flown to
  bool loop = false;                 // the route ends where it begins
  Traffic traffic[MAX_TRAFFIC];
  int trafficCount = 0;
  // The design's sample flight gives these directly instead of a flight path.
  bool sample = false;
  float sampleAoa = 0;
  float groundspeedKmh() const { return (sample ? airspeed : groundspeed) * 3.6f; }
};

/** A value that arrives a few times a second, gliding to the newest one so tapes and needles do not step. */
class Glide {
 public:
  /** `far`: a jump of this size is shown at once. */
  float to(float value, float far, uint32_t nowMs) {
    const float dt = (nowMs - ms_) * 0.001f;
    ms_ = nowMs;
    if (!started_ || fabsf(value - shown_) > far || dt > 1) { started_ = true; return shown_ = value; }
    return shown_ += (value - shown_) * (1 - expf(-dt / 0.1f));
  }

 private:
  float shown_ = 0;
  uint32_t ms_ = 0;
  bool started_ = false;
};

/**
 * Attitude for the moment a frame is drawn. Telemetry comes at 10 to 50 Hz and screens draw faster, so between two
 * messages the gyro rates carry the horizon on. Smoothing alone would make it trail behind the aircraft.
 */
class AttitudeFilter {
 public:
  /** Angles in degrees, body rates in degrees per second, time in ms. */
  void measured(float roll, float pitch, float yaw, float p, float q, float r, uint32_t nowMs) {
    const float d = 0.01745329252f, sr = sinf(roll * d), cr = cosf(roll * d);
    const float cp = fmaxf(cosf(pitch * d), 0.17f);  // straight up or down the yaw rate has no limit
    const float turn = q * sr + r * cr;
    msg_[0] = roll; msg_[1] = pitch; msg_[2] = yaw;
    rate_[0] = p + turn * sinf(pitch * d) / cp;
    rate_[1] = q * cr - r * sr;
    rate_[2] = turn / cp;
    msgMs_ = nowMs;
    if (!started_) { for (int i = 0; i < 3; ++i) shown_[i] = msg_[i]; shownMs_ = nowMs; started_ = true; }
  }
  void at(uint32_t nowMs, float &roll, float &pitch, float &yaw) {
    if (!started_) return;
    const float age = fminf((nowMs - msgMs_) * 0.001f, MAX_AHEAD_S), dt = fminf((nowMs - shownMs_) * 0.001f, 1.0f);
    const float pull = 1 - expf(-dt / BLEND_S);
    const bool moving = (nowMs - msgMs_) * 0.001f < MAX_AHEAD_S;
    for (int i = 0; i < 3; ++i) {
      const float expected = shown_[i] + (moving ? rate_[i] * dt : 0);
      shown_[i] = wrap(expected + wrap(msg_[i] + rate_[i] * age - expected) * pull);
    }
    shownMs_ = nowMs;
    roll = shown_[0];
    pitch = fmaxf(-90, fminf(90, shown_[1]));
    yaw = shown_[2] < 0 ? shown_[2] + 360 : shown_[2];
  }
  static float wrap(float v) { v = fmodf(v + 180, 360); return v < 0 ? v + 180 : v - 180; }

 private:
  static constexpr float MAX_AHEAD_S = 0.3f, BLEND_S = 0.04f;
  float msg_[3] = {}, rate_[3] = {}, shown_[3] = {};
  uint32_t msgMs_ = 0, shownMs_ = 0;
  bool started_ = false;
};
