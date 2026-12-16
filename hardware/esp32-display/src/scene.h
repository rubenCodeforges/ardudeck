#pragma once
// Draws the compiled page scenes into a band of byte-swapped RGB565. No Arduino calls, so the same
// code runs on the host for the preview comparison.
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "scene-types.h"
#include "../include/baked-pages.h"

namespace scene {


// Circular clip, as a column range per row. Its centre moves with the group it belongs to.
struct Clip { float r, x, y; };
/** Working memory of one drawing core. */
struct Scratch { Clip clip; float acc[244], pts[160][2]; };
static Scratch scratch[2];
struct Target { uint16_t *px; int w, h, top; Scratch *s; };

static inline void clipRow(const Target &t, int y, int &x0, int &x1) {
  const Clip &clip = t.s->clip;
  if (clip.r <= 0) return;
  const float dy = y + 0.5f - clip.y, s = clip.r * clip.r - dy * dy;
  if (s <= 0) { x1 = x0; return; }
  const float half = sqrtf(s);
  const int a = (int)floorf(clip.x + 0.5f - half), b = (int)floorf(clip.x + 0.5f + half);
  if (x0 < a) x0 = a;
  if (x1 > b) x1 = b;
  if (x1 < x0) x1 = x0;
}

static inline float minF(float a, float b) { return a < b ? a : b; }
static inline float maxF(float a, float b) { return a > b ? a : b; }
static inline uint16_t swap16(uint16_t v) { return (uint16_t)((v << 8) | (v >> 8)); }
static inline uint16_t to565(uint32_t rgb) {
  const uint32_t r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  return (uint16_t)((((r * 31 + 127) / 255) << 11) | (((g * 63 + 127) / 255) << 5) | ((b * 31 + 127) / 255));
}
static inline void mix(uint16_t &dst, uint16_t fg, uint32_t alpha) {
  if (alpha >= 252) { dst = swap16(fg); return; }
  const uint32_t a = (alpha * 33 + 128) >> 8;
  const uint16_t bg = swap16(dst);
  const uint32_t rb = bg & 0xF81F, g = bg & 0x07E0;
  const uint32_t orb = (rb * (32 - a) + (fg & 0xF81F) * a + 0x8010) >> 5 & 0xF81F;
  const uint32_t og = (g * (32 - a) + (fg & 0x07E0) * a + 0x0200) >> 5 & 0x07E0;
  dst = swap16((uint16_t)(orb | og));
}

/** What a binder set on one data-bind key; anything unset keeps the art's own value. */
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
  va_list args; va_start(args, fmt); vsnprintf(binds[k].text, sizeof(binds[k].text), fmt, args); va_end(args); binds[k].set |= S_TEXT;
}
/** Telemetry can carry "not a number" and absurd values; on the ESP32 those become huge pixel indexes. */
static inline float sane(float v) { return v > -1e5f && v < 1e5f ? v : 0; }
static void rotate(uint8_t k, float deg, float cx = 120, float cy = 120) { Bind &b = binds[k]; b.rotated = true; b.deg = sane(deg); b.cx = cx; b.cy = cy; }
static void translate(uint8_t k, float dx, float dy) { Bind &b = binds[k]; b.moved = true; b.dx = sane(dx); b.dy = sane(dy); }
static void fill(uint8_t k, uint32_t c) { binds[k].fill = c; binds[k].set |= S_FILL; }
static void stroke(uint8_t k, uint32_t c) { binds[k].stroke = c; binds[k].set |= S_STROKE; }
static void opacity(uint8_t k, float o) { binds[k].opacity = (uint8_t)lroundf(sane(o) * 255); binds[k].set |= S_OPACITY; }
static void show(uint8_t k, bool on) { binds[k].show = on; binds[k].set |= S_SHOW; }
static void fontSize(uint8_t k, float s) { binds[k].size = sane(s); binds[k].set |= S_SIZE; }
/** Arc from a0 to a1 degrees, clockwise from 12 o'clock. */
static void arc(uint8_t k, float a0, float a1) { binds[k].v[0] = sane(a0); binds[k].v[1] = sane(a1); binds[k].set |= S_POS; }
static void center(uint8_t k, float x, float y) { binds[k].v[0] = sane(x); binds[k].v[1] = sane(y); binds[k].set |= S_POS; }
/** Horizontal extent of a rect. */
static void extent(uint8_t k, float x, float w) { binds[k].v[2] = sane(x); binds[k].v[3] = sane(w); binds[k].set |= S_WIDTH; }

