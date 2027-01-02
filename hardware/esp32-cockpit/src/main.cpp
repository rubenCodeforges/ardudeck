// ArduDeck FPV Cockpit: draws the panels of a model's cockpit on 1 to 3 screens, from the flight controller's telemetry.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_task_wdt.h>
#include "bridge.h"
#include "layouts.h"
#include "network.h"
#include "panel.h"
#include "telemetry.h"
#include "touch.h"

static const char VERSION[] = "1.5.0";
static const uint32_t IDENTIFY_MS = 4000, REDRAW_ALL_MS = 5000;
static const int CS_PINS[MAX_SCREENS] = {PIN_CS1, PIN_CS2, PIN_CS3};
static const int EXTRA_PINS[] = {PINS_EXTRA};  // free for extras while no screen uses them
static const int HUD = MAX_SCREENS;  // its place after the panel screens
// A picture is recorded once and painted strip by strip. The fullest one, the map with a long mission, needs 16 KB.
static const size_t PICTURE_BYTES = 19000, AREAS_BYTES = 36000;
static const int BLOCK = 32;  // columns that are compared and sent together
static const int MIN_AREA = 16, FAR_AREA = 2000;
static const int AREAS_VERSION = 7;  // 2: zoom and clip; 3: zoom from 20 and areas from 16 pixels; 5: zoom from 10 and form; 6: the dials of the instrument displays; 7: touch and pages
SET_LOOP_TASK_STACK_SIZE(16 * 1024);
#if CONFIG_IDF_TARGET_ESP32
static const spi_host_device_t PANEL_HOST = SPI3_HOST;  // its native pins are 18 and 23, which allow 80 MHz
#else
static const spi_host_device_t PANEL_HOST = SPI2_HOST;
#endif

Preferences prefs;

/** One bus and what drawing to it needs, so two buses can be drawn at the same time. */
struct Lane {
  PanelBus bus;
  scene::Scratch *scratch;
  Canvas canvas;
  Flight flight;
  SemaphoreHandle_t lock;  // held while a picture is drawn
};
static Lane lanes[2];

struct Screen {
  bool used = false;
  Lane *lane = &lanes[0];
  PanelConfig config;
  int layout = 0;
  LayoutArea areas[MAX_AREAS];  // in place of the layout, if there are any
  int areaCount = 0;
  bool overflowed = false;      // a picture did not fit into the memory
  Panel panel;
  bool ready = false;
  uint32_t sums[480 / STRIP_ROWS][480 / BLOCK] = {};  // what each block of columns in each strip last showed
  uint32_t redrawnMs = 0, frames = 0;
  int refresh = -1, nextRefresh = 0;  // strips sent whether they changed or not
  float fps = 0;
};
static Screen screens[MAX_SCREENS + 1];
/** What a tap leafs through on the first screen; the first page is the screen's own picture. */
struct Page { int layout = 0; LayoutArea areas[MAX_AREAS]; int areaCount = 0; };
static const int MAX_PAGES = 6;
static Page pages[MAX_PAGES];
static int pageCount = 1, page = 0;
static char deviceName[32] = "ArduDeck cockpit";
static volatile uint32_t identifyUntilMs = 0;
static uint32_t restartAtMs = 0;
static bool starting = true;  // the screens are still being set up
static const char *startError = nullptr;

// --- Settings ---------------------------------------------------------------

static const int WIRING = findLayout("wiring");
static const char DEFAULT_CONFIG[] = "{\"screens\":[{\"chip\":\"gc9a01\",\"w\":240,\"h\":240,\"layout\":\"wiring\"}]}";

