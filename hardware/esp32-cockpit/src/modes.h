#pragma once
#include <ardupilotmega/mavlink.h>
#include <stdio.h>

/** Flight mode names, short enough for a small panel. */
inline void modeName(char *out, size_t size, uint8_t autopilot, uint8_t type, uint32_t mode) {
  static const char *const PLANE[] = {"MANUAL", "CIRCLE", "STAB", "TRAIN", "ACRO", "FBWA", "FBWB", "CRUISE", "ATUNE", nullptr, "AUTO", "RTL", "LOITER", "TKOFF", "AVOID",
                                      "GUIDED", nullptr, "QSTAB", "QHOVER", "QLOIT", "QLAND", "QRTL", "QTUNE", "QACRO", "THERML", "LTLAND", "ALAND"};
  static const char *const COPTER[] = {"STAB", "ACRO", "ALTHLD", "AUTO", "GUIDED", "LOITER", "RTL", "CIRCLE", nullptr, "LAND", nullptr, "DRIFT", nullptr, "SPORT",
                                       "FLIP", "ATUNE", "POSHLD", "BRAKE", "THROW", "AVOID", "GUIDED", "SMRTL", "FLOWH", "FOLLOW", "ZIGZAG", "SYSID", "AUTOR", "AUTRTL", "TURTLE"};
  static const char *const ROVER[] = {"MANUAL", "ACRO", nullptr, "STEER", "HOLD", "LOITER", "FOLLOW", "SIMPLE", "DOCK", "CIRCLE", "AUTO", "RTL", "SMRTL", nullptr, nullptr, "GUIDED", "INIT"};
  static const char *const PX4[] = {nullptr, "MANUAL", "ALTCTL", "POSCTL", "AUTO", "ACRO", "OFFBRD", "STAB", "RATT"};
  static const char *const PX4_AUTO[] = {nullptr, "READY", "TKOFF", "HOLD", "AUTO", "RTL", "LAND", nullptr, "FOLLOW", "PLAND"};
  const char *const *names = PLANE;
  size_t count = sizeof(PLANE) / sizeof(PLANE[0]);
  if (autopilot == MAV_AUTOPILOT_PX4) {
    const uint32_t sub = mode >> 24;
    mode = mode >> 16 & 0xff;
    names = PX4;
    count = sizeof(PX4) / sizeof(PX4[0]);
    if (mode == 4 && sub) { names = PX4_AUTO; count = sizeof(PX4_AUTO) / sizeof(PX4_AUTO[0]); mode = sub; }
  } else if (autopilot != MAV_AUTOPILOT_ARDUPILOTMEGA) count = 0;
  else switch (type) {
    case MAV_TYPE_QUADROTOR: case MAV_TYPE_COAXIAL: case MAV_TYPE_HELICOPTER: case MAV_TYPE_HEXAROTOR: case MAV_TYPE_OCTOROTOR:
    case MAV_TYPE_TRICOPTER: case MAV_TYPE_DODECAROTOR: case MAV_TYPE_DECAROTOR:
      names = COPTER; count = sizeof(COPTER) / sizeof(COPTER[0]); break;
    case MAV_TYPE_GROUND_ROVER: case MAV_TYPE_SURFACE_BOAT:
      names = ROVER; count = sizeof(ROVER) / sizeof(ROVER[0]); break;
    case MAV_TYPE_SUBMARINE: case MAV_TYPE_ANTENNA_TRACKER: case MAV_TYPE_AIRSHIP: count = 0; break;
    default: break;
  }
  if (mode < count && names[mode]) snprintf(out, size, "%s", names[mode]);
  else snprintf(out, size, "MODE%u", (unsigned)(mode > 999 ? 999 : mode));
}
