#pragma once
#include <Arduino.h>

/** ArduDeck's MAVLink Bridge over ESP-NOW. Finds a bridge close by that is open for pairing, and remembers it. */
void useBridge(bool on, const char *name);
void pollBridge();
/** Forgets the bridge and looks for one to pair with. */
void pairAgain();
/** Questions for the flight controller, over ESP-NOW or the bridge's Wi-Fi. */
void sendToBridge(const uint8_t *data, size_t len);

struct BridgeState {
  const char *state;  // off, looking (not paired), searching (paired, not in range), connected
  char name[24], id[18];
  int8_t rssi;  // 0 = not known
};
BridgeState bridgeState();
