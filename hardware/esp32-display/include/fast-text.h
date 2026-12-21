#pragma once
// Anti-aliased text straight into a 16-bit sprite buffer from the .vlw fonts in display-fonts.h.
// Metrics and placement follow TFT_eSPI's smooth font code, so layouts match it, but each font is
// parsed once and glyphs are blended in place instead of through per-pixel calls and bus locks.

#include <stdint.h>
#include <stdlib.h>
#include "display-fonts.h"

namespace fasttext {

struct Glyph { uint16_t code; uint8_t h, w, adv; int16_t dy; int8_t dx; uint32_t bitmap; };
struct Font { const uint8_t *data; uint16_t count; int16_t maxAscent, maxDescent, yAdvance, spaceWidth; Glyph *glyphs; };

inline uint32_t be32(const uint8_t *p) { return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3]; }

inline Font &font(uint8_t index) {
  static Font fonts[DISPLAY_FONT_COUNT] = {};
  Font &f = fonts[index];
  if (f.glyphs) return f;
  const uint8_t *d = DISPLAY_FONTS[index];
  f.data = d;
  f.count = (uint16_t)be32(d);
  const int16_t ascent = (int16_t)be32(d + 16), descent = (int16_t)be32(d + 20);
  f.maxAscent = ascent;
  f.maxDescent = descent;
  f.glyphs = (Glyph *)malloc(sizeof(Glyph) * f.count);
  uint32_t bitmap = 24 + (uint32_t)f.count * 28;
  for (uint16_t i = 0; i < f.count; ++i) {
    const uint8_t *g = d + 24 + i * 28;
    Glyph &gl = f.glyphs[i];
    gl.code = (uint16_t)be32(g);
    gl.h = (uint8_t)be32(g + 4);
    gl.w = (uint8_t)be32(g + 8);
    gl.adv = (uint8_t)be32(g + 12);
    gl.dy = (int16_t)be32(g + 16);
    gl.dx = (int8_t)be32(g + 20);
    gl.bitmap = bitmap;
    bitmap += (uint32_t)gl.w * gl.h;
    if ((int16_t)gl.h - gl.dy > f.maxDescent &&
        ((gl.code > 0x20 && gl.code < 0xA0 && gl.code != 0x7F) || gl.code > 0xFF))
      f.maxDescent = gl.h - gl.dy;
  }
  f.yAdvance = f.maxAscent + f.maxDescent;
  f.spaceWidth = (ascent + descent) * 2 / 7;
  return f;
}

inline const Glyph *find(const Font &f, uint16_t code) {
  for (uint16_t i = 0; i < f.count; ++i) if (f.glyphs[i].code == code) return &f.glyphs[i];
  return nullptr;
}

inline uint16_t nextCode(const char *&s) {
  const uint8_t c = (uint8_t)*s++;
  if (c < 0x80) return c;
  if ((c & 0xE0) == 0xC0 && *s) return (uint16_t)(((c & 0x1F) << 6) | ((uint8_t)*s++ & 0x3F));
  if ((c & 0xF0) == 0xE0 && s[0] && s[1]) {
    const uint16_t v = (uint16_t)(((c & 0x0F) << 12) | (((uint8_t)s[0] & 0x3F) << 6) | ((uint8_t)s[1] & 0x3F));
    s += 2;
    return v;
  }
  return '?';
}

inline int32_t width(const Font &f, const char *s) {
  int32_t w = 0;
  while (*s) {
    const uint16_t code = nextCode(s);
    if (code == 0x20) { w += f.spaceWidth; continue; }
    const Glyph *g = find(f, code);
    if (!g) { w += f.spaceWidth + 1; continue; }
    if (w == 0 && g->dx < 0) w -= g->dx;
    w += *s ? g->adv : g->dx + g->w;
  }
  return w;
}

inline uint16_t swap16(uint16_t v) { return (uint16_t)((v << 8) | (v >> 8)); }

inline uint16_t blend(uint8_t a, uint16_t fg, uint16_t bg) {
  const uint32_t rxb = bg & 0xF81F, fxb = fg & 0xF81F;
  const uint32_t xg = bg & 0x07E0, fgg = fg & 0x07E0;
  const uint16_t al = (uint16_t)((a + 4) >> 3), ag = (uint16_t)((a + 2) >> 2);
  const uint32_t rb = (rxb + (((fxb - rxb) * al) >> 5)) & 0xF81F;
  const uint32_t g = (xg + (((fgg - xg) * ag) >> 6)) & 0x07E0;
  return (uint16_t)(rb | g);
}

// Draws with the TFT_eSPI datum rules. buf holds w x h byte-swapped RGB565 pixels.
inline void draw(uint16_t *buf, int w, int h, uint8_t fontIndex, const char *str, int32_t x, int32_t y,
                 uint8_t datum, uint16_t color) {
  const Font &f = font(fontIndex);
  const int32_t cw = width(f, str), ch = f.yAdvance, base = f.maxAscent;
  switch (datum) {
    case 1: x -= cw / 2; break;
    case 2: x -= cw; break;
    case 3: y -= ch / 2; break;
    case 4: x -= cw / 2; y -= ch / 2; break;
    case 5: x -= cw; y -= ch / 2; break;
    case 6: y -= ch; break;
    case 7: x -= cw / 2; y -= ch; break;
    case 8: x -= cw; y -= ch; break;
    case 9: y -= base; break;
    case 10: x -= cw / 2; y -= base; break;
    case 11: x -= cw; y -= base; break;
    default: break;
  }
  if (y > h || y + ch < 0) return;
  const uint16_t fgSwapped = swap16(color);
  int32_t cursor = x;
  const char *s = str;
  while (*s) {
    const uint16_t code = nextCode(s);
    if (code == 0x20) { cursor += f.spaceWidth; continue; }
    const Glyph *g = find(f, code);
    if (!g) { cursor += f.spaceWidth + 1; continue; }
    if (cursor == 0) cursor -= g->dx;
    const int32_t gx = cursor + g->dx, gy = y + f.maxAscent - g->dy;
    const uint8_t *bits = f.data + g->bitmap;
    for (int32_t row = 0; row < g->h; ++row) {
      const int32_t py = gy + row;
      if (py < 0 || py >= h) continue;
      uint16_t *line = buf + py * w;
      const uint8_t *src = bits + row * g->w;
      for (int32_t col = 0; col < g->w; ++col) {
        const uint8_t a = src[col];
        if (!a) continue;
        const int32_t px = gx + col;
        if (px < 0 || px >= w) continue;
        line[px] = a == 0xFF ? fgSwapped : swap16(blend(a, color, swap16(line[px])));
      }
    }
    cursor += g->adv;
  }
}

}  // namespace fasttext
