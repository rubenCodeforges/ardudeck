#pragma once
// Link between the ArduDeck MAVLink Bridge and FPV Cockpit boards: ESP-NOW, so no network and no password. Used by both
// firmwares. A cockpit can read telemetry and ask for what it shows, nothing else, so a stranger's board is no danger.
#include <Arduino.h>
#include <WiFi.h>
#include <esp_idf_version.h>
#include <esp_mac.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <stddef.h>

namespace cockpitlink {

/**
 * Cockpit: FIND (who takes a new cockpit?), PAIR, then ALIVE every second. Bridge: OFFER, ALIVE, or UNKNOWN to a
 * cockpit it has not paired. DATA carries whole MAVLink frames, both ways.
 */
enum Type : uint8_t { FIND = 1, OFFER, PAIR, ALIVE, UNKNOWN, DATA };
static const uint8_t MAGIC[3] = {'A', 'D', 1};  // the last one is the version
static const size_t NAME_SIZE = 24, MAX_PACKET = 250;
static const int8_t PAIRING_RSSI = -70;          // new pairs only form close by
static const uint8_t COCKPIT_COMPONENT = 157;    // MAV_COMP_ID_OSD, with the aircraft's own system number
static const uint16_t WIFI_PORT = 14551;         // cockpits on Wi-Fi listen here: away from the broadcasts on 14550
static const uint32_t LOST_MS = 4000;

struct __attribute__((packed)) Header {
  uint8_t magic[3], type;
  uint8_t from[6], to[6];  // factory MAC of either board; all zero = anyone
};
struct __attribute__((packed)) Hello {
  Header head;
  uint8_t channel;  // the sender's: neighbouring channels overhear each other
  char name[NAME_SIZE];
};
static const size_t MAX_DATA = MAX_PACKET - sizeof(Header);

struct Packet {
  uint8_t mac[6], len;
  int8_t rssi;  // 0 = not known
  uint8_t data[MAX_PACKET];
};

static QueueHandle_t packets = nullptr;

static inline const uint8_t *ownId() {
  static uint8_t id[6];
  static bool ready = false;
  if (!ready) ready = esp_efuse_mac_get_default(id) == ESP_OK;
  return id;
}

static inline bool ours(const uint8_t *data, size_t len) { return len >= sizeof(Header) && !memcmp(data, MAGIC, sizeof(MAGIC)); }

static inline Hello hello(Type type, const uint8_t *to, const char *name) {
  Hello h = {};
  memcpy(h.head.magic, MAGIC, sizeof(MAGIC));
  h.head.type = type;
  memcpy(h.head.from, ownId(), 6);
  if (to) memcpy(h.head.to, to, 6);
  h.channel = WiFi.channel();
  strlcpy(h.name, name, sizeof(h.name));
  return h;
}
/** The name in a hello; what a stranger sends need not end or be text. */
static inline void nameOf(const uint8_t *data, size_t len, char out[NAME_SIZE]) {
  size_t n = 0;
  for (size_t i = offsetof(Hello, name); i < len && n < NAME_SIZE - 1 && data[i]; ++i) if (data[i] >= 0x20 && data[i] < 0x7F) out[n++] = data[i];
  out[n] = '\0';
}

static inline void arrived(const uint8_t *mac, int rssi, const uint8_t *data, int len) {
  if (len <= 0 || len > (int)MAX_PACKET || !ours(data, len) || !packets) return;
  Packet p;
  memcpy(p.mac, mac, 6);
  p.len = len;
  p.rssi = rssi < 0 && rssi > -110 ? rssi : 0;
  memcpy(p.data, data, len);
  xQueueSend(packets, &p, 0);
}
#if ESP_IDF_VERSION_MAJOR >= 5
static void onReceive(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  arrived(info->src_addr, info->rx_ctrl ? info->rx_ctrl->rssi : 0, data, len);
}
#else
static void onReceive(const uint8_t *mac, const uint8_t *data, int len) {
  // This version does not hand out the signal strength, but it lies in front of the 39 bytes of frame header.
  const wifi_promiscuous_pkt_t *raw = (const wifi_promiscuous_pkt_t *)(data - 39 - sizeof(wifi_pkt_rx_ctrl_t));
  arrived(mac, raw->rx_ctrl.rssi, data, len);
}
#endif

/** Wi-Fi must be on already. */
static inline bool start() {
  if (!packets) packets = xQueueCreate(16, sizeof(Packet));
  return packets && esp_now_init() == ESP_OK && esp_now_register_recv_cb(onReceive) == ESP_OK;
}
static inline void stop() {
  esp_now_deinit();
  if (packets) xQueueReset(packets);
}

/** Sends to one board, or to everyone in range without an address. */
static inline bool send(const uint8_t *mac, wifi_interface_t through, const void *data, size_t len) {
  static const uint8_t EVERYONE[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, mac ? mac : EVERYONE, 6);
  peer.ifidx = through;
  esp_now_peer_info_t known;
  if (!esp_now_is_peer_exist(peer.peer_addr)) { if (esp_now_add_peer(&peer) != ESP_OK) return false; }
  else if (esp_now_get_peer(peer.peer_addr, &known) == ESP_OK && known.ifidx != through) esp_now_mod_peer(&peer);
  return esp_now_send(peer.peer_addr, (const uint8_t *)data, len) == ESP_OK;
}

/** Collects whole frames into packets. */
struct Batch {
  uint8_t bytes[MAX_PACKET];
  size_t len = 0;  // of the frames
  uint32_t sinceMs = 0;
  bool fits(size_t n) const { return len + n <= MAX_DATA; }
  void add(const uint8_t *frame, size_t n) {
    if (!len) sinceMs = millis();
    memcpy(bytes + sizeof(Header) + len, frame, n);
    len += n;
  }
  /** The packet for this board. */
  size_t packet(const uint8_t *to) {
    const Hello h = hello(DATA, to, "");
    memcpy(bytes, &h.head, sizeof(Header));
    return sizeof(Header) + len;
  }
};

// --- What may pass ------------------------------------------------------------

struct Frame { uint32_t id; const uint8_t *payload; size_t len; };
/** Looks into a whole MAVLink frame. */
static inline Frame look(const uint8_t *f) {
  const bool v2 = f[0] == 0xFD;
  return {v2 ? f[7] | (uint32_t)f[8] << 8 | (uint32_t)f[9] << 16 : f[5], f + (v2 ? 10 : 6), f[1]};
}

/** Calls use(frame, length) for each MAVLink frame of a packet, which always holds whole ones. Returns how many. */
template <typename F> static int eachFrame(const uint8_t *data, size_t len, F use) {
  int n = 0;
  while (len >= 8 && (data[0] == 0xFD || data[0] == 0xFE)) {
    const size_t size = data[0] == 0xFE ? 8 + data[1] : 12 + data[1] + (data[2] & 1 ? 13 : 0);
    if (size > len) break;
    use(data, size);
    ++n;
    data += size;
    len -= size;
  }
  return n;
}

/** Only questions: parameter, mission, and how often a message is sent. */
static inline bool mayAsk(const uint8_t *frame) {
  const Frame f = look(frame);
  return f.id == 20 || f.id == 43 || f.id == 51 || (f.id == 76 && f.len >= 30 && (f.payload[28] | f.payload[29] << 8) == 511);
}

/** Telemetry a cockpit draws. The rest would only fill the air. */
static inline bool wantedByCockpit(const uint8_t *frame) {
  const Frame f = look(frame);
  if (f.id == 22) {  // of a whole parameter list only the few it reads
    static const char *const NAMES[] = {"SERVO", "AIRSPEED_M", "ARSPD_FBW_", "FW_AIRSPD_"};
    for (const char *n : NAMES) if (f.len >= 8 + strlen(n) && !memcmp(f.payload + 8, n, strlen(n))) return true;
    return false;
  }
  static const uint16_t IDS[] = {0, 1, 24, 27, 30, 33, 36, 42, 44, 62, 65, 73, 74, 105, 124, 132, 147, 168, 180, 193, 230, 231, 242, 246, 253, 263, 330};
  for (uint16_t id : IDS) if (f.id == id) return true;
  return false;
}

/** An answer to a cockpit's question. Ground stations did not ask for it. */
static inline bool answersCockpit(const uint8_t *frame) {
  const Frame f = look(frame);
  const size_t at = f.id == 44 ? 3 : f.id == 73 ? 33 : f.id == 77 ? 9 : 0;  // where the target component is
  return at && f.len > at && f.payload[at] == COCKPIT_COMPONENT;
}

}  // namespace cockpitlink
