// ArduDeck MAVLink Bridge: passes MAVLink between a flight controller's UART and ground stations on Wi-Fi.
#include <Arduino.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <errno.h>
#include <esp_task_wdt.h>
#include <lwip/sockets.h>
#include <ArduinoJson.h>
#include <cockpit_link.h>
#include "cockpits.h"
#include "mavlink_framer.h"
#include "screen.h"
#include "settings.h"
#include "status.h"

static const uint32_t BAUDS[] = {57600, 115200, 921600, 460800, 230400, 38400, 1500000, 19200};
static const uint32_t BAUD_TRY_MS = 2300;        // two heartbeats fit, one may be cut off by the switch
static const uint32_t BAUD_LOST_MS = 10000;      // bytes but no valid heartbeat for this long: search again
static const uint32_t CLIENT_TIMEOUT_MS = 15000;
static const uint32_t JOIN_TIMEOUT_MS = 20000;
static const uint32_t JOIN_RETRY_MS = 30000;
static const uint32_t FLUSH_MS = 5;
static const uint32_t ANNOUNCE_MS = 60000;
static const uint32_t FACTORY_RESET_MS = 5000;
static const size_t DATAGRAM = 1400;
static const int MAX_TCP = 4;

Status status;
volatile uint32_t restartAtMs = 0;

static HardwareSerial &vehicle = Serial1;
static WiFiUDP udp, sim;
static WiFiServer tcpServer(TCP_PORT, MAX_TCP);

struct UdpClient {
  IPAddress ip;
  uint16_t port = 0;  // 0 = free
  uint32_t seenMs = 0;
  bool cockpit = false;
};
struct TcpClient {
  WiFiClient socket;
  MavlinkFramer framer;
  uint8_t pending[DATAGRAM];  // tail of a partly sent block; a stream must not lose its middle
  size_t pendingLen = 0;
};
static UdpClient udpClients[MAX_UDP];
static TcpClient tcpClients[MAX_TCP];

static MavlinkFramer fromVehicle;
static uint8_t outgoing[DATAGRAM];
static size_t outgoingLen = 0;
static uint32_t outgoingSinceMs = 0;

// --- Flight controller port -------------------------------------------------

static uint8_t baudIndex = 0;
static uint32_t baudSinceMs = 0;
static uint32_t storedBaud = 0;
static uint32_t lastValidMs = 0;
static uint32_t bytesSinceValid = 0;

static void useBaud(uint32_t baud) {
  vehicle.updateBaudRate(baud);
  fromVehicle.reset();
  status.baud = baud;
  baudSinceMs = millis();
}

static void startVehiclePort() {
  vehicle.setRxBufferSize(8192);
  vehicle.setTxBufferSize(4096);
  storedBaud = prefs.getUInt("lastBaud", 0);
  const uint32_t baud = settings.baud ? settings.baud : storedBaud ? storedBaud : BAUDS[0];
  vehicle.begin(baud, SERIAL_8N1, settings.rx, settings.tx);
  status.baud = baud;
  status.baudFound = settings.baud != 0;
  baudSinceMs = lastValidMs = millis();
}

static void pollBaud() {
  if (settings.baud) return;
  const uint32_t now = millis();
  if (status.baudFound) {
    // A silent line is a flight controller without power, so the rate stays. Noise means the rate changed.
    if (now - lastValidMs > BAUD_LOST_MS && bytesSinceValid > 200) status.baudFound = false;
    else return;
  }
  if (now - baudSinceMs < BAUD_TRY_MS) return;
  if (BAUDS[baudIndex] == status.baud) baudIndex = (baudIndex + 1) % (sizeof(BAUDS) / sizeof(BAUDS[0]));
  useBaud(BAUDS[baudIndex]);
  baudIndex = (baudIndex + 1) % (sizeof(BAUDS) / sizeof(BAUDS[0]));
}

static void gotHeartbeat(const Heartbeat &hb) {
  lastValidMs = millis();
  bytesSinceValid = 0;
  if (!status.baudFound) {
    status.baudFound = true;
    if (storedBaud != status.baud) {
      storedBaud = status.baud;
      prefs.putUInt("lastBaud", storedBaud);
    }
  }
  // The flight controller also passes on heartbeats of its gimbal, camera or radio (autopilot 8) and of other ground stations (type 6).
  if (hb.autopilot == 8 || hb.type == 6) return;
  status.sysid = hb.sysid;
  status.type = hb.type;
  status.autopilot = hb.autopilot;
  status.lastHeartbeatMs = max(millis(), 1UL);
}

