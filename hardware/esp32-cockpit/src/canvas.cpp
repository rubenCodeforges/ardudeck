#include "canvas.h"
#include <math.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include "glyphs.h"

using scene::clampF; using scene::floorI; using scene::maxF; using scene::minF; using scene::mix; using scene::swap16; using scene::Target;
static const float RAD = 0.01745329252f;
typedef int32_t __attribute__((may_alias)) Cover;  // in the memory of the float coverage
static const float EM = 2000;

// The C3 has no floating point unit, so nothing here may use floats per pixel or per row: they made a picture take up to
// 0.8 s there. Recording uses them, painting works in fixed point: positions in 1/256 pixel, circles in 1/128.
static int32_t fix8(float v) { return (int32_t)lroundf(clampF(v, -2e6f, 2e6f) * 256); }
static uint32_t root(uint32_t v) {
  uint32_t r = 0;
  for (uint32_t bit = 1u << 15; bit; bit >>= 1) { const uint32_t q = r | bit; if (q * q <= v) r = q; }
  return r;
}
struct RingCmd {
  int32_t cx, cy;          // 1/128 pixel
  uint16_t ro, ri, rc;     // radii of the outer and inner edge and of the round ends, 1/128 pixel
  uint8_t thin, flags;     // coverage of a stroke thinner than a pixel, 255 = whole
  int16_t s0, c0, s1, c1;  // ends: (sin, -cos) * 16384; only with PARTIAL
  int16_t x0, x1;
};
enum : uint8_t { PARTIAL = 1, WIDE = 2, ROUND = 4 };
static const float MAX_RING = 350;  // pixels; the squares above this do not fit 32 bits

/** Rounded: cut off, the design's dark greys turn brown. */
static uint16_t nearest565(uint32_t c) {
  return (uint16_t)(((c >> 16 & 255) * 31 + 127) / 255 << 11 | ((c >> 8 & 255) * 63 + 127) / 255 << 5 | ((c & 255) * 31 + 127) / 255);
}

bool Canvas::begin(size_t bytes) {
  if (!edges_) edges_ = (Edge *)malloc(sizeof(Edge) * MAX_EDGES);
  if (bytes > size_) {
    uint8_t *more = (uint8_t *)malloc(bytes);
    if (!more) return false;
    free(data_);
    data_ = more;
    size_ = bytes;
  }
  clear();
  return edges_;
}

void Canvas::clear() {
  used_ = 0;
  clipCount_ = 1;
  clip_ = 0;
  clips_[0] = {-32000, -32000, 32000, 32000, 0, 0, 0, 0, 0, 0};
  sn_ = ox_ = oy_ = dashOn_ = 0;
  cs_ = alpha_ = zoom_ = 1;
  overflowed_ = false;
}

void *Canvas::add(Kind kind, size_t bytes, uint32_t color, float alpha, float y0, float y1, uint8_t extra) {
  const size_t whole = (sizeof(Head) + bytes + 3) & ~(size_t)3;
  const Area &c = clips_[clip_];
  const float top = maxF(floorf(y0), c.y0), bottom = minF(ceilf(y1) + 1, c.y1);
  if (top >= bottom || alpha <= 0) return nullptr;
  if (used_ + whole > size_) { overflowed_ = true; return nullptr; }
  Head *h = (Head *)(data_ + used_);
  used_ += whole;
  *h = {(uint16_t)whole, nearest565(color), (int16_t)clampF(top, -32000, 32000), (int16_t)clampF(bottom, -32000, 32000),
        kind, clip_, (uint8_t)(clampF(alpha * alpha_, 0, 1) * 255 + 0.5f), extra};
  return h + 1;
}

// --- State ------------------------------------------------------------------

Canvas::Turn::Turn(Canvas &canvas, float x, float y, float degrees) : c(canvas), sn(c.sn_), cs(c.cs_), ox(c.ox_), oy(c.oy_) {
  const Point o = c.at(x, y);
  const float s = sinf(degrees * RAD), k = cosf(degrees * RAD);
  c.ox_ = o.x;
  c.oy_ = o.y;
  c.cs_ = cs * k - sn * s;
  c.sn_ = sn * k + cs * s;
}
Canvas::Turn::~Turn() { c.sn_ = sn; c.cs_ = cs; c.ox_ = ox; c.oy_ = oy; }

uint8_t Canvas::addClip(const Area &a) {
  if (clipCount_ >= MAX_CLIPS) { overflowed_ = true; return clip_; }
  clips_[clipCount_] = a;
  return clipCount_++;
}
Canvas::ClipRect::ClipRect(Canvas &canvas, float x, float y, float w, float h) : c(canvas), before(c.clip_) {
  Area a = c.clips_[before];
  const Point p = c.at(x, y);
  w *= c.zoom_;
  h *= c.zoom_;
  a.x0 = maxF(a.x0, lroundf(p.x)); a.y0 = maxF(a.y0, lroundf(p.y));
  a.x1 = minF(a.x1, lroundf(p.x + w)); a.y1 = minF(a.y1, lroundf(p.y + h));
  c.clip_ = c.addClip(a);
}
Canvas::ClipCircle::ClipCircle(Canvas &canvas, float x, float y, float r) : c(canvas), before(c.clip_) {
  Area a = c.clips_[before];
  if (r <= 0) return;  // none
  const Point p = c.at(x, y);
  r *= c.zoom_;
  // Room for two. Of three the largest goes: what it would cut lies outside the others.
  if (a.r > 0 && (a.r2 <= 0 || a.r < a.r2)) { a.cx2 = a.cx; a.cy2 = a.cy; a.r2 = a.r; }
  a.cx = p.x; a.cy = p.y; a.r = r;
  a.y0 = maxF(a.y0, floorf(p.y - r)); a.y1 = minF(a.y1, ceilf(p.y + r));
  c.clip_ = c.addClip(a);
}

