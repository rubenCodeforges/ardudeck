#pragma once

#include <math.h>
#include <stdint.h>

enum class ScreenShape : uint8_t { Round, Rect };

struct ScreenProfile {
  const char *id;
  uint16_t width;
  uint16_t height;
  ScreenShape shape;
  uint8_t insetLeft;
  uint8_t insetTop;
  uint8_t insetRight;
  uint8_t insetBottom;
};

static constexpr ScreenProfile ROUND_240_PROFILE = {
  "round-240", 240, 240, ScreenShape::Round, 0, 0, 0, 0
};
static constexpr ScreenProfile SQUARE_240_PROFILE = {
  "square-240", 240, 240, ScreenShape::Rect, 0, 0, 0, 0
};

#ifndef ARDUDECK_SCREEN_PROFILE
#define ARDUDECK_SCREEN_PROFILE 0
#endif

#if !defined(ARDUDECK_HOST_RENDER)
#include "display-fonts.h"
#include "fast-text.h"
#endif

static constexpr ScreenProfile SELECTED_SCREEN_PROFILE =
  ARDUDECK_SCREEN_PROFILE == 1 ? SQUARE_240_PROFILE : ROUND_240_PROFILE;

/** Map the 240x240 reference layout into a screen's centered safe drawing area. */
class DisplayCanvas {
 public:
  // bandY: top screen row held by the surface, when a frame is drawn in horizontal bands.
  DisplayCanvas(TFT_eSPI &surface, const ScreenProfile &profile, int bandY = 0)
      : surface_(surface), profile_(profile), bandY_((float)bandY) {
    const float availableW = profile.width - profile.insetLeft - profile.insetRight;
    const float availableH = profile.height - profile.insetTop - profile.insetBottom;
    scale_ = fminf(availableW / 240.0f, availableH / 240.0f);
    offsetX_ = profile.insetLeft + (availableW - 240.0f * scale_) * 0.5f;
    offsetY_ = profile.insetTop + (availableH - 240.0f * scale_) * 0.5f;
  }

  const ScreenProfile &profile() const { return profile_; }
  float scale() const { return scale_; }
  float x(float value) const { return offsetX_ + value * scale_; }
  float y(float value) const { return offsetY_ + value * scale_ - bandY_; }
  float length(float value) const { return value * scale_; }