static void toVehicle(const uint8_t *data, size_t len) {
  // While the rate is still searched for, writing would only send noise.
  if (!status.baudFound) return;
  if ((size_t)vehicle.availableForWrite() < len) { ++status.dropped; return; }
  vehicle.write(data, len);
  ++status.toVehicle;
}

// --- Ground stations --------------------------------------------------------

static void sendUdp(const IPAddress &ip, uint16_t port, const uint8_t *data, size_t len) {
  if (!udp.beginPacket(ip, port)) { ++status.dropped; return; }
  udp.write(data, len);
  if (!udp.endPacket()) ++status.dropped;
}

/** Never waits: a ground station that walked out of range must not stop the others. */
static void sendTcp(TcpClient &c, const uint8_t *data, size_t len) {
  if (c.pendingLen) {
    const int sent = send(c.socket.fd(), c.pending, c.pendingLen, MSG_DONTWAIT);
    if (sent > 0) {
      c.pendingLen -= sent;
      memmove(c.pending, c.pending + sent, c.pendingLen);
    }
    if (c.pendingLen) { if (len) ++status.dropped; return; }
  }
  if (!len) return;
  const int sent = send(c.socket.fd(), data, len, MSG_DONTWAIT);
  if (sent < 0) {
    ++status.dropped;
    if (errno != EAGAIN && errno != EWOULDBLOCK && errno != ENOMEM) c.socket.stop();
    return;
  }
  c.pendingLen = len - sent;
  memcpy(c.pending, data + sent, c.pendingLen);
}

static void flushOutgoing() {
  if (!outgoingLen) return;
  // One address can be set to always get the telemetry, even if it never answers.
  const uint32_t fixedIp = settings.receiverIp;
  const uint16_t fixedPort = settings.receiverPort;
  bool known = fixedIp != 0;
  if (known) sendUdp(IPAddress(fixedIp), fixedPort, outgoing, outgoingLen);
  for (UdpClient &c : udpClients) {
    if (!c.port || (c.port == fixedPort && (uint32_t)c.ip == fixedIp)) continue;
    known |= !c.cockpit;  // a cockpit is nobody who could answer for a ground station
    sendUdp(c.ip, c.port, outgoing, outgoingLen);
  }
  // Nobody has answered yet: everyone on the network hears it, and the first reply tells who wants it.
  if (!known) {
    if (status.apUp && WiFi.softAPgetStationNum()) sendUdp(WiFi.softAPBroadcastIP(), UDP_PORT, outgoing, outgoingLen);
    if (WiFi.status() == WL_CONNECTED) sendUdp(WiFi.broadcastIP(), UDP_PORT, outgoing, outgoingLen);
  }
  for (TcpClient &c : tcpClients) if (c.socket) sendTcp(c, outgoing, outgoingLen);
  outgoingLen = 0;
}

static void queueFrame(const uint8_t *frame, size_t len) {
  if (outgoingLen + len > sizeof(outgoing)) flushOutgoing();
  if (!outgoingLen) outgoingSinceMs = millis();
  memcpy(outgoing + outgoingLen, frame, len);
  outgoingLen += len;
}

static UdpClient *rememberUdp(const IPAddress &ip, uint16_t port) {
  UdpClient *slot = nullptr;
  for (UdpClient &c : udpClients) {
    if (c.port == port && c.ip == ip) { c.seenMs = millis(); return &c; }
    if (!c.port && !slot) slot = &c;
  }
  if (!slot) return nullptr;
  slot->ip = ip;
  slot->port = port;
  slot->seenMs = millis();
  slot->cockpit = false;
  return slot;
}

/** Questions from cockpits go to whoever flies: the vehicle, or the simulator while there is none. */
void fromCockpit(const uint8_t *frame, size_t len) {
  if (!simLive()) { toVehicle(frame, len); return; }
  sim.beginPacket(sim.remoteIP(), sim.remotePort());
  sim.write(frame, len);
  sim.endPacket();
}