// --- Recording --------------------------------------------------------------

void Canvas::rect(uint32_t color, float x, float y, float w, float h, float alpha) {
  if (sn_ != 0) { poly(color, {x, y, x + w, y, x + w, y + h, x, y + h}, alpha); return; }
  const Point p = at(x, y);
  w = maxF(w, 0) * zoom_;
  h = maxF(h, 0) * zoom_;
  int32_t *d = (int32_t *)add(RECT, 16, color, alpha, p.y, p.y + h);
  if (d) { d[0] = fix8(p.x); d[1] = fix8(p.y); d[2] = fix8(p.x + w); d[3] = fix8(p.y + h); }
}

static void fixPoints(void *to, const Point *p, int n) {
  int32_t *d = (int32_t *)to;
  for (int i = 0; i < n; ++i) { *d++ = fix8(p[i].x); *d++ = fix8(p[i].y); }
}

void Canvas::poly(uint32_t color, std::initializer_list<float> xy, float alpha) {
  const int n = minF(xy.size() / 2, 24);
  Point p[24];
  const float *v = xy.begin();
  for (int i = 0; i < n; ++i) p[i] = {v[i * 2], v[i * 2 + 1]};
  poly(color, p, n, alpha);
}
void Canvas::poly(uint32_t color, const Point *points, int count, float alpha) {
  Point p[24];
  const int n = minF(count, 24);
  float y0 = 1e9f, y1 = -1e9f;
  for (int i = 0; i < n; ++i) { p[i] = at(points[i].x, points[i].y); y0 = minF(y0, p[i].y); y1 = maxF(y1, p[i].y); }
  void *d = add(FILL, n * sizeof(Point), color, alpha, y0, y1, 0);
  if (d) fixPoints(d, p, n);
}

#if __XTENSA__
// GCC 8 for the ESP32 and S3 fails on this function at -O2 ("insn does not satisfy its constraints").
__attribute__((optimize("O1")))
#endif
/** The outline of a stroke as four-cornered pieces, all wound the same way so overlaps count once. */
void Canvas::stroke(uint32_t color, float width, const Point *p, int count, bool closed) {
  static const int PIECE = 24;  // quads in one command
  const float half = width * 0.5f;
  int from = 0;
  const int segments = closed ? count : count - 1;
  while (from < segments) {
    const int to = from + PIECE / 2 < segments ? from + PIECE / 2 : segments;
    Point q[PIECE][4];
    int n = 0;
    float y0 = 1e9f, y1 = -1e9f;
    for (int i = from; i < to; ++i) {
      const Point a = p[i], b = p[(i + 1) % count];
      const float dx = b.x - a.x, dy = b.y - a.y, len = sqrtf(dx * dx + dy * dy);
      if (len < 1e-4f) continue;
      const float nx = -dy / len * half, ny = dx / len * half;
      Point *o = q[n++];
      o[0] = {a.x + nx, a.y + ny}; o[1] = {b.x + nx, b.y + ny}; o[2] = {b.x - nx, b.y - ny}; o[3] = {a.x - nx, a.y - ny};
      if (i + 1 >= segments && !closed) continue;
      // Pointed corner where the next piece goes off in another direction.
      const Point e = p[(i + 2) % count];
      const float ex = e.x - b.x, ey = e.y - b.y, el = sqrtf(ex * ex + ey * ey);
      if (el < 1e-4f) continue;
      const float cross = (dx * ey - dy * ex) / (len * el), dot = (dx * ex + dy * ey) / (len * el);
      if (fabsf(cross) < 0.05f) continue;
      const float side = cross > 0 ? -1 : 1, mx = -ey / el * half, my = ex / el * half;
      const Point c1 = {b.x + side * nx, b.y + side * ny}, c2 = {b.x + side * mx, b.y + side * my};
      const float k = 1 / (1 + dot);
      Point tip = {b.x + side * (nx + mx) * k, b.y + side * (ny + my) * k};
      if (1 + dot < 0.02f) tip = {(c1.x + c2.x) / 2, (c1.y + c2.y) / 2};
      Point *j = q[n++];
      if (side > 0) { j[0] = b; j[1] = c1; j[2] = tip; j[3] = c2; } else { j[0] = b; j[1] = c2; j[2] = tip; j[3] = c1; }
      const float area = (j[1].x - j[0].x) * (j[2].y - j[0].y) - (j[2].x - j[0].x) * (j[1].y - j[0].y);
      const float quad = (o[1].x - o[0].x) * (o[2].y - o[0].y) - (o[2].x - o[0].x) * (o[1].y - o[0].y);
      if (area * quad < 0) { const Point s = j[1]; j[1] = j[3]; j[3] = s; }
    }
    for (int i = 0; i < n; ++i) for (const Point &v : q[i]) { y0 = minF(y0, v.y); y1 = maxF(y1, v.y); }
    void *d = n ? add(FILL, n * sizeof(q[0]), color, 1, y0, y1, 4) : nullptr;
    if (d) fixPoints(d, q[0], n * 4);
    from = to;
  }
}