/** Reads the layouts that share a screen. Returns what is wrong, or nullptr. */
static const char *readAreas(JsonArrayConst list, int width, int height, LayoutArea *areas, int &count) {
  count = 0;
  if (list.size() > MAX_AREAS) return "at most 6 areas on a screen";
  for (JsonObjectConst json : list) {
    const int x = json["x"] | 0, y = json["y"] | 0, w = json["w"] | 0, h = json["h"] | 0, layout = findLayout(json["layout"] | "");
    if (layout < 0) return "unknown layout in an area";
    const int zoom = json["zoom"] | 100;
    if (zoom < 10 || zoom > 300) return "an area's zoom must be 10 to 300";
    const JsonObjectConst clip = json["clip"].as<JsonObjectConst>();
    const int cx = clip["x"] | x, cy = clip["y"] | y, cw = clip["w"] | w, ch = clip["h"] | h;
    if (w < 1 || h < 1 || abs(x) > FAR_AREA || abs(y) > FAR_AREA || w > FAR_AREA || h > FAR_AREA ||
        cw < MIN_AREA || ch < MIN_AREA || cx < 0 || cy < 0 || cx + cw > width || cy + ch > height) return "an area does not fit the screen";
    if (x >= cx + cw || y >= cy + ch || x + w <= cx || y + h <= cy) return "an area lies outside its clip";
    const char *shape = json["form"] | "";
    const AreaForm form = !strcmp(shape, "round") ? SHAPE_DISC : !strcmp(shape, "wide") ? SHAPE_WIDE : !strcmp(shape, "tall") ? SHAPE_TALL : SHAPE_PLAIN;
    areas[count++] = {(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h, (uint8_t)layout, (uint16_t)zoom,
                      {(int16_t)cx, (int16_t)cy, (int16_t)cw, (int16_t)ch}, clip["round"] | false, form};
  }
  return nullptr;
}

/** Reads "#rrggbb". */
static bool readColor(const char *s, uint32_t &color) {
  if (s[0] != '#' || strlen(s) != 7 || strspn(s + 1, "0123456789abcdefABCDEF") != 6) return false;
  color = strtoul(s + 1, nullptr, 16);
  return true;
}

/** Reads the look, the user's own colours in it and the pointers on the compasses. Returns what is wrong, or nullptr. */
static const char *readLook(const JsonDocument &doc, Look &look, uint32_t &hud, uint8_t &bearings) {
  const int preset = findLook(doc["look"] | "plain");
  if (preset < 0) return "unknown look";
  look = LOOKS[preset];
  hud = HUD_GREEN;
  for (JsonPairConst pair : doc["colors"].as<JsonObjectConst>()) {
    uint32_t *color = strcmp(pair.key().c_str(), "hud") ? nullptr : &hud;
    for (const auto &c : LOOK_COLORS) if (!strcmp(c.id, pair.key().c_str())) color = &(look.*c.color);
    if (!color) return "unknown color";
    if (!readColor(pair.value() | "", *color)) return "a color must be #rrggbb";
  }
  static const char *const IDS[BEARINGS] = {"wp", "roi", "home"};
  bearings = 0;
  for (JsonVariantConst v : doc["bearings"].as<JsonArrayConst>()) {
    int id = 0;
    while (id < BEARINGS && strcmp(v | "", IDS[id])) ++id;
    if (id == BEARINGS) return "bearings may name wp, roi and home";
    bearings |= 1 << id;
  }
  return nullptr;
}

/** Reads one screen's settings. Returns what is wrong, or nullptr. */
static const char *readScreen(JsonObjectConst json, int cs, bool alone, PanelConfig &c, int &layout, LayoutArea *areas, int &areaCount) {
  int chip = -1;
  for (int i = 0; i < PANEL_CHIPS; ++i) if (!strcmp(json["chip"] | "", PANEL_CHIP_IDS[i])) chip = i;
  if (chip < 0) return "unknown screen chip";
  c.chip = (PanelChip)chip;
  const int w = json["w"] | 240, h = json["h"] | 240;
  // Widths and heights the chips can drive, upright.
  const int maxW = chip == ST7735 ? 128 : chip == ST7796 ? 320 : 240, maxH = chip == ST7735 ? 160 : chip == ST7796 ? 480 : chip == GC9A01 ? 240 : 320;
  if (w < 64 || h < 64 || w > maxW || h > maxH) return "screen size does not fit the chip";
  c.width = w;
  c.height = h;
  const int rotation = json["rot"] | 0, mhz = json["mhz"] | (chip == ST7735 ? 20 : 40), dx = json["dx"] | 0, dy = json["dy"] | 0;
  if (rotation < 0 || rotation > 3) return "rotation must be 0 to 3";
  if (mhz < 10 || mhz > 80) return "speed must be 10 to 80 MHz";
  if (dx < 0 || dx > 80 || dy < 0 || dy > 80) return "dx and dy must be 0 to 80";
  c.dx = dx;
  c.dy = dy;
  c.rotation = rotation;
  c.mhz = mhz;
  c.flipH = json["flipH"] | false;
  c.flipV = json["flipV"] | false;
  c.invert = json["invert"] | false;
  c.swapRB = json["swapRB"] | false;
  const bool noCs = json["noCs"] | false;
  if (noCs && !alone) return "a screen without CS pin must be the only one on its wires";
  c.cs = noCs ? -1 : cs;
  layout = findLayout(json["layout"] | "wiring");
  if (layout < 0) return "unknown layout";
  return readAreas(json["areas"].as<JsonArrayConst>(), rotation & 1 ? h : w, rotation & 1 ? w : h, areas, areaCount);
}

/** Reads which inputs to use. Returns what is wrong, or nullptr. */
static const char *readSources(const JsonDocument &doc, uint8_t order[SOURCES], bool off[SOURCES]) {
  const auto find = [](const char *id) { for (int i = 0; id && i < SOURCES; ++i) if (!strcmp(id, SOURCE_IDS[i])) return i; return -1; };
  for (int i = 0; i < SOURCES; ++i) { order[i] = i; off[i] = false; }
  JsonArrayConst wanted = doc["order"].as<JsonArrayConst>();
  if (!wanted.isNull()) {
    bool seen[SOURCES] = {};
    int n = 0;
    for (JsonVariantConst v : wanted) {
      const int id = find(v.as<const char *>());
      if (id < 0 || seen[id]) return "order may name fc, usb, bridge and net, each once";
      seen[id] = true;
      order[n++] = id;
    }
    // What it does not name comes last.
    for (int i = 0; i < SOURCES; ++i) if (!seen[i]) order[n++] = i;
  }
  for (JsonVariantConst v : doc["off"].as<JsonArrayConst>()) {
    const int id = find(v.as<const char *>());
    if (id < 0) return "unknown input in off";
    off[id] = true;
  }
  return nullptr;
}

/** Reads the first screen's pages after its own picture. Returns what is wrong, or nullptr. */
static const char *readPages(JsonArrayConst list, const PanelConfig &c, Page *out, int &count) {
  count = 1;
  if (list.size() > MAX_PAGES - 1) return "at most 6 pages on a screen";
  for (JsonObjectConst json : list) {
    Page &p = out[count++];
    p.layout = findLayout(json["layout"] | "");
    if (p.layout < 0) return "unknown layout in a page";
    if (const char *error = readAreas(json["areas"].as<JsonArrayConst>(), c.rotation & 1 ? c.height : c.width, c.rotation & 1 ? c.width : c.height, p.areas, p.areaCount)) return error;
  }
  return nullptr;
}

/** Turns the first screen to a page. */
static void showPage(int to) {
  Screen &s = screens[0];
  if (s.lane->lock) xSemaphoreTake(s.lane->lock, portMAX_DELAY);
  page = to;
  s.layout = pages[to].layout;
  s.areaCount = pages[to].areaCount;
  memcpy(s.areas, pages[to].areas, sizeof(s.areas));
  if (s.lane->lock) xSemaphoreGive(s.lane->lock);
}

/** Whether a screen has to be started again for these settings. The rest is taken over while it runs. */
static bool needsRestart(const Screen &s, bool used, const PanelConfig &c) {
  if (s.used != used) return true;
  const PanelConfig &o = s.config;
  return used && (!s.ready || o.chip != c.chip || o.width != c.width || o.height != c.height || o.cs != c.cs || o.mhz != c.mhz);
}

/** Checks a whole configuration and, if asked, takes it over. */
static const char *applyConfig(JsonDocument &doc, bool take, bool *restart = nullptr) {
  JsonArrayConst list = doc["screens"].as<JsonArrayConst>();
  JsonObjectConst hud = doc["hud"].as<JsonObjectConst>();
  const int count = list.size(), outputs = count + (hud.isNull() ? 0 : 1);
  if (outputs < 1 || count > MAX_SCREENS) return "1 to 3 screens, plus the HUD";
  if (outputs > MAX_OUTPUTS) return "too many screens for this chip";
  int touch[2] = {-1, -1};
  if (doc["touch"].is<JsonObject>()) {
    touch[0] = doc["touch"]["sda"] | -1;
    touch[1] = doc["touch"]["scl"] | -1;
    if (touch[0] == touch[1]) return "touch needs two pins";
    for (int pin : touch) {
      bool known = false;
      for (int p : EXTRA_PINS) known |= p == pin;
      if (!known) return "touch cannot use this pin";
      for (int i = 0; i < count; ++i) if (CS_PINS[i] == pin) return "touch needs the pin of a screen";
      if (!hud.isNull()) for (int p : {PIN_HUD_CS, PIN_HUD_SCK, PIN_HUD_MOSI, PIN_HUD_DC, PIN_HUD_RST}) if (p == pin) return "touch needs a pin of the HUD";
    }
  }
  static Page wanted[MAX_PAGES];
  int wantedPages = 1;
  const int sysid = doc["sysid"] | 0;
  if (sysid < 0 || sysid > 255) return "sysid must be 0 to 255";
  uint8_t order[SOURCES];
  bool off[SOURCES];
  if (const char *error = readSources(doc, order, off)) return error;
  Look look;
  uint32_t hudTint;
  uint8_t bearings;
  if (const char *error = readLook(doc, look, hudTint, bearings)) return error;
  NetworkSettings net;
  // A board has one radio, so a bridge takes the place of the network.
  const char *via = doc["bridge"]["via"] | "";
  const bool overWifi = !strcmp(via, "wifi");
  // Without any radio setting it listens for ArduDeck's bridge, so no board depends on a wire.
  const bool overRadio = !strcmp(via, "espnow") || (!via[0] && !(doc["wifi"]["ssid"] | "")[0]);
  if (via[0] && !overRadio && !overWifi) return "bridge via must be espnow or wifi";
  const JsonVariantConst wifi = overWifi ? doc["bridge"] : doc["wifi"];
  const char *ssid = wifi["ssid"] | "", *pass = wifi["pass"] | "", *host = doc["tcp"]["host"] | "";
  const char *bridgeHost = doc["bridge"]["host"] | "";
  const int bridgePort = doc["bridge"]["port"] | 14550;
  IPAddress bridgeAddress;
  if (bridgeHost[0] && (strlen(bridgeHost) >= sizeof(net.bridgeHost) || !bridgeAddress.fromString(bridgeHost))) return "bridge host must be an IP address";
  if (bridgePort < 1 || bridgePort > 65535) return "bridge port must be 1 to 65535";
  if (strlen(ssid) >= sizeof(net.ssid) || strlen(pass) >= sizeof(net.pass) || strlen(host) >= sizeof(net.tcpHost)) return "a Wi-Fi setting is too long";
  IPAddress address;
  if (host[0] && !address.fromString(host)) return "tcp host must be an IP address";
  const int port = doc["tcp"]["port"] | 5760;
  if (port < 1 || port > 65535) return "tcp port must be 1 to 65535";
  for (int i = 0; i <= HUD; ++i) {
    const bool used = i == HUD ? !hud.isNull() : i < count;
    PanelConfig c;
    int layout = 0, areaCount = 0;
    LayoutArea areas[MAX_AREAS];
    if (used) {
      const bool alone = outputs == 1 || (HUD_OWN_BUS && (i == HUD || count == 1));
      if (const char *error = readScreen(i == HUD ? hud : list[i].as<JsonObjectConst>(), i == HUD ? PIN_HUD_CS : CS_PINS[i], alone, c, layout, areas, areaCount)) return error;
      if (i == 0) {
        if (const char *error = readPages(list[0]["pages"].as<JsonArrayConst>(), c, wanted, wantedPages)) return error;
        wanted[0].layout = layout;
        wanted[0].areaCount = areaCount;
        memcpy(wanted[0].areas, areas, sizeof(areas));
      }
    }
    Screen &s = screens[i];
    if (restart && needsRestart(s, used, c)) *restart = true;
    if (!take) continue;
    const bool running = s.ready;
    if (running) xSemaphoreTake(s.lane->lock, portMAX_DELAY);
    s.used = used;
    s.config = c;
    s.layout = layout;
    s.areaCount = areaCount;
    memcpy(s.areas, areas, sizeof(areas));
    s.lane = &lanes[i == HUD && HUD_OWN_BUS ? 1 : 0];
    if (running) {
      bool divided = areaCount > 0;
      for (int p = 0; i == 0 && p < wantedPages; ++p) divided |= wanted[p].areaCount > 0;
      if (divided) s.lane->canvas.begin(AREAS_BYTES);
      s.panel.adjust(c);
      memset(s.sums, 0, sizeof(s.sums));  // sends everything again
      xSemaphoreGive(s.lane->lock);
    }
  }
  if (!take) return nullptr;
  memcpy(pages, wanted, sizeof(pages));
  pageCount = wantedPages;
  showPage(min(page, pageCount - 1));
  useTouch(touch[0], touch[1]);
  // One look for all screens, so none may be in the middle of a picture. Before the start there are no locks yet.
  for (Lane &l : lanes) if (l.lock) xSemaphoreTake(l.lock, portMAX_DELAY);
  setLook(look, hudTint, bearings);
  for (Lane &l : lanes) if (l.lock) xSemaphoreGive(l.lock);
  strlcpy(deviceName, doc["name"] | "ArduDeck cockpit", sizeof(deviceName));
  setVehicle(sysid);
  setSources(order, off);
  strlcpy(net.ssid, ssid, sizeof(net.ssid));
  strlcpy(net.pass, pass, sizeof(net.pass));
  if (overRadio) net.ssid[0] = '\0';
  if (!overWifi) strlcpy(net.tcpHost, host, sizeof(net.tcpHost));
  net.tcpPort = port;
  net.off = off[overWifi ? SOURCE_BRIDGE : SOURCE_NET];
  net.bridge = overWifi;
  strlcpy(net.bridgeHost, bridgeHost, sizeof(net.bridgeHost));
  net.bridgePort = bridgePort;
  strlcpy(net.name, deviceName, sizeof(net.name));
  const bool radio = overRadio && !off[SOURCE_BRIDGE];
  if (!radio) useBridge(false, deviceName);
  useNetwork(net);
  if (radio) useBridge(true, deviceName);
  return nullptr;
}

// --- Commands -----------------------------------------------------------

static void sendHello(Print &out) {
  JsonDocument doc, cfg;
  deserializeJson(cfg, prefs.getString("cfg", DEFAULT_CONFIG));
  doc["fw"] = "ardudeck-cockpit";
  doc["ver"] = VERSION;
  doc["chip"] = ESP.getChipModel();
  doc["mac"] = WiFi.macAddress();
  doc["name"] = deviceName;
  JsonArray list = doc["screens"].to<JsonArray>();
  for (const Screen &s : screens) {
    if (!s.used) continue;
    JsonObject o = list.add<JsonObject>();
    o["chip"] = PANEL_CHIP_IDS[s.config.chip];
    o["w"] = s.config.width;
    o["h"] = s.config.height;
    JsonArray shows = o["shows"].to<JsonArray>();
    if (!s.areaCount) shows.add(LAYOUTS[s.layout].id);
    for (int i = 0; i < s.areaCount; ++i) shows.add(LAYOUTS[s.areas[i].layout].id);
    if (&s == &screens[HUD]) o["hud"] = true;
  }
  doc["live"] = liveSource();
  JsonArray inputs = doc["inputs"].to<JsonArray>();
  for (int i = 0; i < SOURCES; ++i) if (isAlive((Source)i)) inputs.add(SOURCE_IDS[i]);
  doc["wifi"] = networkState();
  doc["ip"] = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String();
  const BridgeState b = bridgeState();
  JsonObject bridge = doc["bridge"].to<JsonObject>();
  // Over Wi-Fi it counts as connected once its telemetry arrives.
  const bool overWifi = !strcmp(cfg["bridge"]["via"] | "", "wifi");
  bridge["state"] = !overWifi ? b.state : vehicleOn(SOURCE_BRIDGE) ? "connected" : "searching";
  if (b.id[0]) { bridge["name"] = b.name; bridge["id"] = b.id; }
  if (b.rssi) bridge["rssi"] = b.rssi;
  doc["freeHeap"] = ESP.getFreeHeap();
  doc["fcBaud"] = fcBaud();
  doc["attitudeHz"] = (int)lroundf(attitudeRate());
  if (startError) doc["error"] = startError;
  for (const Screen &s : screens) if (s.used && s.overflowed) doc["error"] = "a picture is too full and parts are missing";
  JsonArray fps = doc["fps"].to<JsonArray>();
  for (int i = 0; i < MAX_SCREENS; ++i) if (screens[i].used) fps.add((int)lroundf(screens[i].fps));
  if (screens[HUD].used) doc["hudFps"] = (int)lroundf(screens[HUD].fps);
  doc["maxOutputs"] = MAX_OUTPUTS;
  JsonObject pins = doc["pins"].to<JsonObject>();
  pins["sck"] = PIN_SCK; pins["mosi"] = PIN_MOSI; pins["dc"] = PIN_DC; pins["rst"] = PIN_RST;
  JsonArray cs = pins["cs"].to<JsonArray>();
  for (int pin : CS_PINS) cs.add(pin);
  JsonObject hud = pins["hud"].to<JsonObject>();
  hud["sck"] = PIN_HUD_SCK; hud["mosi"] = PIN_HUD_MOSI; hud["dc"] = PIN_HUD_DC; hud["rst"] = PIN_HUD_RST; hud["cs"] = PIN_HUD_CS;
  pins["fcRx"] = PIN_FC_RX; pins["fcTx"] = PIN_FC_TX;
  JsonObject touch = doc["touch"].to<JsonObject>();
  touch["state"] = touchState();
  if (touchChip()[0]) touch["chip"] = String(touchChip());
  doc["page"] = page;
  doc["pages"] = pageCount;
  doc["areas"] = AREAS_VERSION;
  doc["looks"] = 1;
  doc["colors"] = 1;
  doc["bearings"] = 1;
  doc["mission"] = 1;
  JsonArray chips = doc["chips"].to<JsonArray>();
  for (const char *id : PANEL_CHIP_IDS) chips.add(id);
  JsonArray layouts = doc["layouts"].to<JsonArray>();
  for (int i = 0; i < LAYOUT_COUNT; ++i) layouts.add(LAYOUTS[i].id);
  // A Wi-Fi password never leaves the board.
  for (const char *key : {"wifi", "bridge"}) if (cfg[key].is<JsonObject>()) cfg[key].as<JsonObject>().remove("pass");
  // Anyone on the network can ask, so the settings only go out over USB.
  if (&out == &Serial) doc["cfg"] = cfg;
  // The text goes out in one go: byte by byte it holds up the picture. serializeJson empties the string first, so the mark is not part of it.
  String text;
  serializeJson(doc, text);
  out.print("#AD ");
  out.write((const uint8_t *)text.c_str(), text.length());
  out.println();
}

static void setConfig(const char *json, Print &out) {
  JsonDocument patch, cfg;
  if (deserializeJson(patch, json) || !patch.is<JsonObject>()) { out.println("#AD ERR the settings could not be read"); return; }
  deserializeJson(cfg, prefs.getString("cfg", DEFAULT_CONFIG));
  const String screensBefore = cfg["screens"].as<String>() + cfg["hud"].as<String>();
  for (JsonPairConst pair : patch.as<JsonObjectConst>()) {
    const char *key = pair.key().c_str();
    if (pair.value().isNull()) { cfg.remove(key); continue; }
    // Wi-Fi, bridge and TCP settings may come in part: without a password the stored one stays.
    const bool part = (!strcmp(key, "wifi") || !strcmp(key, "bridge") || !strcmp(key, "tcp")) && cfg[key].is<JsonObject>() && pair.value().is<JsonObjectConst>();
    if (!part) { cfg[key] = pair.value(); continue; }
    for (JsonPairConst inner : pair.value().as<JsonObjectConst>()) cfg[key][inner.key()] = inner.value();
  }
  bool restart = false;
  if (const char *error = applyConfig(cfg, false, &restart)) { out.printf("#AD ERR %s\n", error); return; }
  String stored;
  serializeJson(cfg, stored);
  if (!prefs.putString("cfg", stored)) { out.println("#AD ERR the settings could not be stored"); return; }
  out.println("#AD OK");
  // Screens are only started once, so another chip, size or number of them starts the board again.
  if (restart && cfg["screens"].as<String>() + cfg["hud"].as<String>() != screensBefore) restartAtMs = millis() + 300;
  else if (!restartAtMs) applyConfig(cfg, true);
}

static bool identifying() { return identifyUntilMs && (int32_t)(identifyUntilMs - millis()) > 0; }

/** Records a screen's picture from the lane's flight state. */
static void record(int index, int layout) {
  const Screen &s = screens[index];
  Canvas &c = s.lane->canvas;
  const bool round = s.config.chip == GC9A01;
  c.clear();
  if (!identifying() && s.areaCount) drawAreas(c, s.areas, s.areaCount, s.panel.width(), s.panel.height(), s.lane->flight, round);
  else if (identifying() || layout == WIRING) drawWiring(c, s.panel.width(), s.panel.height(), s.lane->flight, round, index);
  else drawLayout(c, layout, s.panel.width(), s.panel.height(), s.lane->flight, round);
}

/** Sends what a screen shows as raw pixels, to compare it with ArduDeck's preview. */
static void sendShot(int index) {
  if (index < 0 || index > HUD || !screens[index].ready) { Serial.println("#AD ERR no such screen"); return; }
  const Screen &s = screens[index];
  Lane &lane = *s.lane;
  xSemaphoreTake(lane.lock, portMAX_DELAY);
  const int w = s.panel.width(), h = s.panel.height();
  currentFlight(lane.flight);
  record(index, s.layout);
  lane.bus.wait();
  Serial.printf("#AD SHOT %d %d\n", w, h);
  for (int top = 0; top < h; top += STRIP_ROWS) {
    scene::Target t = {lane.bus.strip(), w, min(STRIP_ROWS, h - top), top, lane.scratch};
    lane.canvas.paint(t);
    Serial.write((const uint8_t *)t.px, w * t.h * 2);
    esp_task_wdt_reset();
  }
  Serial.flush();
  xSemaphoreGive(lane.lock);
}

/** Sent every 2 seconds, so it gets no reply. */
static void readRoi(const char *json) {
  JsonDocument doc;
  const bool known = !deserializeJson(doc, json) && doc["lat"].is<double>() && doc["lon"].is<double>();
  const double lat = doc["lat"] | 0.0, lon = doc["lon"] | 0.0;
  setRoi(known && fabs(lat) <= 90 && fabs(lon) <= 180, lat, lon);
}

/** [[number, lat * 1e7, lon * 1e7], ...]; repeated by ArduDeck, so it gets no reply. */
static void readMission(const char *json) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) return;
  static MissionPoint points[MAX_WAYPOINTS];
  int count = 0;
  for (JsonArrayConst p : doc.as<JsonArrayConst>()) {
    if (count == MAX_WAYPOINTS) break;
    points[count++] = {p[0].as<uint16_t>(), p[1].as<int32_t>(), p[2].as<int32_t>()};
  }
  setUsbMission(points, count);
}