/** A cockpit on this Wi-Fi shows itself with its name, or with a plain heartbeat until it knows this is an ArduDeck bridge. */
static bool isCockpit(const uint8_t *packet, size_t len, const IPAddress &from, uint16_t port) {
  using namespace cockpitlink;
  Heartbeat hb;
  const bool introduced = ours(packet, len);
  if (!introduced && !(len >= 8 && MavlinkFramer::parseHeartbeat(packet, len, hb) && hb.compid == COCKPIT_COMPONENT && hb.autopilot == 8)) return false;
  if (UdpClient *c = rememberUdp(from, port)) c->cockpit = true;
  if (introduced) {
    char name[NAME_SIZE];
    nameOf(packet, len, name);
    wifiCockpitSeen(((const Header *)packet)->from, name);
  }
  const Hello answer = hello(ALIVE, introduced ? ((const Header *)packet)->from : nullptr, settings.apSsid);
  sendUdp(from, port, (const uint8_t *)&answer, sizeof(answer));
  return true;
}

static void pollUdp() {
  static uint8_t packet[1500];
  for (int i = 0; i < 16; ++i) {
    if (udp.parsePacket() <= 0) return;
    const int len = udp.read(packet, sizeof(packet));
    if (len <= 0) continue;
    const IPAddress from = udp.remoteIP();
    if (from == WiFi.softAPIP() || from == WiFi.localIP() || isCockpit(packet, len, from, udp.remotePort())) continue;
    if (packet[0] != 0xFD && packet[0] != 0xFE) continue;
    const UdpClient *c = rememberUdp(from, udp.remotePort());
    if (c && c->cockpit) fromCockpit(packet, len); else toVehicle(packet, len);
  }
}

/** ArduDeck can pass on a simulator's telemetry to try out the cockpits. Never next to a real vehicle. */
static void pollSim() {
  static uint8_t packet[1500];
  for (int i = 0; i < 16; ++i) {
    if (sim.parsePacket() <= 0) return;
    const int len = sim.read(packet, sizeof(packet));
    if (len <= 0 || fcLive()) continue;
    if (!cockpitlink::eachFrame(packet, len, [](const uint8_t *f, size_t n) { sendToCockpits(f, n); })) continue;
    status.lastSimMs = max(millis(), 1UL);
    for (const UdpClient &c : udpClients) if (c.port && c.cockpit) sendUdp(c.ip, c.port, packet, len);
  }
}

static void pollTcp() {
  if (tcpServer.hasClient()) {
    WiFiClient incoming = tcpServer.available();
    TcpClient *slot = nullptr;
    for (TcpClient &c : tcpClients) if (!c.socket.connected()) { slot = &c; break; }
    if (slot) {
      slot->socket.stop();
      slot->socket = incoming;
      slot->socket.setNoDelay(true);
      slot->framer.reset();
      slot->pendingLen = 0;
    } else incoming.stop();
  }
  uint8_t chunk[512];
  uint8_t count = 0;
  for (TcpClient &c : tcpClients) {
    if (!c.socket) continue;
    if (!c.socket.connected()) { c.socket.stop(); continue; }
    ++count;
    // Whole frames only, so two ground stations never mix their bytes on the wire.
    const int waiting = c.socket.available();
    if (waiting > 0) {
      const int n = c.socket.read(chunk, min((size_t)waiting, sizeof(chunk)));
      if (n > 0) c.framer.feed(chunk, n, [](const uint8_t *f, size_t len, const Heartbeat *) { toVehicle(f, len); });
    }
    if (c.pendingLen) sendTcp(c, nullptr, 0);
  }
  status.tcpClients = count;
}

static void expireUdp() {
  uint8_t count = 0;
  for (UdpClient &c : udpClients) {
    if (!c.port) continue;
    if (millis() - c.seenMs > CLIENT_TIMEOUT_MS) c.port = 0;
    else if (!c.cockpit) ++count;
  }
  for (int i = 0; i < MAX_UDP; ++i) {
    const bool station = udpClients[i].port && !udpClients[i].cockpit;
    status.udpPort[i] = station ? udpClients[i].port : 0;
    status.udpIp[i] = station ? (uint32_t)udpClients[i].ip : 0;
  }
  status.udpClients = count;
}