  void fillScreen(uint32_t color) { surface_.fillScreen(color); }
  void setTextDatum(uint8_t datum) { surface_.setTextDatum(datum); }
  void setTextColor(uint16_t fg) { surface_.setTextColor(fg); }
  void setTextColor(uint16_t fg, uint16_t bg) { surface_.setTextColor(fg, bg); }
  void setTextSize(uint8_t size) { surface_.setTextSize(size); }
  void drawString(const char *text, float px, float py, uint8_t font = 1) {
    selectMonoFont(font);
    surface_.drawString(text, (int32_t)x(px), (int32_t)y(py), 1);
  }
  int32_t textWidth(const char *text, uint8_t font = 1) const {
#if defined(ARDUDECK_HOST_RENDER)
    return surface_.textWidth(text, font < 2 ? 2 : font);
#else
    selectMonoFont(font);
    return surface_.textWidth(text, 1);
#endif
  }
  // Anti-aliased JetBrains Mono at a pixel size from DISPLAY_FONT_PX, blended onto what is below.
  // background < 0x10000 paints a solid box behind the glyphs; needed when drawing straight to the panel.
  void text(const char *str, float px, float py, uint8_t sizePx, uint16_t color, uint8_t datum = MC_DATUM,
            uint32_t background = 0x00FFFFFF) {
#if defined(ARDUDECK_HOST_RENDER)
    (void)background;
    surface_.smoothText(str, x(px), y(py), length(sizePx), color, datum);
#else
    const float ty = y(py), ts = length(sizePx);
    if (offBand(ty - ts * 1.2f, ty + ts * 1.2f)) return;
    if (buf_ && background >= 0x10000) {
      fasttext::draw(buf_, bufW_, bufH_, fontIndex(sizePx), str, (int32_t)lroundf(x(px)), (int32_t)lroundf(ty), datum, color);
      return;
    }
    useSmoothFont(sizePx);
    surface_.setTextDatum(datum);
    if (background < 0x10000) surface_.setTextColor(color, (uint16_t)background, true);
    else surface_.setTextColor(color);
    surface_.drawString(str, (int32_t)lroundf(x(px)), (int32_t)lroundf(y(py)));
#endif
  }
  int32_t textWidthPx(const char *str, uint8_t sizePx) {
#if defined(ARDUDECK_HOST_RENDER)
    return surface_.smoothTextWidth(str, length(sizePx));
#else
    if (buf_) return fasttext::width(fasttext::font(fontIndex(sizePx)), str);
    useSmoothFont(sizePx);
    return surface_.textWidth(str);
#endif
  }
  void drawNumber(long value, float px, float py, uint8_t font = 1) {
    selectMonoFont(font);
    surface_.drawNumber(value, (int32_t)x(px), (int32_t)y(py), 1);
  }
  void drawLine(float x0, float y0, float x1, float y1, uint32_t color) {
    surface_.drawLine(x(x0), y(y0), x(x1), y(y1), color);
  }
  void drawFastHLine(float px, float py, float width, uint32_t color) {
    surface_.drawFastHLine((int32_t)x(px), (int32_t)y(py), (int32_t)length(width), color);
  }
  void drawFastVLine(float px, float py, float height, uint32_t color) {
    surface_.drawFastVLine((int32_t)x(px), (int32_t)y(py), (int32_t)length(height), color);
  }
  void drawCircle(float px, float py, float radius, uint32_t color) {
    surface_.drawCircle((int32_t)x(px), (int32_t)y(py), (int32_t)length(radius), color);
  }
  void fillCircle(float px, float py, float radius, uint32_t color) {
    surface_.fillCircle((int32_t)x(px), (int32_t)y(py), (int32_t)length(radius), color);
  }
  void drawRoundRect(float px, float py, float width, float height, float radius, uint32_t color) {
    surface_.drawRoundRect((int32_t)x(px), (int32_t)y(py), (int32_t)length(width),
                           (int32_t)length(height), (int32_t)length(radius), color);
  }
  void fillRoundRect(float px, float py, float width, float height, float radius, uint32_t color) {
    surface_.fillRoundRect((int32_t)x(px), (int32_t)y(py), (int32_t)length(width),
                           (int32_t)length(height), (int32_t)length(radius), color);
  }
  void fillRect(float px, float py, float width, float height, uint32_t color) {
    surface_.fillRect((int32_t)x(px), (int32_t)y(py), (int32_t)length(width),
                      (int32_t)length(height), color);
  }
  void drawArc(float px, float py, float outer, float inner, int start, int end,
               uint32_t color, uint32_t background, bool smooth) {
    surface_.drawArc((int32_t)x(px), (int32_t)y(py), (int32_t)length(outer), (int32_t)length(inner),
                     start, end, color, background, smooth);
  }
  void wideLine(float x0, float y0, float x1, float y1, float width, uint32_t color) {
    if (offBand(fminf(y(y0), y(y1)) - width, fmaxf(y(y0), y(y1)) + width)) return;
#if !defined(ARDUDECK_HOST_RENDER)
    if (buf_) {
      capsule(x(x0), y(y0), x(x1), y(y1), length(width) * 0.5f, (uint16_t)color);
      return;
    }
#endif
    surface_.drawWideLine(x(x0), y(y0), x(x1), y(y1), length(width), color, 0x00FFFFFF);
  }
  void disc(float px, float py, float radius, uint32_t color) {
    if (offBand(y(py) - length(radius) - 1, y(py) + length(radius) + 1)) return;
    surface_.fillSmoothCircle((int32_t)lroundf(x(px)), (int32_t)lroundf(y(py)), (int32_t)lroundf(length(radius)), color, 0x00FFFFFF);
  }
  void roundBox(float px, float py, float width, float height, float radius, uint32_t color) {
    if (offBand(y(py) - 1, y(py) + length(height) + 1)) return;
    surface_.fillSmoothRoundRect((int32_t)lroundf(x(px)), (int32_t)lroundf(y(py)), (int32_t)lroundf(length(width)),
                                 (int32_t)lroundf(length(height)), (int32_t)lroundf(length(radius)), color, 0x00FFFFFF);
  }
  // Fills every pixel from fn(designX, designY) -> 0xRRGGBB. A 4x4 ordered dither hides the
  // banding that a smooth gradient shows on a 16-bit panel. fn returns 0xFFFFFFFF to leave a pixel.
  template <typename Shade> void shade(Shade fn) {
    static const uint8_t bayer[16] = {0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5};
    const int w = surface_.width(), h = surface_.height();
    const float inv = 1.0f / scale_;
    for (int yy = 0; yy < h; ++yy) {
      const int sy = yy + (int)bandY_;
      const float dy = (sy + 0.5f - offsetY_) * inv;
      for (int xx = 0; xx < w; ++xx) {
        const uint32_t rgb = fn((xx + 0.5f - offsetX_) * inv, dy);
        if (rgb == 0xFFFFFFFFu) continue;
        const float d = (bayer[(sy & 3) * 4 + (xx & 3)] + 0.5f) / 16.0f;
        const int r = (int)fminf(31.0f, ((rgb >> 16) & 255) * (31.0f / 255.0f) + d);
        const int g = (int)fminf(63.0f, ((rgb >> 8) & 255) * (63.0f / 255.0f) + d);
        const int b = (int)fminf(31.0f, (rgb & 255) * (31.0f / 255.0f) + d);
        surface_.drawPixel(xx, yy, (uint16_t)((r << 11) | (g << 5) | b));
      }
    }
  }