/** What ArduDeck repeats by itself; it is handled while the screens start too. */
static bool isNews(const char *line) { return !strncmp(line, "ROI ", 4) || !strncmp(line, "MISSION ", 8); }

static void handleCommand(const char *line, Print &out) {
  if (!strcmp(line, "HELLO")) sendHello(out);
  else if (!strncmp(line, "ROI ", 4)) readRoi(line + 4);
  else if (!strncmp(line, "MISSION ", 8)) { if (&out == &Serial) readMission(line + 8); }
  else if (!strncmp(line, "SET ", 4)) setConfig(line + 4, out);
  else if (!strcmp(line, "IDENTIFY")) { identifyUntilMs = max(millis() + IDENTIFY_MS, 1UL); out.println("#AD OK"); }
  else if (!strcmp(line, "PAIR")) { pairAgain(); out.println("#AD OK"); }
  else if (!strcmp(line, "SCAN_WIFI")) scanNetworks(out);
  else if (!strncmp(line, "SHOT", 4)) {
    if (&out != &Serial) out.println("#AD ERR a picture needs USB");
    else sendShot(!strcmp(line + 4, " hud") ? HUD : line[4] == ' ' ? atoi(line + 5) - 1 : 0);
  } else out.println("#AD ERR unknown command");
}

