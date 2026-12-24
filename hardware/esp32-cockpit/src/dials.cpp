#include "dials.h"
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "canvas.h"
#include "layouts.h"
#include "looks.h"

// The dials of the instrument displays. Art and movement are the ones of ../../esp32-display: the art comes from
// tools/make-dials.py, the movement is scene-binders.inc itself. Only the drawing is the cockpit's own.
namespace baked {
#include "dials.inc"
}

namespace scene {
using baked::Node;
using baked::Page;

/** What the movement set on one part; anything unset keeps the art's own value. */
struct Bind {
  uint8_t set, show, opacity;
  bool rotated, moved;
  uint32_t fill, stroke;
  float deg, cx, cy, dx, dy, v[4], size;
  char text[36];
};
enum Set : uint8_t { S_SHOW = 1, S_FILL = 2, S_STROKE = 4, S_OPACITY = 8, S_POS = 16, S_TEXT = 32, S_SIZE = 64, S_WIDTH = 128 };
static Bind binds[baked::MAX_KEYS];

static void resetBinds() { memset(binds, 0, sizeof(binds)); }
static void text(uint8_t k, const char *fmt, ...) {
  va_list args;
  va_start(args, fmt);
  vsnprintf(binds[k].text, sizeof(binds[k].text), fmt, args);
  va_end(args);
  binds[k].set |= S_TEXT;
}
/** Telemetry can carry "not a number" and absurd values. */
static inline float sane(float v) { return v > -1e5f && v < 1e5f ? v : 0; }
static void rotate(uint8_t k, float deg, float cx = 120, float cy = 120) { Bind &b = binds[k]; b.rotated = true; b.deg = sane(deg); b.cx = cx; b.cy = cy; }
static void translate(uint8_t k, float dx, float dy) { Bind &b = binds[k]; b.moved = true; b.dx = sane(dx); b.dy = sane(dy); }
static void fill(uint8_t k, uint32_t c) { binds[k].fill = c; binds[k].set |= S_FILL; }
static void stroke(uint8_t k, uint32_t c) { binds[k].stroke = c; binds[k].set |= S_STROKE; }
static void opacity(uint8_t k, float o) { binds[k].opacity = (uint8_t)lroundf(sane(o) * 255); binds[k].set |= S_OPACITY; }
static void show(uint8_t k, bool on) { binds[k].show = on; binds[k].set |= S_SHOW; }
static void fontSize(uint8_t k, float s) { binds[k].size = sane(s); binds[k].set |= S_SIZE; }
static void arc(uint8_t k, float a0, float a1) { binds[k].v[0] = sane(a0); binds[k].v[1] = sane(a1); binds[k].set |= S_POS; }
static void center(uint8_t k, float x, float y) { binds[k].v[0] = sane(x); binds[k].v[1] = sane(y); binds[k].set |= S_POS; }
static void extent(uint8_t k, float x, float w) { binds[k].v[2] = sane(x); binds[k].v[3] = sane(w); binds[k].set |= S_WIDTH; }
}  // namespace scene
#include "scene-binders.inc"

const int DIAL_COUNT = binders::PAGE_COUNT;
const char *dialId(int dial) { return baked::DIAL_IDS[dial]; }

static int brightest(uint32_t c) { int m = c & 255; for (int s = 8; s < 24; s += 8) if ((int)(c >> s & 255) > m) m = c >> s & 255; return m; }
/** A colour of the art in this look: the same one where the look is the displays' own. The old gauges keep theirs. */
static uint32_t tinted(uint32_t art, const Look *look) {
  if (look) for (const baked::Tint &t : baked::TINTS) {
    if (t.art != art) continue;
    const uint32_t role = look->*t.role;
    if (role == t.as) return art;
    const int part = brightest(art) * 256 / brightest(t.as);
    if (part >= 256) return role;
    uint32_t out = 0;
    for (int s = 16; s >= 0; s -= 8) out = out << 8 | (role >> s & 255) * part >> 8;
    return out;
  }
  return art;
}

namespace {
struct Pen {
  Canvas &c;
  const Look *look;
  FontId letters;

  bool visible(const baked::Node &n, const scene::Bind *b) const { return b && (b->set & scene::S_SHOW) ? b->show : !(n.flags & baked::F_HIDDEN); }