// --- Wi-Fi ------------------------------------------------------------------

static uint32_t joinSinceMs = 0;

static void startAp() {
  WiFi.mode(settings.station ? WIFI_AP_STA : WIFI_AP);
  status.apUp = WiFi.softAP(settings.apSsid, settings.apPass, settings.apChannel, 0, MAX_UDP + 2);
}

static void startWifi() {
  WiFi.persistent(false);
  WiFi.setHostname("ardudeck-bridge");
  if (settings.station) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(settings.staSsid, settings.staPass[0] ? settings.staPass : nullptr);
    joinSinceMs = millis();
  } else startAp();
  WiFi.setSleep(false);
  if (settings.lowPower) WiFi.setTxPower(WIFI_POWER_8_5dBm);
  udp.begin(UDP_PORT);
  sim.begin(SIM_PORT);
  tcpServer.begin();
  tcpServer.setNoDelay(true);
  if (MDNS.begin("ardudeck-bridge")) MDNS.addService("http", "tcp", 80);
}

static void pollWifi() {
  if (!settings.station) return;
  if (WiFi.status() == WL_CONNECTED) {
    joinSinceMs = millis();
    if (status.apUp && !WiFi.softAPgetStationNum()) {
      status.apUp = false;
      WiFi.softAPdisconnect(true);
    }
    return;
  }
  if (!status.apUp && millis() - joinSinceMs > JOIN_TIMEOUT_MS) {
    startAp();
    joinSinceMs = millis();
  } else if (status.apUp && millis() - joinSinceMs > JOIN_RETRY_MS) {
    joinSinceMs = millis();
    // Searching for the network interrupts the bridge's own one, so not while somebody is on it.
    if (!WiFi.softAPgetStationNum()) WiFi.begin(settings.staSsid, settings.staPass[0] ? settings.staPass : nullptr);
    else WiFi.disconnect(false, false);
  }
}

// --- LED, button, USB -------------------------------------------------------

/** A pin the screen uses belongs to the screen alone: on the ESP32 the board's LED sits on its DC line. */
static bool ledFree() { return settings.led >= 0 && !(settings.screen && screenPin(settings.led)); }

/** Fast blink: nothing from the flight controller. Slow blink: flight controller, nobody listening. On: both. */
static void pollLed() {
  if (!ledFree()) return;
  const uint32_t now = millis();
  const bool fc = fcLive() || simLive();
  const bool gcs = status.udpClients || status.tcpClients || liveCockpits();
  const bool on = fc ? gcs || now % 1000 < 500 : now % 200 < 100;
  digitalWrite(settings.led, on != settings.ledLow);
}

static void pollButton() {
  static uint32_t downSinceMs = 0;
  if (digitalRead(BRIDGE_BUTTON) == HIGH) { downSinceMs = 0; return; }
  if (!downSinceMs) downSinceMs = max(millis(), 1UL);
  else if (millis() - downSinceMs > FACTORY_RESET_MS) {
    prefs.clear();
    ESP.restart();
  }
}

/** ArduDeck reads this line over USB after flashing. Only the factory password is ever printed, never the user's own. */
static void announce() {
  static uint32_t nextMs = 0;
  if (millis() > ANNOUNCE_MS || millis() < nextMs) return;
  nextMs = millis() + 2000;
  const bool factory = status.apUp && !strcmp(settings.apPass, DEFAULT_PASSWORD);
  char line[160];
  const int len = snprintf(line, sizeof(line), "\n#BRIDGE ver=%s ip=%s tx=%d rx=%d pass=%s ssid=%s\n", VERSION,
                           (status.apUp ? WiFi.softAPIP() : WiFi.localIP()).toString().c_str(), settings.tx, settings.rx,
                           factory ? DEFAULT_PASSWORD : "", status.apUp ? settings.apSsid : settings.staSsid);
  // Room first: on native USB with no program listening, a full buffer would make this wait.
  if (Serial.availableForWrite() >= len) Serial.write(line, len);
#if ARDUINO_USB_CDC_ON_BOOT
  if (settings.rx != RX && settings.tx != TX) Serial0.write(line, len);
#endif
}

