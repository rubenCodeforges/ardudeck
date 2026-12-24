#include "bridge.h"
#include <Preferences.h>
#include <cockpit_link.h>
#include "network.h"
#include "telemetry.h"

using namespace cockpitlink;
static const uint32_t CHANNEL_MS = 60, ALIVE_MS = 1000;
static const int CHANNELS = 13;
extern Preferences prefs;

struct Bridge { uint8_t id[6]; char name[NAME_SIZE]; uint8_t channel; };
static bool on = false, paired = false;
static char ownName[NAME_SIZE] = "";
static Bridge bridge = {};
static uint8_t mac[6] = {};
static int8_t rssi = 0;
static uint32_t heardMs = 0, askedMs = 0;  // heardMs 0 = not found
static int channel = 0;
static struct { Bridge bridge; int8_t rssi; bool any; } best;

static bool found() { return heardMs && millis() - heardMs < LOST_MS; }

static void say(Type type, const uint8_t *to) {
  const Hello h = hello(type, to, ownName);
  send(nullptr, WIFI_IF_STA, &h, sizeof(h));
}

static void tune(int to) {
  channel = to;
  esp_wifi_set_channel(to, WIFI_SECOND_CHAN_NONE);
}

void useBridge(bool wanted, const char *name) {
  strlcpy(ownName, name, sizeof(ownName));
  if (wanted == on) return;
  on = wanted;
  heardMs = 0;
  best.any = false;
  if (!on) { stop(); WiFi.mode(WIFI_OFF); return; }
  paired = prefs.isKey("bridge") && prefs.getBytes("bridge", &bridge, sizeof(bridge)) == sizeof(bridge);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  // Full power peaks above what a board on a model's 5 V line can supply next to its screens.
  WiFi.setTxPower(WIFI_POWER_11dBm);
  start();
  channel = paired ? bridge.channel - 1 : 0;
}

void pairAgain() {
  prefs.remove("bridge");
  paired = false;
  heardMs = 0;
  best.any = false;
  channel = 0;
}

static void handle(const Packet &p) {
  const Header &h = *(const Header *)p.data;
  if (memcmp(h.to, ownId(), 6)) return;
  const bool mine = paired && !memcmp(h.from, bridge.id, 6);
  if (h.type == DATA) {
    if (!mine) return;
    heardMs = max(millis(), 1UL);
    if (p.rssi) rssi = p.rssi;
    for (int i = sizeof(Header); i < p.len; ++i) feedMavlink(SOURCE_BRIDGE, p.data[i]);
    return;
  }
  if (p.len < sizeof(Hello)) return;
  Bridge from = {};
  memcpy(from.id, h.from, 6);
  nameOf(p.data, p.len, from.name);
  from.channel = constrain(((const Hello *)p.data)->channel, 1, CHANNELS);
  if (h.type == OFFER && !paired) {
    // The nearest one counts, once all channels were heard.
    if (!best.any || p.rssi > best.rssi) { best.bridge = from; best.rssi = p.rssi; best.any = true; }
  } else if (h.type == ALIVE && (mine || (!paired && best.any && !memcmp(h.from, best.bridge.id, 6)))) {
    if (!paired || memcmp(&from, &bridge, sizeof(from))) prefs.putBytes("bridge", &from, sizeof(from));
    paired = true;
    bridge = from;
    best.any = false;
    memcpy(mac, p.mac, 6);
    rssi = p.rssi;
    heardMs = max(millis(), 1UL);
    if (channel != from.channel) tune(from.channel);
  } else if (h.type == UNKNOWN && mine) {
    // The bridge was set up anew. It takes this board back while its pairing is open.
    // Not at once again: a refusal is answered the same way.
    static uint32_t triedMs = 0;
    if (millis() - triedMs < 500) return;
    triedMs = millis();
    if (channel != from.channel) tune(from.channel);
    say(PAIR, bridge.id);
    askedMs = triedMs;  // stays on this channel for the answer
  }
}

void pollBridge() {
  if (!on) return;
  Packet p;
  for (int i = 0; i < 16 && xQueueReceive(packets, &p, 0) == pdTRUE; ++i) handle(p);
  const uint32_t now = millis();
  if (now - askedMs < (found() ? ALIVE_MS : CHANNEL_MS)) return;
  askedMs = now;
  if (found()) { say(ALIVE, bridge.id); return; }
  heardMs = 0;
  // One channel after the other; the bridge answers on its own.
  if (channel >= CHANNELS) {
    if (!paired && best.any) {
      static int tries = 0;
      tune(best.bridge.channel);
      say(PAIR, best.bridge.id);
      channel = CHANNELS;  // stays here for the answer
      if (++tries < 5) return;
      tries = 0;
      best.any = false;
    }
    channel = 0;
  }
  tune(channel + 1);
  if (paired) say(ALIVE, bridge.id); else say(FIND, nullptr);
}

void sendToBridge(const uint8_t *data, size_t len) {
  if (!on) { sendToWifiBridge(data, len); return; }
  static Batch batch;
  if (!found() || len > MAX_DATA) return;
  batch.len = 0;
  batch.add(data, len);
  const size_t whole = batch.packet(bridge.id);
  send(mac, WIFI_IF_STA, batch.bytes, whole);
}

BridgeState bridgeState() {
  BridgeState s = {"off", "", "", 0};
  if (!on) return s;
  s.state = found() ? "connected" : paired ? "searching" : "looking";
  if (!paired) return s;
  strlcpy(s.name, bridge.name, sizeof(s.name));
  snprintf(s.id, sizeof(s.id), "%02X:%02X:%02X:%02X:%02X:%02X", bridge.id[0], bridge.id[1], bridge.id[2], bridge.id[3], bridge.id[4], bridge.id[5]);
  if (found()) s.rssi = rssi;
  return s;
}
