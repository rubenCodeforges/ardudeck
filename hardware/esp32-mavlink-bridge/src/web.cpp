#include <ArduinoJson.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_chip_info.h>
#include <esp_wifi.h>
#include "cockpits.h"
#include "page.h"
#include "screen.h"
#include "settings.h"
#include "status.h"

static WebServer server(80);

static void sendJson(int code, JsonDocument &doc) {
  String body;
  serializeJson(doc, body);
  server.sendHeader("Cache-Control", "no-store");
  server.send(code, "application/json", body);
}

/** "error" for the bridge's own page, "status" and "msg" as DroneBridge answers. */
static void sendResult(const char *error) {
  JsonDocument doc;
  doc["status"] = error ? "error" : "success";
  doc["msg"] = error ? error : "Saved. The bridge restarts now.";
  if (error) doc["error"] = error; else doc["ok"] = true;
  sendJson(error ? 400 : 200, doc);
}

static void putSettings(JsonObject s) {
  s["station"] = settings.station;
  s["apSsid"] = settings.apSsid;
  s["apDefaultPass"] = !strcmp(settings.apPass, DEFAULT_PASSWORD);
  s["apChannel"] = settings.apChannel;
  s["staSsid"] = settings.staSsid;
  s["baud"] = settings.baud;
  s["rx"] = settings.rx;
  s["tx"] = settings.tx;
  s["led"] = settings.led;
  s["ledLow"] = settings.ledLow;
  s["screen"] = settings.screen;
  s["screenDc"] = SCREEN_DC;  // the one screen pin the LED setting may name
  s["lowPower"] = settings.lowPower;
}

