#pragma once
#include <initializer_list>
#include <stddef.h>
#include <stdint.h>
#include "raster.h"

enum Align : uint8_t { CENTER, LEFT, RIGHT };
struct RingCmd;
enum FontId : uint8_t { MONO, SANS, USUAL };
struct Point { float x, y; };

/** For every canvas: sky down to the horizon and ground from there, 0xRRGGBB. Not while one is painted. */
void setHorizonColors(uint32_t skyTop, uint32_t sky, uint32_t ground, uint32_t groundLow);

/**
 * Drawing calls in the style of a browser canvas, so the layouts read like the approved design's own code. A picture is
 * recorded once and then painted strip by strip, because a whole screen does not fit into the ESP32's memory.
 * Colours are 0xRRGGBB, alpha 0 to 1, angles in degrees clockwise.
 */
class Canvas {
 public:
  /** Reserves the memory, or more of it. Without enough it keeps what it has. */
  bool begin(size_t bytes);
  void clear();
  void paint(const scene::Target &t);

  void rect(uint32_t color, float x, float y, float w, float h, float alpha = 1);
  void strokeRect(uint32_t color, float width, float x, float y, float w, float h);
  void poly(uint32_t color, std::initializer_list<float> xy, float alpha = 1);
  void poly(uint32_t color, const Point *points, int count, float alpha = 1);  // up to 24
  void line(uint32_t color, float width, std::initializer_list<float> xy);
  void path(uint32_t color, float width, const Point *points, int count, bool closed = false);
  /** Angles as in a browser: 0 is to the right. */
  void ring(uint32_t color, float width, float x, float y, float r, float a0 = 0, float a1 = 360, bool roundEnds = false);
  void dot(uint32_t color, float x, float y, float r, float alpha = 1);
  /** Takes ASCII and × ° − · … ½ in UTF-8; a back quote is a × too. */
  void text(const char *s, float x, float y, float size, uint32_t color, Align align = CENTER, FontId font = USUAL);
  /** What USUAL text is written with. */
  void letters(FontId font) { letters_ = font; }
  /** Sky above and ground below the line at y0 in the turned picture, each with a gradient over its depth. */
  void horizon(float y0, float depth);
  /** A radar beam's trail: a sector of a circle that fades out over `span` degrees behind `angle` (0 = up, clockwise). `alpha` at the beam. */
  void trail(uint32_t color, float x, float y, float r, float angle, float span, float alpha);

  void dash(float on, float off) { dashOn_ = on; dashOff_ = off; }
  void alpha(float a) { alpha_ = a; }
  bool overflowed() const { return overflowed_; }
  size_t used() const { return used_; }

  /** For its own lifetime: moves the origin and turns what follows. */
  struct Turn {
    Turn(Canvas &c, float x, float y, float degrees);
    ~Turn();
    Canvas &c; float sn, cs, ox, oy;
  };
  /** For its own lifetime: draws everything larger, line widths and text too. */
  struct Scale {
    Scale(Canvas &c, float k) : c(c), before(c.zoom_) { c.zoom_ *= k; }
    ~Scale() { c.zoom_ = before; }
    Canvas &c; float before;
  };
  struct ClipRect {
    ClipRect(Canvas &c, float x, float y, float w, float h);
    ~ClipRect() { c.clip_ = before; }
    Canvas &c; uint8_t before;
  };
  /** Radius 0 = no circle. */
  struct ClipCircle {
    ClipCircle(Canvas &c, float x, float y, float r);
    ~ClipCircle() { c.clip_ = before; }
    Canvas &c; uint8_t before;
  };

 private:
  enum Kind : uint8_t { RECT, FILL, RING, BIG_RING, TEXT, HORIZON, TRAIL };
  struct Head { uint16_t size, color; int16_t y0, y1; uint8_t kind, clip, alpha, extra; };
  struct Area { int16_t x0, y0, x1, y1; float cx, cy, r, cx2, cy2, r2; };  // a circle can lie in another one
  struct Edge { int32_t x0, y0, x1, y1, slope, dir; };  // 1/256 pixel, downwards; slope 16 bits behind the point
  static const int MAX_CLIPS = 64, MAX_EDGES = 420, MAX_ROWS = 32;  // rows of a strip

  uint8_t *data_ = nullptr;
  Edge *edges_ = nullptr;
  size_t size_ = 0, used_ = 0;
  Area clips_[MAX_CLIPS];
  uint8_t clipCount_ = 1, clip_ = 0;
  float sn_ = 0, cs_ = 1, ox_ = 0, oy_ = 0, zoom_ = 1, alpha_ = 1, dashOn_ = 0, dashOff_ = 0;
  bool overflowed_ = false;
  int16_t left_[MAX_ROWS], right_[MAX_ROWS];  // what the clip leaves of each row
  FontId letters_ = MONO;

  Point at(float x, float y) const { x *= zoom_; y *= zoom_; return {ox_ + x * cs_ - y * sn_, oy_ + x * sn_ + y * cs_}; }
  void *add(Kind kind, size_t bytes, uint32_t color, float alpha, float y0, float y1, uint8_t extra = 0);
  void stroke(uint32_t color, float width, const Point *p, int count, bool closed);
  void arc(uint32_t color, Point p, float r, float w, float a0, float a1, bool round, float alpha);
  uint8_t addClip(const Area &a);
  void useClip(const scene::Target &t, const Area &clip);
  void paintTrail(const scene::Target &t, const float *d, int top, int bottom) const;
  void paintRing(const scene::Target &t, const RingCmd &c, int y0, int y1, uint16_t color, uint32_t alpha) const;
  void fill(const scene::Target &t, int edges, uint16_t color, uint8_t alpha, bool heavy = false);
  void addEdge(int &n, const scene::Target &t, int32_t ax, int32_t ay, int32_t bx, int32_t by);
};