/** USB carries MAVLink and ArduDeck's text lines, which start with "#AD " on a new line. While the board starts, only HELLO, ROI and MISSION are handled; any other line waits. */
static void pollUsb() {
  static const char START[] = "\n#AD ";
  static char line[4000];
  static size_t matched = 1, length = 0;
  static bool inLine = false, waiting = false;
  if (waiting) {
    if (starting) return;
    waiting = false;
    handleCommand(line, Serial);
  }
  while (Serial.available()) {
    const char c = Serial.read();
    if (inLine) {
      if (c == '\n' || c == '\r') { 
        line[length] = '\0';
        inLine = false;
        matched = 1;
        if (starting && strcmp(line, "HELLO") && !isNews(line)) { waiting = true; return; }
        handleCommand(line, Serial);
      }
      else if (length < sizeof(line) - 1) line[length++] = c;
      else { inLine = false; matched = 0; Serial.println("#AD ERR line too long"); }
      continue;
    }
    matched = c == START[matched] ? matched + 1 : c == '\n' ? 1 : 0;
    if (matched == sizeof(START) - 1) { inLine = true; length = 0; continue; }
    feedMavlink(SOURCE_USB, (uint8_t)c);
  }
}

// --- Screens ----------------------------------------------------------------

/** Notes what a strip shows and finds the columns that changed. False when none did. */
static bool changed(const scene::Target &t, uint32_t *sums, int &left, int &right) {
  left = t.w;
  right = 0;
  for (int x = 0, i = 0; x < t.w; x += BLOCK, ++i) {
    const int end = min(x + BLOCK, t.w);
    uint32_t sum = 2166136261u;
    for (int y = 0; y < t.h; ++y) {
      const uint16_t *row = t.px + y * t.w;
      int k = x;
      for (; k + 1 < end; k += 2) sum = (sum ^ (row[k] | (uint32_t)row[k + 1] << 16)) * 16777619u;
      if (k < end) sum = (sum ^ row[k]) * 16777619u;
    }
    if (sum == sums[i]) continue;
    sums[i] = sum;
    left = min(left, x);
    right = end;
  }
  return right > left;
}

