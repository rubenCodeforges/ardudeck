#include "touch.h"
#include <Wire.h>

static const uint8_t FT_ADDRESS = 0x38, GT_ADDRESSES[] = {0x5D, 0x14};
static const uint32_t POLL_MS = 15, SEARCH_MS = 5000, HOLD_MS = 700;
static const int LOST_AFTER = 20;  // reads in a row without an answer

enum Kind : uint8_t { NOTHING, FT6X36, GT911 };
static int sdaPin = -1, sclPin = -1;
static Kind kind = NOTHING;
static uint8_t address = 0;
static char name[40] = "";
static uint32_t searchedMs = 0, polledMs = 0, downMs = 0;
static bool searched = false, scanned = false, down = false, held = false;
static int misses = 0;

static bool read(uint8_t from, uint16_t reg, bool wide, uint8_t *data, size_t len) {
  Wire.beginTransmission(from);
  if (wide) Wire.write((uint8_t)(reg >> 8));
  Wire.write((uint8_t)reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)from, (int)len) != len) return false;
  for (size_t i = 0; i < len; ++i) data[i] = Wire.read();
  return true;
}

static bool answers(uint8_t at) {
  Wire.beginTransmission(at);
  return Wire.endTransmission() == 0;
}

static void search() {
  // A line held low lets every question run into its time limit, which would stop the picture.
  if (digitalRead(sdaPin) == LOW || digitalRead(sclPin) == LOW) return;
  uint8_t id = 0;
  if (answers(FT_ADDRESS) && read(FT_ADDRESS, 0xA3, false, &id, 1)) {
    kind = FT6X36;
    address = FT_ADDRESS;
    snprintf(name, sizeof(name), "FT6x36 (0x%02X)", id);
    return;
  }
  for (uint8_t at : GT_ADDRESSES) {
    char product[5] = {};
    if (!answers(at) || !read(at, 0x8140, true, (uint8_t *)product, 4)) continue;
    if (strncmp(product, "9", 1)) continue;
    kind = GT911;
    address = at;
    snprintf(name, sizeof(name), "GT%s", product);
    return;
  }
  // Whatever else answers is only looked up once, for the report; it takes too long to repeat.
  if (scanned) return;
  scanned = true;
  size_t used = 0;
  for (uint8_t at = 0x08; at < 0x78 && used + 6 < sizeof(name); ++at) if (answers(at)) used += snprintf(name + used, sizeof(name) - used, "%s0x%02X", used ? " " : "", at);
}

/** Whether a finger is on the glass. False when the sensor did not answer. */
static bool readFinger(bool &touched) {
  uint8_t count = 0;
  if (kind == FT6X36) {
    if (!read(address, 0x02, false, &count, 1)) return false;
    count &= 0x0F;
    touched = count == 1 || count == 2;
    return true;
  }
  if (!read(address, 0x814E, true, &count, 1)) return false;
  if (!(count & 0x80)) return true;  // nothing new since the last read
  touched = (count & 0x0F) > 0;
  Wire.beginTransmission(address);
  Wire.write(0x81);
  Wire.write(0x4E);
  Wire.write((uint8_t)0);
  return Wire.endTransmission() == 0;
}

void useTouch(int sda, int scl) {
  if (sda == sdaPin && scl == sclPin) return;
  if (sdaPin >= 0) Wire.end();
  sdaPin = sda;
  sclPin = scl;
  kind = NOTHING;
  name[0] = '\0';
  searched = scanned = down = held = false;
  if (sda < 0) return;
  Wire.begin(sda, scl, 100000);  // slow enough for jumper wires and the chip's own weak pull-ups
  Wire.setTimeOut(10);
}

TouchEvent pollTouch() {
  if (sdaPin < 0) return TOUCH_NONE;
  const uint32_t now = millis();
  if (kind == NOTHING) {
    if (searched && now - searchedMs < SEARCH_MS) return TOUCH_NONE;
    searched = true;
    search();
    searchedMs = millis();
    misses = 0;
    down = held = false;
    return TOUCH_NONE;
  }
  if (now - polledMs < POLL_MS) return TOUCH_NONE;
  polledMs = now;
  bool touched = down;
  if (!readFinger(touched)) {
    if (++misses >= LOST_AFTER) kind = NOTHING;
    return TOUCH_NONE;
  }
  misses = 0;
  if (touched && !down) { down = true; held = false; downMs = now; return TOUCH_NONE; }
  if (touched && !held && now - downMs >= HOLD_MS) { held = true; return TOUCH_HOLD; }
  if (!touched && down) { down = false; return held ? TOUCH_NONE : TOUCH_TAP; }
  return TOUCH_NONE;
}

const char *touchState() { return sdaPin < 0 ? "off" : kind != NOTHING ? "ok" : name[0] ? "unknown" : "searching"; }
const char *touchChip() { return name; }
