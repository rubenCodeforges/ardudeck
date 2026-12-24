#include "cockpits.h"
#include <cockpit_link.h>
#include "settings.h"
#include "status.h"

using namespace cockpitlink;
static const uint32_t PAIRING_MS = 120000, FIRST_PAIRING_MS = 300000;  // open for the first one after every start
static const uint32_t FLUSH_MS = 5;

struct Cockpit {
  uint8_t id[6] = {}, mac[6] = {};
  char name[NAME_SIZE] = "";
  uint32_t seenMs = 0;  // 0 = not since the start
  int8_t rssi = 0;
  bool used = false;
  bool live() const { return used && seenMs && millis() - seenMs < LOST_MS; }
};
struct Stored { uint8_t id[6]; char name[NAME_SIZE]; };

static Cockpit paired[MAX_COCKPITS], onWifi[MAX_COCKPITS];
static SemaphoreHandle_t lock = xSemaphoreCreateMutex();
struct Locked {
  Locked() { xSemaphoreTake(lock, portMAX_DELAY); }
  ~Locked() { xSemaphoreGive(lock); }
};
static volatile uint32_t pairingUntilMs = 0;  // 0 = closed
static volatile bool listChanged = false;     // stored by the bridge loop
static bool started = false;
static Batch batch;

static Cockpit *find(Cockpit *list, const uint8_t *id) {
  for (int i = 0; i < MAX_COCKPITS; ++i) if (list[i].used && !memcmp(list[i].id, id, 6)) return &list[i];
  return nullptr;
}
static Cockpit *freePlace(Cockpit *list) {
  for (int i = 0; i < MAX_COCKPITS; ++i) if (!list[i].used) return &list[i];
  return nullptr;
}

static void store() {
  Stored list[MAX_COCKPITS] = {};
  int count = 0;
  {
    Locked l;
    for (const Cockpit &c : paired) if (c.used) { memcpy(list[count].id, c.id, 6); strlcpy(list[count++].name, c.name, NAME_SIZE); }
  }
  if (count) prefs.putBytes("cockpits", list, count * sizeof(Stored)); else prefs.remove("cockpits");
}

static wifi_interface_t through() { return status.apUp ? WIFI_IF_AP : WIFI_IF_STA; }

void startCockpits() {
  Stored list[MAX_COCKPITS];
  const size_t count = prefs.isKey("cockpits") ? prefs.getBytes("cockpits", list, sizeof(list)) / sizeof(Stored) : 0;
  for (size_t i = 0; i < count; ++i) {
    paired[i].used = true;
    memcpy(paired[i].id, list[i].id, 6);
    strlcpy(paired[i].name, list[i].name, NAME_SIZE);
  }
  if (!count) pairingUntilMs = millis() + FIRST_PAIRING_MS;
  started = start();
}

uint32_t pairingSecondsLeft() {
  const uint32_t until = pairingUntilMs;
  const int32_t left = until ? (int32_t)(until - millis()) : 0;
  return left > 0 ? (left + 999) / 1000 : 0;
}
void openPairing() { pairingUntilMs = max(millis() + PAIRING_MS, 1UL); }

void removeCockpit(const uint8_t id[6]) {
  Locked l;
  if (Cockpit *c = find(paired, id)) { *c = Cockpit(); listChanged = true; }
}

void wifiCockpitSeen(const uint8_t id[6], const char *name) {
  Locked l;
  Cockpit *c = find(onWifi, id);
  if (!c) c = freePlace(onWifi);
  if (!c) return;
  c->used = true;
  memcpy(c->id, id, 6);
  strlcpy(c->name, name, NAME_SIZE);
  c->seenMs = max(millis(), 1UL);
}

static void handle(const Packet &p) {
  const Header &h = *(const Header *)p.data;
  static const uint8_t ANYONE[6] = {};
  const bool forMe = !memcmp(h.to, ownId(), 6);
  if (!forMe && (h.type != FIND || memcmp(h.to, ANYONE, 6))) return;
  char name[NAME_SIZE];
  nameOf(p.data, p.len, name);
  const bool open = pairingSecondsLeft() && (!p.rssi || p.rssi >= PAIRING_RSSI);
  bool known, changed = false;
  {
    Locked l;
    Cockpit *c = find(paired, h.from);
    if (!c && h.type == PAIR && open && (c = freePlace(paired))) {
      *c = Cockpit();
      c->used = changed = true;
      memcpy(c->id, h.from, 6);
      pairingUntilMs = 0;
    } else if (h.type == FIND && (c || (open && freePlace(paired)))) {
      const Hello offer = hello(OFFER, h.from, settings.apSsid);
      send(nullptr, through(), &offer, sizeof(offer));
      return;
    }
    known = c;
    if (c) {
      c->seenMs = max(millis(), 1UL);
      c->rssi = p.rssi;
      memcpy(c->mac, p.mac, 6);
      if (h.type != DATA && strcmp(c->name, name)) { strlcpy(c->name, name, NAME_SIZE); changed = true; }
    }
  }
  if (changed) listChanged = true;
  if (h.type == FIND) return;
  if (h.type != DATA) {
    const Hello answer = hello(known ? ALIVE : UNKNOWN, h.from, settings.apSsid);
    send(known ? p.mac : nullptr, through(), &answer, sizeof(answer));
    return;
  }
  if (!known) return;
  eachFrame(p.data + sizeof(Header), p.len - sizeof(Header), [](const uint8_t *f, size_t len) { if (mayAsk(f)) fromCockpit(f, len); });
}

static void flush() {
  if (!batch.len) return;
  Locked l;
  for (const Cockpit &c : paired) {
    if (!c.live()) continue;
    const size_t len = batch.packet(c.id);
    if (!send(c.mac, through(), batch.bytes, len)) ++status.dropped;
  }
  batch.len = 0;
}

void sendToCockpits(const uint8_t *frame, size_t len) {
  if (!started || len > MAX_DATA || !wantedByCockpit(frame)) return;
  if (!batch.fits(len)) flush();
  batch.add(frame, len);
}

void pollCockpits() {
  if (!started) return;
  Packet p;
  for (int i = 0; i < 8 && xQueueReceive(packets, &p, 0) == pdTRUE; ++i) handle(p);
  if (batch.len && millis() - batch.sinceMs >= FLUSH_MS) flush();
  if (listChanged) { listChanged = false; store(); }
  // Wi-Fi ones are not paired, so they leave the list when they go.
  Locked l;
  for (Cockpit &c : onWifi) if (c.used && !c.live()) c = Cockpit();
}

int listCockpits(CockpitInfo out[MAX_COCKPITS * 2]) {
  Locked l;
  int n = 0;
  for (const Cockpit *list : {paired, onWifi}) for (int i = 0; i < MAX_COCKPITS; ++i) {
    const Cockpit &c = list[i];
    if (!c.used) continue;
    CockpitInfo &o = out[n++];
    memcpy(o.id, c.id, 6);
    strlcpy(o.name, c.name[0] ? c.name : "Cockpit", sizeof(o.name));
    o.wifi = list == onWifi;
    o.live = c.live();
    o.rssi = o.live ? c.rssi : 0;
  }
  return n;
}
int liveCockpits() {
  Locked l;
  int n = 0;
  for (const Cockpit *list : {paired, onWifi}) for (int i = 0; i < MAX_COCKPITS; ++i) n += list[i].live();
  return n;
}
