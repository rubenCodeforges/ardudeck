#include "network.h"
#include <ArduinoJson.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <ardupilotmega/mavlink.h>
#include <cockpit_link.h>
#include <errno.h>
#include <fcntl.h>
#include <lwip/sockets.h>
#include "telemetry.h"

static const uint16_t MAVLINK_PORT = 14550, SETTINGS_PORT = 14560;
enum State : uint8_t { OFF, JOINING, NO_NETWORK, WRONG_PASSWORD, NO_IP, CONNECTED };

static NetworkSettings net;
static volatile State state = OFF;
static volatile uint32_t associatedMs = 0;
static WiFiUDP telemetry, settingsPort;
static bool socketsOpen = false;
static int tcp = -1;
static bool tcpOpen = false;
static uint32_t tcpSinceMs = 0, introducedMs = 0;
static bool ardudeckBridge = false;  // it has answered as one

static void closeTcp() {
  if (tcp >= 0) close(tcp);
  tcp = -1;
  tcpOpen = false;
  tcpSinceMs = millis();
}

static void closeSockets() {
  telemetry.stop();
  settingsPort.stop();
  closeTcp();
  socketsOpen = false;
}

static void onEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED) { state = JOINING; associatedMs = millis(); }
  else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) state = CONNECTED;
  else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    const uint8_t reason = info.wifi_sta_disconnected.reason;
    associatedMs = 0;
    state = reason == 201 || (reason >= 210 && reason <= 212) ? NO_NETWORK : reason == 15 || reason == 202 || reason == 204 ? WRONG_PASSWORD : JOINING;
  }
}

void useNetwork(const NetworkSettings &settings) {
  static bool listening = false;
  if (!listening) { listening = true; WiFi.persistent(false); WiFi.onEvent(onEvent); }
  const bool wanted = settings.ssid[0] && !settings.off, had = net.ssid[0] && !net.off;
  const bool same = !strcmp(net.ssid, settings.ssid) && !strcmp(net.pass, settings.pass) && net.bridge == settings.bridge;
  if (strcmp(net.tcpHost, settings.tcpHost) || net.tcpPort != settings.tcpPort) closeTcp();
  net = settings;
  if (wanted == had && (same || !wanted)) return;
  closeSockets();
  if (!wanted) { WiFi.mode(WIFI_OFF); state = OFF; return; }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);  // power saving holds packets back for up to a few hundred ms
  WiFi.disconnect(false, false);
  // Full power peaks above what a board on a model's 5 V line can supply next to its screens.
  WiFi.setTxPower(WIFI_POWER_11dBm);
  state = JOINING;
  associatedMs = 0;
  WiFi.begin(net.ssid, net.pass);
}

/** The bridge sends to whoever it has heard, so this board speaks up every second. */
static void introduce() {
  if (millis() - introducedMs < 1000) return;
  introducedMs = millis();
  if (ardudeckBridge) {
    const cockpitlink::Hello h = cockpitlink::hello(cockpitlink::ALIVE, nullptr, net.name);
    sendToWifiBridge((const uint8_t *)&h, sizeof(h));
    return;
  }
  const uint8_t vehicle = vehicleOn(SOURCE_BRIDGE);
  mavlink_message_t msg;
  uint8_t bytes[MAVLINK_MAX_PACKET_LEN];
  mavlink_msg_heartbeat_pack(vehicle ? vehicle : 1, MAV_COMP_ID_OSD, &msg, MAV_TYPE_OSD, MAV_AUTOPILOT_INVALID, 0, 0, MAV_STATE_ACTIVE);
  sendToWifiBridge(bytes, mavlink_msg_to_send_buffer(bytes, &msg));
}

void sendToWifiBridge(const uint8_t *data, size_t len) {
  if (!net.bridge || !socketsOpen) return;
  IPAddress to;
  if (!net.bridgeHost[0] || !to.fromString(net.bridgeHost)) to = WiFi.gatewayIP();
  if (!telemetry.beginPacket(to, net.bridgePort)) return;
  telemetry.write(data, len);
  telemetry.endPacket();
}

