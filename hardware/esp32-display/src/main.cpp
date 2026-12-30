// Round instrument catalogue for a GC9A01 240x240 display on an ESP32.
// Boots with a colour and orientation test, then rotates through the
// instruments on demo motion. Later the demo values come from MAVLink.

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WiFiClient.h>
#include <lwip/sockets.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <ArduinoJson.h>
#include <TFT_eSPI.h>
#if CONFIG_IDF_TARGET_ESP32C3 || CONFIG_IDF_TARGET_ESP32S3
// TFT_eSPI writes to the SPI registers itself; with the wrong port number it would write to address 0 and crash at start.
static_assert(SPI_CMD_REG(SPI_PORT) == DR_REG_SPI2_BASE, "TFT_eSPI uses the wrong SPI port");
#endif
#include "screen-profile.h"
#include <driver/twai.h>
#include <esp_timer.h>
#include <ardupilotmega/mavlink.h>
#include <canard.h>
#include <uavcan.equipment.gnss.Fix2.h>
#include <uavcan.equipment.power.BatteryInfo.h>
#include <uavcan.equipment.esc.Status.h>
#include <math.h>
#include <string.h>
#include "display-logo.h"
#include "sealed.h"

#ifndef ARDUDECK_CAN_TX_PIN
#define ARDUDECK_CAN_TX_PIN 21
#endif
#ifndef ARDUDECK_CAN_RX_PIN
#define ARDUDECK_CAN_RX_PIN 22
#endif
#ifndef ARDUDECK_BUTTON_PIN
#define ARDUDECK_BUTTON_PIN 0
#endif

extern "C" {
int32_t ardudeckTftSpiFrequency = 40000000;
}

#if __has_include(<firmware_secrets.h>)
#include <firmware_secrets.h>
#else
#define ARDUDECK_WIFI_SSID ""
#define ARDUDECK_WIFI_PASSWORD ""
#define ARDUDECK_SITL_HOST ""
#define ARDUDECK_SITL_PORT 5763
#define ARDUDECK_DRONECAN_NODE_ID 125
#endif

TFT_eSPI tft;
// Frames are drawn in four bands into two buffers: one band is sent while the next one is drawn.
static const int BAND_H = 60;
static TFT_eSprite bandSprites[2] = {TFT_eSprite(&tft), TFT_eSprite(&tft)};
static TFT_eSprite *drawing = &bandSprites[0];
static bool bandsReady = false, dmaReady = false;

static void bandBuffer(DisplayCanvas &g) {
  if (bandsReady) g.useBuffer((uint16_t *)drawing->getPointer(), 240, BAND_H);
}

/** Starts background transfers at the current SPI speed. The panel stays selected from here on. */
static void startDisplayDma() {
#if defined(CONFIG_IDF_TARGET_ESP32)
  if (!bandsReady) return;
  dmaReady = tft.initDMA();
  if (dmaReady) tft.startWrite();
#endif
}
static void stopDisplayDma() {
  if (!dmaReady) return;
  tft.dmaWait();
  tft.endWrite();
  tft.deInitDMA();
  dmaReady = false;
}

static void pushBand(int band) {
  if (!dmaReady) { drawing->pushSprite(0, band); return; }
  // Waits for the previous band first, so the other buffer is free again afterwards.
  tft.pushImageDMA(0, band, 240, BAND_H, (uint16_t *)drawing->getPointer());
  drawing = drawing == &bandSprites[0] ? &bandSprites[1] : &bandSprites[0];
}

static void pollTelemetryUdp();

template <typename Draw> static void renderFrame(Draw draw) {
  for (int band = 0; band < 240; band += BAND_H) {
    DisplayCanvas g(*drawing, SELECTED_SCREEN_PROFILE, band);
    bandBuffer(g);
    draw(g, band);
    pushBand(band);
    pollTelemetryUdp();
  }
}

#include "display-types.h"
#include "display-pages.inc"

static scene::Target bandTarget(int band) {
  return {bandsReady ? (uint16_t *)drawing->getPointer() : nullptr, 240, BAND_H, band, &scene::scratch[0]};
}

static const int CX = 120;
static const int CY = 120;
static const float PPD = 3.0f;               // pixels per degree of pitch
static const uint32_t PAGE_MS = 6000;        // time each instrument stays up
static const uint32_t DEMO_PAGE_MS = 4000;   // quicker page tour when no vehicle input is live

uint16_t SKY, GROUND, FACE, DIM, GREEN, AMBER, RED, CYAN;

#include "display-types.h"

enum InputSource : uint8_t { SOURCE_NONE, SOURCE_NETWORK, SOURCE_USB, SOURCE_DRONECAN };
struct SourceState {
  Telemetry telemetry{};
  uint32_t lastTelemetryMs = 0;
  uint32_t armedAtMs = 0;
  bool hasTelemetry = false;
};

static SourceState sourceState[4];
static InputSource activeSource = SOURCE_NONE;
static WiFiUDP udp;
static WiFiUDP configUdp;
static WiFiClient sitlClient;
static Preferences preferences;
// What the main loop was last doing; survives a watchdog restart, so a freeze names its cause.
static RTC_NOINIT_ATTR char loopStage[24];
// Random after power-on; only this value says the loop has written a stage.
static RTC_NOINIT_ATTR uint32_t loopStageSet;
static const uint32_t STAGE_SET = 0x53544147;
static void atStage(const char *name, int detail = -1) {
  if (detail >= 0) snprintf(loopStage, sizeof(loopStage), "%s:%d", name, detail);
  else strlcpy(loopStage, name, sizeof(loopStage));
  loopStageSet = STAGE_SET;
}
static constexpr uint32_t LOOP_WATCHDOG_S = 20;  // longer than a Wi-Fi scan
static uint32_t nextTcpAttemptMs = 0;
static const uint16_t MAV_UDP_PORT = 14550;
static const uint16_t CONFIG_UDP_PORT = 14560;
static const uint32_t SOURCE_TIMEOUT_MS = 1200;
static const uint8_t DRONECAN_NODE_ID = ARDUDECK_DRONECAN_NODE_ID;
static CanardInstance canard;
static uint8_t canardPool[4096];
static bool seenCanNode[128] = {};
static uint8_t nodeInfoTransferId[128] = {};
static uint8_t nodeStatusTransferId = 0;
static bool canStarted = false;
static uint32_t lastNodeStatusMs = 0;

static const char *const displayPageIds[] = {
  "attitude", "heading", "speed", "altitude", "vsi", "battery-pack", "gps",
  "home", "wind", "flight-mode", "link", "ekf", "mission", "flight-data",
  "flight-timer", "annunciator", "rtk", "messages", "rangefinder",
  "proximity", "tilt", "steer", "xtrack", "survey",
  "warbird-asi", "warbird-attitude", "warbird-altimeter", "warbird-vsi", "warbird-heading", "warbird-power", "warbird-fuel",
  "sixpack-asi", "sixpack-attitude", "sixpack-altimeter", "sixpack-vsi", "sixpack-heading", "sixpack-power", "sixpack-fuel",
  "jet-asi", "jet-attitude", "jet-altimeter", "jet-vsi", "jet-heading", "jet-power", "jet-fuel"};
static const uint8_t DISPLAY_PAGE_COUNT = sizeof(displayPageIds) / sizeof(displayPageIds[0]);
static_assert(DISPLAY_PAGE_COUNT == binders::PAGE_COUNT, "page ids and page drawings differ");
static const uint8_t COCKPIT_PAGE = 24, COCKPIT_GAUGES = 7; // first cockpit page, gauges per style
static const char *const displayAlertIds[] = {
  "battery", "failsafe", "ekf", "fence", "critical", "terrain", "wrongVehicle"};
static const size_t DISPLAY_ALERT_COUNT = sizeof(displayAlertIds) / sizeof(displayAlertIds[0]);
static const char *const displayInputIds[] = {"can", "usb", "net"};

struct DisplaySettings {
  char name[32];
  char wifiSsid[64];
  char wifiPass[64];
  char tcpHost[64];
  uint16_t tcpPort;
  uint8_t sysid;
  uint8_t inputOrder[3];
  bool inputOff[3];
  uint8_t pages[DISPLAY_PAGE_COUNT];
  uint8_t pageCount;
  uint8_t pageMode; // 0 auto, 1 button, 2 stay, 3 RC channel
  uint8_t pageRc;   // RC channel 1-18 that turns the page in mode 3
  bool alerts[DISPLAY_ALERT_COUNT];
  uint8_t rotation;
  bool swapRB;
  uint32_t spiHz;
};

static DisplaySettings settings{};
// Every page picked by name plus the other settings fits.
static const size_t CONFIG_CAPACITY = 2400;
static char storedConfig[CONFIG_CAPACITY] = "{}";
static char serialCommand[CONFIG_CAPACITY];
static size_t serialCommandLength = 0;
static bool serialCommandActive = false;
static bool serialAtLineBoundary = false;
static char activeAlertWord[24] = "";
static char activeAlertDetail[96] = "";
static uint32_t identifyUntilMs = 0;
static uint32_t previewUntilMs = 0;
static uint32_t wifiTestStartedMs = 0;
static volatile uint8_t wifiTestOutcome = 0;  // 0 pending, 2 not found, 3 wrong password, 5 got IP
static const uint32_t WIFI_TEST_MS = 15000;
static uint8_t previewPage = 0;
static const uint32_t PREVIEW_MS = 15000;
static uint32_t wifiJoinStartedMs = 0;
static uint32_t wifiAssociatedMs = 0;
static volatile uint8_t wifiState = 0; // off, joining, no_network, wrong_password, no_ip, connected
static uint32_t bootWifiScreenUntilMs = 0;
static bool bootWifiNeedsRedraw = true;
static uint8_t lastBootWifiState = 255;
static char lastBootWifiSsid[64] = "";
static int selectedPage = 0;
static bool pageRcArmed = false; // set once the channel was seen low, so a switch already up turns nothing
static bool buttonWasDown = false;
static uint32_t buttonChangedMs = 0;
static bool buttonCandidateDown = false;
static uint8_t demoPageIds[] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23};
static const uint8_t DEMO_PAGE_COUNT = sizeof(demoPageIds) / sizeof(demoPageIds[0]);

static bool canardShouldAccept(const CanardInstance *, uint64_t *, uint16_t, CanardTransferType, uint8_t);
static void canardOnTransfer(CanardInstance *, CanardRxTransfer *);
static void pollSerialInput();
static void ensureNetworkSockets();
static void pollConfigUdp();
static void pollWifiState();
static const char *wifiStateName();
static void drawBootWifiScreen();

