#include "screen.h"
#include <Arduino.h>
#include <SPI.h>
#include <WiFi.h>
#include "cockpits.h"
#include "fast-text.h"
#include "settings.h"
#include "status.h"

static const int SIZE = 240, STRIP = 24;
static const uint32_t REFRESH_MS = 500;
static const uint16_t FACE = 0x10A3, INK = 0xFFFF, DIM = 0x9CF3, GREEN = 0x2E2C, AMBER = 0xF4E1, RED = 0xEA28;
enum { F16, F18, F22, F28 };  // order of DISPLAY_FONTS
static const uint8_t CENTER = 4;

// Panel start-up values: command, number of data bytes, data.
static const uint8_t PANEL_INIT[] = {
  0xEF, 0, 0xEB, 1, 0x14, 0xFE, 0, 0xEF, 0, 0xEB, 1, 0x14, 0x84, 1, 0x40, 0x85, 1, 0xFF, 0x86, 1, 0xFF, 0x87, 1, 0xFF,
  0x88, 1, 0x0A, 0x89, 1, 0x21, 0x8A, 1, 0x00, 0x8B, 1, 0x80, 0x8C, 1, 0x01, 0x8D, 1, 0x01, 0x8E, 1, 0xFF, 0x8F, 1, 0xFF,
  0xB6, 2, 0x00, 0x20, 0x36, 1, 0x08, 0x3A, 1, 0x05, 0x90, 4, 0x08, 0x08, 0x08, 0x08, 0xBD, 1, 0x06, 0xBC, 1, 0x00,
  0xFF, 3, 0x60, 0x01, 0x04, 0xC3, 1, 0x13, 0xC4, 1, 0x13, 0xC9, 1, 0x22, 0xBE, 1, 0x11, 0xE1, 2, 0x10, 0x0E,
  0xDF, 3, 0x21, 0x0C, 0x02, 0xF0, 6, 0x45, 0x09, 0x08, 0x08, 0x26, 0x2A, 0xF1, 6, 0x43, 0x70, 0x72, 0x36, 0x37, 0x6F,
  0xF2, 6, 0x45, 0x09, 0x08, 0x08, 0x26, 0x2A, 0xF3, 6, 0x43, 0x70, 0x72, 0x36, 0x37, 0x6F, 0xED, 2, 0x1B, 0x0B,
  0xAE, 1, 0x77, 0xCD, 1, 0x63, 0x70, 9, 0x07, 0x07, 0x04, 0x0E, 0x0F, 0x09, 0x07, 0x08, 0x03, 0xE8, 1, 0x34,
  0x62, 12, 0x18, 0x0D, 0x71, 0xED, 0x70, 0x70, 0x18, 0x0F, 0x71, 0xEF, 0x70, 0x70,
  0x63, 12, 0x18, 0x11, 0x71, 0xF1, 0x70, 0x70, 0x18, 0x13, 0x71, 0xF3, 0x70, 0x70,
  0x64, 7, 0x28, 0x29, 0xF1, 0x01, 0xF1, 0x00, 0x07,
  0x66, 10, 0x3C, 0x00, 0xCD, 0x67, 0x45, 0x45, 0x10, 0x00, 0x00, 0x00,
  0x67, 10, 0x00, 0x3C, 0x00, 0x00, 0x00, 0x01, 0x54, 0x10, 0x32, 0x98,
  0x74, 7, 0x10, 0x85, 0x80, 0x00, 0x00, 0x4E, 0x00, 0x98, 2, 0x3E, 0x07, 0x35, 0, 0x21, 0};

struct View {
  uint16_t colour;
  char state[16], fc[28], stations[40], rate[20], network[33], network2[33], address[20], hint[24];
};

static uint16_t strip[SIZE * STRIP];
static View view;
static int nextRow = SIZE;  // SIZE = the picture is complete
static bool on = false;

bool screenPin(int pin) {
  return pin == SCREEN_SCK || pin == SCREEN_MOSI || pin == SCREEN_CS || pin == SCREEN_DC || pin == SCREEN_RST;
}