  // Anti-aliased ring segment centred on (px, py), blended onto the pixels below.
  // Angles are degrees, 0 at 12 o'clock, clockwise.
  void ring(float px, float py, float outer, float inner, float a0, float a1, uint32_t color, bool roundEnds = false) {
    const float span = a1 - a0;
    // A non-finite or runaway angle would keep the quarter-turn loop below going forever.
    if (!(span > 0.0f) || !(fabsf(a0) < 7200.0f) || !(span < 7200.0f)) return;
#if defined(ARDUDECK_HOST_RENDER)
    int s = (int)lroundf(a0) + 180, e = (int)lroundf(a1) + 180;
    while (s < 0) { s += 360; e += 360; }
    while (s >= 360) { s -= 360; e -= 360; }
    if (e - s >= 360) { s = 0; e = 360; }
    surface_.drawSmoothArc((int32_t)lroundf(x(px)), (int32_t)lroundf(y(py)), (int32_t)lroundf(length(outer)),
                           (int32_t)lroundf(length(inner)), s, e, color, 0x00FFFFFF, roundEnds);
#else
    const float cx = x(px), cy = y(py), ro = length(outer), ri = length(inner);
    const bool full = span >= 359.99f;
    // Angular edges as unit rays; a pixel's signed distance to each ray gives exact AA at the ends.
    const float r0 = a0 * 0.0174533f, r1 = a1 * 0.0174533f;
    const float ax = sinf(r0), ay = -cosf(r0), bx = sinf(r1), by = -cosf(r1);
    const bool wide = span > 180.0f;
    const int w = surface_.width(), h = surface_.height();
    // Bounding box of the arc: its four corner points plus every compass extreme inside the span.
    float bx0 = cx - ro - 1.0f, bx1 = cx + ro + 1.0f, by0 = cy - ro - 1.0f, by1 = cy + ro + 1.0f;
    if (!full) {
      bx0 = by0 = 1e9f; bx1 = by1 = -1e9f;
      const auto grow = [&](float ux, float uy, float rr) {
        bx0 = minF(bx0, cx + ux * rr); bx1 = maxF(bx1, cx + ux * rr);
        by0 = minF(by0, cy + uy * rr); by1 = maxF(by1, cy + uy * rr);
      };
      grow(ax, ay, ro); grow(ax, ay, ri); grow(bx, by, ro); grow(bx, by, ri);
      float start = fmodf(a0, 90.0f);
      float q = a0 - (start < 0.0f ? start + 90.0f : start) + 90.0f;
      if (fmodf(a0, 90.0f) == 0.0f) q = a0;
      for (; q <= a1; q += 90.0f) {
        const float qr = q * 0.0174533f;
        grow(sinf(qr), -cosf(qr), ro);
      }
      bx0 -= 1.5f; by0 -= 1.5f; bx1 += 1.5f; by1 += 1.5f;
    }
    const int y0 = (int)maxF(0.0f, floorf(by0)), y1 = (int)minF(h - 1.0f, ceilf(by1));
    const int clipX0 = (int)maxF(0.0f, floorf(bx0)), clipX1 = (int)minF(w - 1.0f, ceilf(bx1));
    const float invTwoRo = 0.5f / ro, invTwoRi = ri > 1.0f ? 0.5f / ri : 0.0f;
    const float roSq = (ro + 0.5f) * (ro + 0.5f), riSq = ri > 0.5f ? (ri - 0.5f) * (ri - 0.5f) : -1.0f;
    for (int yy = y0; yy <= y1; ++yy) {
      const float dy = yy - cy, dy2 = dy * dy;
      const float outerSq = (ro + 1.0f) * (ro + 1.0f) - dy2;
      if (outerSq <= 0.0f) continue;
      const float xo = fastSqrt(outerSq);
      const float innerSq = (ri - 1.0f) * (ri - 1.0f) - dy2;
      const float xi = (ri > 1.0f && innerSq > 0.0f) ? fastSqrt(innerSq) : -1.0f;
      const float fo = (ro - 0.5f) * (ro - 0.5f) - dy2;
      const float xo2 = fo > 0.0f ? fastSqrt(fo) : -1.0f;
      const float fi = (ri + 0.5f) * (ri + 0.5f) - dy2;
      const float xi2 = (ri > 0.0f && fi > 0.0f) ? fastSqrt(fi) : 0.0f;
      for (int side = 0; side < 2; ++side) {
        int xa, xb;
        if (xi < 0.0f) {
          if (side) break;
          xa = floorInt(cx - xo); xb = ceilInt(cx + xo);
        } else if (!side) {
          xa = floorInt(cx - xo); xb = ceilInt(cx - xi);
        } else {
          xa = floorInt(cx + xi); xb = ceilInt(cx + xo);
        }
        if (xa < clipX0) xa = clipX0;
        if (xb > clipX1) xb = clipX1;
        if (xa > xb) continue;
        // Pixels fully inside (radially and between both edge rays) form up to two runs per row segment.
        int runA0 = 1, runA1 = 0, runB0 = 1, runB1 = 0;
        {
          if (xo2 > 0.0f) {
            float lo, hi;
            if (xi < 0.0f && xi2 <= 0.0f) { lo = -xo2; hi = xo2; }
            else if (!side) { lo = -xo2; hi = -xi2; }
            else { lo = xi2; hi = xo2; }
            // Half-line where k * dx + m >= 0.5, as [l, h] in dx.
            const auto half = [](float k, float m, float &l, float &h) {
              if (fabsf(k) < 1e-6f) { if (m >= 0.5f) { l = -1e9f; h = 1e9f; } else { l = 1e9f; h = -1e9f; } }
              else if (k > 0.0f) { l = (0.5f - m) / k; h = 1e9f; }
              else { l = -1e9f; h = (0.5f - m) / k; }
            };
            float l1 = lo, h1 = hi, l2 = 1e9f, h2 = -1e9f;
            if (!full) {
              float al, ah, bl, bh;
              half(-ay, ax * dy, al, ah);
              half(by, -dy * bx, bl, bh);
              if (!wide) { l1 = maxF(lo, maxF(al, bl)); h1 = minF(hi, minF(ah, bh)); }
              else { l1 = maxF(lo, al); h1 = minF(hi, ah); l2 = maxF(lo, bl); h2 = minF(hi, bh); }
            }
            runA0 = l1 > -1e8f ? ceilInt(cx + l1) : -100000; runA1 = h1 < 1e8f ? floorInt(cx + h1) : 100000;
            runB0 = l2 < 1e8f ? (l2 > -1e8f ? ceilInt(cx + l2) : -100000) : 100000;
            runB1 = h2 > -1e8f ? (h2 < 1e8f ? floorInt(cx + h2) : 100000) : -100000;
            if (runB0 <= runB1 && runA0 <= runA1 && runB0 <= runA1 && runA0 <= runB1) {
              runA0 = runA0 < runB0 ? runA0 : runB0; runA1 = runA1 > runB1 ? runA1 : runB1; runB0 = 1; runB1 = 0;
            }
            if (runB0 <= runB1 && (runA0 > runA1 || runB0 < runA0)) {
              int t0 = runA0, t1 = runA1; runA0 = runB0; runA1 = runB1; runB0 = t0; runB1 = t1;
            }
          }
        }
        for (int xx = xa; xx <= xb; ++xx) {
          if (xx >= runA0 && xx <= runA1) {
            const int e = runA1 < xb ? runA1 : xb;
            surface_.drawFastHLine(xx, yy, e - xx + 1, color);
            xx = e;
            continue;
          }
          if (xx >= runB0 && xx <= runB1) {
            const int e = runB1 < xb ? runB1 : xb;
            surface_.drawFastHLine(xx, yy, e - xx + 1, color);
            xx = e;
            continue;
          }
          const float dx = xx - cx, dSq = dx * dx + dy * dy;
          if (dSq >= roSq || (riSq >= 0.0f && dSq <= riSq)) continue;
          // Near an edge of radius R, |p| is R + (|p|^2 - R^2) / 2R to well under a hundredth of a pixel.
          const float dOut = ro + (dSq - ro * ro) * invTwoRo;
          const float dIn = ri > 1.0f ? ri + (dSq - ri * ri) * invTwoRi : sqrtf(dSq);
          float cov = minF(1.0f, ro + 0.5f - dOut) * minF(1.0f, dIn - (ri - 0.5f));
          if (!full) {
            const float ea = minF(1.0f, maxF(0.0f, ax * dy - ay * dx + 0.5f));
            const float eb = minF(1.0f, maxF(0.0f, dx * by - dy * bx + 0.5f));
            cov *= wide ? maxF(ea, eb) : minF(ea, eb);
          }
          if (cov <= 0.004f) continue;
          if (cov >= 0.996f) surface_.drawPixel(xx, yy, color);
          else if (buf_) {
            uint16_t &dst = buf_[yy * bufW_ + xx];
            dst = fasttext::swap16(fasttext::blend((uint8_t)(cov * 255.0f), color, fasttext::swap16(dst)));
          } else surface_.drawPixel(xx, yy, color, (uint8_t)(cov * 255.0f), 0x00FFFFFF);
        }
      }
    }
    if (roundEnds && !full) {
      const float rm = (outer + inner) * 0.5f, rc = (outer - inner) * 0.5f;
      for (float a : {a0, a1}) {
        const float r = a * 0.0174533f;
        disc(px + sinf(r) * rm, py - cosf(r) * rm, rc, color);
      }
    }
#endif
  }
  void fillTriangle(float x1, float y1, float x2, float y2, float x3, float y3, uint32_t color) {
    if (offBand(fminf(y(y1), fminf(y(y2), y(y3))) - 1, fmaxf(y(y1), fmaxf(y(y2), y(y3))) + 1)) return;
    surface_.fillTriangle(x(x1), y(y1), x(x2), y(y2), x(x3), y(y3), color);
  }

