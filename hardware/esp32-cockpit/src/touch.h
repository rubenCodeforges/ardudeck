#pragma once
#include <Arduino.h>

enum TouchEvent : uint8_t { TOUCH_NONE, TOUCH_TAP, TOUCH_HOLD };

/** Uses the touch sensor on these pins; -1: none, and no pin is touched. */
void useTouch(int sda, int scl);
/** What a finger did since the last call. It counts anywhere on the glass, so the sensor's own axes do not matter. */
TouchEvent pollTouch();
/** "off", "searching", "ok" or "unknown": something answers that is no sensor known here. */
const char *touchState();
/** The sensor's name, or the addresses that answered. */
const char *touchChip();
