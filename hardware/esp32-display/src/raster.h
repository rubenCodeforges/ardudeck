#pragma once
// Anti-aliased drawing into a band of byte-swapped RGB565, shared by the display and cockpit firmware. No Arduino calls.
#include <math.h>
#include <stdint.h>
#include <string.h>

#ifndef SCENE_MAX_WIDTH
#define SCENE_MAX_WIDTH 240
#endif

namespace scene {

// Circular clip, as a column range per row. Its centre moves with the group it belongs to.
// With `boxed` there is also a box and a second circle (r2 0 = none), and rings keep to all of it. The caller cuts the rest to the box.
struct Clip { float r, x, y; bool boxed; int16_t x0, y0, x1, y1; float r2, x2, y2; };
/** Working memory of one drawing core. */
struct Scratch { Clip clip; float acc[SCENE_MAX_WIDTH + 4], pts[160][2]; };
static Scratch scratch[2];
struct Target { uint16_t *px; int w, h, top; Scratch *s; };

static inline void circleRow(float r, float cx, float cy, int y, int &x0, int &x1) {
  if (r <= 0) return;
  const float dy = y + 0.5f - cy, s = r * r - dy * dy;
  if (s <= 0) { x1 = x0; return; }
  const float half = sqrtf(s);
  const int a = (int)floorf(cx + 0.5f - half), b = (int)floorf(cx + 0.5f + half);
  if (x0 < a) x0 = a;
  if (x1 > b) x1 = b;
  if (x1 < x0) x1 = x0;
}
static inline void clipRow(const Target &t, int y, int &x0, int &x1) {
  const Clip &clip = t.s->clip;
  circleRow(clip.r, clip.x, clip.y, y, x0, x1);
  if (clip.boxed) circleRow(clip.r2, clip.x2, clip.y2, y, x0, x1);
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

static inline float clampF(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
static inline int floorI(float v) { const int i = (int)v; return v < i ? i - 1 : i; }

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
  int y0 = (int)maxF((float)t.top, floorf(cy + by0 - 1)), y1 = (int)minF((float)(t.top + t.h), ceilf(cy + by1 + 1));
  int cx0 = (int)maxF(0, floorf(cx + bx0 - 1)), cx1 = (int)minF((float)t.w, ceilf(cx + bx1 + 1));
  const Clip &clip = t.s->clip;
  if (clip.boxed) {
    if (y0 < clip.y0) y0 = clip.y0;
    if (y1 > clip.y1) y1 = clip.y1;
    if (cx0 < clip.x0) cx0 = clip.x0;
    if (cx1 > clip.x1) cx1 = clip.x1;
  }
  const float outSq = (ro + 0.5f) * (ro + 0.5f), inSq = ri > 0.5f ? (ri - 0.5f) * (ri - 0.5f) : -1;
  const float solidOut = ro > 0.5f ? (ro - 0.5f) * (ro - 0.5f) : 0, solidIn = ri > 0 ? (ri + 0.5f) * (ri + 0.5f) : -1;
  const uint32_t flat = (uint32_t)(thin * alpha);
  const uint16_t solid = swap16(color);
  const float ho = 0.5f / ro, hi = ri > 0.5f ? 0.5f / ri : 0;
  for (int y = y0; y < y1; ++y) {
    const float dy = y + 0.5f - cy, dy2 = dy * dy;
    if (dy2 >= outSq) continue;
    int ca = cx0, cb = cx1;
    if (clip.boxed) clipRow(t, y, ca, cb);
    const float xo = sqrtf(outSq - dy2), xi = inSq > dy2 ? sqrtf(inSq - dy2) : 0;
    uint16_t *row = t.px + (y - t.top) * t.w;
    const float mid = cx - 0.5f, solidXo = dy2 < solidOut ? sqrtf(solidOut - dy2) - 0.002f : 0, solidXi = solidIn > dy2 ? sqrtf(solidIn - dy2) + 0.002f : 0;
    for (int side = 0; side < 2; ++side) {
      int xa = side ? floorI(cx + xi) : floorI(cx - xo), xb = side ? floorI(cx + xo) + 1 : floorI(cx - xi) + 1;
      if (side && xa < floorI(cx - xi) + 1) xa = floorI(cx - xi) + 1;
      if (xa < ca) xa = ca;
      if (xb > cb) xb = cb;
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

}  // namespace scene