 // Direct access to a 16-bit sprite's pixels (byte-swapped RGB565) for the fast text and ring paths.
  void useBuffer(uint16_t *buffer, int width, int height) { buf_ = buffer; bufW_ = width; bufH_ = height; }

 private:
  static inline float minF(float a, float b) { return a < b ? a : b; }
  static inline float maxF(float a, float b) { return a > b ? a : b; }
  static int floorInt(float v) { const int i = (int)v; return v < (float)i ? i - 1 : i; }
  static int ceilInt(float v) { const int i = (int)v; return v > (float)i ? i + 1 : i; }
  // sqrt from the bit-trick reciprocal root with two Newton steps: about 1e-6 relative error.
  static float fastSqrt(float v) {
    if (v <= 0.0f) return 0.0f;
    union { float f; uint32_t u; } c = {v};
    c.u = 0x5f3759dfu - (c.u >> 1);
    float y = c.f;
    y = y * (1.5f - 0.5f * v * y * y);
    y = y * (1.5f - 0.5f * v * y * y);
    y = y * (1.5f - 0.5f * v * y * y);
    return v * y;
  }
#if !defined(ARDUDECK_HOST_RENDER)
  // Round-capped thick line, anti-aliased by distance to the segment, blended into buf_.
  void capsule(float ax, float ay, float bx, float by, float r, uint16_t color) {
    const float vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy;
    const float inv = len2 > 1e-6f ? 1.0f / len2 : 0.0f;
    const float rOut = r + 0.5f, rOutSq = rOut * rOut, rIn = r - 0.5f, rInSq = rIn > 0.0f ? rIn * rIn : -1.0f;
    int x0 = (int)floorf(fminf(ax, bx) - rOut), x1 = (int)ceilf(fmaxf(ax, bx) + rOut);
    int y0 = (int)floorf(fminf(ay, by) - rOut), y1 = (int)ceilf(fmaxf(ay, by) + rOut);
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > bufW_ - 1) x1 = bufW_ - 1;
    if (y1 > bufH_ - 1) y1 = bufH_ - 1;
    const uint16_t solid = fasttext::swap16(color);
    for (int yy = y0; yy <= y1; ++yy) {
      uint16_t *line = buf_ + yy * bufW_;
      const float py = yy - ay;
      for (int xx = x0; xx <= x1; ++xx) {
        const float px = xx - ax;
        float t = (px * vx + py * vy) * inv;
        t = t < 0.0f ? 0.0f : (t > 1.0f ? 1.0f : t);
        const float dx = px - vx * t, dy = py - vy * t, dSq = dx * dx + dy * dy;
        if (dSq >= rOutSq) continue;
        if (dSq <= rInSq) { line[xx] = solid; continue; }
        float cov = rOut - sqrtf(dSq);
        if (cov > 1.0f) cov = 1.0f;
        if (rIn < 0.0f) cov *= r * 2.0f > 1.0f ? 1.0f : r * 2.0f;
        if (cov <= 0.004f) continue;
        line[xx] = fasttext::swap16(fasttext::blend((uint8_t)(cov * 255.0f), color, fasttext::swap16(line[xx])));
      }
    }
  }