static void copyText(char *out, size_t capacity, const char *value, const char *fallback = "") {
  if (!capacity) return;
  const char *source = value ? value : fallback;
  strncpy(out, source, capacity - 1);
  out[capacity - 1] = '\0';
}

static int findId(const char *value, const char *const *ids, size_t count) {
  if (!value) return -1;
  for (size_t i = 0; i < count; ++i) if (!strcmp(value, ids[i])) return (int)i;
  return -1;
}

static int sourceStateIndex(uint8_t configuredSource) {
  if (configuredSource == 0) return SOURCE_DRONECAN;
  if (configuredSource == 1) return SOURCE_USB;
  if (configuredSource == 2) return SOURCE_NETWORK;
  return SOURCE_NONE;
}

static bool alertEnabled(const char *word) {
  int index = findId(word, displayAlertIds, DISPLAY_ALERT_COUNT);
  if (index < 0) {
    if (!strcmp(word, "BATTERY")) index = 0;
    else if (!strcmp(word, "RADIO")) index = 1;
    else if (!strcmp(word, "EKF")) index = 2;
    else if (!strcmp(word, "FENCE")) index = 3;
    else if (!strcmp(word, "CRITICAL")) index = 4;
    else if (!strcmp(word, "TERRAIN")) index = 5;
    else if (!strcmp(word, "SYSID")) index = 6;
  }
  return index >= 0 && settings.alerts[index];
}

static int alertIdForWord(const char *word) {
  int index = findId(word, displayAlertIds, DISPLAY_ALERT_COUNT);
  if (index >= 0) return index;
  if (!strcmp(word, "BATTERY")) return 0;
  if (!strcmp(word, "RADIO")) return 1;
  if (!strcmp(word, "EKF")) return 2;
  if (!strcmp(word, "FENCE")) return 3;
  if (!strcmp(word, "CRITICAL")) return 4;
  if (!strcmp(word, "TERRAIN")) return 5;
  if (!strcmp(word, "SYSID")) return 6;
  return -1;
}

static void setAlert(const char *word, const char *detail) {
  if (!word || !word[0] || !alertEnabled(word)) {
    activeAlertWord[0] = '\0';
    activeAlertDetail[0] = '\0';
    return;
  }
  copyText(activeAlertWord, sizeof(activeAlertWord), word);
  copyText(activeAlertDetail, sizeof(activeAlertDetail), detail);
}

static void mergeConfig(JsonObject destination, JsonObjectConst patch) {
  for (JsonPairConst pair : patch) {
    const char *key = pair.key().c_str();
    JsonVariant current = destination[key];
    JsonVariantConst incoming = pair.value();
    if (incoming.is<JsonObjectConst>() && current.is<JsonObject>()) {
      mergeConfig(current.as<JsonObject>(), incoming.as<JsonObjectConst>());
    } else {
      // Through the object: "current" points nowhere for a key that is not stored yet.
      destination[key] = incoming;
    }
  }
}

static void makeDefaultConfig(JsonDocument &doc) {
  doc["name"] = "ArduDeck display";
  doc["sysid"] = 0;
  doc["wifi"]["ssid"] = ARDUDECK_WIFI_SSID;
  doc["wifi"]["pass"] = ARDUDECK_WIFI_PASSWORD;
  doc["tcp"]["host"] = ARDUDECK_SITL_HOST;
  doc["tcp"]["port"] = ARDUDECK_SITL_PORT;
  JsonArray order = doc["order"].to<JsonArray>();
  order.add("net"); order.add("usb"); order.add("can");
  JsonArray off = doc["off"].to<JsonArray>();
  off.add("can");
  JsonArray pages = doc["pages"].to<JsonArray>();
  pages.add("attitude"); pages.add("heading"); pages.add("speed"); pages.add("altitude"); pages.add("vsi"); pages.add("battery-pack"); pages.add("gps");
  doc["page"] = "auto";
  JsonObject alerts = doc["alerts"].to<JsonObject>();
  for (size_t i = 0; i < DISPLAY_ALERT_COUNT; ++i) alerts[displayAlertIds[i]] = i != 5;
  doc["screen"]["board"] = "GC9A01";
  doc["screen"]["rot"] = 0;
  doc["screen"]["swapRB"] = false;
  doc["screen"]["spi"] = 40;
}

static bool applyConfigDocument(JsonDocument &doc) {
  copyText(settings.name, sizeof(settings.name), doc["name"] | "ArduDeck display");
  settings.sysid = (uint8_t)constrain((int)(doc["sysid"] | 0), 0, 255);

  JsonObject wifi = doc["wifi"].as<JsonObject>();
  if (!wifi.isNull()) {
    if (wifi["ssid"].is<const char *>()) copyText(settings.wifiSsid, sizeof(settings.wifiSsid), wifi["ssid"]);
    if (wifi["pass"].is<const char *>()) copyText(settings.wifiPass, sizeof(settings.wifiPass), wifi["pass"]);
  }
  JsonObject tcp = doc["tcp"].as<JsonObject>();
  if (!tcp.isNull()) {
    if (tcp["host"].is<const char *>()) copyText(settings.tcpHost, sizeof(settings.tcpHost), tcp["host"]);
    if (tcp["port"].is<int>()) settings.tcpPort = (uint16_t)constrain((int)tcp["port"], 1, 65535);
  }

  JsonArrayConst order = doc["order"].as<JsonArrayConst>();
  if (!order.isNull()) {
    uint8_t count = 0;
    for (JsonVariantConst entry : order) {
      const int id = findId(entry.as<const char *>(), displayInputIds, 3);
      if (id < 0 || count >= 3) return false;
      bool duplicate = false;
      for (uint8_t i = 0; i < count; ++i) if (settings.inputOrder[i] == id) duplicate = true;
      if (duplicate) return false;
      settings.inputOrder[count++] = (uint8_t)id;
    }
    if (count != 3) return false;
  }
  JsonArrayConst off = doc["off"].as<JsonArrayConst>();
  if (!off.isNull()) {
    memset(settings.inputOff, 0, sizeof(settings.inputOff));
    for (JsonVariantConst entry : off) {
      const int id = findId(entry.as<const char *>(), displayInputIds, 3);
      if (id < 0) return false;
      settings.inputOff[id] = true;
    }
  }

  JsonArrayConst pages = doc["pages"].as<JsonArrayConst>();
  if (!pages.isNull()) {
    uint8_t parsedPages[DISPLAY_PAGE_COUNT] = {};
    uint8_t parsedPageCount = 0;
    for (JsonVariantConst entry : pages) {
      const char *name = entry.as<const char *>();
      // ArduDeck's "battery" page is drawn with the battery pack art.
      const int id = findId(name && !strcmp(name, "battery") ? "battery-pack" : name, displayPageIds, DISPLAY_PAGE_COUNT);
      // Newer desktop builds can include pages this firmware does not know.
      // Ignore those IDs so one unsupported entry does not reject the whole config.
      if (id < 0) continue;
      if (parsedPageCount >= DISPLAY_PAGE_COUNT) continue;
      bool duplicate = false;
      for (uint8_t i = 0; i < parsedPageCount; ++i) if (parsedPages[i] == id) duplicate = true;
      if (duplicate) continue;
      parsedPages[parsedPageCount++] = (uint8_t)id;
    }
    if (parsedPageCount) {
      settings.pageCount = parsedPageCount;
      memcpy(settings.pages, parsedPages, parsedPageCount);
      selectedPage = 0;
    }
  }

  const char *pageMode = doc["page"] | "auto";
  if (!strcmp(pageMode, "auto")) settings.pageMode = 0;
  else if (!strcmp(pageMode, "button")) settings.pageMode = 1;
  else if (!strcmp(pageMode, "stay")) settings.pageMode = 2;
  else if (!strcmp(pageMode, "rc")) {
    const int channel = doc["pageRc"] | 0;
    if (channel < 1 || channel > 18) return false;
    if (settings.pageMode != 3 || settings.pageRc != channel) pageRcArmed = false;
    settings.pageMode = 3;
    settings.pageRc = (uint8_t)channel;
  } else return false;

  JsonObjectConst alerts = doc["alerts"].as<JsonObjectConst>();
  if (!alerts.isNull()) {
    for (JsonPairConst entry : alerts) {
      const int id = findId(entry.key().c_str(), displayAlertIds, DISPLAY_ALERT_COUNT);
      if (id < 0 || !entry.value().is<bool>()) return false;
      settings.alerts[id] = entry.value().as<bool>();
    }
  }

  JsonObject screen = doc["screen"].as<JsonObject>();
  if (!screen.isNull()) {
    const int rotation = screen["rot"] | 0;
    if (rotation < 0 || rotation > 3) return false;
    settings.rotation = (uint8_t)rotation;
    settings.swapRB = screen["swapRB"] | false;
    const int spi = screen["spi"] | 40;
    if (spi < 10 || spi > 80) return false;
    settings.spiHz = (uint32_t)spi * 1000000UL;
  }
  return true;
}

static void applyScreenConfig() {
  if (!dmaReady || ardudeckTftSpiFrequency != (int32_t)settings.spiHz) {
    stopDisplayDma();
    ardudeckTftSpiFrequency = settings.spiHz;
    startDisplayDma();
  }
  if (dmaReady) tft.dmaWait();
  tft.setRotation(settings.rotation);
  // GC9A01's rotation table uses BGR (MADCTL bit 3) by default. Toggle only
  // that color-order bit when the configured panel needs red/blue swapped.
  static const uint8_t madctlByRotation[] = {0x08, 0x68, 0xC8, 0xA8};
  tft.writecommand(0x36); // MADCTL
  tft.writedata(settings.swapRB ? (madctlByRotation[settings.rotation] ^ 0x08)
                                : madctlByRotation[settings.rotation]);
  tft.setSwapBytes(false);
}

static void persistConfig(JsonDocument &doc) {
  serializeJson(doc, storedConfig, sizeof(storedConfig));
  preferences.putString("cfg", storedConfig);
  applyScreenConfig();
  if (activeAlertWord[0] && !alertEnabled(activeAlertWord)) setAlert("", "");
}

static void stepPage();

/** Turns the page on each rise of the chosen RC channel. Only the link on screen counts, so two links cannot turn it twice. */
static void pollPageRc(InputSource source, const uint16_t *pwm, uint8_t count) {
  if (settings.pageMode != 3 || source != activeSource || settings.pageRc < 1 || settings.pageRc > count) return;
  const uint16_t value = pwm[settings.pageRc - 1];
  if (value == 0 || value == UINT16_MAX) return;
  if (value < 1500) pageRcArmed = true;
  else if (value > 1700 && pageRcArmed) {
    pageRcArmed = false;
    stepPage();
  }
}

