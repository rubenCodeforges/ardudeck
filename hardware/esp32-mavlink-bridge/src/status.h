#pragma once
#include <Arduino.h>

static const char VERSION[] = "1.1.1";
static const uint16_t UDP_PORT = 14550;
static const uint16_t TCP_PORT = 5760;
static const uint16_t SIM_PORT = 14552;  // a simulator's telemetry, for cockpits only
static const int MAX_UDP = 4;

/** Written by the bridge loop, read by the web page. Single words, so no lock is needed. */
struct Status {
  volatile uint32_t baud = 0;
  volatile bool baudFound = false;
  volatile uint32_t lastHeartbeatMs = 0;  // 0 = never
  volatile uint8_t sysid = 0, type = 0, autopilot = 0;
  volatile uint32_t fromVehicle = 0, toVehicle = 0, dropped = 0;
  volatile uint8_t udpClients = 0, tcpClients = 0;
  volatile uint32_t bytesFromVehicle = 0;
  volatile uint32_t udpIp[MAX_UDP] = {};  // 0 = free
  volatile uint16_t udpPort[MAX_UDP] = {};
  volatile bool apUp = false;
  volatile uint32_t lastSimMs = 0;  // 0 = never
};

extern Status status;
inline bool fcLive() { return status.lastHeartbeatMs && millis() - status.lastHeartbeatMs < 5000; }
inline bool simLive() { return status.lastSimMs && millis() - status.lastSimMs < 3000; }
/** Set by the web page; the bridge loop restarts the board at this time. */
extern volatile uint32_t restartAtMs;

void startWeb();