#endif
  uint16_t *buf_ = nullptr;
  int bufW_ = 0, bufH_ = 0;
  // True when a screen-space row range lies wholly outside the rows this surface holds.
  bool offBand(float top, float bottom) const { return bottom < -1.0f || top > surface_.height() + 1.0f; }
#if !defined(ARDUDECK_HOST_RENDER)
  struct LoadedFont { TFT_eSPI *surface; const uint8_t *font; };
  static LoadedFont &loadedSlot(TFT_eSPI &surface) {
    static LoadedFont slots[4] = {};
    for (auto &slot : slots) if (slot.surface == &surface) return slot;
    for (auto &slot : slots) if (!slot.surface) { slot.surface = &surface; return slot; }
    return slots[1];
  }
  uint8_t fontIndex(uint8_t sizePx) const {
    uint8_t best = 0;
    const float want = sizePx * scale_;
    for (uint8_t i = 1; i < DISPLAY_FONT_COUNT; ++i)
      if (fabsf(DISPLAY_FONT_PX[i] - want) < fabsf(DISPLAY_FONT_PX[best] - want)) best = i;
    return best;
  }
  void useSmoothFont(uint8_t sizePx) const {
    uint8_t best = 0;
    const float want = sizePx * scale_;
    for (uint8_t i = 1; i < DISPLAY_FONT_COUNT; ++i)
      if (fabsf(DISPLAY_FONT_PX[i] - want) < fabsf(DISPLAY_FONT_PX[best] - want)) best = i;
    LoadedFont &slot = loadedSlot(surface_);
    if (slot.font == DISPLAY_FONTS[best] && surface_.fontLoaded) return;
    if (surface_.fontLoaded) surface_.unloadFont();
    surface_.loadFont(DISPLAY_FONTS[best]);
    slot.font = DISPLAY_FONTS[best];
  }
#endif
  void selectMonoFont(uint8_t size) const {
#if !defined(ARDUDECK_HOST_RENDER)
    if (surface_.fontLoaded) {
      surface_.unloadFont();
      loadedSlot(surface_).font = nullptr;
    }
#endif
#if defined(ARDUDECK_HOST_RENDER)
    surface_.setDisplayFont(size < 2 ? 2 : size);
#else
    if (size >= 7) surface_.setFreeFont(&FreeMonoBold24pt7b);
    else if (size >= 4) surface_.setFreeFont(&FreeMonoBold18pt7b);
    else surface_.setFreeFont(&FreeMonoBold12pt7b);
#endif
  }

  TFT_eSPI &surface_;
  const ScreenProfile &profile_;
  float scale_ = 1.0f;
  float offsetX_ = 0.0f;
  float offsetY_ = 0.0f;
  float bandY_ = 0.0f;
};
