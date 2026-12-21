#pragma once
#include <stdint.h>

// Page scenes compiled from the desktop preview art by tools/make-pages.py.
namespace scene {
enum Type : uint8_t { T_LAYER, T_GB, T_GE, T_LINE, T_POLY, T_PLINE, T_ARC, T_CIRC, T_RRECT, T_TEXT };
enum Flag : uint8_t { F_ROUND = 1, F_HIDDEN = 2, F_UPRIGHT = 4 };
static constexpr uint32_t NONE = 0xFFFFFFFFu;

struct Layer { uint32_t offset; uint8_t y0, y1; };
struct GlyphBits { uint32_t offset; uint8_t w, h; int8_t dx, dy; };
/** Four quarter-pixel positions per glyph, like the browser places text. */
struct Glyph { uint16_t code; float advance; GlyphBits at[4]; };
struct Kern { uint16_t a, b; float dx; };
struct Font { float size, central, space; uint16_t first, count, kernFirst, kernCount; uint8_t sans; };
struct Node {
  Type type; uint8_t key, flags, font, opacity, fillOpacity, strokeOpacity;
  uint32_t fill, stroke;
  float width;
  float v[5];
  uint16_t index, count;
  const char *text;
};
struct Page { uint16_t first, count; };
}  // namespace scene
