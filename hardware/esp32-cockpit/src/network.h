#pragma once
#include <Arduino.h>

struct NetworkSettings {
  char ssid[33] = "", pass[65] = "", tcpHost[64] = "";
  uint16_t tcpPort = 5760;
  bool off = false;
  bool bridge = false;  // it is a bridge's own network: ArduDeck's or DroneBridge
  char bridgeHost[16] = "";  // empty = the gateway
  uint16_t bridgePort = 14550;
  char name[24] = "";   // of this board, for the bridge's list
};

/** Joins the network, or leaves it when no name is set. Same inputs as the instrument displays: UDP 14550 and TCP. */
void useNetwork(const NetworkSettings &settings);
/** Takes in telemetry, and settings lines on UDP 14560. */
void pollNetwork(void (*command)(const char *line, Print &answer));
/** To the bridge whose network this board has joined. */
void sendToWifiBridge(const uint8_t *data, size_t len);
const char *networkState();  // off, joining, no_network, wrong_password, no_ip, connected
/** Networks in range as one "#AD " line. */
void scanNetworks(Print &answer);