void Canvas::path(uint32_t color, float width, const Point *points, int count, bool closed) {
  Point p[2];
  width *= zoom_;
  // Already turned pieces go out in runs that fit the stack.
  static const int RUN = 64;
  Point run[RUN];
  if (dashOn_ <= 0) {
    if (count <= RUN) { for (int i = 0; i < count; ++i) run[i] = at(points[i].x, points[i].y); stroke(color, width, run, count, closed); return; }
    for (int i = 0; i + 1 < count; i += RUN - 1) {
      const int n = count - i < RUN ? count - i : RUN;
      for (int k = 0; k < n; ++k) run[k] = at(points[i + k].x, points[i + k].y);
      stroke(color, width, run, n, false);
    }
    return;
  }
  for (int i = 0; i + 1 < count; ++i) {
    const float dx = points[i + 1].x - points[i].x, dy = points[i + 1].y - points[i].y, len = sqrtf(dx * dx + dy * dy);
    for (float s = 0; s < len; s += dashOn_ + dashOff_) {
      const float e = minF(len, s + dashOn_);
      p[0] = at(points[i].x + dx * s / len, points[i].y + dy * s / len);
      p[1] = at(points[i].x + dx * e / len, points[i].y + dy * e / len);
      stroke(color, width, p, 2, false);
    }
  }
}
void Canvas::line(uint32_t color, float width, std::initializer_list<float> xy) { path(color, width, (const Point *)xy.begin(), xy.size() / 2); }
void Canvas::strokeRect(uint32_t color, float width, float x, float y, float w, float h) {
  const Point p[4] = {{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}};
  path(color, width, p, 4, true);
}

void Canvas::ring(uint32_t color, float width, float x, float y, float r, float a0, float a1, bool roundEnds) {
  const float turned = a1 - a0 < 360 ? atan2f(sn_, cs_) / RAD + 90 : 0;
  arc(color, at(x, y), r * zoom_, width * zoom_, a0 + turned, a1 + turned, roundEnds, 1);
}
void Canvas::dot(uint32_t color, float x, float y, float r, float alpha) {
  r *= zoom_;
  arc(color, at(x, y), r * 0.5f, r, 0, 360, false, alpha);
}

/** Angles clockwise from 12 o'clock. */
void Canvas::arc(uint32_t color, Point p, float r, float w, float a0, float a1, bool round, float alpha) {
  const float span = a1 - a0, ro = r + w * 0.5f, ri = maxF(0, r - w * 0.5f), rc = w * 0.5f;
  if (!(fabsf(a0) < 7200) || !(fabsf(span) < 7200) || (span <= 0 && !round) || !(ro > 0)) return;
  const bool full = span >= 359.99f;
  if (ro > MAX_RING) {
    float *d = (float *)add(BIG_RING, 24, color, alpha, p.y - ro - 1, p.y + ro + 1, round);
    if (d) { d[0] = p.x; d[1] = p.y; d[2] = r; d[3] = w; d[4] = a0; d[5] = a1; }
    return;
  }
  float x0 = -ro, x1 = ro, y0 = -ro, y1 = ro, s0 = 0, c0 = 0, s1 = 0, c1 = 0;
  if (!full) {
    s0 = sinf(a0 * RAD); c0 = -cosf(a0 * RAD); s1 = sinf(a1 * RAD); c1 = -cosf(a1 * RAD);
    const float pad = round ? w : rc;
    x0 = minF(s0, s1) * r - pad; x1 = maxF(s0, s1) * r + pad; y0 = minF(c0, c1) * r - pad; y1 = maxF(c0, c1) * r + pad;
    for (int q = (int)ceilf(a0 / 90); q * 90 <= a1; ++q) switch (q & 3) { case 0: y0 = -ro; break; case 1: x1 = ro; break; case 2: y1 = ro; break; default: x0 = -ro; }
  }
  RingCmd *d = (RingCmd *)add(RING, full ? offsetof(RingCmd, s0) : sizeof(RingCmd), color, alpha, p.y + y0 - 1, p.y + y1 + 1);
  if (!d) return;
  d->cx = fix8(p.x) >> 1; d->cy = fix8(p.y) >> 1;
  d->ro = (uint16_t)lroundf(ro * 128); d->ri = (uint16_t)lroundf(ri * 128); d->rc = (uint16_t)lroundf(rc * 128);
  d->thin = (uint8_t)(minF(w, 1) * 255 + 0.5f);
  d->flags = full ? 0 : PARTIAL | (span > 180 ? WIDE : 0) | (round ? ROUND : 0);
  if (full) return;
  d->s0 = (int16_t)lroundf(s0 * 16384); d->c0 = (int16_t)lroundf(c0 * 16384); d->s1 = (int16_t)lroundf(s1 * 16384); d->c1 = (int16_t)lroundf(c1 * 16384);
  d->x0 = (int16_t)clampF(floorf(p.x + x0 - 1), -32000, 32000); d->x1 = (int16_t)clampF(ceilf(p.x + x1 + 1), -32000, 32000);
}

static const GlyphOutline &outline(FontId font, uint8_t c) {
  return GLYPHS[font * GLYPHS_PER_FONT + (c >= 0x20 && c < 0x20 + GLYPHS_PER_FONT ? c - 0x20 : '?' - 0x20)];
}
/** sn and cs: pixels / 256 per font unit, 14 bits behind the point. */
struct TextCmd { int32_t x, y, sn, cs; int16_t size; uint8_t font, count; char s[4]; };