/** Connects in the background: waiting for an address that does not answer would freeze the horizon. */
static void pollTcp() {
  if (!net.tcpHost[0]) return;
  if (tcp < 0) {
    if (millis() - tcpSinceMs < 3000) return;
    tcpSinceMs = millis();
    IPAddress ip;
    if (!ip.fromString(net.tcpHost)) return;
    tcp = socket(AF_INET, SOCK_STREAM, 0);
    if (tcp < 0) return;
    fcntl(tcp, F_SETFL, O_NONBLOCK);
    sockaddr_in to = {};
    to.sin_family = AF_INET;
    to.sin_port = htons(net.tcpPort);
    to.sin_addr.s_addr = (uint32_t)ip;
    if (connect(tcp, (sockaddr *)&to, sizeof(to)) < 0 && errno != EINPROGRESS) closeTcp();
    return;
  }
  uint8_t bytes[256];
  for (int i = 0; i < 8; ++i) {
    const int got = recv(tcp, bytes, sizeof(bytes), MSG_DONTWAIT);
    if (got > 0) { tcpOpen = true; tcpSinceMs = millis(); for (int k = 0; k < got; ++k) feedMavlink(SOURCE_NET, bytes[k], 1); continue; }
    const bool waiting = got < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINPROGRESS || errno == ENOTCONN);
    if (!waiting || millis() - tcpSinceMs > 10000) closeTcp();
    return;
  }
}

void pollNetwork(void (*command)(const char *line, Print &answer)) {
  if (!net.ssid[0] || net.off) return;
  if (state != CONNECTED) {
    if (associatedMs && millis() - associatedMs > 10000) state = NO_IP;
    if (socketsOpen) closeSockets();
    return;
  }
  if (!socketsOpen) { telemetry.begin(net.bridge ? cockpitlink::WIFI_PORT : MAVLINK_PORT); ardudeckBridge = false; settingsPort.begin(SETTINGS_PORT); socketsOpen = true; }
  uint8_t bytes[512];
  for (int i = 0; i < 12 && telemetry.parsePacket() > 0; ++i) {
    int got;
    while ((got = telemetry.read(bytes, sizeof(bytes))) > 0) {
      if (net.bridge && cockpitlink::ours(bytes, got)) { ardudeckBridge = true; continue; }
      for (int k = 0; k < got; ++k) feedMavlink(net.bridge ? SOURCE_BRIDGE : SOURCE_NET, bytes[k], 0);
    }
  }
  if (net.bridge) introduce();
  pollTcp();
  const int size = settingsPort.parsePacket();
  if (size <= 0) return;
  static char line[64];
  const int got = settingsPort.read(line, sizeof(line) - 1);
  line[got > 0 ? got : 0] = '\0';
  line[strcspn(line, "\r\n")] = '\0';
  // Anyone on the network can write here, so it only says who it is. Settings go over USB.
  const bool hello = !strcmp(line, "#AD HELLO");
  if (!hello && strncmp(line, "#AD ", 4)) return;
  settingsPort.beginPacket(settingsPort.remoteIP(), settingsPort.remotePort());
  if (hello) command("HELLO", settingsPort);
  else settingsPort.println("#AD ERR this needs USB");
  settingsPort.endPacket();
}

const char *networkState() {
  static const char *const names[] = {"off", "joining", "no_network", "wrong_password", "no_ip", "connected"};
  return names[state];
}

void scanNetworks(Print &answer) {
  const bool wasOff = WiFi.getMode() == WIFI_OFF;
  if (wasOff) WiFi.mode(WIFI_STA);
  const int found = WiFi.scanNetworks(false, true, false, 120);  // strongest first
  JsonDocument doc;
  JsonArray list = doc["networks"].to<JsonArray>();
  for (int i = 0; i < found && list.size() < 12; ++i) {
    if (!WiFi.SSID(i).length()) continue;
    JsonObject n = list.add<JsonObject>();
    n["ssid"] = WiFi.SSID(i);
    n["rssi"] = WiFi.RSSI(i);
    n["channel"] = WiFi.channel(i);
    n["secured"] = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
  }
  WiFi.scanDelete();
  if (wasOff) WiFi.mode(WIFI_OFF);
  answer.print("#AD ");
  serializeJson(doc, answer);
  answer.println();
}