static void applyMavlinkMessage(InputSource source, const mavlink_message_t &msg) {
  if (source == SOURCE_NONE) return;
  if (settings.sysid && msg.sysid != settings.sysid) {
    if (settings.alerts[6]) {
      char detail[48];
      snprintf(detail, sizeof(detail), "Got SYSID %u, expect %u", msg.sysid, settings.sysid);
      setAlert("SYSID", detail);
    }
    return;
  }
    if (!strcmp(activeAlertWord, "SYSID")) setAlert("", "");
  SourceState &state = sourceState[(uint8_t)source];
  Telemetry &t = state.telemetry;
  switch (msg.msgid) {
    case MAVLINK_MSG_ID_ATTITUDE: {
      mavlink_attitude_t value;
      mavlink_msg_attitude_decode(&msg, &value);
      t.roll = value.roll * RAD_TO_DEG;
      t.pitch = value.pitch * RAD_TO_DEG;
      t.heading = fmodf(value.yaw * RAD_TO_DEG + 360.0f, 360.0f);
      t.hasAttitude = t.hasHeading = true;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_VFR_HUD: {
      mavlink_vfr_hud_t value;
      mavlink_msg_vfr_hud_decode(&msg, &value);
      t.speed = value.airspeed > 0.0f ? value.airspeed : value.groundspeed;
      t.alt = value.alt;
      t.climb = value.climb;
      t.hasSpeed = t.hasAltitude = t.hasClimb = true;
      if (value.heading >= 0) { t.heading = value.heading; t.hasHeading = true; }
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_GLOBAL_POSITION_INT: {
      mavlink_global_position_int_t value;
      mavlink_msg_global_position_int_decode(&msg, &value);
      t.latitude = value.lat * 1e-7f;
      t.longitude = value.lon * 1e-7f;
      t.hasPosition = value.lat != 0 || value.lon != 0;
      t.alt = value.alt * 0.001f;
      t.relativeAlt = value.relative_alt * 0.001f;
      t.climb = -value.vz * 0.01f;
      t.speed = sqrtf((float)value.vx * value.vx + (float)value.vy * value.vy) * 0.01f;
      t.hasAltitude = t.hasClimb = t.hasSpeed = true;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_HOME_POSITION: {
      mavlink_home_position_t value;
      mavlink_msg_home_position_decode(&msg, &value);
      t.homeLatitude = value.latitude * 1e-7f;
      t.homeLongitude = value.longitude * 1e-7f;
      t.hasHome = value.latitude != 0 || value.longitude != 0;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_WIND: {
      mavlink_wind_t value;
      mavlink_msg_wind_decode(&msg, &value);
      t.windDirection = fmodf(value.direction + 360.0f, 360.0f);
      t.windSpeed = value.speed;
      t.hasWind = isfinite(value.direction) && isfinite(value.speed);
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_WIND_COV: {
      mavlink_wind_cov_t value;
      mavlink_msg_wind_cov_decode(&msg, &value);
      const float windNorth = value.wind_x;
      const float windEast = value.wind_y;
      const float toward = atan2f(windEast, windNorth) * RAD_TO_DEG;
      t.windDirection = fmodf(toward + 540.0f, 360.0f); // report where wind comes FROM
      t.windSpeed = hypotf(windNorth, windEast);
      t.hasWind = isfinite(t.windSpeed);
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_HEARTBEAT: {
      mavlink_heartbeat_t value;
      mavlink_msg_heartbeat_decode(&msg, &value);
      if (value.autopilot == MAV_AUTOPILOT_INVALID) return;
      t.customMode = value.custom_mode;
      t.vehicleType = value.type;
      t.baseMode = value.base_mode;
      t.systemStatus = value.system_status;
      t.armed = (value.base_mode & MAV_MODE_FLAG_SAFETY_ARMED) != 0 && value.system_status >= MAV_STATE_STANDBY;
      if (t.armed && !state.armedAtMs) state.armedAtMs = millis();
      if (!t.armed) state.armedAtMs = 0;
      t.flightSeconds = state.armedAtMs ? (millis() - state.armedAtMs) / 1000U : 0;
      t.hasFlightMode = true;
      t.lastHeartbeatMs = millis();
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_EKF_STATUS_REPORT: {
      mavlink_ekf_status_report_t value;
      mavlink_msg_ekf_status_report_decode(&msg, &value);
      t.ekfVelocity = value.velocity_variance;
      t.ekfPosHoriz = value.pos_horiz_variance;
      t.ekfPosVert = value.pos_vert_variance;
      t.ekfCompass = value.compass_variance;
      t.ekfTerrain = value.terrain_alt_variance;
      t.ekfFlags = value.flags;
      t.hasEkf = true;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_RADIO_STATUS: {
      mavlink_radio_status_t value;
      mavlink_msg_radio_status_decode(&msg, &value);
      t.modemRssi = value.rssi;
      t.hasRadioStatus = value.rssi != 255;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_RC_CHANNELS: {
      mavlink_rc_channels_t value;
      mavlink_msg_rc_channels_decode(&msg, &value);
      t.rcRssi = value.rssi;
      t.rcChannelCount = value.chancount;
      const uint16_t pwm[18] = {value.chan1_raw, value.chan2_raw, value.chan3_raw, value.chan4_raw, value.chan5_raw, value.chan6_raw,
                                value.chan7_raw, value.chan8_raw, value.chan9_raw, value.chan10_raw, value.chan11_raw, value.chan12_raw,
                                value.chan13_raw, value.chan14_raw, value.chan15_raw, value.chan16_raw, value.chan17_raw, value.chan18_raw};
      pollPageRc(source, pwm, 18);
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_RC_CHANNELS_RAW: {
      mavlink_rc_channels_raw_t value;
      mavlink_msg_rc_channels_raw_decode(&msg, &value);
      t.rcRssi = value.rssi;
      t.rcChannelCount = 8;
      const uint16_t pwm[8] = {value.chan1_raw, value.chan2_raw, value.chan3_raw, value.chan4_raw,
                               value.chan5_raw, value.chan6_raw, value.chan7_raw, value.chan8_raw};
      if (value.port == 0) pollPageRc(source, pwm, 8);
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_GPS_RAW_INT: {
      mavlink_gps_raw_int_t value;
      mavlink_msg_gps_raw_int_decode(&msg, &value);
      t.fix = value.fix_type;
      t.sats = value.satellites_visible;
      t.hasGps = true;
      t.hdop = value.eph == UINT16_MAX ? 99.9f : value.eph * 0.01f;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_SYS_STATUS: {
      mavlink_sys_status_t value;
      mavlink_msg_sys_status_decode(&msg, &value);
      t.sensorsPresent = value.onboard_control_sensors_present;
      t.sensorsEnabled = value.onboard_control_sensors_enabled;
      t.sensorsHealth = value.onboard_control_sensors_health;
      t.hasSensorHealth = true;
      t.hasBatteryVoltage = value.voltage_battery != UINT16_MAX;
      t.hasBatteryCurrent = value.current_battery >= 0;
      t.hasBatteryRemaining = value.battery_remaining >= 0;
      t.hasBattery = t.hasBatteryVoltage || t.hasBatteryCurrent || t.hasBatteryRemaining;
      if (value.voltage_battery != UINT16_MAX) t.volts = value.voltage_battery * 0.001f;
      if (value.current_battery >= 0) t.amps = value.current_battery * 0.01f;
      if (value.battery_remaining >= 0) t.batt = value.battery_remaining;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_BATTERY_STATUS: {
      mavlink_battery_status_t value;
      mavlink_msg_battery_status_decode(&msg, &value);
      float packVolts = 0.0f;
      for (int i = 0; i < 10 && value.voltages[i] != UINT16_MAX; ++i) packVolts += value.voltages[i] * 0.001f;
      if (packVolts > 0.0f) t.volts = packVolts;
      if (value.current_battery >= 0) t.amps = value.current_battery * 0.01f;
      if (value.battery_remaining >= 0) t.batt = value.battery_remaining;
      t.batteryId = value.id;
      t.hasBatteryVoltage = packVolts > 0.0f;
      t.hasBatteryCurrent = value.current_battery >= 0;
      t.hasBatteryRemaining = value.battery_remaining >= 0;
      t.hasBattery = t.hasBatteryVoltage || t.hasBatteryCurrent || t.hasBatteryRemaining;
      if (value.id < 9) {
        t.batteryPackVolts[value.id] = packVolts;
        t.batteryPackAmps[value.id] = value.current_battery >= 0 ? value.current_battery * 0.01f : 0.0f;
        t.batteryPackRemaining[value.id] = value.battery_remaining >= 0 ? (uint8_t)value.battery_remaining : 0;
        t.batteryPackHas[value.id] = packVolts > 0.0f || value.current_battery >= 0 || value.battery_remaining >= 0;
        t.batteryPackHasRemaining[value.id] = value.battery_remaining >= 0;
      }
      break;
    }
    case MAVLINK_MSG_ID_MISSION_CURRENT: {
      mavlink_mission_current_t value;
      mavlink_msg_mission_current_decode(&msg, &value);
      t.missionCurrent = value.seq + 1;
      t.missionTotal = value.total == UINT16_MAX ? 0 : value.total;
      t.hasMission = value.total > 0 && value.total != UINT16_MAX;
      state.hasTelemetry = true;
      break;
    }
    case MAVLINK_MSG_ID_NAV_CONTROLLER_OUTPUT: {
      mavlink_nav_controller_output_t value;
      mavlink_msg_nav_controller_output_decode(&msg, &value);
      t.wpDistance = value.wp_dist;
      t.targetBearing = value.target_bearing;
      t.crossTrackError = value.xtrack_error;
      t.hasNav = true;
      break;
    }
    case MAVLINK_MSG_ID_GPS2_RAW: {
      mavlink_gps2_raw_t value;
      mavlink_msg_gps2_raw_decode(&msg, &value);
      t.gps2Fix = value.fix_type;
      t.gps2Sats = value.satellites_visible;
      t.hasGps2 = true;
      t.hasGps = true;
      break;
    }
    case MAVLINK_MSG_ID_STATUSTEXT: {
      mavlink_statustext_t value;
      mavlink_msg_statustext_decode(&msg, &value);
      if (value.chunk_seq == 0) {
        value.text[sizeof(value.text) - 1] = '\0';
        copyText(t.latestMessage, sizeof(t.latestMessage), value.text);
        t.messageSeverity = value.severity;
        t.messageAtMs = millis();
      }
      break;
    }
    case MAVLINK_MSG_ID_DISTANCE_SENSOR: {
      mavlink_distance_sensor_t value;
      mavlink_msg_distance_sensor_decode(&msg, &value);
      t.rangeDistance = value.current_distance * 0.01f;
      t.rangeMin = value.min_distance * 0.01f;
      t.rangeMax = value.max_distance * 0.01f;
      t.rangeQuality = value.signal_quality;
      t.hasRange = value.current_distance != UINT16_MAX;
      break;
    }
    case MAVLINK_MSG_ID_OBSTACLE_DISTANCE: {
      mavlink_obstacle_distance_t value;
      mavlink_msg_obstacle_distance_decode(&msg, &value);
      for (int i = 0; i < 8; ++i) t.proximityCm[i] = UINT16_MAX;
      for (int i = 0; i < 72; ++i) {
        const uint16_t cm = value.distances[i];
        if (cm == UINT16_MAX || cm > value.max_distance) continue;
        const int sector = i / 9;
        if (t.proximityCm[sector] == UINT16_MAX || cm < t.proximityCm[sector]) t.proximityCm[sector] = cm;
      }
      t.proximityAngle = value.angle_offset;
      t.proximityMax = value.max_distance;
      t.hasProximity = true;
      break;
    }
    case MAVLINK_MSG_ID_SERVO_OUTPUT_RAW: {
      mavlink_servo_output_raw_t value;
      mavlink_msg_servo_output_raw_decode(&msg, &value);
      if (value.port == 0) {
        t.steerPwm = value.servo1_raw;
        t.throttlePwm = value.servo3_raw;
        t.hasServo = value.servo1_raw >= 800 && value.servo1_raw <= 2200;
      }
      break;
    }
    case MAVLINK_MSG_ID_CAMERA_IMAGE_CAPTURED: {
      mavlink_camera_image_captured_t value;
      mavlink_msg_camera_image_captured_decode(&msg, &value);
      if (value.capture_result == 1 && value.image_index >= 0) {
        t.photoCount = (uint16_t)max((int)t.photoCount, (int)value.image_index + 1);
        t.lastCameraMs = millis();
      }
      state.hasTelemetry = true;
      break;
    }
    default:
      return;
  }
  state.lastTelemetryMs = millis();
}

static void feedMavlinkByte(InputSource source, uint8_t channel, uint8_t byte) {
  mavlink_message_t msg;
  mavlink_status_t status;
  if (mavlink_parse_char((mavlink_channel_t)channel, byte, &msg, &status)) {
    applyMavlinkMessage(source, msg);
  }
}

static void startDroneCan() {
  twai_general_config_t general = TWAI_GENERAL_CONFIG_DEFAULT(
      (gpio_num_t)ARDUDECK_CAN_TX_PIN, (gpio_num_t)ARDUDECK_CAN_RX_PIN, TWAI_MODE_NORMAL);
  twai_timing_config_t timing = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t filter = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  if (twai_driver_install(&general, &timing, &filter) == ESP_OK && twai_start() == ESP_OK) {
    canardInit(&canard, canardPool, sizeof(canardPool), canardOnTransfer, canardShouldAccept, nullptr);
    canardSetLocalNodeID(&canard, DRONECAN_NODE_ID);
    canStarted = true;
  }
}

static bool canardShouldAccept(const CanardInstance *, uint64_t *signature, uint16_t typeId,
                               CanardTransferType transferType, uint8_t) {
  if (typeId == 1 && transferType == CanardTransferTypeResponse) {
    *signature = 0xEE468A8121C46A9EULL; // uavcan.protocol.GetNodeInfo
    return true;
  }
  if (transferType == CanardTransferTypeBroadcast) {
    switch (typeId) {
      case 3001: *signature = 0xB138E7EA72A2A2E9ULL; return true; // uavcan.tunnel.Targetted
      case 341: *signature = 0xF0868D0C1A7C6F1ULL; return true; // uavcan.protocol.NodeStatus
      case 1063: *signature = 0xCA41E7000F37435FULL; return true; // GNSS Fix2
      case 1092: *signature = 0x249C26548A711966ULL; return true; // BatteryInfo
      case 1034: *signature = 0xA9AF28AEA2FBB254ULL; return true; // ESC Status
    }
  }
  return false;
}

static void canardOnTransfer(CanardInstance *, CanardRxTransfer *transfer) {
  if (transfer->data_type_id == 1 && transfer->transfer_type == CanardTransferTypeResponse) return;
  if (transfer->data_type_id == 341) {
    const uint8_t node = transfer->source_node_id;
    if (node > 0 && node <= 127 && !seenCanNode[node]) {
      seenCanNode[node] = true;
      uint8_t emptyRequest = 0;
      canardRequestOrRespond(&canard, node, 0xEE468A8121C46A9EULL, 1,
                             &nodeInfoTransferId[node], CANARD_TRANSFER_PRIORITY_LOW,
                             CanardRequest, &emptyRequest, 0);
    }
    return;
  }
  SourceState &state = sourceState[SOURCE_DRONECAN];
  Telemetry &t = state.telemetry;
  if (transfer->data_type_id == 3001 && transfer->payload_len >= 7) {
    uint64_t protocol = 0, target = 0;
    canardDecodeScalar(transfer, 0, 8, false, &protocol);
    canardDecodeScalar(transfer, 8, 7, false, &target);
    if ((protocol != 0 && protocol != 1) || target != DRONECAN_NODE_ID) return;
    const uint16_t startBit = 48; // protocol, target, serial, options, baud rate
    const uint16_t available = transfer->payload_len * 8U > startBit
        ? (transfer->payload_len * 8U - startBit) / 8U : 0;
    for (uint16_t i = 0; i < available; ++i) {
      uint64_t byte = 0;
      canardDecodeScalar(transfer, startBit + i * 8U, 8, false, &byte);
      feedMavlinkByte(SOURCE_DRONECAN, MAVLINK_COMM_3, (uint8_t)byte);
    }
  } else if (transfer->data_type_id == 1063) {
    uavcan_equipment_gnss_Fix2 value{};
    if (!uavcan_equipment_gnss_Fix2_decode(transfer, &value)) {
      t.alt = value.height_msl_mm * 0.001f;
      t.hasAltitude = t.hasGps = true;
      t.sats = value.sats_used;
      t.fix = value.status == 0 ? 0 : value.status == 2 ? 2 :
              value.mode == UAVCAN_EQUIPMENT_GNSS_FIX2_MODE_RTK
                  ? (value.sub_mode == UAVCAN_EQUIPMENT_GNSS_FIX2_SUB_MODE_RTK_FIXED ? 7 : 6)
                  : value.mode == UAVCAN_EQUIPMENT_GNSS_FIX2_MODE_DGPS ? 5 : 3;
      t.hdop = value.pdop;
      t.speed = sqrtf(value.ned_velocity[0] * value.ned_velocity[0] +
                      value.ned_velocity[1] * value.ned_velocity[1]);
      t.climb = -value.ned_velocity[2];
      t.hasSpeed = t.hasClimb = true;
      state.hasTelemetry = true;
      state.lastTelemetryMs = millis();
    }
  } else if (transfer->data_type_id == 1092) {
    uavcan_equipment_power_BatteryInfo value{};
    if (!uavcan_equipment_power_BatteryInfo_decode(transfer, &value)) {
      t.volts = value.voltage;
      t.amps = value.current;
      t.hasBatteryVoltage = isfinite(value.voltage) && value.voltage > 0;
      t.hasBatteryCurrent = isfinite(value.current) && value.current >= 0;
      if (value.state_of_charge_pct <= 100) { t.batt = value.state_of_charge_pct; t.hasBatteryRemaining = true; }
      t.hasBattery = t.hasBatteryVoltage || t.hasBatteryCurrent || t.hasBatteryRemaining;
      state.hasTelemetry = true;
      state.lastTelemetryMs = millis();
    }
  } else if (transfer->data_type_id == 1034) {
    uavcan_equipment_esc_Status value{};
    if (!uavcan_equipment_esc_Status_decode(transfer, &value)) {
      t.volts = value.voltage;
      t.amps = value.current;
      state.hasTelemetry = true;
      state.lastTelemetryMs = millis();
    }
  }
}

static void transmitCanQueue() {
  CanardCANFrame *frame;
  while ((frame = canardPeekTxQueue(&canard)) != nullptr) {
    twai_message_t tx{};
    tx.identifier = frame->id & CANARD_CAN_EXT_ID_MASK;
    tx.extd = 1;
    tx.rtr = 0;
    tx.data_length_code = frame->data_len;
    memcpy(tx.data, frame->data, frame->data_len);
    if (twai_transmit(&tx, 0) != ESP_OK) {
      canardPopTxQueue(&canard);
      break;
    }
    canardPopTxQueue(&canard);
  }
}

static void publishCanNodeStatus() {
  uint8_t payload[7] = {};
  uint32_t bitOffset = 0;
  const uint32_t uptime = millis() / 1000;
  const uint8_t health = 0, mode = 0, subMode = 0;
  const uint16_t vendorStatus = 0;
  canardEncodeScalar(payload, bitOffset, 32, &uptime); bitOffset += 32;
  canardEncodeScalar(payload, bitOffset, 2, &health); bitOffset += 2;
  canardEncodeScalar(payload, bitOffset, 3, &mode); bitOffset += 3;
  canardEncodeScalar(payload, bitOffset, 3, &subMode); bitOffset += 3;
  canardEncodeScalar(payload, bitOffset, 16, &vendorStatus);
  canardBroadcast(&canard, 0xF0868D0C1A7C6F1ULL, 341, &nodeStatusTransferId,
                  CANARD_TRANSFER_PRIORITY_LOW, payload, sizeof(payload));
}

static void pollDroneCan() {
  if (!canStarted || settings.inputOff[0]) return;
  twai_message_t frame;
  while (twai_receive(&frame, 0) == ESP_OK) {
    if (frame.extd && !frame.rtr && frame.data_length_code <= 8) {
      CanardCANFrame rx{};
      rx.id = frame.identifier | CANARD_CAN_FRAME_EFF;
      rx.data_len = frame.data_length_code;
      memcpy(rx.data, frame.data, rx.data_len);
      canardHandleRxFrame(&canard, &rx, (uint64_t)esp_timer_get_time());
    }
  }
  if (millis() - lastNodeStatusMs >= 1000) {
    lastNodeStatusMs = millis();
    publishCanNodeStatus();
  }
  transmitCanQueue();
  canardCleanupStaleTransfers(&canard, (uint64_t)esp_timer_get_time());
}

/** Everything that waits, not one packet a frame: the network stack only keeps 6, and a vehicle sends far more than that per second. */
static void pollTelemetryUdp() {
  if (settings.inputOff[2] || WiFi.status() != WL_CONNECTED) return;
  uint8_t bytes[256];
  for (int i = 0; i < 24 && udp.parsePacket() > 0; ++i) {
    int got;
    while ((got = udp.read(bytes, sizeof(bytes))) > 0)
      for (int k = 0; k < got; ++k) feedMavlinkByte(SOURCE_NETWORK, MAVLINK_COMM_0, bytes[k]);
  }
}

static void pollInputs() {
  pollSerialInput();
  ensureNetworkSockets();
  pollConfigUdp();
  if (!settings.inputOff[2] && WiFi.status() == WL_CONNECTED) {
    pollTelemetryUdp();
    if (settings.tcpHost[0] && !sitlClient.connected() && (int32_t)(millis() - nextTcpAttemptMs) >= 0) {
      nextTcpAttemptMs = millis() + 3000;
      sitlClient.connect(settings.tcpHost, settings.tcpPort);
    }
    while (sitlClient.connected() && sitlClient.available()) {
      feedMavlinkByte(SOURCE_NETWORK, MAVLINK_COMM_2, (uint8_t)sitlClient.read());
    }
  }
  pollDroneCan();
}

static InputSource chooseSource() {
  const uint32_t now = millis();
  for (uint8_t i = 0; i < 3; ++i) {
    const uint8_t configured = settings.inputOrder[i];
    if (settings.inputOff[configured]) continue;
    const InputSource source = (InputSource)sourceStateIndex(configured);
    const SourceState &state = sourceState[(uint8_t)source];
    if (state.hasTelemetry && now - state.lastTelemetryMs <= SOURCE_TIMEOUT_MS) return source;
  }
  return SOURCE_NONE;
}

static void ensureNetworkSockets() {
  static bool socketsStarted = false;
  if (WiFi.status() != WL_CONNECTED) {
    socketsStarted = false;
    return;
  }
  if (!socketsStarted) {
    udp.begin(MAV_UDP_PORT);
    configUdp.begin(CONFIG_UDP_PORT);
    socketsStarted = true;
  }
}

static void configureNetwork(bool reconnect) {
  if (!settings.wifiSsid[0] || settings.inputOff[2]) {
    wifiState = 0;
    wifiJoinStartedMs = 0;
    wifiAssociatedMs = 0;
    udp.stop();
    configUdp.stop();
    sitlClient.stop();
    WiFi.disconnect(false, false);
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);  // power saving holds packets back for up to a few hundred ms
  if (reconnect || WiFi.status() != WL_CONNECTED) {
    wifiState = 1;
    wifiJoinStartedMs = millis();
    wifiAssociatedMs = 0;
    udp.stop();
    configUdp.stop();
    WiFi.disconnect(false, false);
    // Full TX power peaks above what a DevKit on a laptop port plus the panel can supply.
    WiFi.setTxPower(WIFI_POWER_11dBm);
    WiFi.begin(settings.wifiSsid, settings.wifiPass);
  }
  ensureNetworkSockets();
}

static const char *wifiStateName() {
  static const char *const names[] = {"off", "joining", "no_network", "wrong_password", "no_ip", "connected"};
  const uint8_t state = wifiState;
  return state < sizeof(names) / sizeof(names[0]) ? names[state] : "joining";
}

static const char *wifiDisplayLabel() {
  switch (wifiState) {
    case 0: return "WIFI OFF";
    case 1: return "WIFI JOINING";
    case 2: return "NET NOT FOUND";
    case 3: return "BAD PASSWORD";
    case 4: return "NO ROUTER IP";
    case 5: return "WIFI OK";
    default: return "WIFI JOINING";
  }
}

static void onWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (wifiTestStartedMs) {
    if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) wifiTestOutcome = 5;
    else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
      const uint8_t reason = info.wifi_sta_disconnected.reason;
      if (reason == 201 || reason == 210 || reason == 211 || reason == 212) wifiTestOutcome = 2;
      else if (reason == 15 || reason == 202 || reason == 204) wifiTestOutcome = 3;
    }
    return;
  }
  if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED) {
    wifiState = 1;
    wifiAssociatedMs = millis();
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    wifiState = 5;
  } else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    const uint8_t reason = info.wifi_sta_disconnected.reason;
    wifiAssociatedMs = 0;
    if (reason == 201 || reason == 210 || reason == 211 || reason == 212)
      wifiState = 2; // no AP found, security unsupported or signal too weak
    else if (reason == 15 || reason == 202 || reason == 204) wifiState = 3;
    else if (settings.wifiSsid[0] && !settings.inputOff[2]) {
      wifiState = 1;
      wifiJoinStartedMs = millis();
    } else wifiState = 0;
  }
}

static void pollWifiState() {
  if (!settings.wifiSsid[0] || settings.inputOff[2]) {
    wifiState = 0;
    return;
  }
  if (WiFi.status() == WL_CONNECTED) {
    wifiState = 5;
    return;
  }
  if (wifiAssociatedMs && millis() - wifiAssociatedMs >= 10000) {
    wifiState = 4;
  } else if (!wifiJoinStartedMs) {
    wifiState = 1;
    wifiJoinStartedMs = millis();
  }
}

static const char *resetReasonName() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power_on";
    case ESP_RST_EXT: return "external";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT: return "interrupt_watchdog";
    case ESP_RST_TASK_WDT: return "task_watchdog";
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_DEEPSLEEP: return "deep_sleep";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_SDIO: return "sdio";
    default: return "unknown";
  }
}

// USB opens reset the board, which hides the previous reason, so crashes and brownouts are kept in flash.
static void recordAbnormalReset() {
  // Older firmware could store raw bytes here, which made the HELLO reply unreadable.
  const String stored = preferences.isKey("badStage") ? preferences.getString("badStage", "") : String();
  for (size_t i = 0; i < stored.length(); ++i) {
    if (stored[i] >= 0x20 && stored[i] <= 0x7e) continue;
    preferences.remove("badStage");
    break;
  }
  if (loopStageSet != STAGE_SET) loopStage[0] = '\0';
  switch (esp_reset_reason()) {
    case ESP_RST_PANIC:
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:
    case ESP_RST_BROWNOUT:
      preferences.putString("badReset", resetReasonName());
      loopStage[sizeof(loopStage) - 1] = '\0';
      // RTC memory is random until the loop has set a stage once; keep only printable text.
      for (char* c = loopStage; *c; c++) if (*c < 0x20 || *c > 0x7e) { *c = '\0'; break; }
      preferences.putString("badStage", loopStage);
      preferences.putUInt("badResets", preferences.getUInt("badResets", 0) + 1);
      break;
    default: break;
  }
}

static void initializeSettings() {
  JsonDocument config;
  preferences.begin("ardudeck", false);
  sealed::begin(preferences);
  recordAbnormalReset();
  String saved = preferences.getString("cfg", "");
  if (saved.length()) {
    if (deserializeJson(config, saved)) config.clear();
  }
  if (config.isNull() || config.size() == 0) {
    makeDefaultConfig(config);
    serializeJson(config, storedConfig, sizeof(storedConfig));
    preferences.putString("cfg", storedConfig);
  } else {
    serializeJson(config, storedConfig, sizeof(storedConfig));
  }
  if (!applyConfigDocument(config)) {
    config.clear();
    makeDefaultConfig(config);
    applyConfigDocument(config);
    serializeJson(config, storedConfig, sizeof(storedConfig));
    preferences.putString("cfg", storedConfig);
  }
  if (ARDUDECK_BUTTON_PIN >= 0) pinMode(ARDUDECK_BUTTON_PIN, INPUT_PULLUP);
  applyScreenConfig();
  configureNetwork(false);
}

static void sendAdLine(const char *line, bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  if (overUdp && strlen(line) > 1400) {
    // WiFiUDP cuts a long line into separate messages; a plain socket keeps it one, split by IP only.
    const int out = socket(AF_INET, SOCK_DGRAM, 0);
    if (out < 0) return;
    struct sockaddr_in to = {};
    to.sin_family = AF_INET;
    to.sin_port = htons(remotePort);
    to.sin_addr.s_addr = (uint32_t)remoteIp;
    sendto(out, line, strlen(line), 0, (struct sockaddr *)&to, sizeof(to));
    close(out);
  } else if (overUdp) {
    configUdp.beginPacket(remoteIp, remotePort);
    configUdp.println(line);
    configUdp.endPacket();
  } else Serial.println(line);
}

/** The page on screen, -1 while something else is (start screen, Identify, no telemetry). */
static int shownPage = -1;
static int announcedPage = -1;
static bool announcePages = false;

/** Tells ArduDeck over USB which page is on screen. Starts with the first HELLO, so other serial links stay clean. */
static void showingPage(int page) {
  shownPage = page;
  if (!announcePages || page == announcedPage) return;
  announcedPage = page;
  Serial.printf("\n#AD PAGE %s\n", page < 0 ? "none" : displayPageIds[page]);
}

static void sendHello(bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  JsonDocument response;
  JsonDocument config;
  deserializeJson(config, storedConfig);
  if (config["wifi"].is<JsonObject>()) config["wifi"].as<JsonObject>().remove("pass");
  response["fw"] = "ardudeck-display";
  response["ver"] = "1.0.0";
  response["chip"] = ESP.getChipModel();
  response["reset"] = resetReasonName();
  const uint32_t badResets = preferences.getUInt("badResets", 0);
  if (badResets) {
    response["badReset"]["reason"] = preferences.getString("badReset", "");
    response["badReset"]["count"] = badResets;
    response["badReset"]["stage"] = preferences.isKey("badStage") ? preferences.getString("badStage", "") : String();
  }
  response["mac"] = WiFi.macAddress();
  response["name"] = settings.name;
  JsonObject screen = response["screens"].to<JsonArray>().add<JsonObject>();
  screen["chip"] = "gc9a01";
  screen["w"] = TFT_WIDTH;
  screen["h"] = TFT_HEIGHT;
  JsonArray shows = screen["shows"].to<JsonArray>();
  for (uint8_t i = 0; i < settings.pageCount; ++i) shows.add(displayPageIds[settings.pages[i]]);
  response["wifi"] = wifiStateName();
  if (WiFi.status() == WL_CONNECTED) response["ip"] = WiFi.localIP().toString();
  response["live"] = activeSource == SOURCE_DRONECAN ? "can" :
                      activeSource == SOURCE_USB ? "usb" :
                      activeSource == SOURCE_NETWORK ? "net" : "none";
  if (shownPage >= 0) response["page"] = displayPageIds[shownPage];
  JsonArray supportedPages = response["pages"].to<JsonArray>();
  for (uint8_t i = 0; i < DISPLAY_PAGE_COUNT; ++i) supportedPages.add(displayPageIds[i]);
  JsonArray pageModes = response["pageModes"].to<JsonArray>();
  for (const char *mode : {"auto", "button", "rc", "stay"}) pageModes.add(mode);
  response["sealed"] = 1;
  response["keyId"] = sealed::keyId;
  // Anyone on the network can ask, so the settings only go out over USB.
  if (!overUdp) response["cfg"].to<JsonObject>().set(config.as<JsonObjectConst>());
  static char output[4800];
  size_t len = serializeJson(response, output + 4, sizeof(output) - 4);
  if (len + 4 >= sizeof(output)) return;
  memmove(output + 4, output + 4, len);
  memcpy(output, "#AD ", 4);
  output[len + 4] = '\0';
  sendAdLine(output, overUdp, remoteIp, remotePort);
  if (!overUdp) {
    announcePages = true;
    announcedPage = shownPage;
  }
}

static void runColourTest(bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  bootWifiScreenUntilMs = 0;
  identifyUntilMs = 0;
  const uint16_t colours[] = {TFT_RED, TFT_GREEN, TFT_BLUE, TFT_WHITE};
  const char *const names[] = {"RED", "GREEN", "BLUE", "WHITE"};
  for (uint8_t i = 0; i < 4; ++i) {
    renderFrame([&](DisplayCanvas &g, int) {
      g.fillScreen(colours[i]);
      g.text(names[i], CX, CY, 28, i == 3 ? TFT_BLACK : TFT_WHITE, MC_DATUM, colours[i]);
    });
    delay(700);
  }
  bootWifiNeedsRedraw = true;
  sendAdLine("#AD OK", overUdp, remoteIp, remotePort);
}

static void sendWifiScan(bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA);
  int found = WiFi.scanNetworks(false, true, false, 120);
  if (found < 0) {
    WiFi.scanDelete();
    found = WiFi.scanNetworks(false, true);
  }
  int selected[12];
  uint8_t count = 0;
  for (int i = 0; i < found; ++i) {
    const int channel = WiFi.channel(i);
    if (channel < 1 || channel > 13 || !WiFi.SSID(i).length()) continue;
    uint8_t at = count;
    while (at > 0 && WiFi.RSSI(selected[at - 1]) < WiFi.RSSI(i)) {
      if (at < 12) selected[at] = selected[at - 1];
      --at;
    }
    if (at < 12) {
      selected[at] = i;
      if (count < 12) ++count;
    }
  }
  JsonDocument response;
  JsonArray networks = response["networks"].to<JsonArray>();
  for (uint8_t n = 0; n < count; ++n) {
    const int i = selected[n];
    JsonObject network = networks.add<JsonObject>();
    network["ssid"] = WiFi.SSID(i);
    network["rssi"] = WiFi.RSSI(i);
    network["channel"] = WiFi.channel(i);
    network["secured"] = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
  }
  char output[1800];
  const size_t len = serializeJson(response, output + 4, sizeof(output) - 4);
  WiFi.scanDelete();
  if (len + 4 >= sizeof(output)) {
    sendAdLine("#AD ERR scan response too large", overUdp, remoteIp, remotePort);
    return;
  }
  memcpy(output, "#AD ", 4);
  output[len + 4] = '\0';
  sendAdLine(output, overUdp, remoteIp, remotePort);
}

static void drawAlertOverlay(DisplayCanvas &g);
static void drawLinkBadge(const scene::Target &t);
static void drawNoDataCross(scene::Target t);

/** What the panel shows right now. */
static PageData shown{};

static void sendShot(const char *pageId, bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  if (overUdp || !bandsReady) {
    sendAdLine("#AD ERR shot needs USB and a 16-bit frame", overUdp, remoteIp, remotePort);
    return;
  }
  int page = -1;
  // "SHOT <page> sample" draws the preview's reference values, for comparing the two; "SHOT now" what the panel shows.
  char id[24] = "";
  bool sample = false;
  if (pageId) {
    copyText(id, sizeof(id), pageId);
    char *space = strchr(id, ' ');
    if (space) { sample = !strcmp(space + 1, "sample"); *space = '\0'; }
    pageId = id;
  }
  const bool now = pageId && !strcmp(pageId, "now");
  if (now) page = shownPage;
  else if (pageId && pageId[0]) {
    page = findId(pageId, displayPageIds, DISPLAY_PAGE_COUNT);
    if (page < 0) {
      sendAdLine("#AD ERR unknown page", overUdp, remoteIp, remotePort);
      return;
    }
  }
  const PageData d = now ? shown : sample ? samplePageData() : demoPageData(millis() / 1000.0f);
  Serial.printf("#AD SHOT %u\n", (unsigned)(240 * 240 * 2));
  for (int band = 0; band < 240; band += BAND_H) {
    DisplayCanvas g(*drawing, SELECTED_SCREEN_PROFILE, band);
    bandBuffer(g);
    if (page >= 0) {
      drawPage(bandTarget(band), (uint8_t)page, d);
      if (now) { drawNoDataCross(bandTarget(band)); drawAlertOverlay(g); }
      if (sample) scene::layer(bandTarget(band), baked::BADGE_LAYER + baked::OK_WIFI);
      else drawLinkBadge(bandTarget(band));
    }
    Serial.write((const uint8_t *)drawing->getPointer(), 240 * BAND_H * 2);
  }
  Serial.flush();
}

static void finishWifiTest() {
  wifiTestStartedMs = 0;
  configureNetwork(true);
}

static void pollWifiTest() {
  if (!wifiTestStartedMs) return;
  const uint8_t outcome = wifiTestOutcome;
  IPAddress none;
  if (outcome == 5) {
    char reply[96];
    snprintf(reply, sizeof(reply), "#AD {\"wifiTest\":{\"ip\":\"%s\",\"rssi\":%d}}",
             WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
    sendAdLine(reply, false, none, 0);
  } else if (outcome == 3) sendAdLine("#AD ERR wrong password", false, none, 0);
  else if (outcome == 2) sendAdLine("#AD ERR not found", false, none, 0);
  else if (millis() - wifiTestStartedMs >= WIFI_TEST_MS) sendAdLine("#AD ERR timeout", false, none, 0);
  else return;
  finishWifiTest();
}

static void handleAdCommand(char *line, bool overUdp, const IPAddress &remoteIp, uint16_t remotePort) {
  if (!strncmp(line, "#AD KEY ", 8)) {
    char key[sealed::KEY_LEN * 2 + 1], reply[96];
    if (overUdp || !sealed::takeKey(preferences, line + 8, key)) {
      sendAdLine(overUdp ? "#AD ERR key needs USB" : "#AD ERR invalid key", overUdp, remoteIp, remotePort);
      return;
    }
    snprintf(reply, sizeof(reply), "#AD {\"key\":\"%s\"}", key);
    sendAdLine(reply, false, remoteIp, remotePort);
    return;
  }
  if (!strncmp(line, "#AD WIFI_TEST ", 14)) {
    JsonDocument test;
    if (overUdp) {
      sendAdLine("#AD ERR wifi test needs USB", overUdp, remoteIp, remotePort);
      return;
    }
    if (deserializeJson(test, line + 14) || !(test["ssid"] | "")[0]) {
      sendAdLine("#AD ERR invalid wifi test", overUdp, remoteIp, remotePort);
      return;
    }
    if (wifiTestStartedMs) finishWifiTest();
    udp.stop();
    configUdp.stop();
    sitlClient.stop();
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, false);
    wifiTestOutcome = 0;
    wifiTestStartedMs = millis();
    WiFi.setTxPower(WIFI_POWER_11dBm);
    WiFi.begin(test["ssid"] | "", test["pass"] | "");
    return;
  }
  if (!strncmp(line, "#AD SHOT", 8) && (line[8] == '\0' || line[8] == ' ')) {
    sendShot(line[8] ? line + 9 : "", overUdp, remoteIp, remotePort);
    return;
  }
  if (!strcmp(line, "#AD BENCH")) {
    const PageData d = demoPageData(millis() / 1000.0f);
    for (uint8_t page = 0; page < DISPLAY_PAGE_COUNT; ++page) {
      uint32_t drawUs = 0, pushUs = 0;
      for (int band = 0; band < 240; band += BAND_H) {
        uint32_t t0 = micros();
        DisplayCanvas g(*drawing, SELECTED_SCREEN_PROFILE, band);
        bandBuffer(g);
        drawPage(bandTarget(band), page, d);
        uint32_t t1 = micros();
        pushBand(band);
        if (dmaReady) tft.dmaWait();
        drawUs += t1 - t0;
        pushUs += micros() - t1;
      }
      Serial.printf("#AD BENCH %s draw %u push %u\n", displayPageIds[page], (unsigned)(drawUs / 1000), (unsigned)(pushUs / 1000));
      uint32_t f0 = micros();
      for (int k = 0; k < 10; ++k) renderFrame([&](DisplayCanvas &, int band) { drawPage(bandTarget(band), page, d); });
      Serial.printf("#AD BENCH %s fps %u\n", displayPageIds[page], (unsigned)(10000000UL / (micros() - f0)));
    }
    return;
  }
  if (!strncmp(line, "#AD SHOW ", 9)) {
    const int page = findId(line + 9, displayPageIds, DISPLAY_PAGE_COUNT);
    if (page < 0) {
      sendAdLine("#AD ERR unknown page", overUdp, remoteIp, remotePort);
      return;
    }
    bootWifiScreenUntilMs = 0;
    previewPage = (uint8_t)page;
    previewUntilMs = millis() + PREVIEW_MS;
    sendAdLine("#AD OK", overUdp, remoteIp, remotePort);
    return;
  }
  if (!strncmp(line, "#AD HELLO", 9)) {
    sendHello(overUdp, remoteIp, remotePort);
    return;
  }
  if (!strncmp(line, "#AD IDENTIFY", 12)) {
    bootWifiScreenUntilMs = 0;
    identifyUntilMs = millis() + 2500;
    sendAdLine("#AD OK", overUdp, remoteIp, remotePort);
    return;
  }
  if (!strcmp(line, "#AD COLOUR_TEST")) {
    runColourTest(overUdp, remoteIp, remotePort);
    return;
  }
  if (!strcmp(line, "#AD SCAN_WIFI")) {
    sendWifiScan(overUdp, remoteIp, remotePort);
    return;
  }
  if (!strncmp(line, "#AD ALERT ", 10)) {
    JsonDocument alert;
    if (deserializeJson(alert, line + 10)) {
      sendAdLine("#AD ERR invalid alert", overUdp, remoteIp, remotePort);
      return;
    }
    const char *word = alert["word"] | "";
    const char *detail = alert["detail"] | "";
    if (word[0] && alertIdForWord(word) < 0) {
      sendAdLine("#AD ERR unknown alert", overUdp, remoteIp, remotePort);
      return;
    }
    setAlert(word, detail);
    sendAdLine("#AD OK", overUdp, remoteIp, remotePort);
    return;
  }
  if (!strncmp(line, "#AD SET ", 8)) {
    JsonDocument config;
    if (deserializeJson(config, storedConfig) || !config.is<JsonObject>()) {
      config.clear();
      makeDefaultConfig(config);
    }
    JsonDocument patch;
    if (deserializeJson(patch, line + 8) || !patch.is<JsonObject>()) {
      sendAdLine("#AD ERR invalid config", overUdp, remoteIp, remotePort);
      return;
    }
    mergeConfig(config.as<JsonObject>(), patch.as<JsonObjectConst>());
    const DisplaySettings previous = settings;
    if (!applyConfigDocument(config)) {
      settings = previous;
      sendAdLine("#AD ERR invalid config value", overUdp, remoteIp, remotePort);
      return;
    }
    persistConfig(config);
    sendAdLine("#AD OK", overUdp, remoteIp, remotePort);
    const bool wifiChanged = strcmp(previous.wifiSsid, settings.wifiSsid) ||
                             strcmp(previous.wifiPass, settings.wifiPass);
    const bool networkEnabledChanged = previous.inputOff[2] != settings.inputOff[2];
    if (wifiChanged || networkEnabledChanged) configureNetwork(true);
    else ensureNetworkSockets();
    return;
  }
  sendAdLine("#AD ERR unknown command", overUdp, remoteIp, remotePort);
}

static void pollConfigUdp() {
  if (WiFi.status() != WL_CONNECTED) return;
  const int packetSize = configUdp.parsePacket();
  if (packetSize <= 0) return;
  const IPAddress remoteIp = configUdp.remoteIP();
  const uint16_t remotePort = configUdp.remotePort();
  static char line[1600];
  const int amount = configUdp.read((uint8_t *)line, sizeof(line) - 1);
  while (configUdp.available()) configUdp.read();
  if (amount <= 0) return;
  line[amount] = '\0';
  if (amount > 8 && !memcmp(line, "#AD BOX ", 8)) {
    char *opened = sealed::open((uint8_t *)line + 8, amount - 8);
    if (opened && !strncmp(opened, "#AD ", 4)) handleAdCommand(opened, true, remoteIp, remotePort);
    else sendAdLine("#AD ERR sealed", true, remoteIp, remotePort);
    return;
  }
  size_t length = strlen(line);
  while (length && (line[length - 1] == '\n' || line[length - 1] == '\r')) line[--length] = '\0';
  if (!strcmp(line, "#AD HELLO")) sendHello(true, remoteIp, remotePort);
  else if (!strcmp(line, "#AD NONCE")) {
    char nonce[sealed::NONCE_LEN * 2 + 1], reply[128];
    sealed::currentNonce(nonce);
    snprintf(reply, sizeof(reply), "#AD {\"nonce\":\"%s\",\"mac\":\"%s\"}", nonce, WiFi.macAddress().c_str());
    sendAdLine(reply, true, remoteIp, remotePort);
  } else if (!strncmp(line, "#AD ", 4)) sendAdLine("#AD ERR sealed", true, remoteIp, remotePort);
}

static void pollSerialInput() {
  while (Serial.available()) {
    const int raw = Serial.read();
    if (raw < 0) break;
    const uint8_t byte = (uint8_t)raw;
    if (serialCommandActive) {
      if (byte == '\n') {
        if (serialCommandLength) {
          serialCommand[serialCommandLength] = '\0';
          if (!strncmp(serialCommand, "#AD ", 4)) {
            IPAddress none;
            handleAdCommand(serialCommand, false, none, 0);
          } else {
            for (size_t i = 0; i < serialCommandLength; ++i)
              feedMavlinkByte(SOURCE_USB, MAVLINK_COMM_1, (uint8_t)serialCommand[i]);
            feedMavlinkByte(SOURCE_USB, MAVLINK_COMM_1, byte);
          }
        }
        serialCommandActive = false;
        serialCommandLength = 0;
        serialAtLineBoundary = true;
      } else if (serialCommandLength < sizeof(serialCommand) - 1) {
        serialCommand[serialCommandLength++] = (char)byte;
      } else {
        for (size_t i = 0; i < serialCommandLength; ++i)
          feedMavlinkByte(SOURCE_USB, MAVLINK_COMM_1, (uint8_t)serialCommand[i]);
        feedMavlinkByte(SOURCE_USB, MAVLINK_COMM_1, byte);
        serialCommandActive = false;
        serialCommandLength = 0;
        serialAtLineBoundary = false;
      }
      continue;
    }
    // "\n#AD " starts a command even inside a MAVLink frame that lost bytes and never completed.
    static uint32_t tail = 0;
    const bool command = byte == ' ' && tail == 0x0A234144u;
    tail = (tail << 8) | byte;
    if (command) {
      memcpy(serialCommand, "#AD ", 4);
      serialCommandLength = 4;
      serialCommandActive = true;
      serialAtLineBoundary = false;
      mavlink_reset_channel_status(MAVLINK_COMM_1);
      continue;
    }
    const mavlink_status_t *status = mavlink_get_channel_status(MAVLINK_COMM_1);
    if (byte == '#' && serialAtLineBoundary && (!status || status->parse_state <= MAVLINK_PARSE_STATE_IDLE)) {
      serialCommand[0] = '#';
      serialCommandLength = 1;
      serialCommandActive = true;
      serialAtLineBoundary = false;
      continue;
    }
    feedMavlinkByte(SOURCE_USB, MAVLINK_COMM_1, byte);
    serialAtLineBoundary = byte == '\n';
  }
}

static void drawStatusBadge(DisplayCanvas &g, const char *text, uint16_t colour) {
  const int width = min(200, max(76, (int)g.textWidthPx(text, 16) + 20));
  g.roundBox(CX - width / 2, 10, width, 24, 12, TFT_BLACK);
  g.text(text, CX, 22, 16, colour);
}

// Link badge: a tab on the bezel at 6 o'clock naming the input (USB, WIFI, CAN). Green while
// telemetry is under 2 s old, amber blinking at 1 Hz from 2 to 5 s, red NO DATA after that,
// grey DEMO when no input has sent telemetry. Matches the wizard preview geometry.
static uint16_t rgb565(uint32_t rgb) {
  return (uint16_t)(((rgb >> 8) & 0xF800) | ((rgb >> 5) & 0x07E0) | ((rgb >> 3) & 0x001F));
}

static const uint32_t STALE_MS = 2000, NO_DATA_MS = 5000;

/** Newest telemetry of any input: 0 Wi-Fi, 1 USB, 2 CAN, or -1 when none ever came. */
static int freshestInput(uint32_t &age) {
  const uint32_t now = millis();
  const InputSource sources[3] = {SOURCE_NETWORK, SOURCE_USB, SOURCE_DRONECAN};
  int freshest = -1;
  age = UINT32_MAX;
  for (uint8_t i = 0; i < 3; ++i) {
    const SourceState &state = sourceState[(uint8_t)sources[i]];
    if (state.hasTelemetry && now - state.lastTelemetryMs < age) { age = now - state.lastTelemetryMs; freshest = i; }
  }
  return freshest;
}

/** Glass cockpits cross out an instrument that has lost its data. */
static void drawNoDataCross(scene::Target t) {
  uint32_t age;
  if (!t.px || freshestInput(age) < 0 || age < NO_DATA_MS) return;
  t.s->clip.r = 0;
  scene::line(t, 38, 38, 202, 202, 16, true, scene::to565(0xef4444), 255);
  scene::line(t, 202, 38, 38, 202, 16, true, scene::to565(0xef4444), 255);
}

static void drawLinkBadge(const scene::Target &t) {
  if (!t.px) return;
  uint32_t bestAge;
  const int freshest = freshestInput(bestAge);
  uint8_t badge = baked::DEMO;
  uint32_t opacity = 255;
  if (freshest >= 0) {
    if (bestAge < STALE_MS) badge = baked::OK_WIFI + freshest;
    else if (bestAge < NO_DATA_MS) {
      badge = baked::STALE_WIFI + freshest;
      // Fades between full and a quarter once a second, like the preview.
      opacity = (uint32_t)(255 * (0.25f + 0.75f * fabsf((millis() % 1000) / 500.0f - 1.0f)));
    } else badge = baked::NONE;
  }
  scene::layer(t, baked::BADGE_LAYER + badge, opacity);
}

static void drawAlertOverlay(DisplayCanvas &g) {
  if (!activeAlertWord[0]) return;
  g.roundBox(26, 20, 188, activeAlertDetail[0] ? 52 : 34, 10, RED);
  g.text(activeAlertWord, CX, 37, 22, TFT_WHITE);
  if (activeAlertDetail[0]) g.text(activeAlertDetail, CX, 60, 16, TFT_WHITE);
}

static void drawIdentifyFrame(uint8_t phase) {
  const uint16_t colours[] = {TFT_RED, TFT_WHITE, TFT_BLUE, TFT_GREEN};
  const uint16_t ink = phase % 4 == 1 ? TFT_BLACK : TFT_WHITE;
  // Through the frame bands: drawing on the panel directly would collide with a transfer still running.
  renderFrame([&](DisplayCanvas &g, int) {
    g.fillScreen(colours[phase % 4]);
    g.text("ArduDeck", CX, CY - 14, 28, ink, MC_DATUM, colours[phase % 4]);
    g.text(settings.name, CX, CY + 18, 18, ink, MC_DATUM, colours[phase % 4]);
  });
}

/** Where in the chosen pages the board is, by the page setting. The demo follows it too, only its tour is quicker. */
static int pagePosition(bool live) {
  if (!settings.pageCount || settings.pageMode == 2) return 0;
  if (settings.pageMode == 0) return (millis() / (live ? PAGE_MS : DEMO_PAGE_MS)) % settings.pageCount;
  return selectedPage % settings.pageCount;
}

static void pollPageButton() {
  if (ARDUDECK_BUTTON_PIN < 0) return;
  if (settings.pageMode != 1 || settings.pageCount < 2) return;
  const bool candidate = digitalRead(ARDUDECK_BUTTON_PIN) == LOW;
  if (candidate != buttonCandidateDown) {
    buttonCandidateDown = candidate;
    buttonChangedMs = millis();
  }
  if (millis() - buttonChangedMs > 35 && buttonWasDown != buttonCandidateDown) {
    buttonWasDown = buttonCandidateDown;
    if (buttonWasDown) stepPage();
  }
}

static void drawNoData(DisplayCanvas &g) {
  g.fillScreen(FACE);
  g.text("NO TELEMETRY", CX, 96, 22, AMBER);
  g.text("DEMO INSTRUMENTS", CX, 124, 16, TFT_WHITE);
  const char *sources = WiFi.status() == WL_CONNECTED ? "WIFI READY  USB READY" : "WIFI WAIT  USB READY";
  g.text(sources, CX, 150, 16, DIM);
}

static void drawBootWifiScreen() {
  if (!bootWifiNeedsRedraw && wifiState == lastBootWifiState &&
      !strcmp(settings.wifiSsid, lastBootWifiSsid)) return;
  bootWifiNeedsRedraw = false;
  lastBootWifiState = wifiState;
  copyText(lastBootWifiSsid, sizeof(lastBootWifiSsid), settings.wifiSsid);
  const uint16_t colour = wifiState == 5 ? GREEN : wifiState == 0 ? DIM :
                          (wifiState == 2 || wifiState == 3 || wifiState == 4) ? RED : AMBER;
  const uint16_t bootFace = FACE;
  renderFrame([&](DisplayCanvas &g, int band) {
  g.fillScreen(bootFace);
  if (g.profile().shape == ScreenShape::Round) {
    g.drawCircle(CX, CY, 116, DIM);
  } else {
    g.drawRoundRect(4, 4, 232, 232, 12, DIM);
  }
  // Base TFT_eSPI::pushImage on a sprite writes to the panel and keeps the SPI bus locked.
  drawing->setSwapBytes(true);
  drawing->pushImage(CX - 60, 35 - band, 120, 94, ardudeckLogoRgb565);
  drawing->setSwapBytes(false);
  g.text("ArduDeck", CX, 152, 28, TFT_WHITE);
  const char *wifiStatus = wifiState == 0 ? "OFF" : wifiState == 1 ? "JOINING" :
                           wifiState == 2 ? "NO AP" : wifiState == 3 ? "BAD PW" :
                           wifiState == 4 ? "NO IP" : "OK";
  char statusLine[80];
  char ssid[sizeof(settings.wifiSsid)];
  copyText(ssid, sizeof(ssid), settings.wifiSsid);
  const int maxLineWidth = g.profile().shape == ScreenShape::Round
      ? (int)(2.0f * sqrtf(116.0f * 116.0f - 70.0f * 70.0f) - 12.0f)
      : g.profile().width - 16;
  do {
    if (ssid[0]) snprintf(statusLine, sizeof(statusLine), "Wi-Fi %s  %s", ssid, wifiStatus);
    else snprintf(statusLine, sizeof(statusLine), "Wi-Fi %s", wifiStatus);
    if (g.textWidthPx(statusLine, 16) <= maxLineWidth || !ssid[0]) break;
    size_t end = strlen(ssid);
    if (!end) break;
    --end;
    while (end && (((uint8_t)ssid[end] & 0xc0) == 0x80)) --end;
    ssid[end] = '\0';
  } while (ssid[0]);
  g.text(statusLine, CX, 190, 16, colour);
  });
}


static bool pageHasLiveData(uint8_t page, const Telemetry &t) {
  if (page >= COCKPIT_PAGE) {
    // Speed, attitude, altitude, climb, heading, throttle, battery: the same order in every style.
    static const uint8_t same[COCKPIT_GAUGES] = {2, 0, 3, 4, 1, 21, 5};
    return pageHasLiveData(same[(page - COCKPIT_PAGE) % COCKPIT_GAUGES], t);
  }
  switch (page) {
    case 0: return t.hasAttitude;
    case 1: return t.hasHeading;
    case 2: return t.hasSpeed;
    case 3: return t.hasAltitude;
    case 4: return t.hasClimb;
    case 5: {
      if (t.hasBattery) return true;
      for (uint8_t i = 0; i < 9; ++i) if (t.batteryPackHas[i]) return true;
      return false;
    }
    case 6: return t.hasGps;
    case 7: return t.hasHome || (t.hasPosition && t.hasHeading);
    case 8: return t.hasWind;
    case 9: return t.hasFlightMode;
    case 14: return t.hasFlightMode || t.lastHeartbeatMs;
    case 10: return t.lastHeartbeatMs || t.hasRadioStatus;
    case 11: return t.hasEkf;
    case 12: case 23: return t.hasMission || t.hasNav;
    case 13: return t.hasAltitude || t.hasSpeed || t.hasHeading;
    case 15: return t.lastHeartbeatMs || t.hasGps || t.hasBattery || t.hasSensorHealth;
    case 16: return t.hasGps || t.hasGps2;
    case 17: return t.latestMessage[0] != '\0';
    case 18: return t.hasRange;
    case 19: return t.hasProximity;
    case 20: return t.hasAttitude;
    case 21: return t.hasServo;
    case 22: return t.hasNav;
    default: return false;
  }
}

static uint8_t nextLivePagePosition(uint8_t start, const Telemetry &t) {
  if (!settings.pageCount) return 0;
  for (uint8_t offset = 0; offset < settings.pageCount; ++offset) {
    const uint8_t position = (start + offset) % settings.pageCount;
    if (pageHasLiveData(settings.pages[position], t)) return position;
  }
  return settings.pageCount;
}

/** One press, one page. Pages without data are skipped here and only here, so a chosen page never changes by itself. */
static void stepPage() {
  if (!settings.pageCount) return;
  previewUntilMs = 0;
  const uint8_t next = (selectedPage + 1) % settings.pageCount;
  const uint8_t withData = activeSource == SOURCE_NONE ? settings.pageCount
                                                       : nextLivePagePosition(next, sourceState[(uint8_t)activeSource].telemetry);
  selectedPage = withData < settings.pageCount ? withData : next;
}

void setup() {
  // A frame takes longer to draw than the default 256 bytes take to arrive at full telemetry rate.
  Serial.setRxBufferSize(8192);
  Serial.begin(115200);
  Serial.printf("display: reset %s\n", resetReasonName());
  serialAtLineBoundary = true;
  WiFi.onEvent(onWiFiEvent);
  tft.init();
  tft.setRotation(0);
  SKY = tft.color565(40, 120, 205);
  GROUND = tft.color565(140, 90, 40);
  FACE = tft.color565(18, 20, 26);
  DIM = tft.color565(110, 115, 125);
  GREEN = tft.color565(40, 190, 90);
  AMBER = tft.color565(240, 170, 30);
  RED = tft.color565(225, 50, 50);
  CYAN = tft.color565(40, 200, 220);

  bandsReady = true;
  for (TFT_eSprite &sprite : bandSprites) {
    sprite.setColorDepth(16);
    if (!sprite.createSprite(240, BAND_H)) bandsReady = false;
  }
  if (!bandsReady) Serial.println("display: no memory for the frame bands");
  startPageHelper();
  initializeSettings();
  startDroneCan();
  bootWifiScreenUntilMs = millis() + 4000;
  esp_task_wdt_init(LOOP_WATCHDOG_S, true);
  esp_task_wdt_add(nullptr);
}

void loop() {
  esp_task_wdt_reset();
  atStage("wifi_test");
  pollWifiTest();
  atStage("inputs");
  pollInputs();
  atStage("wifi");
  pollWifiState();
  activeSource = chooseSource();
  pollPageButton();
  if ((int32_t)(bootWifiScreenUntilMs - millis()) > 0) {
    showingPage(-1);
    drawBootWifiScreen();
    delay(40);
    return;
  }
  if (identifyUntilMs && (int32_t)(identifyUntilMs - millis()) > 0) {
    showingPage(-1);
    drawIdentifyFrame((millis() / 160) % 4);
    yield();
    return;
  }
  identifyUntilMs = 0;
  const bool live = activeSource != SOURCE_NONE;
  const Telemetry &t = sourceState[(uint8_t)activeSource].telemetry;
  // Once a vehicle was there, a gap keeps the last values and the last page; the demo is only for a board that never had data.
  uint32_t dataAge;
  const bool lost = !live && freshestInput(dataAge) >= 0;
  static uint8_t lastLivePage = DISPLAY_PAGE_COUNT;
  if (!lost) easePageData(shown, live ? livePageData(t) : demoPageData(millis() / 1000.0f));
  if (previewUntilMs && (int32_t)(previewUntilMs - millis()) > 0) {
    showingPage(previewPage);
    renderFrame([&](DisplayCanvas &g, int band) {
      drawPage(bandTarget(band), previewPage, shown);
      drawNoDataCross(bandTarget(band));
      drawAlertOverlay(g);
      drawLinkBadge(bandTarget(band));
    });
    yield();
    return;
  }
  previewUntilMs = 0;
  uint8_t position;
  uint8_t page;
  if (live) {
    position = pagePosition(true);
    // Only the automatic tour passes over pages without data.
    if (settings.pageMode == 0) position = nextLivePagePosition(position, t);
    if (position >= settings.pageCount) {
      showingPage(-1);
      renderFrame([&](DisplayCanvas &g, int) { drawNoData(g); });
      delay(40);
      return;
    }
    page = settings.pages[position];
    lastLivePage = page;
  } else if (lost) {
    page = settings.pageMode == 0 && lastLivePage < DISPLAY_PAGE_COUNT ? lastLivePage : settings.pages[pagePosition(false)];
  } else if (settings.pageCount) {
    page = settings.pages[pagePosition(false)];
  } else {
    page = demoPageIds[(millis() / DEMO_PAGE_MS) % DEMO_PAGE_COUNT];
  }
  showingPage(page);
  atStage(live ? "live_page" : "demo_page", page);
  renderFrame([&](DisplayCanvas &g, int band) {
    drawPage(bandTarget(band), page, shown);
    drawNoDataCross(bandTarget(band));
    drawAlertOverlay(g);
    drawLinkBadge(bandTarget(band));
  });
  yield();
}