  /** Draws from shape i up to the end of its group and returns the place after it. */
  int group(int i, int end, float turned, bool shown) {
    while (i < end) {
      const baked::Node &n = baked::NODES[i++];
      if (n.type == baked::T_GE) return i;
      const scene::Bind *b = n.key == 255 ? nullptr : &scene::binds[n.key];
      const bool on = shown && visible(n, b);
      if (n.type != baked::T_GB) { if (on) shape(n, b, turned); continue; }
      float deg = 0, cx = 0, cy = 0, dx = 0, dy = 0;
      if (b && b->rotated) { deg = b->deg; cx = b->cx; cy = b->cy; }
      else if (b && b->moved) { dx = b->dx; dy = b->dy; }
      else { deg = n.v[0]; cx = n.v[1]; cy = n.v[2]; }
      Canvas::Turn around(c, cx + dx, cy + dy, deg);
      Canvas::Turn back(c, -cx, -cy, 0);
      Canvas::ClipCircle clip(c, 120, 120, n.v[3]);
      i = group(i, end, turned + deg, on);
    }
    return i;
  }

  void shape(const baked::Node &n, const scene::Bind *b, float turned) {
    uint32_t fillC = n.fill, strokeC = n.stroke;
    float v[5];
    memcpy(v, n.v, sizeof(v));
    float fillA = n.fillAlpha / 255.0f, strokeA = n.strokeAlpha / 255.0f;
    if (b) {
      if (b->set & scene::S_FILL) fillC = b->fill;
      if (b->set & scene::S_STROKE) strokeC = b->stroke;
      if (b->set & scene::S_OPACITY) fillA = strokeA = b->opacity / 255.0f;
      if (b->set & scene::S_POS) {
        if (n.type == baked::T_ARC) { v[3] = b->v[0]; v[4] = b->v[1]; } else { v[0] = b->v[0]; v[1] = b->v[1]; }
      }
      if (b->set & scene::S_WIDTH) { v[0] = b->v[2]; v[2] = b->v[3]; }
    }
    const bool filled = fillC != baked::NONE, lined = strokeC != baked::NONE, round = n.flags & baked::F_ROUND;
    fillC = tinted(fillC, look);
    strokeC = tinted(strokeC, look);
    Point p[MAX_CORNERS];
    const int count = n.count < MAX_CORNERS ? n.count : MAX_CORNERS;
    for (int k = 0; k < count; ++k) p[k] = {baked::POINTS[n.index + k][0], baked::POINTS[n.index + k][1]};
    const auto inFill = [&] { c.alpha(fillA); return filled; };
    const auto inLine = [&] { c.alpha(strokeA); return lined; };
    switch (n.type) {
      case baked::T_LINE:
        if (!inLine()) break;
        if (n.flags & baked::F_DASH) c.dash(v[4], v[4]);
        c.line(strokeC, n.width, {v[0], v[1], v[2], v[3]});
        c.dash(0, 0);
        if (round && n.width >= 2.5f) { c.dot(strokeC, v[0], v[1], n.width / 2); c.dot(strokeC, v[2], v[3], n.width / 2); }
        break;
      case baked::T_POLY:
        if (inFill()) c.poly(fillC, p, count);
        if (inLine()) c.path(strokeC, n.width, p, count, true);
        break;
      case baked::T_PLINE: if (inLine()) c.path(strokeC, n.width, p, count); break;
      case baked::T_ARC: if (inLine()) c.ring(strokeC, n.width, v[0], v[1], v[2], v[3] - 90, v[4] - 90, round); break;
      case baked::T_SLICE: if (inFill()) c.ring(fillC, n.width, v[0], v[1], v[2], v[3] - 90, v[4] - 90); break;
      case baked::T_CIRC:
        if (inFill()) c.dot(fillC, v[0], v[1], v[2]);
        if (!inLine()) break;
        if (!(n.flags & baked::F_DASH)) { c.ring(strokeC, n.width, v[0], v[1], v[2]); break; }
        {
          const int dashes = lroundf(2 * (float)M_PI * v[2] / (v[4] + DASH_GAP));
          for (int k = 0; k < dashes; ++k) {
            Canvas::Turn at(c, v[0], v[1], k * 360.0f / dashes);
            c.line(strokeC, n.width, {v[2], 0, v[2], v[4]});
          }
        }
        break;
      case baked::T_RRECT: box(n, v, fillC, strokeC, inFill() ? fillA : 0, inLine() ? strokeA : 0); break;
      case baked::T_TEXT: {
        c.alpha(fillA);
        const float size = b && (b->set & scene::S_SIZE) ? b->size : v[2];
        Canvas::Turn at(c, v[0], v[1], n.flags & baked::F_UPRIGHT ? -turned : 0);
        const bool sans = n.flags & baked::F_SANS;
        c.text(b && (b->set & scene::S_TEXT) ? b->text : n.text, 0, 0, size * (sans ? SANS_SIZE : MONO_SIZE), fillC,
               n.index == 1 ? CENTER : n.index == 2 ? RIGHT : LEFT, sans ? SANS : letters);
        break;
      }
      default: break;
    }
  }