/** One byte per letter, as glyphs.h counts them. */
static int lettersOf(const char *s, char *out, int room) {
  static const struct { const char *utf8; uint8_t code; } SIGNS[] = {{"×", 0x60}, {"°", 0x7f}, {"−", 0x80}, {"·", 0x81}, {"…", 0x82}, {"½", 0x83}};
  int n = 0;
  while (*s && n < room) {
    const char *from = s;
    if ((uint8_t)*s < 0x80) { out[n++] = *s++; continue; }
    for (const auto &sign : SIGNS) if (!strncmp(s, sign.utf8, strlen(sign.utf8))) { out[n++] = (char)sign.code; s += strlen(sign.utf8); break; }
    if (s == from) { out[n++] = '?'; while ((uint8_t)*++s >> 6 == 2) {} }
  }
  return n;
}

void Canvas::text(const char *utf8, float x, float y, float size, uint32_t color, Align align, FontId font) {
  char s[96];
  const int n = lettersOf(utf8, s, sizeof(s));
  if (font == USUAL) font = letters_;
  // The mono cut spaces . and : too wide; the sans digits have the same width.
  if (strpbrk(utf8, ".:")) font = SANS;
  if (!n) return;
  float width = 0;
  for (int i = 0; i < n; ++i) width += outline(font, s[i]).advance;
  width *= size / EM;
  x -= align == CENTER ? width / 2 : align == RIGHT ? width : 0;
  y += size * 0.36f;
  const Point a = at(x, y - size), b = at(x + width, y - size), c = at(x, y + size * 0.3f), d = at(x + width, y + size * 0.3f);
  TextCmd *t = (TextCmd *)add(TEXT, sizeof(TextCmd) + n, color, 1, minF(minF(a.y, b.y), minF(c.y, d.y)), maxF(maxF(a.y, b.y), maxF(c.y, d.y)));
  if (!t) return;
  const Point o = at(x, y);
  const float unit = size * zoom_ / EM * 256 * 16384;
  *t = {fix8(o.x), fix8(o.y), (int32_t)lroundf(sn_ * unit), (int32_t)lroundf(cs_ * unit), (int16_t)ceilf(size * zoom_), font, (uint8_t)n, {}};
  memcpy(t->s, s, n);
}

void Canvas::horizon(float y0, float depth) {
  float *d = (float *)add(HORIZON, 24, 0, 1, -32000, 32000);
  if (d) { d[0] = ox_; d[1] = oy_; d[2] = sn_; d[3] = cs_; d[4] = y0 * zoom_; d[5] = depth * zoom_; }
}

void Canvas::trail(uint32_t color, float x, float y, float r, float angle, float span, float alpha) {
  const Point p = at(x, y);
  r *= zoom_;
  float *d = (float *)add(TRAIL, 28, color, 1, p.y - r, p.y + r);
  if (!d) return;
  const float a = (angle + atan2f(sn_, cs_) / RAD) * RAD;
  d[0] = p.x; d[1] = p.y; d[2] = r; d[3] = a; d[4] = span * RAD; d[5] = alpha;
  memcpy(d + 6, &color, sizeof(color));
}

// --- Painting ---------------------------------------------------------------

/** How far (c, s) is round, in 1/4096 of a quarter turn from 0 to half a turn, good to 0.3 degrees. */
static int32_t angleOf(int32_t c, int32_t s) {
  const int32_t m = c < 0 ? -c : c, lo = m < s ? m : s, hi = m < s ? s : m, q = hi ? (lo << 12) / hi : 0;
  const int32_t a = q * (2048 + (712 * (4096 - q) >> 12)) >> 12, up = s > m ? 4096 - a : a;
  return c < 0 ? 8192 - up : up;
}

/** Blended in full precision with a 4 x 4 pattern for the rest: 16 bit colour alone shows every step of so dark a fade as an edge. */
void Canvas::paintTrail(const Target &t, const float *d, int top, int bottom) const {
  static const uint8_t BAYER[16] = {0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5};
  uint32_t color;
  memcpy(&color, d + 6, sizeof(color));
  // Colours with 8 bits behind the point.
  const int32_t red = (color >> 16 & 255) * (31 * 256) / 255, green = (color >> 8 & 255) * (63 * 256) / 255, blue = (color & 255) * (31 * 256) / 255;
  const int32_t bx = lroundf(sinf(d[3]) * 4096), by = -lroundf(cosf(d[3]) * 4096), cx = fix8(d[0]) >> 1, cy = fix8(d[1]) >> 1, r = fix8(d[2]) >> 1;
  const int32_t perSpan = lroundf(16 * 65536 * 1.5707963f / d[4] / 4096 * 16), strength = lroundf(d[5] * 65536), out = r + 64;
  for (int y = top; y < bottom; ++y) {
    const int32_t dy = y * 128 + 64 - cy, in = out * out - dy * dy;
    if (in <= 0) continue;
    const int32_t half = root(in);
    int x0 = (cx - half) >> 7, x1 = ((cx + half) >> 7) + 1;
    const int i = y - t.top;
    if (x0 < left_[i]) x0 = left_[i];
    if (x1 > right_[i]) x1 = right_[i];
    uint16_t *row = t.px + i * t.w;
    const uint8_t *cell = BAYER + (y & 3) * 4;
    int32_t dx = x0 * 128 + 64 - cx, behind = by * dx - bx * dy, along = bx * dx + by * dy;  // 19 bits behind the point
    for (int x = x0; x < x1; ++x, dx += 128, behind += by * 128, along += bx * 128) {
      if (behind < (along > 0 ? -262144 : 0)) continue;
      const int32_t back = behind > 0 ? (angleOf(along >> 10, behind >> 10) * perSpan) >> 8 : 0;  // 16 bits
      if (back >= 65536) continue;
      const int32_t rest = (65536 - back) >> 4;                 // 12 bits
      int32_t a = (rest * rest >> 12) * (strength >> 4) >> 8;  // 16 bits
      const int32_t rim = (in - dx * dx) / out;  // twice the distance to the edge
      if (rim <= 0) continue;
      if (rim < 256) a = a * rim >> 8;
      if (along > 0 && behind < 262144) a = a * ((behind + 262144) >> 11) >> 8;
      a >>= 4;  // 12 bits
      const int32_t b = 4096 - a, step = (cell[x & 3] * 2 + 1) << 15;  // 20 bits
      const uint16_t was = swap16(row[x]);
      const int32_t cr = ((was >> 11) * b << 8) + red * a + step, cg = ((was >> 5 & 63) * b << 8) + green * a + step, cb = ((was & 31) * b << 8) + blue * a + step;
      row[x] = swap16((cr >> 20) << 11 | (cg >> 20) << 5 | cb >> 20);
    }
  }
}