struct Affine {
  float a = 1, b = 0, c = 0, d = 1, e = 0, f = 0, deg = 0;
  void at(float x, float y, float &ox, float &oy) const { ox = a * x + c * y + e; oy = b * x + d * y + f; }
  Affine rotated(float r, float cx, float cy) const {
    const float s = sinf(r * 0.01745329252f), k = cosf(r * 0.01745329252f);
    const float te = cx - k * cx + s * cy, tf = cy - s * cx - k * cy;
    Affine o;
    o.a = a * k + c * s; o.b = b * k + d * s; o.c = -a * s + c * k; o.d = -b * s + d * k;
    at(te, tf, o.e, o.f); o.deg = deg + r;
    return o;
  }
  Affine moved(float x, float y) const { Affine o = *this; at(x, y, o.e, o.f); return o; }
};

static inline float clampF(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
static inline int floorI(float v) { const int i = (int)v; return v < i ? i - 1 : i; }

static void layer(const Target &t, int index, uint32_t opacity = 255) {
  const Layer &l = baked::LAYERS[index];
  const uint8_t *base = baked::LAYER_DATA + l.offset;
  const uint16_t *table = (const uint16_t *)base;
  const uint8_t *data = base + (l.y1 - l.y0 + 1) * 2;
  const int from = l.y0 > t.top ? l.y0 : t.top, to = l.y1 < t.top + t.h ? l.y1 : t.top + t.h;
  for (int y = from; y < to; ++y) {
    const uint8_t *p = data + table[y - l.y0], *end = data + table[y - l.y0 + 1];
    uint16_t *px = t.px + (y - t.top) * t.w;
    while (p < end) {
      px += *p++;
      const uint8_t kind = *p >> 6;
      int n = (*p++ & 63) + 1;
      if (kind == 0) {
        const uint16_t c = (uint16_t)((p[0] << 8) | p[1]);
        const uint32_t a = opacity == 255 ? p[2] : p[2] * opacity / 255;
        p += 3;
        if (a >= 252) { const uint16_t s = swap16(c); while (n--) *px++ = s; }
        else while (n--) mix(*px++, c, a);
      } else if (kind == 1) {
        if (opacity == 255) while (n--) { *px++ = swap16((uint16_t)((p[0] << 8) | p[1])); p += 2; }
        else while (n--) { mix(*px++, (uint16_t)((p[0] << 8) | p[1]), opacity); p += 2; }
      } else {
        while (n--) { mix(*px++, (uint16_t)((p[0] << 8) | p[1]), opacity == 255 ? p[2] : p[2] * opacity / 255); p += 3; }
      }
    }
  }
}

/** Anti-aliased polygon fill with exact area coverage. */
static void polygon(const Target &t, const float (*pts)[2], int n, uint16_t color, uint32_t alpha) {
  float minY = 1e9f, maxY = -1e9f, minX = 1e9f, maxX = -1e9f;
  for (int i = 0; i < n; ++i) {
    minY = minF(minY, pts[i][1]); maxY = maxF(maxY, pts[i][1]); minX = minF(minX, pts[i][0]); maxX = maxF(maxX, pts[i][0]);
  }
  const int y0 = (int)maxF((float)t.top, floorf(minY)), y1 = (int)minF((float)(t.top + t.h), ceilf(maxY));
  const int x0 = (int)clampF(floorf(minX), 0, (float)t.w), x1 = (int)clampF(ceilf(maxX), 0, (float)t.w);
  if (y0 >= y1 || x0 >= x1) return;
  float *acc = t.s->acc;
  for (int y = y0; y < y1; ++y) {
    memset(acc + x0, 0, sizeof(float) * (x1 - x0 + 2));
    for (int i = 0; i < n; ++i) {
      const float *p = pts[i], *q = pts[i + 1 == n ? 0 : i + 1];
      if (p[1] == q[1]) continue;
      const float dir = p[1] < q[1] ? 1.0f : -1.0f;
      if (dir < 0) { const float *s = p; p = q; q = s; }
      const float ya = maxF(p[1], (float)y), yb = minF(q[1], (float)(y + 1));
      if (ya >= yb) continue;
      const float slope = (q[0] - p[0]) / (q[1] - p[1]);
      float xa = p[0] + (ya - p[1]) * slope, xb = p[0] + (yb - p[1]) * slope;
      float d = (yb - ya) * dir;
      if (xa > xb) { const float s = xa; xa = xb; xb = s; }
      // Anything left of the row counts in full from its first pixel; right of it not at all.
      if (xb <= x0) { acc[x0] += d; continue; }
      if (xa >= x1) continue;
      if (xa < x0 || xb > x1) {
        const float span = xb - xa;
        if (xa < x0) { const float part = (x0 - xa) / span * d; acc[x0] += part; d -= part; xa = (float)x0; }
        if (xb > x1) { d *= (x1 - xa) / (xb - xa); xb = (float)x1; }
      }
      const int ia = floorI(xa), ib = floorI(xb);
      if (ia == ib || xb - xa < 1e-5f) {
        const float m = (xa + xb) * 0.5f - ia;
        acc[ia] += d * (1 - m); acc[ia + 1] += d * m;
      } else {
        const float k = d / (xb - xa);
        float sum = 0, prev = 0;
        for (int x = ia; x <= ib; ++x) {
          const float l = x == ia ? xa : (float)x, r = x == ib ? xb : (float)(x + 1);
          if (r <= l) continue;
          const float part = (r - l) * k, m = (l + r) * 0.5f - x;
          const float cover = sum + part * (1 - m);
          acc[x] += cover - prev; prev = cover; sum += part;
        }
        acc[ib + 1] += d - prev;
      }
    }
    uint16_t *row = t.px + (y - t.top) * t.w;
    const uint16_t solid = swap16(color);
    float run = 0;
    int ca = x0, cb = x1; clipRow(t, y, ca, cb);
    // Coverage only changes where an edge passes; everything between is one flat run.
    uint32_t a = 0;
    for (int x = x0; x < cb; ++x) {
      if (acc[x] != 0) {
        run += acc[x];
        const float cov = run < 0 ? -run : run;
        a = cov < 0.008f ? 0 : cov > 0.992f ? alpha : (uint32_t)(cov * alpha);
      }
      if (!a || x < ca) continue;
      if (a >= 252) row[x] = solid; else mix(row[x], color, a);
    }
  }
}

/** Straight stroke, square or round ends. */
static void line(const Target &t, float ax, float ay, float bx, float by, float width, bool round, uint16_t color, uint32_t alpha) {
  const float dx = bx - ax, dy = by - ay, len = sqrtf(dx * dx + dy * dy);
  if (!round) {
    if (len < 1e-4f) return;
    const float nx = -dy / len * width * 0.5f, ny = dx / len * width * 0.5f;
    const float q[4][2] = {{ax + nx, ay + ny}, {bx + nx, by + ny}, {bx - nx, by - ny}, {ax - nx, ay - ny}};
    polygon(t, q, 4, color, alpha);
    return;
  }
  const float r = width * 0.5f, out = r + 0.5f, thin = width < 1 ? width : 1;
  const int y0 = (int)maxF((float)t.top, floorf(minF(ay, by) - out)), y1 = (int)minF((float)(t.top + t.h), ceilf(maxF(ay, by) + out) + 1);
  const int x0 = (int)maxF(0, floorf(minF(ax, bx) - out)), x1 = (int)minF((float)t.w, ceilf(maxF(ax, bx) + out) + 1);
  const float inv = len > 1e-4f ? 1 / (len * len) : 0;
  for (int y = y0; y < y1; ++y) {
    uint16_t *row = t.px + (y - t.top) * t.w;
    const float py = y + 0.5f - ay;
    int ca = x0, cb = x1; clipRow(t, y, ca, cb);
    if (dy > 0.01f || dy < -0.01f) {
      // Only the columns the infinitely long stroke crosses in this row.
      const float mid = ax + py * dx / dy, half = out * len / fabsf(dy) + 1;
      if (mid - half > ca) ca = mid - half < cb ? (int)(mid - half) : cb;
      if (mid + half < cb) cb = mid + half > ca ? (int)(mid + half) + 1 : ca;
    }
    for (int x = ca; x < cb; ++x) {
      const float px = x + 0.5f - ax, u = clampF((px * dx + py * dy) * inv, 0, 1);
      const float ex = px - dx * u, ey = py - dy * u, dd = ex * ex + ey * ey;
      if (dd >= out * out) continue;
      const float cov = minF(1, out - sqrtf(dd)) * thin;
      mix(row[x], color, (uint32_t)(cov * alpha));
    }
  }
}

/** Ring segment around (cx, cy): radius r, stroke width w, degrees clockwise from 12 o'clock. */
static void ring(const Target &t, float cx, float cy, float r, float w, float a0, float a1, bool round, uint16_t color, uint32_t alpha) {
  const float span = a1 - a0;
  if (!(fabsf(a0) < 7200) || !(fabsf(span) < 7200) || (span <= 0 && !round)) return;
  const bool full = span >= 359.99f;
  const float ro = r + w * 0.5f, ri = maxF(0, r - w * 0.5f), rc = w * 0.5f, thin = w < 1 ? w : 1;
  const float s0 = sinf(a0 * 0.01745329252f), c0 = -cosf(a0 * 0.01745329252f), s1 = sinf(a1 * 0.01745329252f), c1 = -cosf(a1 * 0.01745329252f);
  const float ex0 = s0 * r, ey0 = c0 * r, ex1 = s1 * r, ey1 = c1 * r;
  const bool wide = span > 180;
  float bx0 = -ro, bx1 = ro, by0 = -ro, by1 = ro;
  if (!full) {
    const float pad = round ? rc : 0;
    bx0 = minF(ex0, ex1) - rc - pad; bx1 = maxF(ex0, ex1) + rc + pad; by0 = minF(ey0, ey1) - rc - pad; by1 = maxF(ey0, ey1) + rc + pad;
    for (float q = ceilf(a0 / 90) * 90; q <= a1; q += 90) {
      const int k = ((int)lroundf(q / 90) % 4 + 4) % 4;
      if (k == 0) by0 = -ro; else if (k == 1) bx1 = ro; else if (k == 2) by1 = ro; else bx0 = -ro;
    }
  }
  const int y0 = (int)maxF((float)t.top, floorf(cy + by0 - 1)), y1 = (int)minF((float)(t.top + t.h), ceilf(cy + by1 + 1));
  const int cx0 = (int)maxF(0, floorf(cx + bx0 - 1)), cx1 = (int)minF((float)t.w, ceilf(cx + bx1 + 1));
  const float outSq = (ro + 0.5f) * (ro + 0.5f), inSq = ri > 0.5f ? (ri - 0.5f) * (ri - 0.5f) : -1;
  const float solidOut = ro > 0.5f ? (ro - 0.5f) * (ro - 0.5f) : 0, solidIn = ri > 0 ? (ri + 0.5f) * (ri + 0.5f) : -1;
  const uint32_t flat = (uint32_t)(thin * alpha);
  const uint16_t solid = swap16(color);
  const float ho = 0.5f / ro, hi = ri > 0.5f ? 0.5f / ri : 0;
  for (int y = y0; y < y1; ++y) {
    const float dy = y + 0.5f - cy, dy2 = dy * dy;
    if (dy2 >= outSq) continue;
    const float xo = sqrtf(outSq - dy2), xi = inSq > dy2 ? sqrtf(inSq - dy2) : 0;
    uint16_t *row = t.px + (y - t.top) * t.w;
    const float mid = cx - 0.5f, solidXo = dy2 < solidOut ? sqrtf(solidOut - dy2) - 0.002f : 0, solidXi = solidIn > dy2 ? sqrtf(solidIn - dy2) + 0.002f : 0;
    for (int side = 0; side < 2; ++side) {
      int xa = side ? floorI(cx + xi) : floorI(cx - xo), xb = side ? floorI(cx + xo) + 1 : floorI(cx - xi) + 1;
      if (side && xa < floorI(cx - xi) + 1) xa = floorI(cx - xi) + 1;
      if (xa < cx0) xa = cx0;
      if (xb > cx1) xb = cx1;
      if (xa >= xb) continue;
      // Whole stretch clear of both ends: plain ring. Whole stretch in the gap: nothing to draw.
      bool whole = full;
      if (!full) {
        const float l = xa + 0.5f - cx, e = xb - 0.5f - cx;
        const float ea0 = s0 * dy - c0 * l, ea1 = s0 * dy - c0 * e, eb0 = l * c1 - dy * s1, eb1 = e * c1 - dy * s1;
        const bool aIn = ea0 >= 0.5f && ea1 >= 0.5f, bIn = eb0 >= 0.5f && eb1 >= 0.5f, aOff = ea0 <= -0.5f && ea1 <= -0.5f, bOff = eb0 <= -0.5f && eb1 <= -0.5f;
        const float reach = rc + 0.5f;
        const bool nearEnd = round && ((dy > ey0 - reach && dy < ey0 + reach && e > ex0 - reach && l < ex0 + reach) || (dy > ey1 - reach && dy < ey1 + reach && e > ex1 - reach && l < ex1 + reach));
        if (!nearEnd) {
          if (wide ? aOff && bOff : aOff || bOff) continue;
          whole = wide ? aIn || bIn : aIn && bIn;
        }
      }
      // The stretch that needs no edge blending, [sa, sb).
      int sa = xb, sb = xb;
      if (whole && dy2 < solidOut) {
        sa = side ? (int)ceilf(mid + solidXi) : (int)ceilf(mid - solidXo);
        sb = side ? floorI(mid + solidXo) + 1 : floorI(mid - solidXi) + 1;
        if (sa < xa) sa = xa;
        if (sb > xb) sb = xb;
        if (sb <= sa) sa = xb;
      }
      for (int x = xa; x < xb; ++x) {
        if (x == sa) {
          if (flat >= 252) for (; x < sb; ++x) row[x] = solid; else for (; x < sb; ++x) mix(row[x], color, flat);
          if (x >= xb) break;
        }
        // Most of a ring is fully inside or fully outside its ends: settle 8 pixels at a time there.
        if (!whole && x + 8 <= xb) {
          const float l = x + 0.5f - cx, e = l + 7, ll = l * l + dy2, ee = e * e + dy2;
          const float nearD = l <= 0 && e >= 0 ? dy2 : ll < ee ? ll : ee, farD = ll < ee ? ee : ll;
          bool in = nearD >= solidIn && farD <= solidOut, off = false;
          if (!whole) {
            const float ea0 = s0 * dy - c0 * l, ea1 = ea0 - c0 * 7, eb0 = l * c1 - dy * s1, eb1 = eb0 + c1 * 7;
            const bool aIn = ea0 >= 0.5f && ea1 >= 0.5f, bIn = eb0 >= 0.5f && eb1 >= 0.5f, aOff = ea0 <= -0.5f && ea1 <= -0.5f, bOff = eb0 <= -0.5f && eb1 <= -0.5f;
            in = in && (wide ? aIn || bIn : aIn && bIn);
            off = wide ? aOff && bOff : aOff || bOff;
            if (off && round) {
              const float reach = rc + 4.5f, m = l + 3.5f;
              off = (m - ex0) * (m - ex0) + (dy - ey0) * (dy - ey0) > reach * reach && (m - ex1) * (m - ex1) + (dy - ey1) * (dy - ey1) > reach * reach;
            }
          }
          if (off) { x += 7; continue; }
          if (in) {
            if (flat >= 252) for (int q = 0; q < 8; ++q) row[x + q] = solid; else for (int q = 0; q < 8; ++q) mix(row[x + q], color, flat);
            x += 7; continue;
          }
        }
        const float dx = x + 0.5f - cx, dd = dx * dx + dy2;
        float cov = 0;
        if (dd < outSq && dd > inSq) {
          cov = dd <= solidOut && dd >= solidIn ? 1 : minF(1, ro + 0.5f - (ro + (dd - ro * ro) * ho)) * (ri > 0.5f ? minF(1, ri + (dd - ri * ri) * hi - ri + 0.5f) : 1);
          if (!whole) {
            const float ea = clampF(s0 * dy - c0 * dx + 0.5f, 0, 1), eb = clampF(dx * c1 - dy * s1 + 0.5f, 0, 1);
            cov *= wide ? maxF(ea, eb) : minF(ea, eb);
          }
        }
        if (round && !whole && cov < 1) {
          const float d0 = (dx - ex0) * (dx - ex0) + (dy - ey0) * (dy - ey0), d1 = (dx - ex1) * (dx - ex1) + (dy - ey1) * (dy - ey1), m = d0 < d1 ? d0 : d1;
          if (m < (rc + 0.5f) * (rc + 0.5f)) cov = maxF(cov, minF(1, rc + 0.5f - sqrtf(m)));
        }
        if (cov > 0.008f) mix(row[x], color, (uint32_t)(cov * thin * alpha));
      }
    }
  }
}

static uint16_t nextCode(const char *&s) {
  const uint8_t c = (uint8_t)*s++;
  if (c < 0x80) return c;
  if ((c & 0xE0) == 0xC0 && *s) return (uint16_t)(((c & 0x1F) << 6) | ((uint8_t)*s++ & 0x3F));
  if ((c & 0xF0) == 0xE0 && s[0] && s[1]) { const uint16_t v = (uint16_t)(((c & 0x0F) << 12) | (((uint8_t)s[0] & 0x3F) << 6) | ((uint8_t)s[1] & 0x3F)); s += 2; return v; }
  return '?';
}
static const Glyph *glyph(const Font &f, uint16_t code) {
  int lo = f.first, hi = f.first + f.count - 1;
  while (lo <= hi) {
    const int m = (lo + hi) / 2;
    if (baked::GLYPHS[m].code == code) return &baked::GLYPHS[m];
    if (baked::GLYPHS[m].code < code) lo = m + 1; else hi = m - 1;
  }
  return nullptr;
}
static float kern(const Font &f, uint16_t a, uint16_t b) {
  for (int i = f.kernFirst; i < f.kernFirst + f.kernCount; ++i) if (baked::KERNS[i].a == a && baked::KERNS[i].b == b) return baked::KERNS[i].dx;
  return 0;
}
static float textWidth(const Font &f, const char *s, float spacing) {
  float w = 0; uint16_t prev = 0;
  while (*s) {
    const uint16_t c = nextCode(s);
    const Glyph *g = c == ' ' ? nullptr : glyph(f, c);
    if (prev) w += kern(f, prev, c);
    w += (g ? g->advance : f.space) + spacing; prev = c;
  }
  return w;
}
static inline int nibble(const uint8_t *bits, int w, int h, int x, int y) {
  if (x < 0 || y < 0 || x >= w || y >= h) return 0;
  const int i = y * w + x;
  return i & 1 ? bits[i >> 1] & 15 : bits[i >> 1] >> 4;
}
/** Text centred on its SVG y, like dominant-baseline="central". */
static void drawText(const Target &t, const Font &f, const char *s, float x, float y, int anchor, float spacing, float deg, uint16_t color, uint32_t alpha) {
  if (y + f.size < t.top - 60 || y - f.size > t.top + t.h + 60) return;
  const float w = anchor ? textWidth(f, s, spacing) : 0;
  float pen = anchor == 1 ? -w * 0.5f : anchor == 2 ? -w : 0;
  const bool turned = fabsf(deg) > 0.05f;
  const float sn = sinf(deg * 0.01745329252f), cs = cosf(deg * 0.01745329252f);
  const int baseline = (int)lroundf(y + f.central);
  uint16_t prev = 0;
  while (*s) {
    const uint16_t c = nextCode(s);
    if (prev) pen += kern(f, prev, c);
    prev = c;
    const Glyph *g = c == ' ' ? nullptr : glyph(f, c);
    if (!g) { pen += f.space + spacing; continue; }
    if (!turned) {
      const float gx = x + pen + 0.125f;
      const int ix = floorI(gx);
      const GlyphBits &b = g->at[(int)((gx - ix) * 4) & 3];
      const uint8_t *bits = baked::GLYPH_BITS + b.offset;
      const int left = ix + b.dx, top = baseline + b.dy - t.top;
      for (int r = top < 0 ? -top : 0; r < b.h && top + r < t.h; ++r) {
        uint16_t *row = t.px + (top + r) * t.w;
        int ca = left < 0 ? 0 : left, cb = left + b.w < t.w ? left + b.w : t.w; clipRow(t, top + r + t.top, ca, cb);
        for (int q = ca - left; left + q < cb; ++q) {
          const int a = nibble(bits, b.w, b.h, q, r);
          if (a) mix(row[left + q], color, a * 17 * alpha / 255);
        }
      }
    } else {
      const GlyphBits &b = g->at[0];
      const uint8_t *bits = baked::GLYPH_BITS + b.offset;
      const float lx = pen + b.dx, ly = f.central + b.dy;
      float x0 = 1e9f, x1 = -1e9f, y0 = 1e9f, y1 = -1e9f;
      for (int k = 0; k < 4; ++k) {
        const float ux = lx + (k & 1 ? b.w : 0), uy = ly + (k & 2 ? b.h : 0), px = x + ux * cs - uy * sn, py = y + ux * sn + uy * cs;
        x0 = minF(x0, px); x1 = maxF(x1, px); y0 = minF(y0, py); y1 = maxF(y1, py);
      }
      const int xa = (int)maxF(0, floorf(x0) - 1), xb = (int)minF((float)t.w, ceilf(x1) + 1);
      for (int yy = (int)maxF((float)t.top, floorf(y0) - 1); yy < (int)minF((float)(t.top + t.h), ceilf(y1) + 1); ++yy) {
        uint16_t *row = t.px + (yy - t.top) * t.w;
        int ca = xa, cb = xb; clipRow(t, yy, ca, cb);
        for (int xx = ca; xx < cb; ++xx) {
          const float px = xx + 0.5f - x, py = yy + 0.5f - y, u = px * cs + py * sn - lx - 0.5f, v = -px * sn + py * cs - ly - 0.5f;
          const int iu = floorI(u), iv = floorI(v);
          if (iu < -1 || iv < -1 || iu >= b.w || iv >= b.h) continue;
          const float fu = u - iu, fv = v - iv;
          const float a = (nibble(bits, b.w, b.h, iu, iv) * (1 - fu) + nibble(bits, b.w, b.h, iu + 1, iv) * fu) * (1 - fv) +
                          (nibble(bits, b.w, b.h, iu, iv + 1) * (1 - fu) + nibble(bits, b.w, b.h, iu + 1, iv + 1) * fu) * fv;
          if (a > 0.3f) mix(row[xx], color, (uint32_t)(a * 17 * alpha / 255));
        }
      }
    }
    pen += g->advance + spacing;
  }
}
static const Font &pickFont(uint8_t index, float size) {
  const Font &own = baked::FONTS[index];
  if (size <= 0 || size == own.size) return own;
  int best = index;
  for (int i = 0; i < baked::FONT_COUNT; ++i) {
    const Font &f = baked::FONTS[i];
    if (f.sans == own.sans && fabsf(f.size - size) < fabsf(baked::FONTS[best].size - size)) best = i;
  }
  return baked::FONTS[best];
}

static void drawPage(const Target &t, int page) {
  const Page &p = baked::PAGES[page];
  Affine stack[5];
  bool visible[5] = {true};
  Clip clips[5] = {{0, 120, 120}};
  t.s->clip = clips[0];
  int depth = 0;
  for (int i = p.first; i < p.first + p.count; ++i) {
    const Node &n = baked::NODES[i];
    if (n.type == T_GE) { t.s->clip = clips[--depth]; continue; }
    const Bind *b = n.key == 255 ? nullptr : &binds[n.key];
    Affine m = stack[depth];
    if (n.type == T_GB) {
      if (b && b->rotated) m = m.rotated(b->deg, b->cx, b->cy);
      else if (b && b->moved) m = m.moved(b->dx, b->dy);
      else if (n.v[0] != 0) m = m.rotated(n.v[0], n.v[1], n.v[2]);
      const bool on = b && (b->set & S_SHOW) ? b->show : !(n.flags & F_HIDDEN);
      visible[depth + 1] = visible[depth] && on;
      stack[++depth] = m;
      clips[depth] = clips[depth - 1];
      if (n.v[3] > 0) { clips[depth].r = n.v[3]; m.at(120, 120, clips[depth].x, clips[depth].y); }
      t.s->clip = clips[depth];
      continue;
    }
    if (!visible[depth]) continue;
    if (n.type == T_LAYER) { layer(t, n.index); continue; }
    if (!(b && (b->set & S_SHOW) ? b->show : !(n.flags & F_HIDDEN))) continue;
    uint32_t fillC = n.fill, strokeC = n.stroke, op = n.opacity;
    const float *v = n.v;
    float pos[5];
    if (b) {
      if (b->rotated) m = m.rotated(b->deg, b->cx, b->cy);
      if (b->moved) m = m.moved(b->dx, b->dy);
      if (b->set & S_FILL) fillC = b->fill;
      if (b->set & S_STROKE) strokeC = b->stroke;
      if (b->set & S_OPACITY) op = b->opacity;
      if (b->set & (S_POS | S_WIDTH)) {
        memcpy(pos, n.v, sizeof(pos));
        if (n.type == T_ARC && (b->set & S_POS)) { pos[3] = b->v[0]; pos[4] = b->v[1]; }
        else if (n.type == T_CIRC && (b->set & S_POS)) { pos[0] = b->v[0]; pos[1] = b->v[1]; }
        else if (n.type == T_RRECT && (b->set & S_WIDTH)) { pos[0] = b->v[2]; pos[2] = b->v[3]; }
        v = pos;
      }
    }
    const uint32_t fa = op * n.fillOpacity / 255, sa = op * n.strokeOpacity / 255;
    const uint16_t fc = to565(fillC), sc = to565(strokeC);
    const bool round = n.flags & F_ROUND;
    switch (n.type) {
      case T_LINE: {
        float ax, ay, bx, by; m.at(v[0], v[1], ax, ay); m.at(v[2], v[3], bx, by);
        if (strokeC != NONE) line(t, ax, ay, bx, by, n.width, round, sc, sa);
        break;
      }
      case T_POLY: case T_PLINE: {
        float (*q)[2] = t.s->pts;
        const int c = n.count < 160 ? n.count : 160;
        for (int k = 0; k < c; ++k) m.at(baked::POINTS[n.index + k][0], baked::POINTS[n.index + k][1], q[k][0], q[k][1]);
        if (n.type == T_POLY && fillC != NONE) polygon(t, q, c, fc, fa);
        if (strokeC != NONE) for (int k = 0; k + (n.type == T_POLY ? 0 : 1) < c; ++k) {
          const int e = k + 1 == c ? 0 : k + 1;
          line(t, q[k][0], q[k][1], q[e][0], q[e][1], n.width, true, sc, sa);
        }
        break;
      }
      case T_ARC: {
        float cx, cy; m.at(v[0], v[1], cx, cy);
        ring(t, cx, cy, v[2], n.width, v[3] + m.deg, v[4] + m.deg, round, sc, sa);
        break;
      }
      case T_CIRC: {
        float cx, cy; m.at(v[0], v[1], cx, cy);
        if (fillC != NONE) line(t, cx, cy, cx, cy, v[2] * 2, true, fc, fa);
        if (strokeC != NONE) ring(t, cx, cy, v[2], n.width, 0, 360, false, sc, sa);
        break;
      }
      case T_RRECT: {
        if (v[4] <= 0) {
          float q[4][2]; m.at(v[0], v[1], q[0][0], q[0][1]); m.at(v[0] + v[2], v[1], q[1][0], q[1][1]);
          m.at(v[0] + v[2], v[1] + v[3], q[2][0], q[2][1]); m.at(v[0], v[1] + v[3], q[3][0], q[3][1]);
          if (fillC != NONE) polygon(t, q, 4, fc, fa);
          break;
        }
        // Pills only: the radius is half the height.
        const float r = v[3] * 0.5f, hw = n.width * 0.5f;
        float ax, ay, bx, by; m.at(v[0] + r, v[1] + r, ax, ay); m.at(v[0] + v[2] - r, v[1] + r, bx, by);
        if (strokeC != NONE) line(t, ax, ay, bx, by, v[3] + n.width, true, sc, sa);
        if (fillC != NONE) line(t, ax, ay, bx, by, v[3] - (strokeC != NONE ? hw * 2 : 0), true, fc, fa);
        break;
      }
      case T_TEXT: {
        float x, y; m.at(v[0], v[1], x, y);
        const Font &f = pickFont(n.font, b && (b->set & S_SIZE) ? b->size : 0);
        drawText(t, f, b && (b->set & S_TEXT) ? b->text : n.text, x, y, n.index, v[2], n.flags & F_UPRIGHT ? 0 : m.deg, fc, fa);
        break;
      }
      default: break;
    }
  }
}

}  // namespace scene
