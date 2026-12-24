#pragma once
#include <driver/spi_master.h>
#include <stddef.h>
#include <stdint.h>

/** Screen chips. Size and look are set per screen, so one driver serves every module with that chip. */
enum PanelChip : uint8_t { GC9A01, ILI9341, ST7789, ST7796, ST7735, PANEL_CHIPS };
extern const char *const PANEL_CHIP_IDS[PANEL_CHIPS];

static const int MAX_SCREENS = 3;  // besides the HUD
static const int STRIP_ROWS = 20;

struct PanelConfig {
  PanelChip chip = GC9A01;
  uint16_t width = 240, height = 240;  // as built, before rotation
  int8_t cs = -1;                      // -1: module without CS, only possible as the single screen
  uint8_t rotation = 0;                // quarter turns clockwise the module is mounted at, seen from the front
  bool flipH = false, flipV = false;   // mirror image for a combiner glass
  bool invert = false, swapRB = false; // against the chip's usual setting, for odd modules
  uint8_t mhz = 40;
  uint8_t dx = 0, dy = 0;              // where the glass starts in the chip's memory, upright; some ST7735 modules need 2 and 1
};

/** The wires a group of screens shares, with two strips: one is sent while the next one is drawn. */
class PanelBus {
 public:
  /** Opens the bus and resets its screens. */
  bool begin(spi_host_device_t host, int sck, int mosi, int dc, int rst, int maxWidth);
  /** The strip to draw into now. */
  uint16_t *strip() { return strips_[next_]; }
  /** Until nothing is being sent any more. */
  void wait();

 private:
  friend class Panel;
  spi_host_device_t host_;
  int dc_ = -1;
  uint16_t *strips_[2] = {};
  uint8_t next_ = 0;
  spi_transaction_t sending_;
  spi_device_handle_t sendingTo_ = nullptr;
};

class Panel {
 public:
  bool begin(PanelBus &bus, const PanelConfig &config);
  /** Takes over rotation, mirror image, colours and offsets while the screen runs. The rest needs a new start. */
  void adjust(const PanelConfig &config);
  int width() const { return config_.rotation & 1 ? config_.height : config_.width; }
  int height() const { return config_.rotation & 1 ? config_.width : config_.height; }
  /** Sends these columns of the bus's current strip in the background and turns to the other one. The strip is used up. */
  void push(int top, int rows, int left, int columns);
  const PanelConfig &config() const { return config_; }

 private:
  PanelConfig config_;
  PanelBus *bus_ = nullptr;
  spi_device_handle_t device_ = nullptr;
  int offsetX_ = 0, offsetY_ = 0;
  void command(uint8_t code, const uint8_t *data = nullptr, size_t len = 0);
  void run(const uint8_t *list, size_t size);
};