/** Where the edge is at `y`, for edges that reach far outside the screen. */
static int32_t xAt(int32_t ax, int32_t ay, int32_t bx, int32_t by, int32_t y) { return ax + (int32_t)((int64_t)(bx - ax) * (y - ay) / (by - ay)); }

/** Keeps the part of the edge that is in the rows of this strip's neighbourhood. */
void Canvas::addEdge(int &n, const Target &t, int32_t ax, int32_t ay, int32_t bx, int32_t by) {
  int32_t dir = 1;
  if (ay > by) { const int32_t x = ax, y = ay; ax = bx; ay = by; bx = x; by = y; dir = -1; }
  const int32_t top = t.top << 8, bottom = (t.top + t.h) << 8;
  if (ay == by || by <= top || ay >= bottom || n >= MAX_EDGES) return;
  static const int32_t FAR = 1024 << 8;
  if (ay < -FAR) { ax = xAt(ax, ay, bx, by, -FAR); ay = -FAR; }
  if (by > FAR) { bx = xAt(ax, ay, bx, by, FAR); by = FAR; }
  const int32_t dx = bx - ax, dy = by - ay;
  int32_t slope;
  if (dx < 32768 && dx > -32768) slope = dx * 65536 / dy;
  else {
    const int64_t s = (int64_t)dx * 65536 / dy;
    slope = s > 2147483647 ? 2147483647 : s < -2147483647 ? -2147483647 : (int32_t)s;
  }
  edges_[n++] = {ax, ay, bx, by, slope, dir};
}