  /** The art has boxes with sharp corners, and with ends as round as they are high. */
  void box(const baked::Node &n, const float *v, uint32_t fillC, uint32_t strokeC, float fillA, float strokeA) {
    const float x = v[0], y = v[1], w = v[2], h = v[3];
    if (v[4] <= 0) {
      c.alpha(fillA);
      if (fillA > 0) c.rect(fillC, x, y, w, h);
      c.alpha(strokeA);
      if (strokeA > 0) c.strokeRect(strokeC, n.width, x, y, w, h);
      return;
    }
    const auto pill = [&](uint32_t color, float grow) {
      const float r = h / 2 + grow;
      c.line(color, r * 2, {x + h / 2, y + h / 2, x + w - h / 2, y + h / 2});
      c.dot(color, x + h / 2, y + h / 2, r);
      c.dot(color, x + w - h / 2, y + h / 2, r);
    };
    c.alpha(1);
    if (strokeA > 0) pill(strokeC, n.width / 2);
    if (fillA > 0) pill(fillC, strokeA > 0 ? -n.width / 2 : 0);
  }

  static constexpr int MAX_CORNERS = 24;
  static constexpr float DASH_GAP = 5;
  // B612 is wider than the letters of the displays.
  static constexpr float MONO_SIZE = 0.94f, SANS_SIZE = 0.9f;
};
}  // namespace

/** Short mode names of this firmware, as the mode dial knows them. */
static const char *dialMode(const char *mode) {
  static const char *const NAMES[][2] = {{"STAB", "STABILIZE"}, {"ALTHLD", "ALT HOLD"}, {"QLOIT", "QLOITER"}, {"POSHLD", "POSHOLD"}, {"QSTAB", "QSTABILIZE"}, {"TKOFF", "TAKEOFF"}};
  for (const auto &n : NAMES) if (!strcmp(mode, n[0])) return n[1];
  return mode;
}

static PageData dialData(const Flight &f) {
  PageData d{};
  d.live = true;
  d.armed = f.armed;
  d.roll = f.roll; d.pitch = f.pitch; d.hdg = f.heading; d.spd = f.airspeed; d.climb = f.climb; d.thr = f.throttle;
  d.rel = f.altitude; d.alt = f.altitudeMsl;
  d.batt = f.percent; d.volt = f.volts;
  d.packs = f.packs ? f.packs : 1; d.packShown = 1;
  for (int i = 0; i < 2; ++i) d.otherPack[i] = f.packs > i + 1 ? f.otherPack[i] : -1;
  d.fix = f.gpsFix; d.sats = f.sats; d.hdop = f.hdop; d.hasGps2 = f.hasGps2; d.fix2 = f.gps2Fix; d.sats2 = f.gps2Sats;
  d.hasHome = f.hasHome && f.hasPosition;
  d.homeDist = hypotf(f.here.x, f.here.y);
  d.homeBrg = atan2f(-f.here.x, -f.here.y) * 57.29578f;
  d.windSpd = f.windSpeed; d.windDir = f.windFrom;
  d.hasRssi = f.hasLink; d.rssi = f.link;
  d.hasHb = f.live; d.hbMs = f.heartbeatAge;
  d.hasEkf = f.hasEkf;
  memcpy(d.ekf, f.ekf, sizeof(d.ekf));
  d.missionCur = f.missionItem; d.missionTotal = f.missionCount;
  d.hasWp = f.hasNav; d.wpDist = f.waypointDistance; d.wpBrg = f.waypointBearing; d.xtrack = f.crossTrack;
  d.flightS = f.flightSeconds;
  d.hasRange = f.hasRange; d.rangeD = f.range; d.rangeMin = f.rangeMin; d.rangeMax = f.rangeMax;
  d.hasProx = f.hasProximity;
  for (int i = 0; i < 8; ++i) d.prox[i] = f.proximity[i];
  d.hasSteer = f.hasSteer; d.steer = f.steer;
  d.photos = f.photos; d.camera = f.cameraOn;
  d.mode = dialMode(f.mode); d.message = f.message; d.sev = f.severity;
  return d;
}

void drawDial(Canvas &c, int dial, float w, float h, const Flight &f, const Look &look) {
  const float size = w < h ? w : h;
  Canvas::Turn corner(c, (w - size) / 2, (h - size) / 2, 0);
  Canvas::Scale scale(c, size / 240);
  Canvas::ClipCircle clip(c, 120, 120, dial == 0 ? 120 : 0);  // the only one whose art has no round edge
  bindPage(dial, dialData(f));
  const baked::Page &p = baked::PAGES[dial];
  const bool own = dial >= baked::OWN_COLORS_FROM;
  Pen{c, own ? nullptr : &look, own ? MONO : look.sans ? SANS : MONO}.group(p.first, p.first + p.count, 0, true);
  c.alpha(1);
}