static void drawScreen(int index) {
  Screen &s = screens[index];
  const int w = s.panel.width(), h = s.panel.height();
  PanelBus &bus = s.lane->bus;
  xSemaphoreTake(s.lane->lock, portMAX_DELAY);
  currentFlight(s.lane->flight);
  record(index, s.layout);
  s.overflowed = s.lane->canvas.overflowed();
  // Every strip is sent again now and then, so a glitch on the wires does not stay on screen. One at a time: all at once would be a hitch.
  const int strips = (h + STRIP_ROWS - 1) / STRIP_ROWS;
  s.refresh = -1;
  if (millis() - s.redrawnMs > REDRAW_ALL_MS / strips) { s.redrawnMs = millis(); s.refresh = s.nextRefresh = (s.nextRefresh + 1) % strips; }
  for (int top = 0, i = 0; top < h; top += STRIP_ROWS, ++i) {
    scene::Target t = {bus.strip(), w, min(STRIP_ROWS, h - top), top, s.lane->scratch};
    s.lane->canvas.paint(t);
    // Sending takes longer than drawing, so only the columns that changed go out.
    int left, right;
    const bool some = changed(t, s.sums[i], left, right);
    if (i == s.refresh) { left = 0; right = w; } else if (!some) continue;
    s.panel.push(top, t.h, left, right - left);
  }
  ++s.frames;
  xSemaphoreGive(s.lane->lock);
}