/** Fills what the edges enclose, with the exact share of each pixel that is covered. */
void Canvas::fill(const Target &t, int count, uint16_t color, uint8_t alpha, bool heavy) {
  int32_t minY = 0x7fffffff, maxY = -0x7fffffff;
  for (int i = 0; i < count; ++i) { if (edges_[i].y0 < minY) minY = edges_[i].y0; if (edges_[i].y1 > maxY) maxY = edges_[i].y1; }
  if (!count) return;
  const int y0 = minY >> 8 > t.top ? minY >> 8 : t.top, y1 = (maxY + 255) >> 8 < t.top + t.h ? (maxY + 255) >> 8 : t.top + t.h;
  Cover *acc = (Cover *)t.s->acc;  // 65536 = covered
  const uint16_t solid = swap16(color);
  uint8_t used[SCENE_MAX_WIDTH / 8 + 2];
  for (int y = y0; y < y1; ++y) {
    const int x0 = left_[y - t.top], x1 = right_[y - t.top];
    if (x0 >= x1) continue;
    const int32_t rowTop = y << 8, rowEnd = rowTop + 256, left = x0 << 8, right = x1 << 8;
    int lo = x1, hi = x0;
    const auto touch = [&](int x) {  // clears eight columns at a time, only where an edge passes
      if (lo > hi) { lo = x >> 3; hi = lo; memset(acc + lo * 8, 0, 32); used[lo] = 1; return; }
      const int b = x >> 3;
      while (b < lo) used[--lo] = 0;
      while (b > hi) used[++hi] = 0;
      if (!used[b]) { used[b] = 1; memset(acc + b * 8, 0, 32); }
    };
    for (int i = 0; i < count; ++i) {
      const Edge &e = edges_[i];
      const int32_t ya = e.y0 > rowTop ? e.y0 : rowTop, yb = e.y1 < rowEnd ? e.y1 : rowEnd;
      if (ya >= yb) continue;
      int32_t xa = e.x0 + (int32_t)((int64_t)(ya - e.y0) * e.slope >> 16), xb = e.x0 + (int32_t)((int64_t)(yb - e.y0) * e.slope >> 16), d = (yb - ya) * e.dir;
      if (xa > xb) { const int32_t s = xa; xa = xb; xb = s; }
      // Left of the row counts in full from its first pixel; right of it not at all.
      if (xb <= left) { touch(x0); acc[x0] += d * 256; continue; }
      if (xa >= right) continue;
      if (xa < left) { const int32_t part = (int32_t)((int64_t)(left - xa) * d / (xb - xa)); touch(x0); acc[x0] += part * 256; d -= part; xa = left; }
      if (xb > right) { d = (int32_t)((int64_t)(right - xa) * d / (xb - xa)); xb = right; }
      const int ia = xa >> 8, ib = xb >> 8;
      if (ia == ib) {
        const int32_t m = ((xa + xb) >> 1) - (ia << 8);
        touch(ia);
        acc[ia] += d * (256 - m);
        if (ia + 1 < x1) { touch(ia + 1); acc[ia + 1] += d * m; }
      } else {
        const int32_t k = d * 65536 / (xb - xa);
        int32_t sum = 0, prev = 0;
        for (int x = ia; x <= ib; ++x) {
          const int32_t l = x == ia ? xa - (x << 8) : 0, r = x == ib ? xb - (x << 8) : 256;
          if (r <= l || x >= x1) break;
          const int32_t part = (r - l) * k >> 8, cover = sum + (part >> 4) * (512 - l - r) / 32;
          touch(x);
          acc[x] += cover - prev; prev = cover; sum += part;
        }
        if (ib + 1 < x1) { touch(ib + 1); acc[ib + 1] += d * 256 - prev; }
      }
    }
    if (lo > hi) continue;
    uint16_t *row = t.px + (y - t.top) * t.w;
    int32_t run = 0;
    uint32_t a = 0;
    for (int b = lo; b <= hi; ++b) {
      const int from = b * 8 > x0 ? b * 8 : x0, to = b * 8 + 8 < x1 ? b * 8 + 8 : x1;
      if (!used[b]) {
        if (a >= 252) for (int x = from; x < to; ++x) row[x] = solid; else if (a) for (int x = from; x < to; ++x) mix(row[x], color, a);
        continue;
      }
      for (int x = from; x < to; ++x) {
        if (acc[x]) {
          run += acc[x];
          uint32_t cover = run < 0 ? -run : run;
          if (heavy && cover < 65536) { const uint32_t c = cover >> 4; cover = c * (5939 - (1843 * c >> 12)) >> 8; }
          a = cover < 524 ? 0 : cover > 65011 ? alpha : cover * alpha >> 16;
        }
        if (a >= 252) row[x] = solid; else if (a) mix(row[x], color, a);
      }
    }
    // Closed by an edge right of the row.
    if (a >= 252) for (int x = hi * 8 + 8; x < x1; ++x) row[x] = solid; else if (a) for (int x = hi * 8 + 8; x < x1; ++x) mix(row[x], color, a);
  }
}

void Canvas::paintRing(const Target &t, const RingCmd &c, int y0, int y1, uint16_t color, uint32_t alpha) const {
  // Squares have 14 bits behind the point.
  const int32_t ro = c.ro, ri = c.ri, out = ro + 64, roSq = ro * ro, riSq = ri * ri, outSq = out * out, hole = ri > 64 ? (ri - 64) * (ri - 64) : -1;
  const int32_t solidOut = ro > 64 ? (ro - 64) * (ro - 64) : 0, solidIn = ri > 0 ? (ri + 64) * (ri + 64) : -1;
  const int32_t perOut = (1 << 23) / ro, perIn = ri > 64 ? (1 << 23) / ri : 0, nearOut = ro * 128, nearIn = ri * 128;
  const uint32_t strength = alpha * (c.thin + 1) >> 8;
  const uint16_t solid = swap16(color);
  const bool partial = c.flags & PARTIAL, wide = c.flags & WIDE, round = c.flags & ROUND;
  // Middles of the round ends.
  const int32_t mid = (ro + (ri > 0 ? ri : ro - 2 * c.rc)) / 2, ex0 = partial ? c.s0 * mid >> 14 : 0, ey0 = partial ? c.c0 * mid >> 14 : 0, ex1 = partial ? c.s1 * mid >> 14 : 0,
                ey1 = partial ? c.c1 * mid >> 14 : 0, endSq = (c.rc + 64) * (c.rc + 64);
  for (int y = y0; y < y1; ++y) {
    const int32_t dy = y * 128 + 64 - c.cy;
    if (dy >= out || dy <= -out) continue;
    const int32_t dy2 = dy * dy, xo = root(outSq - dy2), xi = hole > dy2 ? root(hole - dy2) : 0;
    const int32_t so = solidOut > dy2 ? root(solidOut - dy2) : 0, si = solidIn > dy2 ? root(solidIn - dy2) + 1 : 0;
    int ca = left_[y - t.top], cb = right_[y - t.top];
    if (partial) { if (ca < c.x0) ca = c.x0; if (cb > c.x1) cb = c.x1; }
    uint16_t *row = t.px + (y - t.top) * t.w;
    for (int side = 0; side < 2; ++side) {
      const int split = ((c.cx - xi) >> 7) + 1;
      int xa = side ? (c.cx + xi) >> 7 : (c.cx - xo) >> 7, xb = side ? ((c.cx + xo) >> 7) + 1 : split;
      if (side && xa < split) xa = split;
      if (xa < ca) xa = ca;
      if (xb > cb) xb = cb;
      if (xa >= xb) continue;
      // The stretch that needs no edge blending.
      int sa = xb, sb = xb;
      if (so > 0) {
        sa = (c.cx + (side ? si : -so) + 63) >> 7;
        sb = ((c.cx + (side ? so : -si) - 64) >> 7) + 1;
        if (sa < xa) sa = xa;
        if (sb > xb) sb = xb;
        if (sb <= sa) sa = sb = xb;
      }
      int32_t dx = xa * 128 + 64 - c.cx;
      // Distance inside each end's line, 21 bits behind the point.
      int32_t e0 = partial ? c.s0 * dy - c.c0 * dx : 0, e1 = partial ? dx * c.c1 - dy * c.s1 : 0;
      const int32_t step0 = partial ? -c.c0 * 128 : 0, step1 = partial ? c.c1 * 128 : 0;
      for (int x = xa; x < xb; ++x, dx += 128, e0 += step0, e1 += step1) {
        if (!partial && x == sa) {
          if (strength >= 252) for (; x < sb; ++x) row[x] = solid; else for (; x < sb; ++x) mix(row[x], color, strength);
          if (x >= xb) break;
          dx = x * 128 + 64 - c.cx;
        }
        int32_t cover = 256;
        if (partial) {
          static const int32_t HALF = 1 << 20;
          const int32_t e = wide ? (e0 > e1 ? e0 : e1) : (e0 < e1 ? e0 : e1);
          cover = e >= HALF ? 256 : e <= -HALF ? 0 : (e + HALF) >> 13;
          if (!cover && !round) continue;
        }
        if (cover && (x < sa || x >= sb)) {
          const int32_t dd = dx * dx + dy2, eo = dd - roSq;
          if (eo >= nearOut) cover = 0;
          else if (eo > -nearOut) cover = cover * (128 - (eo * perOut >> 23)) >> 8;
          if (perIn) {
            const int32_t ei = dd - riSq;
            if (ei <= -nearIn) cover = 0;
            else if (ei < nearIn) cover = cover * (128 + (ei * perIn >> 23)) >> 8;
          }
        }
        if (round && cover < 256) {
          const int32_t d0 = (dx - ex0) * (dx - ex0) + (dy - ey0) * (dy - ey0), d1 = (dx - ex1) * (dx - ex1) + (dy - ey1) * (dy - ey1), m = d0 < d1 ? d0 : d1;
          if (m < endSq) { int32_t end = (c.rc + 64 - (int32_t)root(m)) * 2; if (end > 256) end = 256; if (end > cover) cover = end; }
        }
        if (cover > 2) mix(row[x], color, cover * strength >> 8);
      }
    }
  }
}

