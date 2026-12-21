// Renders every page with the board's own drawing code into PPM files: c++ -O2 -std=c++17 test/render-scene.cpp && ./a.out <dir>
#include <cstdint>
#include <cstdlib>
#include <string>
#include "../src/scene.h"
#include "../src/scene-binders.inc"
int main(int argc, char **argv) {
  static uint16_t px[240 * 240];
  const PageData d = samplePageData();
  for (int page = 0; page < binders::PAGE_COUNT; ++page) {
    memset(px, 0, sizeof(px));
    const int step = 30;
    for (int top = 0; top < 240; top += step) {
      const scene::Target t = {px + top * 240, 240, step, top, &scene::scratch[0]};
      bindPage(page, d); scene::drawPage(t, page); scene::layer(t, baked::BADGE_LAYER + baked::OK_WIFI);
    }
    FILE *f = fopen((std::string(argv[1]) + "/page-" + (page < 10 ? "0" : "") + std::to_string(page) + ".ppm").c_str(), "wb");
    fprintf(f, "P6 240 240 255\n");
    for (uint16_t v : px) { v = scene::swap16(v); const uint8_t c[3] = {(uint8_t)((v >> 11) * 255 / 31), (uint8_t)(((v >> 5) & 63) * 255 / 63), (uint8_t)((v & 31) * 255 / 31)}; fwrite(c, 1, 3, f); }
    fclose(f);
  }
}
