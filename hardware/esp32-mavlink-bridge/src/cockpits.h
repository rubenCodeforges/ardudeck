#pragma once
#include <Arduino.h>

/** FPV Cockpit boards that get the telemetry: paired ones over ESP-NOW, others over the bridge's Wi-Fi. */
struct CockpitInfo {
  uint8_t id[6];
  char name[24];
  bool wifi, live;
  int8_t rssi;  // 0 = not known
};
static const int MAX_COCKPITS = 4;  // of each kind

/** After Wi-Fi has been started. */
void startCockpits();
void pollCockpits();
/** A frame from the vehicle, or from a simulator. */
void sendToCockpits(const uint8_t *frame, size_t len);
/** A cockpit on Wi-Fi has shown itself. */
void wifiCockpitSeen(const uint8_t id[6], const char *name);

// For the web page and the screen, from any task.
int listCockpits(CockpitInfo out[MAX_COCKPITS * 2]);
int liveCockpits();
uint32_t pairingSecondsLeft();
void openPairing();
void removeCockpit(const uint8_t id[6]);

/** In main.cpp: a question from a paired cockpit, for the vehicle or the simulator. */
void fromCockpit(const uint8_t *frame, size_t len);