/** The gradients for each place in a 2 x 2 pattern that hides the steps of 16 bit colour. */
static uint16_t horizonColors[4][256];
void setHorizonColors(uint32_t skyTop, uint32_t sky, uint32_t ground, uint32_t groundLow) {
  const uint32_t from[2] = {skyTop, ground}, to[2] = {sky, groundLow};
  static const float threshold[4] = {0.125f, 0.625f, 0.875f, 0.375f};
  for (int cell = 0; cell < 4; ++cell) for (int i = 0; i < 256; ++i) {
    const int half = i >> 7;
    const float k = ((i & 127) + 0.5f) / 128;
    int v[3];
    for (int c = 0; c < 3; ++c) {
      const float a = from[half] >> (16 - 8 * c) & 255, b = to[half] >> (16 - 8 * c) & 255;
      v[c] = (int)((a + (b - a) * k) / 255 * (c == 1 ? 63 : 31) + threshold[cell]);
    }
    horizonColors[cell][i] = swap16(v[0] << 11 | v[1] << 5 | v[2]);
  }
}

/** The columns the clip leaves in each row of the strip. */
void Canvas::useClip(const Target &t, const Area &clip) {
  const int x0 = clip.x0 > 0 ? clip.x0 : 0, x1 = clip.x1 < t.w ? clip.x1 : t.w;
  for (int i = 0; i < t.h; ++i) { left_[i] = x0; right_[i] = t.top + i >= clip.y0 && t.top + i < clip.y1 ? x1 : x0; }
  const auto circle = [&](float cx, float cy, float r) {
    if (r <= 0) return;
    if (r > MAX_RING) {
      for (int i = 0; i < t.h; ++i) { int a = left_[i], b = right_[i]; scene::circleRow(r, cx, cy, t.top + i, a, b); left_[i] = a; right_[i] = b; }
      return;
    }
    const int32_t x = fix8(cx) >> 1, y = fix8(cy) >> 1, sq = (int32_t)(r * 128) * (int32_t)(r * 128);
    for (int i = 0; i < t.h; ++i) {
      const int32_t dy = (t.top + i) * 128 + 64 - y;
      if (dy > 46000 || dy < -46000 || dy * dy >= sq) { right_[i] = left_[i]; continue; }
      const int32_t half = root(sq - dy * dy), a = (x + 64 - half) >> 7, b = (x + 64 + half) >> 7;
      if (left_[i] < a) left_[i] = a;
      if (right_[i] > b) right_[i] = b;
      if (right_[i] < left_[i]) right_[i] = left_[i];
    }
  };
  circle(clip.cx, clip.cy, clip.r);
  circle(clip.cx2, clip.cy2, clip.r2);
}

