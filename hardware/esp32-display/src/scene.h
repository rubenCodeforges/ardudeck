#pragma once
// Draws the compiled page scenes into a band of byte-swapped RGB565. No Arduino calls, so the same
// code runs on the host for the preview comparison.
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "raster.h"
#include "scene-types.h"
#include "../include/baked-pages.h"

namespace scene {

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
