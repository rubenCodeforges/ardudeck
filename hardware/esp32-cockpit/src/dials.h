#pragma once
#include "canvas.h"
#include "flight.h"
#include "looks.h"

/** The instruments of ArduDeck's displays, drawn with lines and shapes so they fit a screen of any size. */
extern const int DIAL_COUNT;
const char *dialId(int dial);
/** Centred in w by h, as large as fits. */
void drawDial(Canvas &c, int dial, float w, float h, const Flight &f, const Look &look);
