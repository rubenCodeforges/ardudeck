// The approved cockpit design, drawn as in apps/desktop/src/renderer/components/cockpit/faces.ts. Change both together.
#include "layouts.h"
#include "dials.h"
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

/** The look being drawn, one for the whole board. */
static Look current = LOOKS[0];
static const Look *const C = &current;
static uint32_t hudColor = HUD_GREEN;
/** Pointers on every compass, bits of Bearing. */
static uint8_t marks = 0;

static const float D = 0.01745329252f;
static const char *const CARD[12] = {"N", "3", "6", "E", "12", "15", "S", "21", "24", "W", "30", "33"};
static const float KMH = 3.6f;

struct Label {
  char s[20];
  operator const char *() const { return s; }
};
static Label fmt(const char *format, ...) __attribute__((format(printf, 1, 2)));
static Label fmt(const char *format, ...) {
  Label l;
  va_list args;
  va_start(args, format);
  vsnprintf(l.s, sizeof(l.s), format, args);
  va_end(args);
  return l;
}
static int whole(float v) { return (int)floorf(v + 0.5f); }
/** A number, or dashes while it is not known. */
static Label num(bool has, float v, const char *unit = "") { return has ? fmt("%d%s", whole(v), unit) : fmt("--"); }
static Label tenth(bool has, float v, const char *unit = "") { return has ? fmt("%.1f%s", v, unit) : fmt("--"); }
static Label climbText(const Flight &f) { return f.hasAir ? fmt("%c%.1f", f.climb >= 0 ? '+' : '-', fabsf(f.climb)) : fmt("--"); }
static Label distance(bool has, float m, const char *unit = "M") { return !has ? fmt("--") : m < 9999.5f ? fmt("%d%s", whole(m), unit) : fmt("%dK%s", whole(m / 1000), unit); }
/** Whole metres, from 1000 on kilometres with one decimal. */
static Label metres(bool has, float m) {
  if (!has || m < 999.5f) return distance(has, m);
  const int tenths = whole(m / 100);
  return tenths % 10 ? fmt("%d.%dKM", tenths / 10, tenths % 10) : fmt("%dKM", tenths / 10);
}
static Label heading3(const Flight &f) { return fmt("%03d", whole(fmodf(f.heading, 360))); }
static float wrap(float d) { d = fmodf(d + 540, 360); return (d < 0 ? d + 360 : d) - 180; }
static float clamp(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
static float smaller(float a, float b) { return a < b ? a : b; }
static float bigger(float a, float b) { return a > b ? a : b; }
/** The text size, or less when the text would not fit the room. */
static float fitting(const char *s, float size, float room) { return smaller(size, room / (0.65f * strlen(s))); }
static float homeDistance(const Flight &f) { return hypotf(f.here.x, f.here.y); }
static bool knowsHome(const Flight &f) { return f.hasHome && f.hasPosition; }
static uint32_t batteryColor(const Flight &f) { return !f.hasPercent ? C->white : f.percent < 20 ? C->red : f.percent < 35 ? C->amber : C->green; }
static Label volts(const Flight &f) { return tenth(f.hasBattery, f.volts, "V"); }
static Label clockText(uint32_t s) { return fmt("%02u:%02u", (unsigned)(s / 60), (unsigned)(s % 60)); }
/** How far the flight path lies below the nose, in degrees. */
static float belowNose(const Flight &f, float designFactor) { return f.sample ? f.sampleAoa * designFactor : f.hasVelocity ? f.pitch - f.pathAngle : 0; }
/** How far the flight path lies right of the nose, in degrees. */
static float besideNose(const Flight &f) { return f.hasVelocity ? clamp(wrap(f.track - f.heading), -20, 20) : 0; }

// --- Shared parts -----------------------------------------------------------

struct Ladder { uint32_t color; float w, size, half, max, reach; };

static void horizon(Canvas &c, const Flight &f, float cx, float cy, float ppd, float r, const Ladder &l) {
  Canvas::Turn turn(c, cx, cy, -f.roll);
  const float y0 = f.pitch * ppd;
  c.horizon(y0, 70 * (ppd / 4));
  c.line(C->white, 1.6f, {-r, y0, r, y0});
  for (int d = -l.max; d <= l.max; d += 5) {
    const float y = y0 - d * ppd;
    if (!d || fabsf(y) > l.reach) continue;
    const float half = l.half * (d % 10 == 0 ? 0.42f : 0.2f);
    c.line(l.color, l.w, {-half, y, half, y});
    if (d % 10) continue;
    const Label s = fmt("%d", abs(d));
    c.text(s, -half - 4, y, l.size, l.color, RIGHT);
    c.text(s, half + 4, y, l.size, l.color, LEFT);
  }
}

static void bankScale(Canvas &c, const Flight &f, float cx, float cy, float r, float wide = 1.4f) {
  for (int b : {-60, -45, -30, -20, -10, 10, 20, 30, 45, 60}) {
    Canvas::Turn turn(c, cx, cy, b);
    c.line(C->white, wide, {0, -r, 0, -r - (b % 30 == 0 ? 9 : 5)});
  }
  c.poly(C->white, {cx, cy - r, cx - 5, cy - r - 8, cx + 5, cy - r - 8});
  Canvas::Turn turn(c, cx, cy, -f.roll);
  c.poly(C->white, {0, -r + 1, -5, -r + 9, 5, -r + 9});
  c.rect(C->white, -5 + f.slip * 8, -r + 10.5f, 10, 2.5f);
}

struct Band { float from, to; uint32_t color; };
struct Tape {
  float x, y, w, h;
  bool known; float v;
  int step, label;
  float px;
  bool left;  // its edge faces the picture on the right
  float size, box, min;
  uint32_t back; float backAlpha;
  bool edge;
  const Band *bands; int bandCount;
};

/** Scrolling scale with the value in a box. */
static void tape(Canvas &c, const Tape &o) {
  const float x = o.x, y = o.y, w = o.w, h = o.h, v = o.v, mid = y + h / 2, ex = o.left ? x + w : x, s = o.left ? -1 : 1;
  c.rect(o.back, x, y, w, h, o.backAlpha);
  if (o.known) {
    Canvas::ClipRect clip(c, x, y, w, h);
    for (int i = 0; i < o.bandCount; ++i) {
      const Band &b = o.bands[i];
      const float y1 = bigger(mid - (b.to - v) * o.px, y - 2), y2 = smaller(mid - (b.from - v) * o.px, y + h + 2);
      if (y2 > y1) c.rect(b.color, o.left ? x + w - 4 : x, y1, 4, y2 - y1);
    }
    for (int n = (int)floorf((v - h / 2 / o.px) / o.step) * o.step; n <= v + h / 2 / o.px + o.step; n += o.step) {
      if (n < o.min) continue;
      const float ty = mid - (n - v) * o.px;
      const bool major = n % o.label == 0;
      c.line(C->white, 1.2f, {ex, ty, ex + s * (major ? 8 : 4.5f), ty});
      if (major) c.text(fmt("%d", n), ex + s * 11, ty, o.size, C->white, o.left ? RIGHT : LEFT);
    }
  }
  if (o.edge) c.line(C->white, 1.2f, {ex, y, ex, y + h});
  const float bh = o.box + 8, bx = o.left ? x - 1 : x + 5, bw = w - 4, t = mid - bh / 2, b = mid + bh / 2;
  if (o.left) {
    c.poly(C->box, {bx, t, bx + bw - 2, t, bx + bw - 2, mid - 4, x + w + 1, mid, bx + bw - 2, mid + 4, bx + bw - 2, b, bx, b});
    c.line(C->white, 1.2f, {bx, t, bx + bw - 2, t, bx + bw - 2, mid - 4, x + w + 1, mid, bx + bw - 2, mid + 4, bx + bw - 2, b, bx, b, bx, t});
  } else {
    c.poly(C->box, {bx + bw, t, bx, t, bx, mid - 4, x - 1, mid, bx, mid + 4, bx, b, bx + bw, b});
    c.line(C->white, 1.2f, {bx + bw, t, bx, t, bx, mid - 4, x - 1, mid, bx, mid + 4, bx, b, bx + bw, b, bx + bw, t});
  }
  const Label value = num(o.known, v);
  c.text(value, o.left ? bx + bw - 5 : bx + bw - 3, mid, fitting(value, o.box, bw - 7), C->white, RIGHT);
}

static void bearingsOnTape(Canvas &c, const Flight &f, float x, float y, float w, float px, float s);
static void headingTape(Canvas &c, const Flight &f, float x, float y, float w, float h, float px, float size, uint32_t color, bool pointers = true) {
  Canvas::ClipRect clip(c, x, y, w, h);
  for (int d = (int)floorf((f.heading - w / 2 / px) / 5) * 5; d <= f.heading + w / 2 / px + 5; d += 5) {
    const float tx = x + w / 2 + (d - f.heading) * px;
    const int n = (d + 360) % 360;
    c.line(color, 1.2f, {tx, y + h, tx, y + h - (n % 10 == 0 ? 6 : 3.5f)});
    if (n % 30 == 0) c.text(CARD[n / 30], tx, y + h - 7 - size / 2, size, color);
    else if (n % 10 == 0 && px > 2.6f) c.text(fmt("%d", n / 10), tx, y + h - 7 - size / 2, size * 0.9f, color);
  }
  if (pointers) bearingsOnTape(c, f, x, y + h - size * 0.3f, w, px, size * 0.55f);
}

/** One pointer, its tip towards -y: triangle for the waypoint, ring for what the camera looks at, house for home. `s` is half its size. */
static void bearingMark(Canvas &c, int id, float s) {
  const float e = s + 1.5f;
  if (id == TO_WAYPOINT) {
    c.poly(C->box, {0, -e * 1.25f, e * 1.1f, e, -e * 1.1f, e});
    c.poly(C->magenta, {0, -s, s * 0.85f, s * 0.8f, -s * 0.85f, s * 0.8f});
  } else if (id == TO_ROI) {
    c.dot(C->box, 0, 0, e);
    c.ring(C->cyan, bigger(1.3f, s * 0.32f), 0, 0, s * 0.8f);
    c.dot(C->cyan, 0, 0, s * 0.32f);
  } else {
    c.poly(C->box, {0, -e * 1.15f, e, -e * 0.1f, e, e, -e, e, -e, -e * 0.1f});
    c.poly(C->green, {0, -s, s * 0.95f, -s * 0.05f, s * 0.65f, -s * 0.05f, s * 0.65f, s * 0.85f, -s * 0.65f, s * 0.85f, -s * 0.65f, -s * 0.05f, -s * 0.95f, -s * 0.05f});
  }
}
// The waypoint lies over the others.
static const Bearing MARK_ORDER[] = {TO_HOME, TO_ROI, TO_WAYPOINT};
static bool pointsAt(const Flight &f, int id) { return (marks >> id & 1) && !isnan(f.bearing[id]); }
/** Pointers on the rim of a compass with the heading at the top. */
static void bearingsOnRose(Canvas &c, const Flight &f, float x, float y, float r, float s) {
  for (int id : MARK_ORDER) if (pointsAt(f, id)) {
    const float a = (f.bearing[id] - f.heading) * D;
    Canvas::Turn turn(c, x + sinf(a) * r, y - cosf(a) * r, a / D);
    bearingMark(c, id, s);
  }
}
/** On a tape the ones outside its range wait at the end that is the shorter way round, lying on their side. */
static void bearingsOnTape(Canvas &c, const Flight &f, float x, float y, float w, float px, float s) {
  for (int id : MARK_ORDER) if (pointsAt(f, id)) {
    const float off = wrap(f.bearing[id] - f.heading) * px, most = w / 2 - s - 1;
    Canvas::Turn turn(c, x + w / 2 + clamp(off, -most, most), y, fabsf(off) <= most ? 0 : off < 0 ? -90 : 90);
    bearingMark(c, id, s);
  }
}

static void aircraft(Canvas &c, float x, float y, float s, uint32_t color) {
  c.poly(color, {x, y - 9 * s, x + 1.6f * s, y - 3 * s, x + 9 * s, y + 2 * s, x + 9 * s, y + 4 * s, x + 1.6f * s, y + 2 * s, x + 1.2f * s, y + 6 * s,
                 x + 4 * s, y + 8.5f * s, x - 4 * s, y + 8.5f * s, x - 1.2f * s, y + 6 * s, x - 1.6f * s, y + 2 * s, x - 9 * s, y + 4 * s, x - 9 * s, y + 2 * s, x - 1.6f * s, y - 3 * s});
}

// --- Fighter PFD ------------------------------------------------------------

static void fighter(Canvas &c, float w, float h, const Flight &f, bool round) {
  const bool tall = h > w;
  const float u = smaller(w, h) / 240, cx = w / 2, cy = round ? h * 0.5f : tall ? h * 0.43f : h * 0.49f, ppd = 4 * u;
  horizon(c, f, cx, cy, ppd, w + h, {C->white, 1.4f, 10 * u, 68 * u, 60, 62 * u});
  bankScale(c, f, cx, cy, (round ? 82 : 74) * u);
  // Waterline symbol and flight path marker.
  c.line(C->yellow, 3 * u, {cx - 38 * u, cy, cx - 15 * u, cy, cx - 15 * u, cy + 6 * u});
  c.line(C->yellow, 3 * u, {cx + 38 * u, cy, cx + 15 * u, cy, cx + 15 * u, cy + 6 * u});
  c.rect(C->yellow, cx - 2 * u, cy - 2 * u, 4 * u, 4 * u);
  if (f.sample || f.hasVelocity) {
    const float fy = cy + clamp(belowNose(f, 0.8f), -14, 14) * ppd, fx = cx + (f.sample ? f.slip * 14 * u : clamp(besideNose(f), -9, 9) * ppd);
    c.ring(C->green, 1.8f, fx, fy, 5 * u);
    c.line(C->green, 1.8f, {fx - 14 * u, fy, fx - 5 * u, fy});
    c.line(C->green, 1.8f, {fx + 5 * u, fy, fx + 14 * u, fy});
    c.line(C->green, 1.8f, {fx, fy - 5 * u, fx, fy - 11 * u});
  }
  const float back = 0.42f;
  if (round) {
    const float r = w / 2;
    c.rect(C->black, 0, 0, w, 30 * u, back);
    headingTape(c, f, cx - 62 * u, 4 * u, 124 * u, 24 * u, 2.4f * u, 10 * u, C->white);
    for (int s : {-1, 1}) {
      const float x = cx + s * (r - 29 * u);
      c.rect(C->box, x - 21 * u, cy - 11 * u, 42 * u, 22 * u);
      c.strokeRect(C->white, 1.2f, x - 21 * u, cy - 11 * u, 42 * u, 22 * u);
      c.text(s < 0 ? num(f.hasAir, f.airspeed * KMH) : num(f.hasAltitude, f.altitude), x, cy, 15 * u, C->white);
      c.text(s < 0 ? "KM/H" : "M", x, cy + 18 * u, 9 * u, C->cyan);
    }
    c.rect(C->black, 0, h - 46 * u, w, 46 * u, back);
    c.text(f.mode, cx, h - 34 * u, 13 * u, C->green);
    c.text(volts(f), cx, h - 17 * u, 13 * u, batteryColor(f));
    return;
  }
  const float top = 22 * u, foot = (tall ? 78 : 26) * u, tw = 43 * u, ty = top + 13 * u, th = h - top - foot - 30 * u;
  tape(c, {0, ty, tw, th, f.hasAir, f.airspeed * KMH, 5, 20, 2.1f * u, true, 10 * u, 14 * u, 0, C->black, back, true, nullptr, 0});
  tape(c, {w - tw, ty, tw, th, f.hasAltitude, f.altitude, 10, 20, 1.5f * u, false, 10 * u, 14 * u, -1e9f, C->black, back, true, nullptr, 0});
  c.rect(C->black, 0, 0, w, top, back);
  headingTape(c, f, tw, 0, w - 2 * tw, top, 3 * u, 10 * u, C->white);
  c.poly(C->yellow, {cx, top - 1, cx - 5 * u, top + 7 * u, cx + 5 * u, top + 7 * u});
  c.text("KM/H", 4 * u, 11 * u, 10 * u, C->cyan, LEFT);
  c.text("M", w - 5 * u, 11 * u, 10 * u, C->cyan, RIGHT);
  c.text(climbText(f), w - 4 * u, ty + th + 8 * u, 10 * u, C->cyan, RIGHT);
  if (f.hasAccel) c.text(fmt("G %.1f", f.load), 4 * u, ty + th + 8 * u, 10 * u, C->cyan, LEFT);
  c.rect(C->box, 0, h - foot, w, foot);
  c.line(C->grey, 1, {0, h - foot, w, h - foot});
  struct { const char *name; Label value; uint32_t color; } cells[6] = {
    {"MODE", fmt("%s", f.mode), C->green}, {"THR", num(f.hasAir, f.throttle, "%"), C->white}, {"BATT", volts(f), batteryColor(f)},
    {"HOME", distance(knowsHome(f), homeDistance(f)), C->magenta}, {"TIME", clockText(f.flightSeconds), C->white}, {"SATS", num(f.hasGps, f.sats), C->green}};
  const int cols = tall ? 2 : w >= 300 ? 4 : 3, rows = tall ? 3 : 1;
  const float cw = w / cols, ch = foot / rows;
  for (int i = 0; i < cols * rows; ++i) {
    const float x = (i % cols) * cw, y = h - foot + (i / cols) * ch + ch / 2;
    if (cw < 78 * u) c.text(cells[i].value, x + cw / 2, y, 13 * u, cells[i].color);
    else {
      c.text(cells[i].name, x + 6 * u, y, 9 * u, C->grey, LEFT);
      const float room = cw - (17 + 5.9f * strlen(cells[i].name)) * u;
      c.text(cells[i].value, x + cw - 6 * u, y, fitting(cells[i].value, 13 * u, room), cells[i].color, RIGHT);
    }
    if (i % cols) c.line(C->track, 1, {x, y - ch / 2 + 4, x, y + ch / 2 - 4});
  }
}

// --- Map and radar ----------------------------------------------------------

struct ToScreen {
  float cx, cy, ppm, s, k, x0, y0;
  ToScreen(const Flight &f, float cx, float cy, float ppm) : cx(cx), cy(cy), ppm(ppm), s(sinf(f.heading * D)), k(cosf(f.heading * D)), x0(f.here.x), y0(f.here.y) {}
  Point operator()(float x, float y) const { const float dx = x - x0, dy = y - y0; return {cx + (dx * k - dy * s) * ppm, cy - (dx * s + dy * k) * ppm}; }
};

static void homeMark(Canvas &c, Point p, float u) {
  c.dot(C->box, p.x, p.y, 8 * u);
  c.ring(C->green, 1.8f, p.x, p.y, 8 * u);
  c.text("H", p.x, p.y, 10 * u, C->green);
}

static float nextDistance(const Flight &f) { return f.next < 0 ? 0 : hypotf(f.waypoints[f.next].x - f.here.x, f.waypoints[f.next].y - f.here.y); }

/** The design's range, doubled until what matters now is on the screen. */
static int rangeFor(int design, float needed) {
  int range = design;
  while (range < needed && range < design * 256) range *= 2;
  return range;
}
static Label rangeText(int m) { return metres(true, m); }
static int mapRange(const Flight &f) { return rangeFor(250, f.next >= 0 ? nextDistance(f) : f.sample ? 0 : homeDistance(f)); }
static int radarRange(const Flight &f) { return rangeFor(450, knowsHome(f) ? homeDistance(f) : 0); }
static float sweepAngle(const Flight &f) { return fmodf((f.ms % 3600000) * 0.11f, 360); }

/** Ground, route and traffic in a window, and a compass rose of radius `r` around the aircraft. */
static void mapPicture(Canvas &c, float left, float top, float w, float h, const Flight &f, int range, float cx, float cy, float r, float ppm, float u) {
  const float grid = range <= 250 ? 100 : range <= 500 ? 200 : range / 4.0f;
  const ToScreen to(f, cx, cy, ppm);
  c.rect(C->map, left, top, w - left, h - top);
  if (f.hasPosition) {
    // Ground grid, turning with the aircraft.
    const float R = (w - left + h - top) / ppm / 1.6f;
    for (float g = floorf((f.here.x - R) / grid) * grid; g < f.here.x + R; g += grid) { const Point a = to(g, f.here.y - R), b = to(g, f.here.y + R); c.line(C->grid, 1, {a.x, a.y, b.x, b.y}); }
    for (float g = floorf((f.here.y - R) / grid) * grid; g < f.here.y + R; g += grid) { const Point a = to(f.here.x - R, g), b = to(f.here.x + R, g); c.line(C->grid, 1, {a.x, a.y, b.x, b.y}); }
    Point p[MAX_TRAIL > MAX_WAYPOINTS + 1 ? MAX_TRAIL : MAX_WAYPOINTS + 1];
    int n = 0;
    for (int i = 0; i < f.waypointCount; ++i) p[n++] = to(f.waypoints[i].x, f.waypoints[i].y);
    if (f.loop && n) { p[n] = p[0]; ++n; }
    c.path(C->route, 2, p, n);
    if (f.next >= 0) { const Point a = to(f.waypoints[f.next].x, f.waypoints[f.next].y); c.line(C->magenta, 2.6f, {cx, cy, a.x, a.y}); }
    for (n = 0; n < f.trailCount; ++n) p[n] = to(f.trail[n].x, f.trail[n].y);
    c.path(C->cyan, 1.5f, p, n);
    for (int i = 0; i < f.waypointCount; ++i) {
      const Point q = to(f.waypoints[i].x, f.waypoints[i].y);
      if (q.x < left - 12 * u || q.x > w + 12 * u || q.y < top - 12 * u || q.y > h + 12 * u) continue;
      const bool on = i == f.next;
      // Two fills instead of an outline: a third of the memory, which a long mission needs.
      const float out = 7 * u + 1.13f, in = 7 * u - 1.13f;
      c.poly(C->magenta, {q.x, q.y - out, q.x + out, q.y, q.x, q.y + out, q.x - out, q.y});
      if (!on) c.poly(C->box, {q.x, q.y - in, q.x + in, q.y, q.x, q.y + in, q.x - in, q.y});
      c.text(fmt("%d", f.waypoints[i].number), q.x, q.y, 9 * u, on ? C->black : C->magenta);
    }
    if (f.hasHome) homeMark(c, to(0, 0), u);
    for (int i = 0; i < f.trafficCount; ++i) {
      const Traffic &a = f.traffic[i];
      const Point q = to(a.x, a.y);
      { Canvas::Turn turn(c, q.x, q.y, a.heading - f.heading); c.poly(C->amber, {0, -8 * u, 5 * u, 6 * u, 0, 3 * u, -5 * u, 6 * u}); }
      c.text(fmt("%+d", whole(a.above)), q.x + 9 * u, q.y, 9 * u, C->amber, LEFT);
    }
  }
  // Compass rose around the aircraft.
  c.ring(C->rose, 1.2f, cx, cy, r);
  for (int d = 0; d < 360; d += 10) {
    Canvas::Turn turn(c, cx, cy, d - f.heading);
    const bool big = d % 30 == 0;
    c.line(C->white, 1.2f, {0, -r, 0, -r + (big ? 8 : 4) * u});
    if (big) c.text(CARD[d / 30], 0, -r + 15 * u, 10 * u, d % 90 == 0 ? C->white : C->roseDim);
  }
  bearingsOnRose(c, f, cx, cy, r, 7 * u);
  aircraft(c, cx, cy, 1.15f * u, C->white);
}
static void map(Canvas &c, float w, float h, const Flight &f, bool round) {
  const float u = smaller(w, h) / 240, cx = w / 2, cy = round ? h * 0.53f : h * 0.62f;
  const int range = mapRange(f);
  mapPicture(c, 0, 0, w, h, f, range, cx, cy, (round ? 0.4f : 0.46f) * 240 * u, (0.46f * 240 * u) / (260 * (range / 250.0f)), u);
  const float bh = 19 * u, by = (round ? 8 : 2) * u;
  c.rect(C->box, cx - 22 * u, by, 44 * u, bh);
  c.strokeRect(C->white, 1.2f, cx - 22 * u, by, 44 * u, bh);
  c.text(heading3(f), cx, by + bh / 2, 14 * u, C->white);
  const Label home = distance(knowsHome(f), homeDistance(f));
  if (round) {
    c.rect(C->box, cx - 30 * u, h - 27 * u, 60 * u, 17 * u);
    c.text(fmt("H %s", home.s), cx, h - 18.5f * u, 11 * u, C->green);
    return;
  }
  const float tx = 5 * u, ty = 12 * u, plate = 0.8f;
  if (f.next >= 0) c.rect(0x030a0e, w - 48 * u, 0, 48 * u, 36 * u, plate);
  c.rect(0x030a0e, 0, 0, 48 * u, 24 * u, plate);
  c.text("GS", tx, ty, 9 * u, C->grey, LEFT);
  c.text(num(f.hasAir, f.groundspeedKmh()), tx + 16 * u, ty, 13 * u, C->white, LEFT);
  if (f.next >= 0) {
    c.text(fmt("WP%d", f.waypoints[f.next].number), w - tx, ty, 11 * u, C->magenta, RIGHT);
    c.text(distance(f.hasPosition, nextDistance(f)), w - tx, ty + 14 * u, 12 * u, C->magenta, RIGHT);
  }
  c.rect(0x030a0e, 0, h - 18 * u, w, 18 * u, plate);
  c.text(fmt("HOME %s", home.s), tx, h - 9 * u, 11 * u, C->green, LEFT);
  c.text(rangeText(range), w - tx, h - 9 * u, 11 * u, C->cyan, RIGHT);
}

static void radarPicture(Canvas &c, const Flight &f, int range, float cx, float cy, float r, float u) {
  const uint32_t G = C->scope, dim = C->scopeDim, bright = C->scopePale;
  const ToScreen to(f, cx, cy, r / range);
  const float sweep = sweepAngle(f);
  c.trail(C->scopeSweep, cx, cy, r, sweep, 68, 0.34f);
  for (int k = 1; k <= 3; ++k) c.ring(k == 3 ? G : dim, 1.3f, cx, cy, r * k / 3);
  for (int d = 0; d < 360; d += 30) { Canvas::Turn turn(c, cx, cy, d); c.line(dim, 1, {0, -r, 0, -r * (d % 90 == 0 ? 0 : 0.93f)}); }
  { Canvas::Turn turn(c, cx, cy, sweep); c.line(bright, 1.6f, {0, 0, 0, -r}); }
  for (int d = 0; d < 360; d += 30) {
    const float a = (d - f.heading - 90) * D;
    c.text(CARD[d / 30], cx + cosf(a) * (r - 10 * u), cy + sinf(a) * (r - 10 * u), 9 * u, G);
  }
  // Echoes fade until the beam comes round again.
  const auto echo = [&](float x, float y, Point &p) {
    p = to(x, y);
    if (!f.hasPosition || hypotf(p.x - cx, p.y - cy) > r - 4) return false;
    const float b = fmodf(atan2f(p.x - cx, cy - p.y) / D + 360, 360);
    c.alpha(0.45f + 0.55f * (1 - fmodf(sweep - b + 360, 360) / 360));
    return true;
  };
  Point p;
  for (int i = 0; i < f.waypointCount; ++i) if (echo(f.waypoints[i].x, f.waypoints[i].y, p)) {
    c.strokeRect(G, 1.5f, p.x - 4 * u, p.y - 4 * u, 8 * u, 8 * u);
    c.text(fmt("%d", f.waypoints[i].number), p.x + 11 * u, p.y, 9 * u, G);
  }
  if (f.hasHome && echo(0, 0, p)) { c.ring(bright, 1.8f, p.x, p.y, 8 * u); c.text("H", p.x, p.y, 10 * u, bright); }
  for (int i = 0; i < f.trafficCount; ++i) if (echo(f.traffic[i].x, f.traffic[i].y, p)) {
    c.poly(bright, {p.x, p.y - 6 * u, p.x + 6 * u, p.y, p.x, p.y + 6 * u, p.x - 6 * u, p.y});
    c.text(fmt("%+d", whole(f.traffic[i].above)), p.x + 10 * u, p.y, 10 * u, bright, LEFT);
  }
  c.alpha(1);
  bearingsOnRose(c, f, cx, cy, r - 1, 6.5f * u);
  aircraft(c, cx, cy, 0.8f * u, bright);
}
static void radar(Canvas &c, float w, float h, const Flight &f, bool round) {
  const uint32_t G = C->scope;
  const float u = smaller(w, h) / 240;
  const int range = radarRange(f);
  c.rect(C->scopeBack, 0, 0, w, h);
  radarPicture(c, f, range, w / 2, h / 2, (round ? 112 : 104) * u, u);
  if (round) return;
  const float e = 5 * u;
  const auto corner = [&](const char *name, const char *value, float x, float y, Align align) {
    c.text(name, x, y, 9 * u, C->scopeText, align);
    c.text(value, x, y + 13 * u, 13 * u, G, align);
  };
  corner("HDG", heading3(f), e, 9 * u, LEFT);
  corner("RNG", rangeText(range), w - e, 9 * u, RIGHT);
  corner("HOME", distance(knowsHome(f), homeDistance(f), ""), e, h - 23 * u, LEFT);
  corner("ALT", num(f.hasAltitude, f.altitude), w - e, h - 23 * u, RIGHT);
}

// --- Systems ----------------------------------------------------------------

static float agedRim(Canvas &c, float x, float y, float r);
static void needle(Canvas &c, float x, float y, float deg, float len, float wide);
static void gauge(Canvas &c, float x, float y, float r, float v, const char *name, const char *value, const char *unit, uint32_t color) {
  if (C->aged) {
    r = agedRim(c, x, y, r);
    c.dot(C->dial, x, y, r);
    const float size = bigger(8, r * 0.24f);
    if (!strcmp(name, "BATT")) c.ring(C->red, r * 0.07f, x, y, r * 0.9f, 150, 198);
    for (int i = 0; i <= 10; ++i) {
      Canvas::Turn turn(c, x, y, -120 + i * 24);
      c.line(C->lume, i % 5 ? 1 : 1.8f, {0, -r * 0.93f, 0, -r * (i % 5 ? 0.82f : 0.74f)});
    }
    c.text(name, x, y - r * 0.34f, size, C->lumeDim);
    c.text(fmt("%s%s", value, v < 0 ? "" : unit), x, y + r * 0.6f, size * 1.25f, color);
    if (v >= 0) needle(c, x, y, -120 + 240 * clamp(v, 0, 1), r * 0.8f, r * 0.12f);
    c.dot(C->cap, x, y, r * 0.1f);
    return;
  }
  c.ring(C->track, r * 0.17f, x, y, r, 150, 390);
  if (v >= 0) c.ring(color, r * 0.17f, x, y, r, 150, 150 + 240 * clamp(v, 0.01f, 1));
  c.text(value, x, y - r * 0.02f, r * 0.5f, C->white);
  c.text(unit, x, y + r * 0.46f, bigger(9, r * 0.26f), C->grey);
  c.text(name, x, y + r * 0.98f, bigger(9, r * 0.28f), C->cyan);
}
static void flag(Canvas &c, float x, float y, float w, float h, const char *s, uint32_t color, float size) {
  c.rect(0x070c0f, x, y, w, h);
  c.strokeRect(color, 1.4f, x + 0.7f, y + 0.7f, w - 1.4f, h - 1.4f);
  c.text(s, x + w / 2, y + h / 2, size, color);
}

static void systems(Canvas &c, float w, float h, const Flight &f, bool round) {
  const float u = smaller(w, h) / 240;
  const bool tall = h > w * 1.1f;
  const uint32_t bc = batteryColor(f);
  c.rect(0x030607, 0, 0, w, h);
  struct { Label s; uint32_t color; bool shown; } flags[6] = {
    {f.hasGps ? fmt("GPS %d", f.sats) : fmt("GPS --"), f.hasGps ? C->green : C->grey, true},
    {fmt(f.ekfOk || !f.hasEkf ? "EKF OK" : "EKF"), f.ekfOk ? C->green : C->red, f.hasEkf},
    {fmt(f.armed ? "ARMED" : "SAFE"), f.armed ? C->amber : C->green, true},
    {fmt("HOME %s", distance(knowsHome(f), homeDistance(f), "").s), C->magenta, true},
    {f.flaps >= 1 ? fmt("FLAP %d", whole(f.flaps)) : fmt("FLAP UP"), C->white, f.hasFlaps},
    {fmt(f.gearDown ? "GEAR DN" : "GEAR UP"), f.gearDown ? C->green : C->white, f.hasGear}};
  const Label percent = num(f.hasPercent, f.percent), throttle = num(f.hasAir, f.throttle);
  const float charge = f.hasPercent ? f.percent / 100 : -1, power = f.hasAir ? f.throttle / 100 : -1;  // below 0: not known
  if (round) {
    gauge(c, w * 0.32f, h * 0.33f, 34 * u, charge, "BATT", percent, "%", bc);
    gauge(c, w * 0.68f, h * 0.33f, 34 * u, power, "THR", throttle, "%", C->cyan);
    c.text(volts(f), w * 0.34f, h * 0.585f, 15 * u, bc);
    c.text(num(f.hasBattery, f.amps, "A"), w * 0.66f, h * 0.585f, 15 * u, C->white);
    flag(c, w * 0.17f, h * 0.66f, 76 * u, 21 * u, flags[0].s, flags[0].color, 11 * u);
    flag(c, w * 0.51f, h * 0.66f, 76 * u, 21 * u, flags[2].s, flags[2].color, 11 * u);
    flag(c, w * 0.29f, h * 0.775f, 100 * u, 21 * u, f.mode, C->green, 12 * u);
    return;
  }
  const float m = 6 * u, gr = tall ? 31 * u : smaller(34 * u, w / 8.4f), gy = 12 * u + gr;
  gauge(c, w / 6, gy, gr, charge, "BATT", percent, "%", bc);
  gauge(c, w / 2, gy, gr, f.hasBattery ? f.amps / 40 : -1, "CURR", num(f.hasBattery, f.amps), "A", C->white);
  gauge(c, w * 5 / 6, gy, gr, power, "THR", throttle, "%", C->cyan);
  float y = gy + gr * 1.32f + 2 * u;
  const auto row = [&](const char *name, const char *value, uint32_t color, float share = -1) {
    c.text(name, m, y + 8 * u, 10 * u, C->grey, LEFT);
    c.text(value, w - m, y + 8 * u, 13 * u, color, RIGHT);
    if (share >= 0) {
      const float x0 = m + 38 * u, bw = w - m - 56 * u - x0;
      c.rect(C->track, x0, y + 4 * u, bw, 8 * u);
      for (int i = 0; i < 20; ++i) if (i / 20.0f < share) c.rect(color, x0 + (i * bw) / 20, y + 4 * u, bw / 20 - 1.5f, 8 * u);
    }
    y += 18 * u;
  };
  c.line(C->track, 1, {m, y - 1, w - m, y - 1});
  y += 2 * u;
  // The bar runs from 3.3 to 4.2 V per cell.
  const int cells = f.volts > 0 ? (int)ceilf(f.volts / 4.35f) : 1;
  row("PACK", volts(f), bc, f.hasBattery ? clamp((f.volts / cells - 3.3f) / 0.9f, 0, 1) : 0);
  row("RC", num(f.hasLink, f.link, "%"), C->green, f.hasLink ? f.link / 100 : 0);
  row("MODE", f.mode, C->green);
  if (tall) {
    row("USED", num(f.hasUsed, f.usedMah, "MAH"), C->white);
    row("TIME", clockText(f.flightSeconds), C->white);
  }
  const int cols = tall ? 2 : 3, rows = 6 / cols;
  const float gap = 5 * u, bw = (w - 2 * m - gap * (cols - 1)) / cols, top = y + 3 * u, bh = smaller(36 * u, (h - m - top - gap * (rows - 1)) / rows);
  for (int i = 0; i < 6; ++i) if (flags[i].shown)
    flag(c, m + (i % cols) * (bw + gap), top + (i / cols) * (bh + gap), bw, bh, flags[i].s, flags[i].color, smaller(12 * u, bw / strlen(flags[i].s) * 1.5f));
}

// --- Glass cockpit ----------------------------------------------------------

/** Compass with the course to the next waypoint, and the heading in a box over it. */
static void rose(Canvas &c, const Flight &f, float cx, float hy, float r, float u) {
  c.dot(0x141a1e, cx, hy, r, 0.72f);
  c.ring(0xcfd8dc, 1, cx, hy, r);
  for (int d = 0; d < 360; d += 10) {
    Canvas::Turn turn(c, cx, hy, d - f.heading);
    const bool big = d % 30 == 0;
    c.line(C->white, 1.2f, {0, -r, 0, -r + (big ? 7 : 4) * u});
    if (big) c.text(CARD[d / 30], 0, -r + 13.5f * u, 10 * u, C->white);
  }
  bearingsOnRose(c, f, cx, hy, r - 1.5f * u, 5.5f * u);
  if (f.next >= 0 && f.hasPosition) {
    const Waypoint &wp = f.waypoints[f.next];
    const float course = atan2f(wp.x - f.here.x, wp.y - f.here.y) / D, off = clamp(wrap(course - f.track) / 30, -1, 1);
    Canvas::Turn turn(c, cx, hy, course - f.heading);
    c.line(C->magenta, 2.6f, {0, -r * 0.62f, 0, -r * 0.3f});
    c.poly(C->magenta, {0, -r * 0.7f, -5 * u, -r * 0.52f, 5 * u, -r * 0.52f});
    c.line(C->magenta, 2.6f, {0, r * 0.3f, 0, r * 0.62f});
    for (int k : {-2, -1, 1, 2}) c.ring(C->white, 1, k * 8 * u, 0, 1.7f * u);
    c.line(C->magenta, 2.6f, {off * 16 * u, -r * 0.27f, off * 16 * u, r * 0.27f});
  }
  aircraft(c, cx, hy, 0.75f * u, C->white);
  const float by = hy - r - 9 * u;
  c.rect(C->box, cx - 17 * u, by - 8 * u, 34 * u, 15 * u);
  c.strokeRect(0xcfd8dc, 1, cx - 17 * u, by - 8 * u, 34 * u, 15 * u);
  c.text(heading3(f), cx, by, 12 * u, C->white);
  c.poly(C->white, {cx, hy - r + 1, cx - 4 * u, hy - r - 2, cx + 4 * u, hy - r - 2});
}
static void glass(Canvas &c, float w, float h, const Flight &f, bool round) {
  if (round) { fighter(c, w, h, f, true); return; }
  const bool tall = h > w * 1.1f, names = w >= 290 * (smaller(w, h) / 240);
  const float u = smaller(w, h) / 240, cx = w * (tall ? 0.49f : 0.47f), bar = 18 * u, cy = bar + (h - bar) * (tall ? 0.31f : 0.35f);
  horizon(c, f, cx, cy, 3.6f * u, w + h, {C->white, 1.3f, 9 * u, 58 * u, 40, 46 * u});
  bankScale(c, f, cx, cy, 60 * u);
  // Yellow wedges instead of the fighter's winglets.
  for (int s : {-1, 1}) {
    c.poly(C->yellow, {cx, cy, cx + s * 26 * u, cy + 13 * u, cx + s * 10 * u, cy + 10 * u});
    c.poly(0xc79f00, {cx, cy, cx + s * 10 * u, cy + 10 * u, cx + s * 5 * u, cy + 12 * u});
  }
  c.rect(C->yellow, cx - 52 * u, cy - 1.5f * u, 14 * u, 3 * u);
  c.rect(C->yellow, cx + 38 * u, cy - 1.5f * u, 14 * u, 3 * u);
  const uint32_t back = 0x262e34;
  const float see = 0.55f, ty = bar + 11 * u, th = (tall ? 152 : 148) * u, tw = 42 * u, vw = 15 * u;
  const Band bands[] = {{0, 45, C->red}, {45, 60, C->white}, {60, 110, 0x16b83c}, {110, 135, C->yellow}, {135, 200, C->red}};
  const float slow = f.speedMin * KMH, fast = f.speedMax * KMH;
  const Band limits[] = {{0, slow, C->red}, {slow, fast, 0x16b83c}, {fast, fast * 1.5f, C->red}};
  const int known = fast > slow ? 3 : 0;
  tape(c, {4 * u, ty, tw, th, f.hasAir, f.airspeed * KMH, 5, 10, 2.6f * u, true, 10 * u, 14 * u, 0, back, see, false, f.sample ? bands : limits, f.sample ? 5 : known});
  tape(c, {w - tw - vw - 4 * u, ty, tw, th, f.hasAltitude, f.altitude, 5, 20, 1.7f * u, false, 10 * u, 14 * u, -1e9f, back, see, false, nullptr, 0});
  const float vx = w - vw - 2 * u, vm = ty + th / 2;
  c.rect(back, vx, ty + 12 * u, vw, th - 24 * u, see);
  for (int v : {-4, -2, 2, 4}) {
    c.line(C->white, 1.2f, {vx, vm - v * 13 * u, vx + 5 * u, vm - v * 13 * u});
    c.text(fmt("%d", abs(v)), vx + 10.5f * u, vm - v * 13 * u, 9 * u, C->white);
  }
  const float vy = vm - (f.hasAir ? clamp(f.climb, -4.6f, 4.6f) : 0) * 13 * u;
  c.poly(C->box, {vx, vy, vx + 5 * u, vy - 5 * u, vx + vw + 2 * u, vy - 5 * u, vx + vw + 2 * u, vy + 5 * u, vx + 5 * u, vy + 5 * u});
  c.line(C->white, 1.1f, {vx + vw, vy - 5 * u, vx + 5 * u, vy - 5 * u, vx, vy, vx + 5 * u, vy + 5 * u, vx + vw, vy + 5 * u});
  c.text("KM/H", 4 * u + tw / 2, ty - 5 * u, 9 * u, C->cyan);
  c.text("M", w - vw - 4 * u - tw / 2, ty - 5 * u, 9 * u, C->cyan);
  const float r = (tall ? 62 : 54) * u, hy = tall ? h - r - 32 * u : h - r + 8 * u;
  rose(c, f, cx, hy, r, u);
  if (!tall) {
    // Data blocks left and right of the rose, like the engine and nav strips.
    c.rect(C->black, 0, h - 56 * u, cx - r - 8 * u, 56 * u, 0.6f);
    c.rect(C->black, cx + r + 8 * u, h - 56 * u, w, 56 * u, 0.6f);
    const auto entry = [&](bool left, int i, const char *name, const char *value, uint32_t color) {
      const float y = h - (11 + (2 - i) * 17) * u, x = left ? 5 * u : w - 5 * u;
      if (names) c.text(name, left ? x : x - 46 * u, y, 9 * u, 0xd4dde1, LEFT);
      c.text(value, left && names ? x + 70 * u : x, y, 12 * u, color, names || !left ? RIGHT : LEFT);
    };
    entry(true, 0, "BAT", volts(f), batteryColor(f));
    entry(true, 1, "CUR", num(f.hasBattery, f.amps, "A"), C->white);
    entry(true, 2, "THR", num(f.hasAir, f.throttle, "%"), C->white);
    entry(false, 0, "RC", num(f.hasLink, f.link), C->green);
    entry(false, 1, "SAT", num(f.hasGps, f.sats), C->green);
    entry(false, 2, "G", tenth(f.hasAccel, f.load), C->white);
  } else {
    c.rect(C->box, 0, h - 24 * u, w, 24 * u);
    c.text(volts(f), 6 * u, h - 12 * u, 13 * u, batteryColor(f), LEFT);
    c.text(num(f.hasAir, f.throttle, "%"), cx, h - 12 * u, 13 * u, C->white);
    c.text(fmt("SAT %s", num(f.hasGps, f.sats).s), w - 6 * u, h - 12 * u, 13 * u, C->green, RIGHT);
  }
  c.rect(C->box, 0, 0, w, bar);
  c.text(f.mode, 6 * u, bar / 2, 12 * u, C->green, LEFT);
  if (f.next >= 0) c.text(fmt("WP%d %s", f.waypoints[f.next].number, distance(f.hasPosition, nextDistance(f)).s), w / 2, bar / 2, 11 * u, C->magenta);
  c.text(fmt("H %s", distance(knowsHome(f), homeDistance(f)).s), w - 6 * u, bar / 2, 11 * u, C->cyan, RIGHT);
}

// --- Warbird six-pack -------------------------------------------------------

/** A painted metal rim with the paint worn off in places. Returns what is left for the dial. */
static float agedRim(Canvas &c, float x, float y, float r) {
  static const uint32_t LOW = 0x1d1b16, BODY = 0x4d483c, LIGHT = 0x8d8571, DARK = 0x2a2720, WORN = 0xb3a98d;
  static const int16_t WEAR[][2] = {{203, 9}, {236, 5}, {262, 14}, {318, 6}, {352, 8}, {128, 7}, {151, 4}};
  const float w = bigger(3, r * 0.1f), m = r - w / 2;
  c.dot(LOW, x, y, r);
  c.ring(BODY, w * 0.8f, x, y, m);
  c.ring(LIGHT, w * 0.3f, x, y, m + w * 0.18f, 185, 275);
  c.ring(DARK, w * 0.4f, x, y, m, 15, 100);
  for (const auto &a : WEAR) c.ring(WORN, w * 0.22f, x, y, m + (a[0] % 3 ? w * 0.25f : -w * 0.2f), a[0], a[0] + a[1]);
  for (int a : {45, 135, 225, 315}) {
    const float sx = x + cosf(a * D) * m, sy = y + sinf(a * D) * m;
    c.dot(LOW, sx, sy, w * 0.36f);
    c.dot(LIGHT, sx, sy, w * 0.24f);
  }
  return r - w;
}
static void needle(Canvas &c, float x, float y, float deg, float len, float wide) {
  Canvas::Turn turn(c, x, y, deg);
  c.poly(C->lume, {-wide * 0.35f, len * 0.22f, -wide / 2, 0, -wide / 2, -len * 0.6f, 0, -len, wide / 2, -len * 0.6f, wide / 2, 0, wide * 0.35f, len * 0.22f});
}
static void dial(Canvas &c, float x, float y, float r, float from, float sweep, int n, const char *const *labels, int count, float size) {
  const int every = n / (count - 1);
  for (int i = 0; i <= n; ++i) {
    Canvas::Turn turn(c, x, y, from + sweep * i / n);
    const bool big = i % every == 0;
    c.line(C->lume, big ? 1.8f : 1, {0, -r * 0.93f, 0, -r * (big ? 0.76f : 0.83f)});
  }
  for (int i = 0; i < count; ++i) {
    const float a = (from + sweep * i / (count - 1) - 90) * D;
    c.text(labels[i], x + cosf(a) * r * 0.6f, y + sinf(a) * r * 0.6f, size, C->lume, CENTER, SANS);
  }
}

enum DialId { ASI, ADI, ALT, TURN, HSI, VSI };
/** One round instrument. A value that is not known has no needle. */
static void sixDial(Canvas &c, DialId id, Point p, float r, float s, const Flight &f) {
  if (C->aged) r = agedRim(c, p.x, p.y, r);
  c.dot(C->dial, p.x, p.y, r);
  c.ring(C->dialRing, 1.5f, p.x, p.y, r - 0.5f);
  const auto cap = [&](Point at) { c.dot(C->cap, at.x, at.y, r * 0.1f); };
  if (id == ASI) {
    static const char *const labels[] = {"0", "20", "40", "60", "80", "100", "120", "140", "160"};
    dial(c, p.x, p.y, r, 20, 320, 32, labels, 9, bigger(8.0f, s * 0.88f));
    c.text("KM/H", p.x, p.y - r * 0.28f, bigger(8, s * 0.7f), C->lumeDim, CENTER, SANS);
    if (f.hasAir) needle(c, p.x, p.y, 20 + clamp(f.airspeed * KMH, 0, 165) / 160 * 320, r * 0.82f, r * 0.12f);
    cap(p);
  }
  if (id == ADI) {
    {
      Canvas::ClipCircle clip(c, p.x, p.y, r * 0.94f);
      Canvas::Turn turn(c, p.x, p.y, -f.roll);
      const float y0 = clamp(f.pitch * r * 0.03f, -r, r);
      c.rect(C->dialSky, -r * 2, -r * 3, r * 4, r * 3 + y0);
      c.rect(C->dialGround, -r * 2, y0, r * 4, r * 3);
      c.line(C->lume, 1.6f, {-r, y0, r, y0});
      for (int d : {-20, -10, 10, 20}) c.line(C->lume, 1.2f, {-r * 0.2f, y0 - d * r * 0.03f, r * 0.2f, y0 - d * r * 0.03f});
      c.poly(C->lume, {0, -r * 0.9f, -r * 0.07f, -r * 0.74f, r * 0.07f, -r * 0.74f});
    }
    for (int b : {-60, -30, 0, 30, 60}) { Canvas::Turn turn(c, p.x, p.y, b); c.line(C->lume, 1.6f, {0, -r * 0.94f, 0, -r * 0.84f}); }
    c.line(C->pointer, r * 0.055f, {p.x - r * 0.5f, p.y, p.x - r * 0.16f, p.y, p.x, p.y + r * 0.13f, p.x + r * 0.16f, p.y, p.x + r * 0.5f, p.y});
  }
  if (id == ALT) {
    static const char *const labels[] = {"0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ""};
    dial(c, p.x, p.y, r, 0, 360, 50, labels, 11, s);
    c.text("\x60" "10 M", p.x, p.y + r * 0.3f, bigger(8, s * 0.68f), C->lumeDim, CENTER, SANS);  // x60 is the times sign
    if (f.hasAltitude) {
      needle(c, p.x, p.y, fmodf(f.altitude, 1000) * 0.36f, r * 0.5f, r * 0.17f);
      needle(c, p.x, p.y, fmodf(f.altitude, 100) * 3.6f, r * 0.84f, r * 0.1f);
    }
    cap(p);
  }
  if (id == TURN) {
    for (int a : {-28, 0, 28}) { Canvas::Turn turn(c, p.x, p.y, a); c.line(C->lume, r * 0.06f, {0, -r * 0.92f, 0, -r * 0.76f}); }
    needle(c, p.x, p.y, clamp(f.roll, -28, 28), r * 0.74f, r * 0.12f);
    c.text("L", p.x - r * 0.62f, p.y - r * 0.28f, s, C->lume, CENTER, SANS);
    c.text("R", p.x + r * 0.62f, p.y - r * 0.28f, s, C->lume, CENTER, SANS);
    const float ty = p.y - r * 0.5f, a = (90 - clamp(f.slip, -1, 1) * 26) * D;
    c.ring(C->lume, r * 0.2f, p.x, ty, r * 1.05f, 62, 118, true);
    c.dot(C->dial, p.x + cosf(a) * r * 1.05f, ty + sinf(a) * r * 1.05f, r * 0.1f);
    for (int k : {83, 97}) c.line(C->dial, 1.4f, {p.x + cosf(k * D) * r * 0.95f, ty + sinf(k * D) * r * 0.95f, p.x + cosf(k * D) * r * 1.15f, ty + sinf(k * D) * r * 1.15f});
  }
  if (id == HSI) {
    for (int d = 0; d < 360; d += 10) {
      Canvas::Turn turn(c, p.x, p.y, d - f.heading);
      const bool big = d % 30 == 0;
      c.line(C->lume, big ? 1.7f : 1, {0, -r * 0.94f, 0, -r * (big ? 0.8f : 0.86f)});
      if (big) c.text(CARD[d / 30], 0, -r * 0.64f, s, d % 90 == 0 ? C->cardinal : C->lume, CENTER, SANS);
    }
    bearingsOnRose(c, f, p.x, p.y, r * 0.88f, bigger(3.5f, r * 0.11f));
    aircraft(c, p.x, p.y, r * 0.036f, C->lume);
    c.poly(C->pointer, {p.x, p.y - r * 0.82f, p.x - r * 0.07f, p.y - r * 0.98f, p.x + r * 0.07f, p.y - r * 0.98f});
  }
  if (id == VSI) {
    for (int i = -5; i <= 5; ++i) {
      { Canvas::Turn turn(c, p.x, p.y, -90 + i * 32); c.line(C->lume, 1.8f, {0, -r * 0.93f, 0, -r * 0.76f}); }
      if (i % 2 == 0 && i) continue;
      const float a = (-180 + i * 32) * D;
      c.text(fmt("%d", abs(i)), p.x + cosf(a) * r * 0.58f, p.y + sinf(a) * r * 0.58f, s, C->lume, CENTER, SANS);
    }
    c.text("M/S", p.x + r * 0.28f, p.y, bigger(8, s * 0.7f), C->lumeDim, CENTER, SANS);
    if (f.hasAir) needle(c, p.x, p.y, -90 + clamp(f.climb, -5, 5) * 32, r * 0.82f, r * 0.11f);
    cap(p);
  }
}
static void sixpack(Canvas &c, float w, float h, const Flight &f, bool round) {
  c.rect(C->panel, 0, 0, w, h);
  const bool four = round || (w < h * 1.2f && h < w * 1.2f);
  const int cols = four || h > w ? 2 : 3, count = four ? 4 : 6, rows = count / cols;
  const float r = round ? w * 0.2f : smaller(w / cols, h / rows) / 2 - 2, s = bigger(9, r * 0.22f);
  static const DialId four_[4] = {ASI, ADI, ALT, HSI};
  for (int i = 0; i < count; ++i) {
    Point p = {(w * (i % cols + 0.5f)) / cols, (h * (i / cols + 0.5f)) / rows};
    if (round) { static const int at[4] = {-135, -45, 135, 45}; p = {w / 2 + cosf(at[i] * D) * w * 0.293f, h / 2 + sinf(at[i] * D) * w * 0.293f}; }
    sixDial(c, four ? four_[i] : (DialId)i, p, r, s, f);
  }
}

// --- One instrument on its own ----------------------------------------------

template <DialId ID> static void one(Canvas &c, float w, float h, const Flight &f, bool) {
  c.rect(C->panel, 0, 0, w, h);
  const float r = smaller(w, h) / 2 - 2;
  sixDial(c, ID, {w / 2, h / 2}, r, bigger(9, r * 0.22f), f);
}
static void oneGauge(Canvas &c, float w, float h, bool round, float v, const char *name, const char *value, const char *unit, uint32_t color) {
  c.rect(C->panel, 0, 0, w, h);
  const float r = C->aged ? smaller(w, h) / 2 - 2 : round ? w * 0.32f : smaller(w * 0.42f, (h - 6) / 2.3f);
  gauge(c, w / 2, h / 2 - (C->aged ? 0 : r * 0.02f), r, v, name, value, unit, color);
}
static void battGauge(Canvas &c, float w, float h, const Flight &f, bool round) { oneGauge(c, w, h, round, f.hasPercent ? f.percent / 100 : -1, "BATT", num(f.hasPercent, f.percent), "%", batteryColor(f)); }
static void currGauge(Canvas &c, float w, float h, const Flight &f, bool round) { oneGauge(c, w, h, round, f.hasBattery ? f.amps / 40 : -1, "CURR", num(f.hasBattery, f.amps), "A", C->white); }
static void thrGauge(Canvas &c, float w, float h, const Flight &f, bool round) { oneGauge(c, w, h, round, f.hasAir ? f.throttle / 100 : -1, "THR", num(f.hasAir, f.throttle), "%", C->cyan); }
static void rcGauge(Canvas &c, float w, float h, const Flight &f, bool round) { oneGauge(c, w, h, round, f.hasLink ? f.link / 100.0f : -1, "RC", num(f.hasLink, f.link), "%", C->green); }
static void boxes(Canvas &c, float w, float h, const Flight &f, bool round) {
  c.rect(C->black, 0, 0, w, h);
  const float m = round ? w * 0.15f : 4, g = 4;
  const int cols = w > h * 3 ? 4 : w < h * 0.6f ? 1 : 2, rows = 4 / cols;
  const float bw = (w - 2 * m - g * (cols - 1)) / cols, bh = smaller(bw * 0.6f, (h - 2 * m - g * (rows - 1)) / rows), top = (h - bh * rows - g * (rows - 1)) / 2;
  const struct { Label s; uint32_t color; } of[4] = {
    {fmt("GPS %s", num(f.hasGps, f.sats).s), f.hasGps ? C->green : C->grey}, {fmt(!f.hasEkf ? "EKF --" : f.ekfOk ? "EKF OK" : "EKF"), !f.hasEkf ? C->grey : f.ekfOk ? C->green : C->red},
    {fmt(f.armed ? "ARMED" : "SAFE"), f.armed ? C->amber : C->green}, {fmt("%s", f.mode), C->green}};
  for (int i = 0; i < 4; ++i)
    flag(c, m + (i % cols) * (bw + g), top + (i / cols) * (bh + g), bw, bh, of[i].s, of[i].color, smaller(bh * 0.6f, smaller(26, (bw - 8) / (bigger(6, strlen(of[i].s)) * 0.7f))));
}

// --- HUD --------------------------------------------------------------------


static void fighterHud(Canvas &c, float w, float h, const Flight &f, bool) {
  const uint32_t G = hudColor;
  const float u = smaller(w, h) / 240, cx = w / 2, cy = h * 0.47f, L = 1.8f * u, sx = smaller(w / 2 - 6 * u, 128 * u), ppd = 7 * u;
  const float below = clamp(belowNose(f, 0.35f), -9, 9), fx = cx + (f.sample ? f.slip * 12 * u : clamp(besideNose(f), -8, 8) * ppd), fy = cy + below * ppd;
  {
    Canvas::ClipRect clip(c, cx - 72 * u, 48 * u, 144 * u, h - 112 * u);
    // The ladder turns around the flight path marker, so it must carry the nose's offset in the turned frame.
    const float side = fx - cx, up = fy - cy, sn = sinf(f.roll * D), cs = cosf(f.roll * D);
    Canvas::Turn turn(c, fx, fy, -f.roll);
    const float y0 = f.sample ? (f.pitch - below) * ppd : f.pitch * ppd - (side * sn + up * cs);
    c.line(G, L, {-300, y0, -15 * u, y0});
    c.line(G, L, {15 * u, y0, 300, y0});
    for (int d = -60; d <= 60; d += 5) {
      const float y = y0 - d * ppd, a = 20 * u, b = 46 * u, t = (d > 0 ? 6 : -6) * u;
      if (!d || fabsf(y) > h) continue;
      if (d < 0) c.dash(6 * u, 4 * u);
      c.line(G, L, {-a, y, -b, y});
      c.line(G, L, {a, y, b, y});
      c.dash(0, 0);
      c.line(G, L, {-a, y, -a, y + t});
      c.line(G, L, {a, y, a, y + t});
      const Label s = fmt("%d", abs(d));
      c.text(s, -b - 3 * u, y, 10 * u, G, RIGHT);
      c.text(s, b + 3 * u, y, 10 * u, G, LEFT);
    }
  }
  if (f.sample || f.hasVelocity) {
    c.ring(G, L * 1.15f, fx, fy, 6 * u);
    c.line(G, L * 1.15f, {fx - 17 * u, fy, fx - 6 * u, fy});
    c.line(G, L * 1.15f, {fx + 6 * u, fy, fx + 17 * u, fy});
    c.line(G, L * 1.15f, {fx, fy - 6 * u, fx, fy - 13 * u});
  }
  c.line(G, L, {cx - 5 * u, 41 * u, cx + 5 * u, 41 * u});
  c.line(G, L, {cx, 36 * u, cx, 46 * u});
  const auto scale = [&](float x, bool known, float v, int step, int lab, float px, int s) {
    if (known) {
      Canvas::ClipRect clip(c, x - 44 * u, cy - 56 * u, 88 * u, 112 * u);
      for (int n = (int)floorf((v - 60 / px) / step) * step; n < v + 60 / px + step; n += step) {
        if (n < 0) continue;
        const float y = cy - (n - v) * px * u;
        const bool big = n % lab == 0;
        c.line(G, L, {x, y, x + s * (big ? 8 : 5) * u, y});
        if (big && fabsf(y - cy) > 13 * u) c.text(fmt("%d", n), x + s * 11 * u, y, 10 * u, G, s < 0 ? RIGHT : LEFT);
      }
    }
    const float bx = s < 0 ? x - 42 * u : x + 6 * u;
    c.rect(C->black, bx, cy - 9.5f * u, 36 * u, 19 * u);
    c.strokeRect(G, L, bx, cy - 9.5f * u, 36 * u, 19 * u);
    const Label value = num(known, v);
    c.text(value, bx + 33 * u, cy, fitting(value, 15 * u, 31 * u), G, RIGHT);
    c.line(G, L, {x + s * 5 * u, cy, x - s * 3 * u, cy});
  };
  const float tx = sx - 44 * u;
  scale(cx - tx, f.hasAir, f.airspeed * KMH, 5, 20, 1.5f, -1);
  scale(cx + tx, f.hasAltitude, f.altitude, 10, 20, 1.25f, 1);
  headingTape(c, f, cx - 60 * u, 4 * u, 120 * u, 21 * u, 2.5f * u, 11 * u, G, false);
  c.poly(G, {cx, 26 * u, cx - 4 * u, 32 * u, cx + 4 * u, 32 * u});
  const float by = cy + 4 * u, br = 92 * u;
  for (int b : {-45, -30, -20, -10, 0, 10, 20, 30, 45}) { Canvas::Turn turn(c, cx, by, b); c.line(G, L, {0, br, 0, br + (b % 30 ? 5 : 8) * u}); }
  { Canvas::Turn turn(c, cx, by, clamp(f.roll, -45, 45)); c.poly(G, {0, br - 2 * u, -4 * u, br - 9 * u, 4 * u, br - 9 * u}); }
  const float ly = h - 33 * u, left = cx - sx + 2 * u, right = cx + sx - 2 * u;
  if (f.hasAccel) c.text(fmt("%.1fG", f.load), left, 34 * u, 12 * u, G, LEFT);
  c.text(f.mode, left, ly, 12 * u, G, LEFT);
  c.text(f.armed ? "ARM" : "SAFE", left, ly + 16 * u, 12 * u, G, LEFT);
  c.text(volts(f), right, ly, 12 * u, G, RIGHT);
  c.text(fmt("H%s", distance(knowsHome(f), homeDistance(f), "").s), right, ly + 16 * u, 12 * u, G, RIGHT);
  c.text(climbText(f), right, 34 * u, 12 * u, G, RIGHT);
}

/** Apache flight symbology: numbers where the pilot's monocle has them, velocity vector from the reticle. */
static void heliSymbols(Canvas &c, float w, float h, const Flight &f, uint32_t G, bool round, bool pointers) {
  const float u = smaller(w, h) / 240, cx = w / 2, cy = h * 0.47f, L = 1.8f * u, sx = smaller(w / 2 - 6 * u, 128 * u);
  /** Room beside the middle at a height. */
  const auto edge = [&](float y) { return round ? sqrtf(bigger(0, w * w / 4 - (y - h / 2) * (y - h / 2))) - 9 * u : sx - 2 * u; };
  const float hw = smaller(84 * u, edge(12 * u));
  headingTape(c, f, cx - hw, 4 * u, 2 * hw, 22 * u, 1.9f * u, 11 * u, G, pointers);
  c.line(G, L * 1.2f, {cx, 27 * u, cx, 35 * u});
  c.line(G, L * 1.2f, {cx - 26 * u, cy, cx - 9 * u, cy});
  c.line(G, L * 1.2f, {cx + 9 * u, cy, cx + 26 * u, cy});
  c.line(G, L * 1.2f, {cx, cy - 26 * u, cx, cy - 9 * u});
  c.line(G, L * 1.2f, {cx, cy + 9 * u, cx, cy + 26 * u});
  {
    Canvas::Turn turn(c, cx, cy, -f.roll);
    const float y0 = clamp(f.pitch * 3 * u, -70 * u, 70 * u);
    c.dash(12 * u, 6 * u);
    c.line(G, L, {-96 * u, y0, -34 * u, y0});
    c.line(G, L, {34 * u, y0, 96 * u, y0});
    c.dash(0, 0);
  }
  if (f.sample || f.hasPosition) {
    const float a = wrap(f.track - f.heading) * D, len = smaller(44, f.groundspeedKmh() * 0.45f) * u;
    const float ex = cx + sinf(a) * len + (f.sample ? f.slip * 22 * u : 0), ey = cy - cosf(a) * len;
    c.line(G, L * 1.3f, {cx, cy, ex, ey});
    c.ring(G, L * 1.2f, ex, ey - 5 * u, 4.5f * u);
  }
  const float rx = cx + (round ? edge(cy + 56 * u) : sx) - 12 * u;
  c.text(num(f.hasAir, f.throttle, "%"), cx - edge(52 * u), 52 * u, 17 * u, G, LEFT);
  c.text(num(f.hasAir, f.airspeed * KMH), cx - edge(cy), cy, 19 * u, G, LEFT);
  c.text(num(f.hasAltitude, f.altitude), rx - 12 * u, cy, 19 * u, G, RIGHT);
  for (int i = 0; i <= 4; ++i) c.line(G, L, {rx + 2 * u, cy + (54 - i * 27) * u, rx + 10 * u, cy + (54 - i * 27) * u});
  const float high = f.hasAltitude ? clamp(f.altitude / 200, 0, 1) * 108 : 0;
  c.rect(G, rx + 4 * u, cy + (54 - high) * u, 5 * u, high * u);
  const float vv = cy - (f.hasAir ? clamp(f.climb / 5, -1, 1) : 0) * 54 * u;
  c.poly(G, {rx, vv, rx - 8 * u, vv - 5 * u, rx - 8 * u, vv + 5 * u});
  const float sy = h - (round ? 60 : 46) * u;
  c.line(G, L, {cx - 9 * u, sy - 7 * u, cx - 9 * u, sy + 7 * u});
  c.line(G, L, {cx + 9 * u, sy - 7 * u, cx + 9 * u, sy + 7 * u});
  c.dot(G, cx + clamp(f.slip, -0.85f, 0.85f) * 34 * u, sy, 5.5f * u);
  c.line(G, L, {cx - 34 * u, sy + 9 * u, cx + 34 * u, sy + 9 * u});
  if (round) {
    c.text(f.mode, cx - 7 * u, h - 36 * u, 13 * u, G, RIGHT);
    c.text(volts(f), cx + 7 * u, h - 36 * u, 13 * u, G, LEFT);
    c.text(fmt("H %s", distance(knowsHome(f), homeDistance(f), "").s), cx, h - 18 * u, 12 * u, G);
    return;
  }
  c.text(f.mode, cx - sx + 2 * u, h - 14 * u, 13 * u, G, LEFT);
  c.text(fmt("H %s", distance(knowsHome(f), homeDistance(f)).s), cx, h - 14 * u, 13 * u, G);
  c.text(volts(f), cx + sx - 2 * u, h - 14 * u, 13 * u, G, RIGHT);
}
static void heliHud(Canvas &c, float w, float h, const Flight &f, bool) { heliSymbols(c, w, h, f, hudColor, false, false); }
/** The flight page of an attack helicopter: the same symbols over the heat camera's ground and sky. */
static void heli(Canvas &c, float w, float h, const Flight &f, bool round) {
  const float u = smaller(w, h) / 240;
  horizon(c, f, w / 2, h * 0.47f, 3 * u, w + h, {C->white, 0, 0, 0, 0, 0});
  heliSymbols(c, w, h, f, C->green, round, true);
}

enum ArcId { ARC_BATT, ARC_CURR, ARC_THR, ARC_RC, ARCS };
/** Along the rim of round glass, filled from the bottom up. The box is one half of the glass. Without telemetry it shows no value. */
static void sideArc(Canvas &c, int id, float w, float h, const Flight &f, bool right, float k = 1) {
  const struct { bool known; float share; const char *name; float value; const char *unit; uint32_t color; } of[ARCS] = {
    {f.hasPercent, f.percent / 100, "BAT", f.percent, "%", batteryColor(f)}, {f.hasBattery, f.amps / 40, "CUR", f.amps, "A", C->white},
    {f.hasAir, f.throttle / 100, "THR", f.throttle, "%", C->cyan}, {f.hasLink, f.link / 100, "RC", f.link, "%", C->green}};
  const auto &a = of[id];
  const bool known = f.live && a.known;
  const float R = h / 2, u = R / 120, x = right ? 0 : w, text = x + (right ? 49 : -49) * u, wide = 10 * k * u, r = 113 * u - wide / 2, filled = 80 * clamp(a.share, 0.01f, 1);
  c.ring(C->track, wide, x, R, r, right ? -40 : 140, right ? 40 : 220);
  if (known) c.ring(a.color, wide, x, R, r, right ? 40 - filled : 140, right ? 40 : 140 + filled);
  c.text(num(known, a.value, a.unit), text, R + 90 * u, 13 * k * u, known ? a.color : C->grey);
  c.text(a.name, text, R - 90 * u, 11 * k * u, C->grey);
}
template <ArcId ID> static void leftArc(Canvas &c, float w, float h, const Flight &f, bool) { sideArc(c, ID, w, h, f, false); }
static constexpr LayoutDraw ARC_DRAWS[ARCS] = {leftArc<ARC_BATT>, leftArc<ARC_CURR>, leftArc<ARC_THR>, leftArc<ARC_RC>};
static int arcOf(const Layout &l) {
  for (int i = 0; i < ARCS; ++i) if (ARC_DRAWS[i] == l.draw) return i;
  return -1;
}

// --- Layouts that follow the glass ------------------------------------------
// Drawn for the window itself, whatever part of a round display it is: scales bend along the rim, rows end where the glass ends.

/** A window and the round glass around it. */
struct Glass {
  float x0, y0, x1, y1, cx, cy, R;
  float w() const { return x1 - x0; }
  float h() const { return y1 - y0; }
  float half(float y) const { const float d = R * R - (y - cy) * (y - cy); return d > 0 ? sqrtf(d) : 0; }
  float left(float y) const { return bigger(x0, cx - half(y)); }
  float right(float y) const { return smaller(x1, cx + half(y)); }
  /** What is open over the whole height of a row. */
  float left(float a, float b) const { return bigger(left(a), left(b)); }
  float right(float a, float b) const { return smaller(right(a), right(b)); }
  /** The rim itself is the upper edge, so a strip can bend along it. */
  bool domed() const { return cy - R >= y0 - 2 && fabsf(cx - (x0 + x1) / 2) < 2; }
  bool whole() const { return domed() && cy + R <= y1 + 2; }
  float scale(float wide, float high, float k) const { return smaller(smaller(w() / wide, h() / high), R / 120) * k; }
};

struct Cell { const char *name; Label value; uint32_t color; };
struct Row { float x, w, y; int n; };
static const int MAX_ROWS = 6;
/** Rows of cells against the upper or lower edge, as flat as they fit; the first one lies outermost. */
struct Rows {
  Row of[MAX_ROWS]; int count; float depth;
  Rows(const Glass &g, bool below, int cells, float wide, float high) : count(0), depth(1e9f) {
    for (; depth > 1e8f && wide > 4; wide *= 0.8f) for (float s = 1; s < smaller(g.h() / 2, high * 3); s += 1) {
      Row row[MAX_ROWS];
      int left = cells, k = 0;
      for (; left > 0 && k < MAX_ROWS; ++k) {
        const float a = s + k * high, b = a + high, ya = below ? g.y1 - b : g.y0 + a, yb = ya + high, x0 = g.left(ya, yb) + 2, x1 = g.right(ya, yb) - 2;
        const int fits = (int)((x1 - x0) / wide);
        if (fits < 1) break;
        const int n = fits < left ? fits : left;
        row[k] = {x0, x1 - x0, ya, n};
        left -= n;
      }
      if (left || s + k * high >= depth) continue;
      depth = s + k * high;
      count = k;
      for (int i = 0; i < k; ++i) of[i] = row[i];
    }
    if (!count) depth = 0;
  }
};
/** Name and value side by side in the middle, or the value alone where there is no room for both. */
static void cell(Canvas &c, const Cell &s, float x, float w, float y, float size, float u) {
  const float value = 0.7f * size * strlen(s.value), name = 5.9f * u * strlen(s.name) + 4 * u, all = name + value;
  if (!*s.name || all > w - 4 * u) { c.text(s.value, x + w / 2, y, fitting(s.value, size, w - 4 * u), s.color); return; }
  c.text(s.name, x + (w - all) / 2, y, 8.5f * u, C->grey, LEFT);
  c.text(s.value, x + (w + all) / 2, y, size, s.color, RIGHT);
}
/** Reads from the middle of the picture outwards or the other way round, always top to bottom. */
static void cells(Canvas &c, const Rows &rows, bool below, const Cell *all, float high, float size, float u) {
  int i = 0;
  for (int k = 0; k < rows.count; ++k) {
    const Row &r = rows.of[below ? rows.count - 1 - k : k];
    for (int n = 0; n < r.n; ++n, ++i) {
      const float w = r.w / r.n, x = r.x + n * w;
      cell(c, all[i], x, w, r.y + high / 2, size, u);
      if (n) c.line(C->track, 1, {x, r.y + 3 * u, x, r.y + high - 3 * u});
    }
  }
}

/** The heading along the upper edge. Returns how far down its ends reach. */
static float headingStrip(Canvas &c, const Glass &g, const Flight &f, float mid, float u, float half) {
  const float bh = 22 * u, px = 2.6f * u, size = 10 * u, r = g.R - bh;
  const bool bent = g.domed();
  const float span = bent ? half / r / D : 0;
  // A straight one lies as high as the glass is wide enough.
  float y = g.y0;
  if (!bent) while (y < g.y1 && (g.left(y) > mid - half + 1 || g.right(y) < mid + half - 1)) y += 1;
  if (bent) {
    c.alpha(0.42f);
    c.ring(C->black, bh + 2, g.cx, g.cy, g.R - bh / 2 + 1, -90 - span, -90 + span);
    c.alpha(1);
  } else c.rect(C->black, mid - half, y, 2 * half, bh, 0.42f);
  for (int d = (int)ceilf((f.heading - half / px) / 5) * 5; d <= f.heading + half / px; d += 5) {
    const float off = (d - f.heading) * px;
    const int n = (d + 360) % 360;
    Canvas::Turn turn(c, bent ? g.cx : mid + off, bent ? g.cy : y + bh, bent ? off / r / D : 0);
    const float b = bent ? -r : 0;
    c.line(C->white, 1.2f, {0, b, 0, b - (n % 10 == 0 ? 6 : 3.5f) * u});
    if (fabsf(off) > half - 6 * u) continue;
    if (n % 30 == 0) c.text(CARD[n / 30], 0, b - 7 * u - size / 2, size, C->white);
    else if (n % 10 == 0) c.text(fmt("%d", n / 10), 0, b - 7 * u - size / 2, size * 0.9f, C->white);
  }
  if (!bent) bearingsOnTape(c, f, mid - half, y + bh - size * 0.3f, 2 * half, px, size * 0.55f);
  else for (int id : MARK_ORDER) if (pointsAt(f, id)) {
    const float off = wrap(f.bearing[id] - f.heading) * px, most = half - 5 * u, at = clamp(off, -most, most);
    Canvas::Turn turn(c, g.cx, g.cy, at / r / D);
    Canvas::Turn mark(c, 0, -r - size * 0.3f, off == at ? 0 : off < 0 ? -90 : 90);
    bearingMark(c, id, size * 0.55f);
  }
  const float top = bent ? g.cy - r : y + bh;
  c.poly(C->yellow, {mid, top - 1, mid - 5 * u, top + 7 * u, mid + 5 * u, top + 7 * u});
  return bent ? g.cy - r * cosf(span * D) : y + bh;
}

struct SideScale {
  bool left; float top, bottom, mid, w, out;  // `out`: moved in from the edge
  bool known; float v; int step, label; float px, min, u;
  uint32_t back; float backAlpha; bool edge;
  const Band *bands; int bandCount;
};
/** A scrolling scale whose edge runs parallel to the glass. */
static void sideScale(Canvas &c, const Glass &g, const SideScale &o) {
  const float s = o.left ? -1 : 1, u = o.u;
  const auto inner = [&](float y) { return o.left ? g.left(y) + o.out + o.w : g.right(y) - o.out - o.w; };
  static const int N = 8;
  const auto curve = [&](Point *p, float a, float b, float in) { for (int i = 0; i <= N; ++i) { const float y = a + (b - a) * i / N; p[i] = {inner(y) + in, y}; } };
  for (int i = 0; i < N; ++i) {
    const float a = o.top + (o.bottom - o.top) * i / N, b = o.top + (o.bottom - o.top) * (i + 1) / N, out = s * (o.w + (o.out > 0 ? 0 : 2 * g.R));
    c.poly(o.back, {inner(a), a, inner(b), b, inner(b) + out, b, inner(a) + out, a}, o.backAlpha);
  }
  Point p[N + 1];
  if (o.known) {
    for (int i = 0; i < o.bandCount; ++i) {
      const Band &b = o.bands[i];
      const float y1 = bigger(o.mid - (b.to - o.v) * o.px, o.top), y2 = smaller(o.mid - (b.from - o.v) * o.px, o.bottom);
      if (y2 <= y1) continue;
      curve(p, y1, y2, s * 2);
      c.path(b.color, 4, p, N + 1);
    }
    for (int n = (int)ceilf((o.v - (o.bottom - o.mid) / o.px) / o.step) * o.step; n <= o.v + (o.mid - o.top) / o.px; n += o.step) {
      if (n < o.min) continue;
      const float y = o.mid - (n - o.v) * o.px, x = inner(y);
      const bool major = n % o.label == 0;
      c.line(C->white, 1.2f, {x, y, x + s * (major ? 8 : 4.5f) * u, y});
      if (major && y > o.top + 4 * u && y < o.bottom - 4 * u) c.text(fmt("%d", n), x + s * 10 * u, y, 10 * u, C->white, o.left ? RIGHT : LEFT);
    }
  }
  if (o.edge) { curve(p, o.top, o.bottom, 0); c.path(C->white, 1.2f, p, N + 1); }
  // The box points at the scale and ends at the glass.
  const float x = inner(o.mid), bh = 11 * u, far = x + s * (o.w - 2), near = x + s * 5 * u, tip = x - s;
  c.poly(C->box, {tip, o.mid, near, o.mid - 4 * u, near, o.mid - bh, far, o.mid - bh, far, o.mid + bh, near, o.mid + bh, near, o.mid + 4 * u});
  c.line(C->white, 1.2f, {tip, o.mid, near, o.mid - 4 * u, near, o.mid - bh, far, o.mid - bh, far, o.mid + bh, near, o.mid + bh, near, o.mid + 4 * u, tip, o.mid});
  const Label value = num(o.known, o.v);
  c.text(value, (near + far) / 2, o.mid, fitting(value, 14 * u, fabsf(far - near) - 4 * u), C->white);
}

/** How far from the middle of the window a scale may reach before the rim bends away too much. */
static void scaleReach(const Glass &g, float &top, float &bottom) {
  const float most = g.R * 0.24f, l = g.left(g.cy), r = g.right(g.cy);
  const auto bends = [&](float y) { return g.left(y) - l > most || r - g.right(y) > most; };
  while (top < bottom && bends(top)) top += 1;
  while (bottom > top && bends(bottom)) bottom -= 1;
}

static void fighterFit(Canvas &c, const Glass &g, const Flight &f, float k, bool more) {
  const float u = g.scale(190, 170, k), tw = 40 * u, high = 18 * u;
  const Cell all[6] = {{"MODE", fmt("%s", f.mode), C->green}, {"THR", num(f.hasAir, f.throttle, "%"), C->white}, {"BATT", volts(f), batteryColor(f)},
                       {"HOME", distance(knowsHome(f), homeDistance(f)), C->magenta}, {"TIME", clockText(f.flightSeconds), C->white}, {"SATS", num(f.hasGps, f.sats), C->green}};
  const Rows rows(g, true, more ? 6 : 4, 71 * u, high);
  const float foot = g.y1 - rows.depth - 2 * u, low = foot - 15 * u;
  float mid = (g.left(g.cy) + g.right(g.cy)) / 2;
  if (fabsf(mid - g.cx) < 2) mid = g.cx;
  const float half = smaller(66 * u, (g.right(g.cy) - g.left(g.cy)) / 2 - (g.domed() ? 30 * u : tw)), inside = (g.right(g.cy) - g.left(g.cy)) / 2 - tw;
  float top = g.y0 + 60 * u, bottom = low;
  // The strip is drawn last but decides where the scales start.
  const float r = g.R - 22 * u;
  if (g.domed()) top = g.cy - r * cosf(half / r) + 12 * u;
  else { float y = g.y0; while (y < g.y1 && (g.left(y) > mid - half + 1 || g.right(y) < mid + half - 1)) y += 1; top = y + 34 * u; }
  const float units = top - 6 * u;
  scaleReach(g, top, bottom);
  const float cy = (top + bottom) / 2, bank = smaller(smaller(72 * u, cy - top + 14 * u), inside - 5 * u), reach = bank - 10 * u, ppd = 4 * u;
  horizon(c, f, mid, cy, ppd, g.w() + g.h() + g.R, {C->white, 1.4f, 10 * u, smaller(68 * u, (inside - 26 * u) / 0.42f), 60, reach});
  bankScale(c, f, mid, cy, bank);
  const float wing = smaller(38 * u, inside - 6 * u);
  for (int s : {-1, 1}) c.line(C->yellow, 3 * u, {mid + s * wing, cy, mid + s * 15 * u, cy, mid + s * 15 * u, cy + 6 * u});
  c.rect(C->yellow, mid - 2 * u, cy - 2 * u, 4 * u, 4 * u);
  if (f.sample || f.hasVelocity) {
    const float fy = cy + clamp(clamp(belowNose(f, 0.8f), -14, 14) * ppd, -reach, reach), fx = mid + (f.sample ? f.slip * 14 * u : clamp(clamp(besideNose(f), -9, 9) * ppd, -inside, inside));
    c.ring(C->green, 1.8f, fx, fy, 5 * u);
    c.line(C->green, 1.8f, {fx - 14 * u, fy, fx - 5 * u, fy});
    c.line(C->green, 1.8f, {fx + 5 * u, fy, fx + 14 * u, fy});
    c.line(C->green, 1.8f, {fx, fy - 5 * u, fx, fy - 11 * u});
  }
  sideScale(c, g, {true, top, bottom, cy, tw, 0, f.hasAir, f.airspeed * KMH, 5, 20, 2.1f * u, 0, u, C->black, 0.42f, true, nullptr, 0});
  sideScale(c, g, {false, top, bottom, cy, tw, 0, f.hasAltitude, f.altitude, 10, 20, 1.5f * u, -1e9f, u, C->black, 0.42f, true, nullptr, 0});
  headingStrip(c, g, f, mid, u, half);
  const float uy = bigger(units, top - 9 * u), by = smaller(bottom + 9 * u, foot - 7 * u);
  c.text("KM/H", g.left(uy - 5 * u, uy) + 5 * u, uy, 9 * u, C->cyan, LEFT);
  c.text("M", g.right(uy - 5 * u, uy) - 8 * u, uy, 9 * u, C->cyan, RIGHT);
  c.text(climbText(f), g.right(by, by + 5 * u) - 5 * u, by, 10 * u, C->cyan, RIGHT);
  if (f.hasAccel) c.text(fmt("G %.1f", f.load), g.left(by, by + 5 * u) + 5 * u, by, 10 * u, C->cyan, LEFT);
  c.rect(C->box, g.x0, foot, g.w(), g.y1 - foot);
  c.line(C->grey, 1, {g.x0, foot, g.x1, foot});
  cells(c, rows, true, all, high, 12 * u, u);
}

static void glassFit(Canvas &c, const Glass &g, const Flight &f, float k, bool more) {
  const float u = g.scale(200, 200, k), tw = 38 * u, vw = 14 * u, high = 16 * u;
  float mid = (g.left(g.cy) + g.right(g.cy)) / 2;
  if (fabsf(mid - g.cx) < 2) mid = g.cx;
  Cell head[3];
  const Cell mode = {"", fmt("%s", f.mode), C->green}, home = {"", fmt("H %s", distance(knowsHome(f), homeDistance(f)).s), C->cyan};
  const bool to = f.next >= 0;
  const Rows bar(g, false, to ? 3 : 2, 48 * u, high);
  int n = 0;
  if (to && bar.of[0].n == 1) head[n++] = {"", fmt("WP%d %s", f.waypoints[f.next].number, distance(f.hasPosition, nextDistance(f)).s), C->magenta};
  head[n++] = mode;
  if (to && bar.of[0].n != 1) head[n++] = {"", fmt("WP%d %s", f.waypoints[f.next].number, distance(f.hasPosition, nextDistance(f)).s), C->magenta};
  head[n++] = home;
  const float bartop = g.y0 + bar.depth + 2 * u, r = (more ? 56 : 48) * u;
  // The rose lies as low as the glass lets it.
  float hy = g.y1 - r - 3 * u;
  while (hy > g.y0 && (g.left(hy + r * 0.7f) > mid - r * 0.72f || g.right(hy + r * 0.7f) < mid + r * 0.72f || hypotf(mid - g.cx, hy - g.cy) + r > g.R - 2 * u)) hy -= 1;
  const float boxy = hy - r - 9 * u, cy = (bartop + boxy) / 2 + 6 * u;
  float top = bartop + 11 * u, bottom = bigger(cy + 30 * u, hy - r * 0.8f);
  scaleReach(g, top, bottom);
  const float inl = g.left(cy) + tw, inr = g.right(cy) - vw - tw, room = smaller(mid - inl, inr - mid), bank = smaller(cy - bartop - 11 * u, room - 4 * u);
  horizon(c, f, mid, cy, 3.6f * u, g.w() + g.h() + g.R, {C->white, 1.3f, 9 * u, smaller(58 * u, (room - 22 * u) / 0.42f), 40, boxy - 12 * u - cy});
  bankScale(c, f, mid, cy, bank);
  for (int s : {-1, 1}) {
    c.poly(C->yellow, {mid, cy, mid + s * 26 * u, cy + 13 * u, mid + s * 10 * u, cy + 10 * u});
    c.poly(0xc79f00, {mid, cy, mid + s * 10 * u, cy + 10 * u, mid + s * 5 * u, cy + 12 * u});
    c.rect(C->yellow, mid + (s < 0 ? -44 : 34) * u, cy - 1.5f * u, 10 * u, 3 * u);
  }
  const uint32_t back = 0x262e34;
  const Band bands[] = {{0, 45, C->red}, {45, 60, C->white}, {60, 110, 0x16b83c}, {110, 135, C->yellow}, {135, 200, C->red}};
  const float slow = f.speedMin * KMH, fast = f.speedMax * KMH;
  const Band limits[] = {{0, slow, C->red}, {slow, fast, 0x16b83c}, {fast, fast * 1.5f, C->red}};
  sideScale(c, g, {true, top, bottom, cy, tw, 0, f.hasAir, f.airspeed * KMH, 5, 10, 2.6f * u, 0, u, back, 0.55f, false, f.sample ? bands : limits, f.sample ? 5 : fast > slow ? 3 : 0});
  sideScale(c, g, {false, top, bottom, cy, tw, vw, f.hasAltitude, f.altitude, 5, 20, 1.7f * u, -1e9f, u, back, 0.55f, false, nullptr, 0});
  // Climb, along the rim.
  const float step = smaller(13 * u, smaller(cy - top, bottom - cy) / 4.6f);
  for (int v : {-4, -2, 2, 4}) {
    const float y = cy - v * step, x = g.right(y) - vw + 2 * u;
    c.line(C->white, 1.2f, {x, y, x + 4 * u, y});
    c.text(fmt("%d", abs(v)), x + 8 * u, y, 9 * u, C->white);
  }
  const float vy = cy - (f.hasAir ? clamp(f.climb, -4.6f, 4.6f) : 0) * step, vx = g.right(vy) - vw + 1 * u;
  c.poly(C->box, {vx, vy, vx + 5 * u, vy - 5 * u, vx + vw + 2 * u, vy - 5 * u, vx + vw + 2 * u, vy + 5 * u, vx + 5 * u, vy + 5 * u});
  c.line(C->white, 1.1f, {vx + vw, vy - 5 * u, vx + 5 * u, vy - 5 * u, vx, vy, vx + 5 * u, vy + 5 * u, vx + vw, vy + 5 * u});
  const float uy = top - 5 * u;
  c.text("KM/H", g.left(uy - 5 * u, uy) + 5 * u, uy, 9 * u, C->cyan, LEFT);
  c.text("M", g.right(uy - 5 * u, uy) - vw - 6 * u, uy, 9 * u, C->cyan, RIGHT);
  rose(c, f, mid, hy, r, u);
  // What is left beside the rose, between it and the rim.
  const Cell left[3] = {{"THR", num(f.hasAir, f.throttle, "%"), C->white}, {"CUR", num(f.hasBattery, f.amps, "A"), C->white}, {"BAT", volts(f), batteryColor(f)}};
  const Cell right[3] = {{"SAT", num(f.hasGps, f.sats), C->green}, {"RC", num(f.hasLink, f.link), C->green}, {"G", tenth(f.hasAccel, f.load), C->white}};
  float y = bigger(bottom + 10 * u, cy + 20 * u);
  for (int i = 0; i < 3; ++i, y += 15 * u) {
    const float a = y - 6 * u, b = y + 6 * u, d = fabsf(y - hy), in = d < r ? sqrtf(r * r - d * d) : 0, l = g.left(a, b) + 3 * u, e = g.right(a, b) - 3 * u, wl = mid - in - 3 * u - l, wr = e - (mid + in + 3 * u);
    if (b > g.y1 || smaller(wl, wr) < 22 * u) break;
    const auto put = [&](const Cell &s, float x, float w, Align to) {
      const bool named = w > 6 * u * strlen(s.name) + 7.6f * u * strlen(s.value) + 4 * u;
      if (named) { c.text(s.name, to == LEFT ? x : x - w, y, 9 * u, 0xd4dde1, LEFT); c.text(s.value, to == LEFT ? x + w : x, y, 11.5f * u, s.color, RIGHT); }
      else c.text(s.value, x, y, fitting(s.value, 11.5f * u, w), s.color, to);
    };
    put(left[i], l, smaller(wl, 64 * u), LEFT);
    put(right[i], e, smaller(wr, 56 * u), RIGHT);
  }
  c.rect(C->box, g.x0, g.y0, g.w(), bartop - g.y0);
  cells(c, bar, false, head, high, 12 * u, u);
}

/** How low a gauge has to go for the glass to leave it whole. */
static float gaugeRow(const Glass &g, float x, float out, float gap) {
  const float e = out * 0.75f;
  float y = g.y0 + out + gap;
  while (y < g.y1 && (g.left(y - e) > x - e || g.right(y - e) < x + e || g.left(y) > x - out || g.right(y) < x + out)) y += 1;
  return y;
}
static void systemsFit(Canvas &c, const Glass &g, const Flight &f, float k, bool more) {
  const float mid = (g.left(g.cy) + g.right(g.cy)) / 2;
  const uint32_t bc = batteryColor(f);
  c.rect(0x030607, g.x0, g.y0, g.w(), g.h());
  const struct { Label s; uint32_t color; bool shown; } flags[6] = {
    {f.hasGps ? fmt("GPS %d", f.sats) : fmt("GPS --"), f.hasGps ? C->green : C->grey, true}, {fmt(f.ekfOk || !f.hasEkf ? "EKF OK" : "EKF"), f.ekfOk ? C->green : C->red, f.hasEkf},
    {fmt(f.armed ? "ARMED" : "SAFE"), f.armed ? C->amber : C->green, true}, {fmt("HOME %s", distance(knowsHome(f), homeDistance(f), "").s), C->magenta, true},
    {f.flaps >= 1 ? fmt("FLAP %d", whole(f.flaps)) : fmt("FLAP UP"), C->white, f.hasFlaps}, {fmt(f.gearDown ? "GEAR DN" : "GEAR UP"), f.gearDown ? C->green : C->white, f.hasGear}};
  int shown[6], n = 0;
  for (int i = 0; i < 6; ++i) if (flags[i].shown) shown[n++] = i;
  // As large as leaves room for the rows between the gauges and the flags.
  const int count = more ? 5 : 3;
  float u = g.scale(200, 150, k);
  const auto apart = [&] { return smaller(64 * u, g.w() / 3); };
  const auto under = [&] { return bigger(gaugeRow(g, mid, 26 * u, 3 * u), gaugeRow(g, mid - apart(), 26 * u, 3 * u)) + 31 * u; };
  while (u > 0.3f && g.y1 - Rows(g, true, n, 56 * u, 22 * u).depth - under() < count * 15 * u) u *= 0.95f;
  const float high = 22 * u;
  const Rows rows(g, true, n, 56 * u, high);
  int at = 0;
  for (int i = rows.count - 1; i >= 0; --i) for (int j = 0; j < rows.of[i].n; ++j, ++at) {
    const Row &r = rows.of[i];
    const float w = smaller(r.w / r.n, 76 * u), x = r.x + (r.w - w * r.n) / 2 + j * w;
    const auto &s = flags[shown[at]];
    flag(c, x + 2 * u, r.y + 2 * u, w - 4 * u, high - 4 * u, s.s, s.color, fitting(s.s, 11 * u, w - 10 * u));
  }
  // Each gauge as high as the glass lets it.
  const float gr = 23 * u;
  const struct { float v; const char *name; Label value; const char *unit; uint32_t color; } gauges[3] = {
    {f.hasPercent ? f.percent / 100 : -1, "BATT", num(f.hasPercent, f.percent), "%", bc}, {f.hasBattery ? f.amps / 40 : -1, "CURR", num(f.hasBattery, f.amps), "A", C->white},
    {f.hasAir ? f.throttle / 100 : -1, "THR", num(f.hasAir, f.throttle), "%", C->cyan}};
  float y = 0;
  for (int i = 0; i < 3; ++i) {
    const float x = mid + (i - 1) * apart(), gy = gaugeRow(g, x, gr * 1.12f, 3 * u);
    gauge(c, x, gy, gr, gauges[i].v, gauges[i].name, gauges[i].value, gauges[i].unit, gauges[i].color);
    y = bigger(y, gy + gr * 1.36f);
  }
  const int cells = f.volts > 0 ? (int)ceilf(f.volts / 4.35f) : 1;
  const float room = g.y1 - rows.depth - y, step = smaller(18 * u, room / count);
  y += (room - step * count) / 2;
  const auto row = [&](const char *name, const char *value, uint32_t color, float share = -1) {
    const float m = y + step / 2, l = g.left(y, y + step) + 7 * u, e = g.right(y, y + step) - 7 * u, size = smaller(13 * u, step);
    c.text(name, l, m, smaller(10 * u, step * 0.8f), C->grey, LEFT);
    c.text(value, e, m, size, color, RIGHT);
    if (share >= 0) {
      const float x0 = l + 34 * u, bw = e - 48 * u - x0, bh = smaller(8 * u, step * 0.55f);
      c.rect(C->track, x0, m - bh / 2, bw, bh);
      for (int i = 0; i < 20; ++i) if (i / 20.0f < share) c.rect(color, x0 + (i * bw) / 20, m - bh / 2, bw / 20 - 1.5f * u, bh);
    }
    y += step;
  };
  row("PACK", volts(f), bc, f.hasBattery ? clamp((f.volts / cells - 3.3f) / 0.9f, 0, 1) : 0);
  row("RC", num(f.hasLink, f.link, "%"), C->green, f.hasLink ? f.link / 100 : 0);
  row("MODE", f.mode, C->green);
  if (more) {
    row("USED", num(f.hasUsed, f.usedMah, "MAH"), C->white);
    row("TIME", clockText(f.flightSeconds), C->white);
  }
}

/** The largest circle between two rows. */
static float roundRoom(const Glass &g, float top, float bottom, float &cx, float &cy) {
  cx = (g.left(g.cy) + g.right(g.cy)) / 2;
  if (fabsf(cx - g.cx) < 2) cx = g.cx;
  float best = 0;
  for (float y = top; y <= bottom; y += 1) {
    const float r = smaller(smaller(y - top, bottom - y), smaller(smaller(cx - g.x0, g.x1 - cx), g.R - hypotf(cx - g.cx, y - g.cy)));
    if (r > best) { best = r; cy = y; }
  }
  return best;
}
static void mapFit(Canvas &c, const Glass &g, const Flight &f, float k, bool) {
  const float u = g.scale(190, 190, k), high = 16 * u;
  const int range = mapRange(f);
  const bool to = f.next >= 0;
  const Rows head(g, false, to ? 3 : 2, 62 * u, high), foot(g, true, 2, 56 * u, high);
  const float top = g.y0 + head.depth + 2 * u, bottom = g.y1 - foot.depth - 2 * u;
  float cx, cy = g.cy;
  const float r = roundRoom(g, top, bottom, cx, cy) - 4 * u;
  mapPicture(c, g.x0, g.y0, g.x1, g.y1, f, range, cx, cy, r, r / (260 * range / 250.0f), smaller(u, r / 90));
  c.rect(0x030a0e, g.x0, g.y0, g.w(), top - g.y0, 0.8f);
  c.rect(0x030a0e, g.x0, bottom, g.w(), g.y1 - bottom, 0.8f);
  const Cell hdg = {"", heading3(f), C->white}, gs = {"GS", num(f.hasAir, f.groundspeedKmh()), C->white};
  Cell all[3];
  int n = 0;
  const bool first = head.of[0].n == 1;
  if (first) all[n++] = hdg;
  all[n++] = gs;
  if (!first) all[n++] = hdg;
  const Label next = to ? fmt("WP%d", f.waypoints[f.next].number) : Label{};
  if (to) all[n++] = {next, distance(f.hasPosition, nextDistance(f)), C->magenta};
  cells(c, head, false, all, high, 12 * u, u);
  const Cell low[2] = {{"H", distance(knowsHome(f), homeDistance(f)), C->green}, {"", rangeText(range), C->cyan}};
  cells(c, foot, true, low, high, 11.5f * u, u);
}
static void radarFit(Canvas &c, const Glass &g, const Flight &f, float k, bool) {
  const float u = g.scale(190, 190, k), high = 16 * u;
  const int range = radarRange(f);
  const Rows head(g, false, 2, 64 * u, high), foot(g, true, 2, 64 * u, high);
  float cx, cy = g.cy;
  const float r = roundRoom(g, g.y0 + head.depth + 1 * u, g.y1 - foot.depth - 1 * u, cx, cy) - 1 * u;
  c.rect(C->scopeBack, g.x0, g.y0, g.w(), g.h());
  radarPicture(c, f, range, cx, cy, r, smaller(u, r / 90));
  const Cell up[2] = {{"HDG", heading3(f), C->scope}, {"RNG", rangeText(range), C->scope}};
  const Cell low[2] = {{"HOME", distance(knowsHome(f), homeDistance(f), ""), C->scope}, {"ALT", num(f.hasAltitude, f.altitude), C->scope}};
  cells(c, head, false, up, high, 12 * u, u);
  cells(c, foot, true, low, high, 12 * u, u);
}

static void sixpackFit(Canvas &c, const Glass &g, const Flight &f, float k, bool) {
  c.rect(C->panel, g.x0, g.y0, g.w(), g.h());
  Point at[6];
  float r = 0;
  const auto put = [&](int i, float size) { sixDial(c, (DialId)i, at[i], size, bigger(size * 0.22f, smaller(9, size * 0.26f)), f); };
  if (g.whole()) {
    // Attitude in the middle, the other five around it.
    r = g.R * 0.33f;
    static const int16_t AROUND[6] = {-36, 0, 36, -108, 180, 108};
    for (int i = 0; i < 6; ++i) at[i] = i == 1 ? Point{g.cx, g.cy} : Point{g.cx + sinf(AROUND[i] * D) * (g.R - r - 1), g.cy - cosf(AROUND[i] * D) * (g.R - r - 1)};
    const float middle = (g.R - 2 * r - 3) * k;
    r *= k;
    for (int i = 0; i < 6; ++i) put(i, i == 1 ? middle : r);
    return;
  }
  // In rows, each as long as the glass is wide there.
  static const uint8_t WAYS[][4] = {{6}, {3, 3}, {2, 4}, {4, 2}, {2, 2, 2}, {1, 2, 3}, {3, 2, 1}, {1, 2, 2, 1}, {1, 3, 2}, {2, 3, 1}};
  for (const auto &way : WAYS) for (float s = g.h() / 2; s > r; s -= 0.5f) {
    int rows = 0;
    while (rows < 4 && way[rows]) ++rows;
    if (2 * s * rows > g.h()) continue;
    const float gap = (g.h() - 2 * s * rows) / (rows + 1);
    Point p[6];
    int i = 0;
    for (int j = 0; j < rows && i >= 0; ++j) {
      const float y = g.y0 + gap + s + j * (2 * s + gap), l = g.left(y - s * 0.7f, y + s * 0.7f) - s * 0.28f, e = g.right(y - s * 0.7f, y + s * 0.7f) + s * 0.28f, x0 = bigger(l, g.left(y)), x1 = smaller(e, g.right(y));
      if (x1 - x0 < 2 * s * way[j]) { i = -1; break; }
      for (int q = 0; q < way[j]; ++q) p[i++] = {x0 + (x1 - x0) * (q + 0.5f) / way[j], y};
    }
    if (i < 6) continue;
    r = s;
    for (int q = 0; q < 6; ++q) at[q] = p[q];
    break;
  }
  for (int i = 0; i < 6; ++i) put(i, (r - 1) * k);
}

typedef void (*FitDraw)(Canvas &, const Glass &, const Flight &, float, bool);
/** A page makes its text this much larger; beyond that the whole picture is enlarged. */
static const float ROOMY = 1.15f;
static FitDraw fitOf(const Layout &l) {
  static const struct { LayoutDraw page; FitDraw fit; } ALL[] = {{fighter, fighterFit}, {glass, glassFit}, {systems, systemsFit}, {map, mapFit}, {radar, radarFit}, {sixpack, sixpackFit}};
  for (const auto &a : ALL) if (a.page == l.draw) return a.fit;
  return nullptr;
}

// --- Compact layouts, for screens with a side under 170 pixels ---------------

/** The window around a compact layout, seen from its corner. Sky, ground and map run on to it, the numbers move out to left and right. */
struct Around { float x, y, r, b, left, right; };

/** Height of the speed and altitude boxes in a compact layout. */
static float compactScale(float w, float h) { return bigger(1, smaller(w, h) / 128); }
static float valueRow(float w, float h) {
  const float k = compactScale(w, h);
  return k * ((h / k - (h > w ? 36 : 18) + 17) / 2 - (h > w ? 4.5f : 1.5f));
}

static void miniValue(Canvas &c, const Label &s, float x, float y, float w) {
  c.rect(C->box, x, y - 9, w, 18);
  c.strokeRect(C->white, 1, x + 0.5f, y - 8.5f, w - 1, 17);
  c.text(s, x + w / 2, y, fitting(s, 13, w - 5), C->white);
}

static void miniPfd(Canvas &c, float w, float h, const Flight &f, const Around &o, bool glassy) {
  const bool tall = h > w;
  const float cx = w / 2, foot = tall ? 36 : 18, cy = valueRow(w, h);
  horizon(c, f, cx, cy, 2.4f, o.r - o.x + o.b - o.y, {C->white, 1.2f, 9, 42, 30, 30});
  if (cy >= 56) bankScale(c, f, cx, cy, 39, 1.2f);
  if (glassy) {
    for (int s : {-1, 1}) c.poly(C->yellow, {cx, cy, cx + s * 15, cy + 8, cx + s * 5, cy + 6});
  } else {
    for (int s : {-1, 1}) c.line(C->yellow, 2.4f, {cx + s * 22, cy, cx + s * 8, cy, cx + s * 8, cy + 4});
    c.rect(C->yellow, cx - 1.5f, cy - 1.5f, 3, 3);
  }
  c.rect(C->black, o.x, o.y, o.r - o.x, 17 - o.y, 0.55f);
  c.text(heading3(f), cx, 8.5f, 13, C->white);
  c.text("KM/H", 2, 8.5f, 9, C->cyan, LEFT);
  c.text("M", w - 3, 8.5f, 9, C->cyan, RIGHT);
  miniValue(c, num(f.hasAir, f.airspeed * KMH), o.left, cy, 31);
  miniValue(c, num(f.hasAltitude, f.altitude), o.right - 31, cy, 31);
  c.rect(C->box, o.x, h - foot, o.r - o.x, o.b - h + foot);
  const float y2 = h - 9, y1 = tall ? h - 27 : y2;
  const bool wp = f.next >= 0 && f.hasPosition, roomy = tall || w >= 140;
  c.text(f.mode, 4, y1, 12, C->green, LEFT);
  c.text(volts(f), w - 4, y1, 12, batteryColor(f), RIGHT);
  if (glassy && wp) {
    if (roomy) c.text(fmt("WP%d %s", f.waypoints[f.next].number, metres(true, nextDistance(f)).s), tall ? 4 : cx, y2, 11, C->magenta, tall ? LEFT : CENTER);
    const Waypoint &to = f.waypoints[f.next];
    Canvas::Turn turn(c, cx, cy + (tall ? 45 : 41), atan2f(to.x - f.here.x, to.y - f.here.y) / D - f.heading);
    c.line(C->magenta, 2, {0, 7, 0, -4});
    c.poly(C->magenta, {0, -9, -4.5f, -2, 4.5f, -2});
  } else if (tall) {
    c.text(fmt("H %s", metres(knowsHome(f), homeDistance(f)).s), 4, y2, 11, C->magenta, LEFT);
    c.text(num(f.hasAir, f.throttle, "%"), w - 4, y2, 12, C->white, RIGHT);
  } else if (roomy) c.text(num(f.hasAir, f.throttle, "%"), cx, y2, 12, C->white);
}
static void miniFighter(Canvas &c, float w, float h, const Flight &f, const Around &o) { miniPfd(c, w, h, f, o, false); }
static void miniGlass(Canvas &c, float w, float h, const Flight &f, const Around &o) { miniPfd(c, w, h, f, o, true); }

static void miniHeli(Canvas &c, float w, float h, const Flight &f, const Around &o) {
  const uint32_t G = C->green;
  const float cx = w / 2, cy = h / 2;
  horizon(c, f, cx, cy, 1.8f, o.r - o.x + o.b - o.y, {C->white, 0, 0, 0, 0, 0});
  c.rect(C->black, o.x, o.y, o.r - o.x, 17 - o.y, 0.55f);
  c.rect(C->black, o.x, h - 17, o.r - o.x, o.b - h + 17, 0.55f);
  c.text(heading3(f), cx, 8.5f, 13, G);
  c.text(num(f.hasAir, f.throttle, "%"), 3, 8.5f, 12, G, LEFT);
  c.text(climbText(f), w - 3, 8.5f, 12, G, RIGHT);
  for (int s : {-1, 1}) {
    c.line(G, 1.6f, {cx + s * 15, cy, cx + s * 5, cy});
    c.line(G, 1.6f, {cx, cy + s * 15, cx, cy + s * 5});
  }
  if (f.sample || f.hasPosition) {
    const float a = wrap(f.track - f.heading) * D, len = smaller(24, f.groundspeedKmh() * 0.25f);
    const float ex = cx + sinf(a) * len + (f.sample ? f.slip * 10 : 0), ey = cy - cosf(a) * len;
    c.line(C->yellow, 1.8f, {cx, cy, ex, ey});
    c.ring(C->yellow, 1.5f, ex, ey, 3);
  }
  c.text(num(f.hasAir, f.airspeed * KMH), o.left + 3, cy, 15, G, LEFT);
  c.text(num(f.hasAltitude, f.altitude), o.right - 3, cy, 15, G, RIGHT);
  c.text(f.mode, 4, h - 8.5f, 12, G, LEFT);
  c.text(volts(f), w - 4, h - 8.5f, 12, batteryColor(f), RIGHT);
}

static void miniMap(Canvas &c, float w, float h, const Flight &f, const Around &o) {
  const float cx = w / 2, cy = h * (h > w ? 0.55f : 0.54f), r = smaller(w, h) * 0.44f;
  const int range = mapRange(f);
  const ToScreen to(f, cx, cy, r / range);
  c.rect(C->map, o.x, o.y, o.r - o.x, o.b - o.y);
  if (f.hasPosition) {
    Point p[MAX_TRAIL];
    int n = 0;
    for (int i = 0; i < f.waypointCount; ++i) p[n++] = to(f.waypoints[i].x, f.waypoints[i].y);
    if (f.loop && n) { p[n] = p[0]; ++n; }
    c.path(C->route, 1.6f, p, n);
    if (f.next >= 0) { const Point a = to(f.waypoints[f.next].x, f.waypoints[f.next].y); c.line(C->magenta, 2.2f, {cx, cy, a.x, a.y}); }
    for (n = 0; n < f.trailCount; ++n) p[n] = to(f.trail[n].x, f.trail[n].y);
    c.path(C->cyan, 1.3f, p, n);
    for (int i = 0; i < f.waypointCount; ++i) {
      const Point q = to(f.waypoints[i].x, f.waypoints[i].y);
      c.poly(i == f.next ? C->magenta : C->routeDim, {q.x, q.y - 5, q.x + 5, q.y, q.x, q.y + 5, q.x - 5, q.y});
    }
    if (f.hasHome) homeMark(c, to(0, 0), 0.95f);
    for (int i = 0; i < f.trafficCount; ++i) {
      const Point q = to(f.traffic[i].x, f.traffic[i].y);
      Canvas::Turn turn(c, q.x, q.y, f.traffic[i].heading - f.heading);
      c.poly(C->amber, {0, -6, 4, 5, 0, 2, -4, 5});
    }
  }
  c.ring(C->rose, 1, cx, cy, r);
  for (int d = 0; d < 360; d += 30) {
    Canvas::Turn turn(c, cx, cy, d - f.heading);
    c.line(C->white, 1.1f, {0, -r, 0, -r + 4});
    if (d % 90 == 0) c.text(CARD[d / 30], 0, -r + 10, 10, C->white);
  }
  bearingsOnRose(c, f, cx, cy, r, 5);
  aircraft(c, cx, cy, 0.75f, C->white);
  miniValue(c, heading3(f), cx - 16, 10, 32);
  c.rect(C->black, o.x, h - 15, o.r - o.x, o.b - h + 15, 0.55f);
  c.text(fmt("H %s", metres(knowsHome(f), homeDistance(f)).s), 3, h - 7.5f, 11, C->green, LEFT);
  c.text(rangeText(range), w - 3, h - 7.5f, 10, C->cyan, RIGHT);
}

static void miniRadar(Canvas &c, float w, float h, const Flight &f, const Around &o) {
  const uint32_t G = C->scope, dim = C->scopeDim, pale = C->scopePale;
  const float cx = w / 2, cy = h / 2, r = smaller(w, h) / 2 - 8;
  const int range = radarRange(f);
  const ToScreen to(f, cx, cy, r / range);
  c.rect(C->scopeBack, o.x, o.y, o.r - o.x, o.b - o.y);
  const float sweep = sweepAngle(f);
  c.trail(C->scopeSweep, cx, cy, r, sweep, 72, 0.32f);
  c.ring(dim, 1, cx, cy, r / 2);
  c.ring(G, 1.2f, cx, cy, r);
  c.line(dim, 1, {cx - r, cy, cx + r, cy});
  c.line(dim, 1, {cx, cy - r, cx, cy + r});
  for (int d = 0; d < 360; d += 90) {
    const float a = (d - f.heading - 90) * D;
    c.text(CARD[d / 30], cx + cosf(a) * (r - 7), cy + sinf(a) * (r - 7), 10, G);
  }
  Point p;
  const auto seen = [&](float x, float y) { p = to(x, y); return f.hasPosition && hypotf(p.x - cx, p.y - cy) < r - 4; };
  for (int i = 0; i < f.waypointCount; ++i) if (seen(f.waypoints[i].x, f.waypoints[i].y)) {
    if (i == f.next) c.rect(G, p.x - 3.5f, p.y - 3.5f, 7, 7); else c.strokeRect(G, 1.2f, p.x - 3, p.y - 3, 6, 6);
  }
  if (f.hasHome && seen(0, 0)) { c.ring(pale, 1.4f, p.x, p.y, 6); c.text("H", p.x, p.y, 9, pale); }
  for (int i = 0; i < f.trafficCount; ++i) if (seen(f.traffic[i].x, f.traffic[i].y)) c.poly(pale, {p.x, p.y - 5, p.x + 5, p.y, p.x, p.y + 5, p.x - 5, p.y});
  bearingsOnRose(c, f, cx, cy, r, 5);
  aircraft(c, cx, cy, 0.6f, pale);
  c.text(heading3(f), 3, 8, 12, G, LEFT);
  c.text(rangeText(range), w - 3, 8, 10, G, RIGHT);
  c.text(fmt("H%s", distance(knowsHome(f), homeDistance(f), "").s), 3, h - 8, 11, G, LEFT);
  c.text(num(f.hasAltitude, f.altitude), w - 3, h - 8, 12, G, RIGHT);
}

static void miniSystems(Canvas &c, float w, float h, const Flight &f, const Around &) {
  const uint32_t bc = batteryColor(f);
  c.rect(0x030607, 0, 0, w, h);
  const auto bar = [&](float y, const char *name, const char *value, float part, uint32_t color) {
    c.text(name, 4, y, 10, C->grey, LEFT);
    c.text(value, w - 4, y, 13, color, RIGHT);
    c.rect(C->track, 4, y + 8, w - 8, 5);
    c.rect(color, 4, y + 8, (w - 8) * clamp(part, 0, 1), 5);
  };
  const float step = h > w ? 24 : 21, y = 9 + step * 2;
  bar(9, "BATT", num(f.hasPercent, f.percent, "%"), f.hasPercent ? f.percent / 100 : 0, bc);
  bar(9 + step, "RC", num(f.hasLink, f.link, "%"), f.hasLink ? f.link / 100 : 0, C->green);
  c.text(volts(f), 4, y, 13, bc, LEFT);
  c.text(num(f.hasBattery, f.amps, "A"), w - 4, y, 13, C->white, RIGHT);
  const float top = y + 12, bw = (w - 12) / 2, bh = smaller(42, (h - top - 8) / 2);
  const struct { Label s; uint32_t color; bool shown; } flags[4] = {
    {fmt("GPS %s", num(f.hasGps, f.sats).s), f.hasGps ? C->green : C->grey, true}, {fmt(f.ekfOk ? "EKF OK" : "EKF"), f.ekfOk ? C->green : C->red, f.hasEkf},
    {fmt(f.armed ? "ARMED" : "SAFE"), f.armed ? C->amber : C->green, true}, {fmt("%s", f.mode), C->green, true}};
  for (int i = 0; i < 4; ++i) if (flags[i].shown) flag(c, 4 + (i % 2) * (bw + 4), top + (i / 2) * (bh + 4), bw, bh, flags[i].s, flags[i].color, 11);
}

// --- Choosing ---------------------------------------------------------------

int findLook(const char *id) {
  for (int i = 0; i < LOOK_COUNT; ++i) if (!strcmp(LOOKS[i].id, id)) return i;
  return -1;
}
void setLook(const Look &look, uint32_t hud, uint8_t bearings) {
  current = look;
  hudColor = hud;
  marks = bearings;
  setHorizonColors(C->skyTop, C->sky, C->ground, C->groundLow);
}

void drawWiring(Canvas &c, float w, float h, const Flight &f, bool round, int screen) {
  const float u = smaller(w, h) / 240, cx = w / 2, cy = h / 2;
  c.letters(MONO);
  c.rect(0x0b0f14, 0, 0, w, h);
  if (round) c.ring(0xffffff, 3, cx, cy, cx - 2); else c.strokeRect(0xffffff, 2, 1, 1, w - 2, h - 2);
  c.poly(0x22c55e, {cx, 14 * u, cx - 12 * u, 34 * u, cx + 12 * u, 34 * u});
  c.text(screen == 3 ? fmt("HUD") : fmt("SCREEN %d", screen + 1), cx, 52 * u, 18 * u, 0xffffff);
  c.text(fmt("%dX%d", (int)w, (int)h), cx, 74 * u, 13 * u, 0x9ca3af);
  if (f.live && f.hasAttitude) {
    Canvas::Turn turn(c, cx, cy, -f.roll);
    c.line(C->green, 3, {-w * 0.3f, 0, w * 0.3f, 0});
  } else c.text(f.live ? "NO ATTITUDE" : "NO FC DATA", cx, cy, 16 * u, C->amber);
  static const struct { uint32_t color; const char *name; } bars[3] = {{0xff0000, "R"}, {0x00ff00, "G"}, {0x0000ff, "B"}};
  for (int i = 0; i < 3; ++i) {
    const float x = cx + (-66 + i * 46) * u;
    c.rect(bars[i].color, x, h - 66 * u, 40 * u, 24 * u);
    c.text(bars[i].name, x + 20 * u, h - 30 * u, 13 * u, 0xffffff);
  }
}
static void wiring(Canvas &c, float w, float h, const Flight &f, bool round) { drawWiring(c, w, h, f, round, 0); }

// --- The dials of the instrument displays ------------------------------------

template <int DIAL> static void dial(Canvas &c, float w, float h, const Flight &f, bool) { c.rect(C->panel, 0, 0, w, h); drawDial(c, DIAL, w, h, f, *C); }

const Layout LAYOUTS[] = {
  {"fighter", fighter, true, false}, {"glass", glass, true, false}, {"map", map, true, false}, {"radar", radar, true, false},
  {"systems", systems, false, false}, {"sixpack", sixpack, true, false}, {"fighterHud", fighterHud, true, true}, {"heliHud", heliHud, true, true},
  {"asi", one<ASI>, false, false}, {"adi", one<ADI>, true, false}, {"alt", one<ALT>, false, false}, {"turn", one<TURN>, true, false},
  {"hsi", one<HSI>, true, false}, {"vsi", one<VSI>, false, false}, {"gauge-batt", battGauge, false, false}, {"gauge-curr", currGauge, false, false},
  {"heli", heli, true, false}, {"gauge-thr", thrGauge, false, false}, {"gauge-rc", rcGauge, false, false}, {"boxes", boxes, false, false},
  {"arc-batt", ARC_DRAWS[ARC_BATT], false, false}, {"arc-curr", ARC_DRAWS[ARC_CURR], false, false}, {"arc-thr", ARC_DRAWS[ARC_THR], false, false}, {"arc-rc", ARC_DRAWS[ARC_RC], false, false}, {"wiring", wiring, false, false},
  // In the order of dials.inc.
  {"d-attitude", dial<0>, true, false}, {"d-heading", dial<1>, true, false}, {"d-speed", dial<2>, false, false},
  {"d-altitude", dial<3>, false, false}, {"d-vsi", dial<4>, false, false}, {"d-battery-pack", dial<5>, false, false},
  {"d-gps", dial<6>, false, false}, {"d-home", dial<7>, false, false}, {"d-wind", dial<8>, false, false},
  {"d-flight-mode", dial<9>, false, false}, {"d-link", dial<10>, false, false}, {"d-ekf", dial<11>, false, false},
  {"d-mission", dial<12>, false, false}, {"d-flight-data", dial<13>, false, false}, {"d-flight-timer", dial<14>, false, false},
  {"d-annunciator", dial<15>, false, false}, {"d-rtk", dial<16>, false, false}, {"d-messages", dial<17>, false, false},
  {"d-rangefinder", dial<18>, false, false}, {"d-proximity", dial<19>, false, false}, {"d-tilt", dial<20>, true, false},
  {"d-steer", dial<21>, false, false}, {"d-xtrack", dial<22>, false, false}, {"d-survey", dial<23>, false, false},
  {"d-warbird-asi", dial<24>, false, false}, {"d-warbird-attitude", dial<25>, true, false}, {"d-warbird-altimeter", dial<26>, false, false},
  {"d-warbird-vsi", dial<27>, false, false}, {"d-warbird-heading", dial<28>, true, false}, {"d-warbird-power", dial<29>, false, false},
  {"d-warbird-fuel", dial<30>, false, false}, {"d-sixpack-asi", dial<31>, false, false}, {"d-sixpack-attitude", dial<32>, true, false},
  {"d-sixpack-altimeter", dial<33>, false, false}, {"d-sixpack-vsi", dial<34>, false, false}, {"d-sixpack-heading", dial<35>, true, false},
  {"d-sixpack-power", dial<36>, false, false}, {"d-sixpack-fuel", dial<37>, false, false}, {"d-jet-asi", dial<38>, false, false},
  {"d-jet-attitude", dial<39>, true, false}, {"d-jet-altimeter", dial<40>, false, false}, {"d-jet-vsi", dial<41>, false, false},
  {"d-jet-heading", dial<42>, true, false}, {"d-jet-power", dial<43>, false, false}, {"d-jet-fuel", dial<44>, false, false}};
const int LAYOUT_COUNT = sizeof(LAYOUTS) / sizeof(LAYOUTS[0]);

int findLayout(const char *id) {
  for (int i = 0; id && i < LAYOUT_COUNT; ++i) if (!strcmp(LAYOUTS[i].id, id)) return i;
  return -1;
}

/** Says what is missing, if anything: stale values never stay on a panel. */
static bool notice(Canvas &c, const Layout &l, float w, float h, const Flight &f) {
  if (l.draw == wiring || arcOf(l) >= 0 || (f.live && (f.hasAttitude || !l.needsAttitude))) return false;
  // In a small area it is as large as fits, up to 9 pixels.
  const float u = bigger(smaller(w, h) / 240, smaller((w - 2) / 126, f.live ? 0.6f : 0.5f));
  const uint32_t color = l.hud ? hudColor : C->amber;
  c.strokeRect(color, 1.8f * u, w / 2 - 62 * u, h / 2 - 15 * u, 124 * u, 30 * u);
  c.text(f.live ? "NO ATTITUDE" : "NO DATA", w / 2, h / 2, (f.live ? 15 : 18) * u, color);
  return true;
}

static void drawFull(Canvas &c, const Layout &l, float w, float h, const Flight &f, bool round, const Around &o) {
  static const struct { LayoutDraw full; void (*compact)(Canvas &, float, float, const Flight &, const Around &); } COMPACT[] = {
    {fighter, miniFighter}, {heli, miniHeli}, {glass, miniGlass}, {map, miniMap}, {radar, miniRadar}, {systems, miniSystems}};
  if (!round && smaller(w, h) < 170) for (const auto &m : COMPACT) if (m.full == l.draw) {
    // Drawn for 128 pixels and enlarged from there.
    const float k = compactScale(w, h);
    Canvas::Scale scale(c, k);
    m.compact(c, w / k, h / k, f, {o.x / k, o.y / k, o.r / k, o.b / k, o.left / k, o.right / k});
    return;
  }
  l.draw(c, w, h, f, round);
}

void drawLayout(Canvas &c, int layout, float w, float h, const Flight &f, bool round) {
  const Layout &l = LAYOUTS[layout];
  c.letters(C->sans && !l.hud ? SANS : MONO);
  c.rect(l.hud ? C->black : C->panel, 0, 0, w, h);
  if (!notice(c, l, w, h, f)) drawFull(c, l, w, h, f, round, {0, 0, w, h, 0, w});
}

static void drawArea(Canvas &c, const LayoutArea &a, float screen, const Flight &f, bool round) {
  const Layout &l = LAYOUTS[a.layout];
  const AreaBox &s = a.seen;
  c.letters(C->sans && !l.hud ? SANS : MONO);
  const float z = a.zoom / 100.0f, w = a.w / z, h = a.h / z, R = (a.round ? s.w : screen) / 2;
  const float cx = a.round ? s.x + R : screen / 2, cy = a.round ? s.y + R : screen / 2;
  Canvas::ClipRect clip(c, s.x, s.y, s.w, s.h);
  Canvas::ClipCircle circle(c, cx, cy, a.round ? R : 0);
  if (a.round) c.rect(C->panel, s.x, s.y, s.w, s.h);
  const int arc = arcOf(l);
  if (arc >= 0) { Canvas::Turn origin(c, a.x, a.y, 0); sideArc(c, arc, a.w, a.h, f, s.x > 0, z); return; }
  const FitDraw fit = a.form == SHAPE_WIDE || a.form == SHAPE_TALL ? fitOf(l) : nullptr;
  if (fit) {
    {
      Canvas::Turn origin(c, s.x, s.y, 0);
      if (notice(c, l, s.w, s.h, f)) return;
    }
    Canvas::Turn origin(c, a.x - s.x, a.y - s.y, 0);  // where the user moved it
    const float most = l.draw == sixpack ? 1 : ROOMY, k = smaller(z, most), mx = s.x + s.w / 2.0f, my = s.y + s.h / 2.0f;
    Canvas::Turn middle(c, mx, my, 0);
    Canvas::Scale larger(c, z / k);
    Canvas::Turn back(c, -mx, -my, 0);
    fit(c, {(float)s.x, (float)s.y, (float)(s.x + s.w), (float)(s.y + s.h), cx, cy, R}, f, k, a.form == SHAPE_TALL);
    return;
  }
  {
    // In the part of it that can be seen.
    const float x0 = bigger(a.x, s.x), y0 = bigger(a.y, s.y), x1 = smaller(a.x + a.w, s.x + s.w), y1 = smaller(a.y + a.h, s.y + s.h);
    Canvas::Turn origin(c, x0, y0, 0);
    if (notice(c, l, x1 - x0, y1 - y0, f)) return;
  }
  // On round glass the numbers go as far out as there is room in their rows.
  float left = s.x, right = s.x + s.w;
  if (round || a.round) {
    const float row = a.y + valueRow(w, h) * z, off = bigger(fabsf(row - 12 * z - cy), fabsf(row + 12 * z - cy)), half = off < R ? sqrtf(R * R - off * off) : 0;
    left = bigger(left, cx - half);
    right = smaller(right, cx + half);
  }
  const float inset = round ? 2 : 0;
  if (a.form == SHAPE_DISC) {
    Canvas::ClipCircle glass(c, a.x + a.w / 2.0f, a.y + a.h / 2.0f, smaller(a.w, a.h) / 2.0f);
    Canvas::Turn origin(c, a.x, a.y, 0);
    Canvas::Scale scale(c, z);
    drawFull(c, l, w, h, f, true, {0, 0, w, h, 0, w});
    return;
  }
  const Around o = {(s.x - a.x) / z, (s.y - a.y) / z, (s.x + s.w - a.x) / z, (s.y + s.h - a.y) / z, smaller(0, (left + inset - a.x) / z), bigger(w, (right - inset - a.x) / z)};
  Canvas::Turn origin(c, a.x, a.y, 0);
  Canvas::Scale scale(c, z);
  drawFull(c, l, w, h, f, false, o);
}

void drawAreas(Canvas &c, const LayoutArea *areas, int count, float w, float h, const Flight &f, bool round) {
  c.rect(C->panel, 0, 0, w, h);
  for (int i = 0; i < count; ++i) drawArea(c, areas[i], w, f, round);
  if (round) return;
  // A seam of two pixels, so neighbours do not run into each other.
  for (int i = 0; i < count; ++i) {
    const AreaBox &s = areas[i].seen;
    if (s.x + s.w < w) c.rect(0x2c353b, s.x + s.w - 1, s.y, 2, s.h);
    if (s.y + s.h < h) c.rect(0x2c353b, s.x, s.y + s.h - 1, s.w, 2);
  }
}
