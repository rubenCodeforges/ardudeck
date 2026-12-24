#include "settings.h"
#include <driver/gpio.h>
#include <esp_mac.h>

Settings settings;
Preferences prefs;

static void getText(const char *key, char *out, size_t size, const char *fallback) {
  const String value = prefs.isKey(key) ? prefs.getString(key, fallback) : String(fallback);
  strlcpy(out, value.c_str(), size);
}

bool usablePin(int pin, bool output) {
  if (pin < 0 || !(output ? GPIO_IS_VALID_OUTPUT_GPIO(pin) : GPIO_IS_VALID_GPIO(pin))) return false;
  if (pin == BRIDGE_BUTTON) return false;
#if CONFIG_IDF_TARGET_ESP32
  return !(pin >= 6 && pin <= 11) && pin != 1 && pin != 3;  // flash, USB serial chip
#elif CONFIG_IDF_TARGET_ESP32S3
  return !(pin >= 26 && pin <= 37) && pin != 19 && pin != 20;  // flash and PSRAM, USB
#elif CONFIG_IDF_TARGET_ESP32S2
  return !(pin >= 26 && pin <= 32) && pin != 19 && pin != 20;  // flash and PSRAM, USB
#elif CONFIG_IDF_TARGET_ESP32C6
  return !(pin >= 24 && pin <= 30) && pin != 12 && pin != 13;  // flash, USB
#else
  return !(pin >= 11 && pin <= 19);  // flash, USB
#endif
}

void loadSettings() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_SOFTAP);
  char name[33];
  snprintf(name, sizeof(name), "ArduDeck-Bridge-%02X%02X", mac[4], mac[5]);

  settings.station = prefs.getBool("station", false);
  getText("apSsid", settings.apSsid, sizeof(settings.apSsid), name);
  getText("apPass", settings.apPass, sizeof(settings.apPass), DEFAULT_PASSWORD);
  settings.apChannel = prefs.getUChar("apCh", 6);
  getText("staSsid", settings.staSsid, sizeof(settings.staSsid), "");
  getText("staPass", settings.staPass, sizeof(settings.staPass), "");
  settings.baud = prefs.getUInt("baud", 0);
  settings.rx = prefs.getChar("rx", BRIDGE_RX);
  settings.tx = prefs.getChar("tx", BRIDGE_TX);
  settings.led = prefs.getChar("led", BRIDGE_LED);
  settings.ledLow = prefs.getBool("ledLow", BRIDGE_LED_LOW);
  settings.screen = prefs.getBool("screen", false);
  settings.lowPower = prefs.getBool("lowPower", false);
  settings.receiverIp = prefs.getUInt("rcvIp", 0);
  settings.receiverPort = prefs.getUShort("rcvPort", 14550);
  if (!usablePin(settings.rx, false) || !usablePin(settings.tx, true) || settings.rx == settings.tx) {
    settings.rx = BRIDGE_RX;
    settings.tx = BRIDGE_TX;
  }
  if (settings.station && !settings.staSsid[0]) settings.station = false;
}

void saveSettings() {
  prefs.putBool("station", settings.station);
  prefs.putString("apSsid", settings.apSsid);
  prefs.putString("apPass", settings.apPass);
  prefs.putUChar("apCh", settings.apChannel);
  prefs.putString("staSsid", settings.staSsid);
  prefs.putString("staPass", settings.staPass);
  prefs.putUInt("baud", settings.baud);
  prefs.putChar("rx", settings.rx);
  prefs.putChar("tx", settings.tx);
  prefs.putChar("led", settings.led);
  prefs.putBool("ledLow", settings.ledLow);
  prefs.putBool("screen", settings.screen);
  prefs.putBool("lowPower", settings.lowPower);
  prefs.putUInt("rcvIp", settings.receiverIp);
  prefs.putUShort("rcvPort", settings.receiverPort);
}
