#pragma once
#include <stdint.h>

struct Telemetry {
  float roll;      // deg, right wing down positive
  float pitch;     // deg, nose up positive
  float heading;   // deg 0..360
  bool hasAttitude;
  bool hasHeading;
  bool hasSpeed;
  bool hasAltitude;
  bool hasClimb;
  bool hasGps;
  float alt;       // m
  float relativeAlt;
  float speed;     // m/s
  float climb;     // m/s
  float volts;     // V
  float amps;      // A
  float batt;      // %
  int sats;
  int fix;         // 0 none, 2 2D, 3 3D, 6 RTK fixed
  float hdop;
  float latitude;
  float longitude;
  float homeLatitude;
  float homeLongitude;
  bool hasPosition;
  bool hasHome;
  float windDirection;
  float windSpeed;
  bool hasWind;
  uint32_t customMode;
  uint8_t vehicleType;
  uint8_t baseMode;
  uint8_t systemStatus;
  bool armed;
  bool hasFlightMode;
  float ekfVelocity;
  float ekfPosHoriz;
  float ekfPosVert;
  float ekfCompass;
  float ekfTerrain;
  uint16_t ekfFlags;
  bool hasEkf;
  uint8_t rcRssi;
  uint8_t rcChannelCount;
  uint8_t modemRssi;
  bool hasRadioStatus;
  uint32_t lastHeartbeatMs;
  uint32_t flightSeconds;
  uint16_t missionCurrent;
  uint16_t missionTotal;
  bool hasMission;
  uint16_t wpDistance;
  int16_t targetBearing;
  float crossTrackError;
  bool hasNav;
  uint32_t sensorsPresent;
  uint32_t sensorsEnabled;
  uint32_t sensorsHealth;
  bool hasSensorHealth;
  uint8_t gps2Fix;
  uint8_t gps2Sats;
  bool hasGps2;
  uint8_t messageSeverity;
  char latestMessage[51];
  uint32_t messageAtMs;
  uint8_t batteryId;
  bool hasBattery;
  bool hasBatteryVoltage;
  bool hasBatteryCurrent;
  bool hasBatteryRemaining;
  float batteryPackVolts[9];
  float batteryPackAmps[9];
  uint8_t batteryPackRemaining[9];
  bool batteryPackHas[9];
  bool batteryPackHasRemaining[9];
  float rangeDistance;
  float rangeMin;
  float rangeMax;
  uint8_t rangeQuality;
  bool hasRange;
  uint16_t proximityCm[8];
  float proximityAngle;
  uint16_t proximityMax;
  bool hasProximity;
  uint16_t steerPwm;
  uint16_t throttlePwm;
  bool hasServo;
  uint16_t photoCount;
  uint32_t lastCameraMs;
};
