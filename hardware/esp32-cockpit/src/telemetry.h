#pragma once
#include "flight.h"

// The network comes last: its two streams need two parsers.
enum Source : uint8_t { SOURCE_FC, SOURCE_USB, SOURCE_BRIDGE, SOURCE_NET, SOURCES };
extern const char *const SOURCE_IDS[SOURCES];

/** Opens the flight controller port; its baud rate is found and remembered. */
void startFcPort();
void pollFcPort();
/** One byte of MAVLink from another input. Streams that run at the same time need a parser each: 0 or 1. */
void feedMavlink(Source source, uint8_t byte, int stream = 0);
/** Which input wins while several are alive, and which are not used. */
void setSources(const uint8_t order[SOURCES], const bool off[SOURCES]);
/** Only listen to this vehicle, 0 = the first autopilot heard. */
void setVehicle(uint8_t sysid);

/** What the camera looks at, told by ArduDeck. It repeats this; without a repeat the place is forgotten. */
void setRoi(bool known, double lat = 0, double lon = 0);
struct MissionPoint { uint16_t number; int32_t lat, lon; };  // degrees * 1e7
/** The waypoints of the aircraft ArduDeck feeds over USB. Nothing can be asked over that cable, so ArduDeck tells them. */
void setUsbMission(const MissionPoint *points, int count);

/** State for a frame drawn now, from the first input in the order that is alive. All inputs are read all the time. */
void currentFlight(Flight &out);
const char *liveSource();
bool isAlive(Source source);  // brings telemetry now, on the panels or not
uint32_t fcBaud();      // 0 = not found yet
/** The system number heard over an input, 0 = none yet. */
uint8_t vehicleOn(Source source);
float attitudeRate();   // attitude messages per second of the live source
