#pragma once
#include <Arduino.h>
#include <Preferences.h>

static const char DEFAULT_PASSWORD[] = "ardudeck";

struct Settings {
  bool station;        // join a network instead of opening one
  char apSsid[33];
  char apPass[65];
  uint8_t apChannel;
  char staSsid[33];
  char staPass[65];
  uint32_t baud;       // 0 = detect
  int8_t rx, tx, led;  // led -1 = none
  bool ledLow;         // LED lights when the pin is low
  bool screen;         // round status screen on the instrument display's pins
  uint32_t receiverIp;    // ground station that always gets the telemetry, 0 = none
  uint16_t receiverPort;
  bool lowPower;       // some small boards only hold a link at reduced Wi-Fi power
};

extern Settings settings;
extern Preferences prefs;

void loadSettings();
void saveSettings();
/** Pins a UART or LED can use on this chip: not flash, not USB. */
bool usablePin(int pin, bool output);