static void countFrames() {
  static uint32_t sinceMs = 0;
  const uint32_t now = millis();
  if (now - sinceMs < 1000) return;
  for (int i = 0; i <= HUD; ++i) { screens[i].fps = screens[i].frames * 1000.0f / (now - sinceMs); screens[i].frames = 0; }
  sinceMs = now;
}

#if HUD_OWN_BUS
static void hudLoop(void *) {
  esp_task_wdt_add(nullptr);
  for (;;) {
    esp_task_wdt_reset();
    drawScreen(HUD);
    delay(1);
  }
}
#endif

void setup() {
  Serial.setRxBufferSize(8192);  // a second of telemetry, so a command is not lost while a picture is drawn
  Serial.setTxBufferSize(6144);  // a whole HELLO, so sending it does not stop the picture
  Serial.begin(115200);
  prefs.begin("cockpit", false);
  esp_task_wdt_init(10, true);
  esp_task_wdt_add(nullptr);
  JsonDocument cfg;
  deserializeJson(cfg, prefs.getString("cfg", DEFAULT_CONFIG));
  if (applyConfig(cfg, true)) {
    cfg.clear();
    deserializeJson(cfg, DEFAULT_CONFIG);
    applyConfig(cfg, true);
  }
  startFcPort();
  pollUsb();
  // Every screen hears its shared lines, so all CS pins rest before the first one starts.
  for (const Screen &s : screens) if (s.used && s.config.cs >= 0) { pinMode(s.config.cs, OUTPUT); digitalWrite(s.config.cs, HIGH); }
  for (int l = 0; l < 2; ++l) {
    lanes[l].scratch = &scene::scratch[l];
    lanes[l].lock = xSemaphoreCreateMutex();
    int widest = 0;
    bool shared = false;
    for (const Screen &s : screens) shared |= s.used && s.lane == &lanes[l] && s.areaCount;
    for (int p = 0; l == 0 && p < pageCount; ++p) shared |= pages[p].areaCount > 0;
    for (const Screen &s : screens) if (s.used && s.lane == &lanes[l]) widest = max(widest, (int)max(s.config.width, s.config.height));  // either way up
    if (!widest) continue;
    const bool open = !lanes[l].canvas.begin(shared ? AREAS_BYTES : PICTURE_BYTES) ? false : l == 0 ? lanes[0].bus.begin(PANEL_HOST, PIN_SCK, PIN_MOSI, PIN_DC, PIN_RST, widest)
                             : lanes[1].bus.begin(SPI2_HOST, PIN_HUD_SCK, PIN_HUD_MOSI, PIN_HUD_DC, PIN_HUD_RST, widest);
    if (!open) { startError = "the screens could not be started"; continue; }
    for (Screen &s : screens) {
      if (!s.used || s.lane != &lanes[l]) continue;
      s.ready = s.panel.begin(lanes[l].bus, s.config);
      if (!s.ready) startError = "a screen could not be started";
      pollUsb();
    }
  }
  starting = false;
#if HUD_OWN_BUS
  // The HUD runs on the other core, so it keeps its own pace whatever the panel screens show.
  if (screens[HUD].ready) xTaskCreatePinnedToCore(hudLoop, "hud", 10240, nullptr, 1, nullptr, 1 - xPortGetCoreID());
#endif
}

void loop() {
  esp_task_wdt_reset();
  if (identifyUntilMs && !identifying()) identifyUntilMs = 0;
  pollFcPort();
  pollUsb();
  pollNetwork(handleCommand);
  pollBridge();
  const TouchEvent touch = pollTouch();
  if (touch == TOUCH_TAP && pageCount > 1) showPage((page + 1) % pageCount);
  else if (touch == TOUCH_HOLD && page) showPage(0);
  for (int i = 0; i <= HUD; ++i) {
    if (!screens[i].ready || (HUD_OWN_BUS && i == HUD)) continue;
    drawScreen(i);
    pollFcPort();
    pollUsb();
    pollNetwork(handleCommand);
    pollBridge();
  }
  countFrames();
  if (restartAtMs && (int32_t)(millis() - restartAtMs) >= 0) ESP.restart();
  delay(1);
}