static void command(uint8_t code, const uint8_t *data = nullptr, size_t len = 0) {
  digitalWrite(SCREEN_DC, LOW);
  SPI.write(code);
  digitalWrite(SCREEN_DC, HIGH);
  if (len) SPI.writeBytes(data, len);
}

static void begin() {
  SPI.beginTransaction(SPISettings(40000000, MSBFIRST, SPI_MODE0));
  digitalWrite(SCREEN_CS, LOW);
}
static void end() {
  digitalWrite(SCREEN_CS, HIGH);
  SPI.endTransaction();
}

void startScreen() {
  if (!settings.screen) return;
  on = true;
  pinMode(SCREEN_CS, OUTPUT);
  pinMode(SCREEN_DC, OUTPUT);
  pinMode(SCREEN_RST, OUTPUT);
  digitalWrite(SCREEN_CS, HIGH);
  SPI.begin(SCREEN_SCK, -1, SCREEN_MOSI, -1);
  digitalWrite(SCREEN_RST, LOW);
  delay(20);
  digitalWrite(SCREEN_RST, HIGH);
  delay(150);
  begin();
  for (size_t i = 0; i < sizeof(PANEL_INIT); i += 2 + PANEL_INIT[i + 1]) command(PANEL_INIT[i], PANEL_INIT + i + 2, PANEL_INIT[i + 1]);
  command(0x11);
  end();
  delay(120);
  begin();
  command(0x29);
  end();
}

/** Moves what does not fit in the width to a second line. A Wi-Fi name has at most 32 characters, so two lines hold it. */
static void wrap(char *line, char *rest, size_t restSize, int font, int width) {
  size_t len = strlen(line);
  char full[33];
  strlcpy(full, line, sizeof(full));
  while (len > 1 && fasttext::width(fasttext::font(font), line) > width) {
    do line[--len] = '\0'; while (len > 1 && (full[len] & 0xC0) == 0x80);  // never inside a UTF-8 character
  }
  strlcpy(rest, full + len, restSize);
}

static View currentView() {
  static uint32_t lastCount = 0, lastMs = 0;
  const uint32_t now = millis(), count = status.fromVehicle;
  const uint32_t perSecond = now > lastMs ? (count - lastCount) * 1000UL / (now - lastMs) : 0;
  lastCount = count;
  lastMs = now;

  View v;
  memset(&v, 0, sizeof(v));  // compared byte by byte
  const bool fc = fcLive(), sim = !fc && simLive();
  CockpitInfo cockpits[MAX_COCKPITS * 2];
  const int cockpitCount = listCockpits(cockpits), listeners = liveCockpits();
  const int stations = status.udpClients + status.tcpClients;
  const bool joined = WiFi.status() == WL_CONNECTED;
  const bool heard = stations || listeners;
  v.colour = !fc && !sim ? RED : heard ? GREEN : AMBER;
  strlcpy(v.state, sim ? "SIMULATOR" : !fc ? "NO FC" : heard ? "LINKED" : "FC OK", sizeof(v.state));
  if (fc) snprintf(v.fc, sizeof(v.fc), "SYS %u  %lu", status.sysid, (unsigned long)status.baud);
  else if (sim) strlcpy(v.fc, "COCKPITS ONLY", sizeof(v.fc));
  else if (status.baudFound) strlcpy(v.fc, "CHECK POWER, WIRING", sizeof(v.fc));
  else snprintf(v.fc, sizeof(v.fc), "TRYING %lu", (unsigned long)status.baud);
  // One line for all who listen: the ground stations, then each cockpit by name.
  const int turn = now / 3000 % (cockpitCount + 1);
  if (pairingSecondsLeft() && now / 3000 % 2) strlcpy(v.stations, "PAIRING COCKPIT", sizeof(v.stations));
  else if (turn) snprintf(v.stations, sizeof(v.stations), "%.18s %s", cockpits[turn - 1].name, cockpits[turn - 1].live ? "OK" : "AWAY");
  else if (stations) snprintf(v.stations, sizeof(v.stations), "%d STATION%s", stations, stations == 1 ? "" : "S");
  else strlcpy(v.stations, "NO STATION", sizeof(v.stations));
  if (fc) snprintf(v.rate, sizeof(v.rate), "%lu MSG/S", (unsigned long)perSecond);
  // What a pilot needs to connect: the joined network, or the bridge's own one.
  if (joined) {
    strlcpy(v.network, WiFi.SSID().c_str(), sizeof(v.network));
    strlcpy(v.address, WiFi.localIP().toString().c_str(), sizeof(v.address));
    snprintf(v.hint, sizeof(v.hint), "%d DBM", (int)WiFi.RSSI() / 5 * 5);
  } else if (status.apUp) {
    strlcpy(v.network, settings.apSsid, sizeof(v.network));
    strlcpy(v.address, WiFi.softAPIP().toString().c_str(), sizeof(v.address));
    if (!strcmp(settings.apPass, DEFAULT_PASSWORD)) snprintf(v.hint, sizeof(v.hint), "PW %s", DEFAULT_PASSWORD);
  } else {
    strlcpy(v.network, settings.staSsid, sizeof(v.network));
    strlcpy(v.address, "JOINING", sizeof(v.address));
  }
  wrap(v.network, v.network2, sizeof(v.network2), F16, 208);
  return v;
}