/** The same answer ArduDeck's display and cockpit boards give. */
static void sendHello() {
  char mac[18];
  uint8_t id[6];
  esp_read_mac(id, ESP_MAC_WIFI_STA);
  snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X", id[0], id[1], id[2], id[3], id[4], id[5]);
  JsonDocument doc;
  doc["fw"] = "ardudeck-bridge";
  doc["ver"] = VERSION;
  doc["chip"] = ESP.getChipModel();
  doc["mac"] = mac;
  doc["name"] = settings.apSsid;
  JsonArray screens = doc["screens"].to<JsonArray>();
  if (settings.screen) {
    JsonObject screen = screens.add<JsonObject>();
    screen["chip"] = "gc9a01";
    screen["w"] = screen["h"] = 240;
    screen["shows"].to<JsonArray>().add("status");
  }
  doc["screen"] = settings.screen;
  doc["live"] = fcLive() ? "fc" : simLive() ? "sim" : "none";
  doc["ip"] = (status.apUp ? WiFi.softAPIP() : WiFi.localIP()).toString();
  doc["ssid"] = status.apUp ? settings.apSsid : settings.staSsid;
  doc["cockpits"] = liveCockpits();
  String line = "\n#AD ";
  serializeJson(doc, line);
  line += '\n';
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxTimeoutMs(100);  // somebody asked, so somebody reads
#endif
  Serial.write((const uint8_t *)line.c_str(), line.length());
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxTimeoutMs(0);
#endif
}

static void pollUsb() {
  static char line[32];
  static size_t length = 0;
  while (Serial.available()) {
    const char c = Serial.read();
    if (c != '\n' && c != '\r') { if (length < sizeof(line) - 1) line[length] = c; ++length; continue; }
    const bool whole = length < sizeof(line);
    line[whole ? length : 0] = '\0';
    length = 0;
    if (!strcmp(line, "#AD HELLO")) sendHello();
    else if (!whole || !strncmp(line, "#AD ", 4)) Serial.print("\n#AD ERR unknown command\n");
  }
}

/** Cockpits on Wi-Fi get the same packets as the ground stations, so with one of them nothing is held back. */
static bool onlyForCockpits(const uint8_t *frame) {
  if (!cockpitlink::answersCockpit(frame)) return false;
  for (const UdpClient &c : udpClients) if (c.port && c.cockpit) return false;
  return true;
}

void setup() {
  prefs.begin("bridge", false);
  loadSettings();
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxTimeoutMs(0);
  if (settings.rx != RX && settings.tx != TX) Serial0.begin(115200);
#endif
  pinMode(BRIDGE_BUTTON, INPUT_PULLUP);
  if (ledFree()) pinMode(settings.led, OUTPUT);
  startVehiclePort();
  startWifi();
  startCockpits();
  startWeb();
  pollUsb();
  startScreen();
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  const esp_task_wdt_config_t watchdog = {.timeout_ms = 15000, .idle_core_mask = 0, .trigger_panic = true};
  esp_task_wdt_reconfigure(&watchdog);
#else
  esp_task_wdt_init(15, true);
#endif
  esp_task_wdt_add(nullptr);
}

void loop() {
  esp_task_wdt_reset();
  uint8_t chunk[512];
  for (int i = 0; i < 8; ++i) {
    const int waiting = vehicle.available();
    if (waiting <= 0) break;
    const size_t n = vehicle.read(chunk, min((size_t)waiting, sizeof(chunk)));
    bytesSinceValid += n;
    status.bytesFromVehicle += n;
    fromVehicle.feed(chunk, n, [](const uint8_t *f, size_t len, const Heartbeat *hb) {
      if (hb) gotHeartbeat(*hb);
      if (!status.baudFound) return;
      ++status.fromVehicle;
      sendToCockpits(f, len);
      if (!onlyForCockpits(f)) queueFrame(f, len);
    });
  }
  if (outgoingLen && millis() - outgoingSinceMs >= FLUSH_MS) flushOutgoing();
  pollUsb();
  pollUdp();
  pollSim();
  pollTcp();
  pollCockpits();
  expireUdp();
  pollBaud();
  pollWifi();
  pollScreen();
  pollLed();
  pollButton();
  announce();
  if (restartAtMs && (int32_t)(millis() - restartAtMs) >= 0) ESP.restart();
  delay(1);
}