void Canvas::paint(const Target &t) {
  int clipNow = -1;
  for (size_t pos = 0; pos < used_;) {
    const Head &h = *(const Head *)(data_ + pos);
    pos += h.size;
    if (h.y1 <= t.top || h.y0 >= t.top + t.h) continue;
    const Area &clip = clips_[h.clip];
    if (h.clip != clipNow) { clipNow = h.clip; useClip(t, clip); }
    const void *const d = &h + 1;
    const int y0 = h.y0 > t.top ? h.y0 : t.top, y1 = h.y1 < t.top + t.h ? h.y1 : t.top + t.h;
    switch (h.kind) {
      case RECT: {
        const int32_t *const r = (const int32_t *)d;
        const uint16_t solid = swap16(h.color);
        const int xa = r[0] >> 8, xb = (r[2] + 255) >> 8;
        for (int y = y0; y < y1; ++y) {
          const int32_t top = r[1] > y * 256 ? r[1] : y * 256, end = r[3] < y * 256 + 256 ? r[3] : y * 256 + 256;
          if (end <= top + 1) continue;
          const int x0 = xa > left_[y - t.top] ? xa : left_[y - t.top], x1 = xb < right_[y - t.top] ? xb : right_[y - t.top];
          uint16_t *row = t.px + (y - t.top) * t.w;
          const uint32_t whole = ((end - top) * h.alpha + 128) >> 8;
          for (int x = x0; x < x1; ++x) {
            uint32_t a = whole;
            if (x * 256 < r[0] || x * 256 + 256 > r[2]) {
              const int32_t l = x * 256 > r[0] ? x * 256 : r[0], e = x * 256 + 256 < r[2] ? x * 256 + 256 : r[2];
              a = ((e - l) * whole + 128) >> 8;
            }
            if (a >= 252) row[x] = solid; else if (a) mix(row[x], h.color, a);
          }
        }
        break;
      }
      case FILL: {
        const int32_t (*p)[2] = (const int32_t (*)[2])d;
        const int n = (h.size - sizeof(Head)) / sizeof(p[0]), each = h.extra ? h.extra : n;
        int edges = 0;
        for (int i = 0; i < n; i += each) for (int k = 0; k < each; ++k) { const int32_t *a = p[i + k], *b = p[i + (k + 1 == each ? 0 : k + 1)]; addEdge(edges, t, a[0], a[1], b[0], b[1]); }
        fill(t, edges, h.color, h.alpha);
        break;
      }
      case RING: paintRing(t, *(const RingCmd *)d, y0, y1, h.color, h.alpha); break;
      case BIG_RING: {
        const float *const r = (const float *)d;
        t.s->clip = {clip.r, clip.cx, clip.cy, true, clip.x0, clip.y0, clip.x1, clip.y1, clip.r2, clip.cx2, clip.cy2};
        scene::ring(t, r[0], r[1], r[2], r[3], r[4], r[5], h.extra, h.color, h.alpha);
        break;
      }
      case TEXT: {
        const TextCmd &c = *(const TextCmd *)d;
        int32_t pen = 0;
        int32_t p[GLYPH_MAX_POINTS][2];
        for (int i = 0; i < c.count; ++i) {
          const GlyphOutline &g = outline((FontId)c.font, c.s[i]);
          const int32_t px = c.x + (int32_t)((int64_t)pen * c.cs >> 14), py = c.y + (int32_t)((int64_t)pen * c.sn >> 14);
          pen += g.advance;
          if (!g.contours || (py >> 8) + c.size < t.top || (py >> 8) - c.size > t.top + t.h) continue;
          int edges = 0, from = g.point;
          for (int e = 0; e < g.contours; ++e) {
            const int end = GLYPH_ENDS[g.contour + e], n = end - from;
            for (int q = 0; q < n; ++q) {
              const int32_t gx = GLYPH_POINTS[from + q][0], gy = -GLYPH_POINTS[from + q][1];
              p[q][0] = px + ((gx * c.cs - gy * c.sn) >> 14); p[q][1] = py + ((gx * c.sn + gy * c.cs) >> 14);
            }
            for (int q = 0; q < n; ++q) { const int32_t *a = p[q], *b = p[q + 1 == n ? 0 : q + 1]; addEdge(edges, t, a[0], a[1], b[0], b[1]); }
            from = end;
          }
          fill(t, edges, h.color, h.alpha, true);  // as heavy as the browser's
        }
        break;
      }
      case TRAIL: paintTrail(t, (const float *)d, y0, y1); break;
      case HORIZON: {
        // Distance from the horizon in 1/128 of the gradient's depth, 16 bits behind the point.
        const float *const f = (const float *)d, scale = 128 / f[5];
        const int32_t step = (int32_t)lroundf(clampF(-f[2] * scale, -30000, 30000) * 65536);
        const int64_t down = (int64_t)(f[3] * scale * 65536), first = (int64_t)((-(0.5f - f[0]) * f[2] + (y0 + 0.5f - f[1]) * f[3] - f[4]) * scale * 65536);
        static const int64_t FAR = (int64_t)8000 << 16;
        for (int y = y0; y < y1; ++y) {
          const int x0 = left_[y - t.top], x1 = right_[y - t.top];
          uint16_t *px = t.px + (y - t.top) * t.w;
          const int64_t v = first + down * (y - y0) + (int64_t)step * x0;
          int32_t at = (int32_t)(v < -FAR ? -FAR : v > FAR ? FAR : v);
          const uint16_t *const row[2] = {horizonColors[(y & 1) * 2], horizonColors[(y & 1) * 2 + 1]};
          for (int x = x0; x < x1; ++x, at += step) {
            const int i = at >> 16;
            px[x] = row[x & 1][i < 0 ? (i < -128 ? 0 : i + 128) : (i > 127 ? 255 : i + 128)];
          }
        }
        break;
      }
    }
  }
  t.s->clip = {};
}