/** Status colour around the rim. */
static void rim(int top, uint16_t colour) {
  const float outer = 118.5f, inner = 111.5f;
  for (int y = 0; y < STRIP; ++y) {
    const float dy = top + y + 0.5f - 120, dy2 = dy * dy;
    const float reach = outer * outer - dy2;
    if (reach <= 0) continue;
    const int far = (int)sqrtf(reach) + 1, near = inner * inner > dy2 ? (int)sqrtf(inner * inner - dy2) - 1 : 0;
    for (int dx = near < 0 ? 0 : near; dx <= far && dx < 120; ++dx) {
      const float d = sqrtf((dx + 0.5f) * (dx + 0.5f) + dy2);
      const float cover = min(min(outer - d, d - inner) + 0.5f, 1.0f);
      if (cover <= 0) continue;
      const uint16_t c = fasttext::swap16(fasttext::blend((uint8_t)(cover * 255), colour, FACE));
      strip[y * SIZE + 120 + dx] = strip[y * SIZE + 119 - dx] = c;
    }
  }
}

static void text(int top, int font, const char *s, int y, uint16_t colour) {
  if (s[0]) fasttext::draw(strip, SIZE, STRIP, font, s, 120, y - top, CENTER, colour);
}

static void drawStrip(const View &v, int top) {
  const uint16_t face = fasttext::swap16(FACE);
  for (uint16_t &p : strip) p = face;
  rim(top, v.colour);
  text(top, F16, "MAVLINK BRIDGE", 44, DIM);
  text(top, F28, v.state, 71, v.colour);
  text(top, F16, v.fc, 98, INK);
  text(top, F16, v.stations, 119, INK);
  text(top, F16, v.network, 143, INK);
  if (v.network2[0]) {
    text(top, F16, v.network2, 161, INK);
    text(top, F18, v.address, 183, INK);
    text(top, F16, v.hint[0] ? v.hint : v.rate, 205, DIM);
    return;
  }
  text(top, F18, v.address, 165, INK);
  text(top, F16, v.hint, 187, DIM);
  text(top, F16, v.rate, 209, DIM);
}

void pollScreen() {
  if (!on) return;
  if (nextRow >= SIZE) {
    static uint32_t checkedMs = 0;
    static bool drawn = false;
    if (drawn && millis() - checkedMs < REFRESH_MS) return;
    checkedMs = millis();
    const View now = currentView();
    if (drawn && !memcmp(&now, &view, sizeof(view))) return;
    view = now;
    drawn = true;
    nextRow = 0;
  }
  drawStrip(view, nextRow);
  const uint8_t columns[] = {0, 0, 0, SIZE - 1}, rows[] = {0, (uint8_t)nextRow, 0, (uint8_t)(nextRow + STRIP - 1)};
  begin();
  command(0x2A, columns, 4);
  command(0x2B, rows, 4);
  command(0x2C, (const uint8_t *)strip, sizeof(strip));
  end();
  nextRow += STRIP;
}