static void macText(const uint8_t *m, char out[18]) { snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X", m[0], m[1], m[2], m[3], m[4], m[5]); }

/** Cockpit boards, how long pairing stays open, and whether a simulator feeds them. */
static void putCockpits(JsonDocument &doc) {
  CockpitInfo list[MAX_COCKPITS * 2];
  const int count = listCockpits(list);
  JsonArray out = doc["cockpits"].to<JsonArray>();
  for (int i = 0; i < count; ++i) {
    char id[18];
    macText(list[i].id, id);
    JsonObject c = out.add<JsonObject>();
    c["id"] = id;
    c["name"] = list[i].name;
    c["via"] = list[i].wifi ? "wifi" : "espnow";
    c["live"] = list[i].live;
    if (list[i].rssi) c["rssi"] = list[i].rssi;
  }
  doc["pairing"] = pairingSecondsLeft();
  doc["sim"] = simLive();
}

static void getState() {
  JsonDocument doc;
  const uint32_t beat = status.lastHeartbeatMs;
  doc["version"] = VERSION;
  doc["chip"] = ESP.getChipModel();
  doc["uptime"] = millis() / 1000;
  doc["heap"] = ESP.getFreeHeap();
  doc["baud"] = status.baud;
  doc["baudFound"] = status.baudFound;
  if (beat) {
    doc["heartbeatAge"] = (millis() - beat) / 1000.0f;
    doc["sysid"] = status.sysid;
    doc["type"] = status.type;
    doc["autopilot"] = status.autopilot;
  }
  doc["fromVehicle"] = status.fromVehicle;
  doc["toVehicle"] = status.toVehicle;
  doc["dropped"] = status.dropped;
  doc["udp"] = status.udpClients;
  doc["tcp"] = status.tcpClients;
  if (status.apUp) {
    doc["apIp"] = WiFi.softAPIP().toString();
    doc["apStations"] = WiFi.softAPgetStationNum();
  }
  if (WiFi.status() == WL_CONNECTED) {
    doc["staIp"] = WiFi.localIP().toString();
    doc["rssi"] = WiFi.RSSI();
  }
  putCockpits(doc);
  putSettings(doc["settings"].to<JsonObject>());
  sendJson(200, doc);
}

static bool validPassword(const char *p) { return strlen(p) >= 8 && strlen(p) <= 63; }

/** Checks new settings and takes them over. Returns what is wrong, or nullptr. */
static const char *applySettings(Settings &next) {
  if (!next.apSsid[0]) return "Give the bridge's network a name.";
  if (next.station && !next.staSsid[0]) return "Enter the name of the network to join.";
  if (next.station && !strcmp(next.staSsid, next.apSsid)) return "Enter the name of the network to join, not the bridge's own one.";
  if (next.apChannel < 1 || next.apChannel > 13) return "The channel must be 1 to 13.";
  if (next.baud && (next.baud < 9600 || next.baud > 3000000)) return "The baud rate must be 9600 to 3000000, or automatic.";
  if (!usablePin(next.rx, false) || !usablePin(next.tx, true) || next.rx == next.tx) return "This chip cannot use those RX and TX pins.";
  if (next.led < 0) next.led = -1;
  if (next.led >= 0 && (!usablePin(next.led, true) || next.led == next.rx || next.led == next.tx)) return "This chip cannot use that LED pin.";
  if (next.screen && (screenPin(next.rx) || screenPin(next.tx) || (screenPin(next.led) && next.led != SCREEN_DC)))
    return "The screen uses one of those pins. Choose another pin or switch the screen off.";
  settings = next;
  saveSettings();
  return nullptr;
}

static const char *applyOwn(JsonObjectConst doc) {
  Settings next = settings;
  next.station = doc["station"] | settings.station;
  strlcpy(next.apSsid, doc["apSsid"] | settings.apSsid, sizeof(next.apSsid));
  strlcpy(next.staSsid, doc["staSsid"] | settings.staSsid, sizeof(next.staSsid));
  // An empty password field means "keep the current one"; the page never gets the stored one.
  const char *apPass = doc["apPass"] | "";
  const char *staPass = doc["staPass"] | "";
  if (apPass[0]) {
    if (!validPassword(apPass)) return "The bridge's password needs 8 to 63 characters.";
    strlcpy(next.apPass, apPass, sizeof(next.apPass));
  }
  if (staPass[0]) {
    if (!validPassword(staPass)) return "A Wi-Fi password has 8 to 63 characters.";
    strlcpy(next.staPass, staPass, sizeof(next.staPass));
  } else if (doc["staOpen"] | false) next.staPass[0] = '\0';
  next.apChannel = doc["apChannel"] | settings.apChannel;
  next.baud = doc["baud"] | settings.baud;
  next.rx = doc["rx"] | (int)settings.rx;
  next.tx = doc["tx"] | (int)settings.tx;
  next.led = doc["led"] | (int)settings.led;
  next.ledLow = doc["ledLow"] | settings.ledLow;
  next.screen = doc["screen"] | settings.screen;
  next.lowPower = doc["lowPower"] | settings.lowPower;
  return applySettings(next);
}

// --- DroneBridge's API, so tools made for DroneBridge can manage this bridge too ------------------------------------

static String fixedReceiver() { return settings.receiverIp ? IPAddress(settings.receiverIp).toString() : String(); }

static void getInfo() {
  JsonDocument doc;
  esp_chip_info_t chip;
  esp_chip_info(&chip);
  int major = 0, minor = 0, patch = 0;
  sscanf(VERSION, "%d.%d.%d", &major, &minor, &patch);
  doc["firmware"] = "ardudeck-bridge";  // what tells it from a real DroneBridge
  doc["idf_version"] = esp_get_idf_version();
  doc["db_build_version"] = 1;
  doc["major_version"] = major;
  doc["minor_version"] = minor;
  doc["patch_version"] = patch;
  doc["maturity_version"] = "release";
  doc["esp_chip_model"] = (int)chip.model;
  doc["has_rf_switch"] = 0;
  doc["esp_mac"] = WiFi.macAddress();
#if ARDUINO_USB_CDC_ON_BOOT
  doc["serial_via_JTAG"] = 1;
#else
  doc["serial_via_JTAG"] = 0;
#endif
  sendJson(200, doc);
}

static void putUdpClients(JsonDocument &doc) {
  JsonArray list = doc["udp_clients"].to<JsonArray>();
  const uint32_t fixedIp = settings.receiverIp;
  if (fixedIp) list.add(fixedReceiver() + ":" + settings.receiverPort);
  for (int i = 0; i < MAX_UDP; ++i) {
    const uint32_t ip = status.udpIp[i];
    const uint16_t port = status.udpPort[i];
    if (ip && port && !(ip == fixedIp && port == settings.receiverPort)) list.add(IPAddress(ip).toString() + ":" + port);
  }
}

static void getStats() {
  JsonDocument doc;
  doc["read_bytes"] = status.bytesFromVehicle;
  doc["serial_dec_mav_msgs"] = status.fromVehicle;
  doc["tcp_connected"] = status.tcpClients;
  putUdpClients(doc);
  doc["udp_connected"] = doc["udp_clients"].size();
  doc["current_client_ip"] = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String();
  doc["esp_rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0;
  JsonArray stations = doc["connected_sta"].to<JsonArray>();
  wifi_sta_list_t list;
  if (status.apUp && esp_wifi_ap_get_sta_list(&list) == ESP_OK) {
    for (int i = 0; i < list.num; ++i) {
      char mac[18];
      macText(list.sta[i].mac, mac);
      JsonObject station = stations.add<JsonObject>();
      station["sta_mac"] = mac;
      station["sta_rssi"] = list.sta[i].rssi;
    }
  }
  // Beyond DroneBridge: whether the flight controller is heard.
  const uint32_t beat = status.lastHeartbeatMs;
  JsonObject fc = doc["vehicle"].to<JsonObject>();
  fc["live"] = beat && millis() - beat < 5000;
  fc["sysid"] = status.sysid;
  fc["baud"] = status.baud;
  fc["baud_found"] = status.baudFound;
  putCockpits(doc);
  sendJson(200, doc);
}

static void getClients() {
  JsonDocument doc;
  putUdpClients(doc);
  sendJson(200, doc);
}

static void putDroneBridgeSettings(JsonDocument &doc) {
  doc["ssid"] = settings.station ? settings.staSsid : settings.apSsid;
  doc["wifi_pass"] = "";  // never handed out; empty when saving means "keep"
  doc["ap_ip"] = "192.168.4.1";
  doc["ip_sta"] = "";
  doc["ip_sta_gw"] = "";
  doc["ip_sta_netmsk"] = "";
  doc["udp_client_ip"] = fixedReceiver();
  doc["wifi_hostname"] = "ardudeck-bridge";
  doc["esp32_mode"] = settings.station ? 2 : 1;
  doc["wifi_chan"] = settings.apChannel;
  doc["wifi_en_gn"] = 1;
  doc["ant_use_ext"] = 0;
  doc["baud"] = settings.baud;
  doc["gpio_tx"] = settings.tx;
  doc["gpio_rx"] = settings.rx;
  doc["gpio_rts"] = 0;
  doc["gpio_cts"] = 0;
  doc["rts_thresh"] = 64;
  doc["proto"] = 1;
  doc["trans_pack_size"] = 64;
  doc["serial_timeout"] = 50;
  doc["ltm_per_packet"] = 1;
  doc["radio_dis_onarm"] = 0;
  doc["udp_client_port"] = settings.receiverPort;
  doc["rep_rssi_dbm"] = 1;
}

static void getSettings() {
  JsonDocument doc;
  putDroneBridgeSettings(doc);
  putSettings(doc["ardudeck"].to<JsonObject>());
  sendJson(200, doc);
}

static const char *readReceiver(JsonObjectConst doc, Settings &next) {
  const char *ip = doc["udp_client_ip"] | "";
  const int port = doc["udp_client_port"] | (int)next.receiverPort;
  IPAddress address;
  if (ip[0] && !address.fromString(ip)) return "The UDP client's address is not valid.";
  if (port < 1 || port > 65535) return "The UDP port must be 1 to 65535.";
  next.receiverIp = ip[0] ? (uint32_t)address : 0;
  next.receiverPort = port;
  return nullptr;
}

static const char *applyDroneBridge(JsonObjectConst doc) {
  // Refuse what this bridge cannot do instead of saying it was saved.
  static const char *const fixed[] = {"ap_ip", "ip_sta", "ip_sta_gw", "ip_sta_netmsk", "wifi_hostname", "wifi_en_gn", "ant_use_ext",
    "gpio_rts", "gpio_cts", "rts_thresh", "proto", "trans_pack_size", "serial_timeout", "ltm_per_packet", "radio_dis_onarm", "rep_rssi_dbm"};
  static char problem[80];
  JsonDocument now;
  putDroneBridgeSettings(now);
  for (const char *key : fixed) {
    if (doc[key].isNull() || doc[key] == now[key]) continue;
    snprintf(problem, sizeof(problem), "The ArduDeck bridge has no setting \"%s\".", key);
    return problem;
  }
  Settings next = settings;
  const int mode = doc["esp32_mode"] | (settings.station ? 2 : 1);
  if (mode != 1 && mode != 2) return "The ArduDeck bridge can open its own network or join one, nothing else.";
  next.station = mode == 2;
  const char *pass = doc["wifi_pass"] | "";
  if (pass[0] && !validPassword(pass)) return "A Wi-Fi password has 8 to 63 characters.";
  if (next.station) {
    strlcpy(next.staSsid, doc["ssid"] | settings.staSsid, sizeof(next.staSsid));
    // Another network with no password given is an open one; the old password belongs to the old network.
    if (pass[0] || strcmp(next.staSsid, settings.staSsid)) strlcpy(next.staPass, pass, sizeof(next.staPass));
  } else {
    // Coming back from a joined network, its name is still in the form and must not become the bridge's own.
    const char *name = doc["ssid"] | settings.apSsid;
    if (!settings.station || strcmp(name, settings.staSsid)) strlcpy(next.apSsid, name, sizeof(next.apSsid));
    if (pass[0]) strlcpy(next.apPass, pass, sizeof(next.apPass));
  }
  next.apChannel = doc["wifi_chan"] | settings.apChannel;
  next.baud = doc["baud"] | settings.baud;
  next.tx = doc["gpio_tx"] | (int)settings.tx;
  next.rx = doc["gpio_rx"] | (int)settings.rx;
  if (!doc["udp_client_ip"].isNull() || !doc["udp_client_port"].isNull()) {
    if (const char *error = readReceiver(doc, next)) return error;
  }
  return applySettings(next);
}

/**
 * A web page from somewhere else cannot send this content type without asking first, and the bridge never allows it.
 * So it cannot change the bridge behind the user's back.
 */
static bool readBody(JsonDocument &doc) {
  if (!server.header("Content-Type").startsWith("application/json")) { sendResult("Send the settings as application/json."); return false; }
  if (deserializeJson(doc, server.arg("plain")) || !doc.is<JsonObject>()) { sendResult("The settings could not be read."); return false; }
  return true;
}

static void postSettings() {
  JsonDocument doc;
  if (!readBody(doc)) return;
  const char *error = doc["ardudeck"].is<JsonObject>() ? applyOwn(doc["ardudeck"])
    : server.hasHeader("X-Bridge") ? applyOwn(doc.as<JsonObjectConst>()) : applyDroneBridge(doc.as<JsonObjectConst>());
  sendResult(error);
  if (!error) restartAtMs = millis() + 800;
}

/** The receiver changes at once, without a restart. This bridge keeps one; a new one replaces it. */
static void setReceiver(uint32_t ip, uint16_t port, bool save) {
  settings.receiverIp = 0;
  settings.receiverPort = port;
  settings.receiverIp = ip;
  if (save) { prefs.putUInt("rcvIp", ip); prefs.putUShort("rcvPort", port); }
}

static void sendReceiverResult(const char *error) {
  JsonDocument doc;
  doc["status"] = error ? "error" : "success";
  doc["msg"] = error ? error : "Saved.";
  sendJson(error ? 400 : 200, doc);
}

static void postUdpClient() {
  JsonDocument doc;
  if (!readBody(doc)) return;
  Settings next = settings;
  const char *error = readReceiver(doc.as<JsonObjectConst>(), next);
  if (!error && !next.receiverIp) error = "Enter the UDP client's address.";
  if (!error) setReceiver(next.receiverIp, next.receiverPort, doc["save"] | true);
  sendReceiverResult(error);
}

static void clearUdpClients() {
  setReceiver(0, UDP_PORT, true);
  sendReceiverResult(nullptr);
}

static void postCockpits() {
  JsonDocument doc;
  if (!readBody(doc)) return;
  const char *remove = doc["remove"] | "";
  unsigned m[6];
  const char *error = nullptr;
  if (doc["pair"] | false) openPairing();
  else if (sscanf(remove, "%2x:%2x:%2x:%2x:%2x:%2x", &m[0], &m[1], &m[2], &m[3], &m[4], &m[5]) == 6) {
    uint8_t id[6];
    for (int i = 0; i < 6; ++i) id[i] = m[i];
    removeCockpit(id);
  } else error = "Send \"pair\": true, or \"remove\" with the id of a cockpit.";
  sendReceiverResult(error);
}

static void webTask(void *) {
  for (;;) {
    server.handleClient();
    delay(5);
  }
}

void startWeb() {
  static const char *headers[] = {"X-Bridge", "Content-Type"};
  server.collectHeaders(headers, 2);
  server.on("/", HTTP_GET, [] { server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/api/state", HTTP_GET, getState);
  server.on("/api/settings", HTTP_POST, postSettings);
  server.on("/api/settings", HTTP_GET, getSettings);
  server.on("/api/cockpits", HTTP_POST, postCockpits);
  server.on("/api/system/info", HTTP_GET, getInfo);
  server.on("/api/system/stats", HTTP_GET, getStats);
  server.on("/api/system/clients", HTTP_GET, getClients);
  server.on("/api/settings/clients/udp", HTTP_POST, postUdpClient);
  server.on("/api/settings/clients/clear_udp", HTTP_DELETE, clearUdpClients);
  server.onNotFound([] { server.send(404, "text/plain", "Not found"); });
  server.begin();
  // Own task, below the bridge: a slow browser must never hold up telemetry.
  xTaskCreate(webTask, "web", 8192, nullptr, 1, nullptr);
}
