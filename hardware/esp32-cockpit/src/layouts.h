#pragma once
#include "canvas.h"
#include "flight.h"
#include "looks.h"

typedef void (*LayoutDraw)(Canvas &c, float w, float h, const Flight &f, bool round);
struct Layout { const char *id; LayoutDraw draw; bool needsAttitude, hud; };

extern const Layout LAYOUTS[];
extern const int LAYOUT_COUNT;
int findLayout(const char *id);
static const uint32_t HUD_GREEN = 0x37ff5e;
int findLook(const char *id);
/** Colours and letters of every panel, the one colour of the HUD, and the pointers on every compass as bits of Bearing. */
void setLook(const Look &look, uint32_t hud, uint8_t bearings);
/** Records a layout, or says what is missing: stale values never stay on a panel. */
void drawLayout(Canvas &c, int layout, float w, float h, const Flight &f, bool round);
struct AreaBox { int16_t x, y, w, h; };
/** How a layout takes its area: as it is, as the simple one for round glass in a circle, or shaped to the window on round glass (wide: the usual content, tall: more of it). */
enum AreaForm : uint8_t { SHAPE_PLAIN, SHAPE_DISC, SHAPE_WIDE, SHAPE_TALL };
/** One of several layouts on a screen, in pixels of the upright picture. */
struct LayoutArea {
  int16_t x, y, w, h;  // may reach past the screen
  uint8_t layout;
  uint16_t zoom;       // percent: the layout is drawn for w / zoom by h / zoom
  AreaBox seen;        // the window on it, inside the screen
  bool round;          // the window is a circle
  AreaForm form;
};
static const int MAX_AREAS = 6;
void drawAreas(Canvas &c, const LayoutArea *areas, int count, float w, float h, const Flight &f, bool round);
/** Wiring check: which screen this is, which way is up, colours, edges and whether data arrives. */
void drawWiring(Canvas &c, float w, float h, const Flight &f, bool round, int screen);
