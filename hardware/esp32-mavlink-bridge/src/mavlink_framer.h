#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Finds whole MAVLink v1 and v2 frames in a byte stream, for any dialect. Only HEARTBEAT has its checksum
// verified (its seed is known without message definitions); everything else is passed on untouched.

struct Heartbeat {
  uint8_t sysid, compid, type, autopilot;
};

class MavlinkFramer {
 public:
  static const size_t MAX_FRAME = 280;

  void reset() { len_ = 0; synced_ = false; }

  /** Calls onFrame(bytes, length, heartbeat or nullptr) for each frame completed by these bytes. */
  template <typename F>
  void feed(const uint8_t *data, size_t n, F onFrame) {
    for (size_t i = 0; i < n; ++i) {
      buf_[len_++] = data[i];
      drain(onFrame);
    }
  }

  static bool parseHeartbeat(const uint8_t *f, size_t len, Heartbeat &out) {
    const bool v2 = f[0] == 0xFD;
    const size_t head = v2 ? 10 : 6;
    const uint8_t payload = f[1];
    if (payload < 5 || payload > 9 || len < head + payload + 2) return false;
    if (v2 ? (f[7] || f[8] || f[9]) : f[5]) return false;
    uint16_t crc = 0xFFFF;
    for (size_t i = 1; i < head + payload; ++i) crcAdd(crc, f[i]);
    crcAdd(crc, 50);
    if (f[head + payload] != (crc & 0xFF) || f[head + payload + 1] != (crc >> 8)) return false;
    out = {f[v2 ? 5 : 3], f[v2 ? 6 : 4], f[head + 4], (uint8_t)(payload > 5 ? f[head + 5] : 0)};
    return true;
  }

 private:
  uint8_t buf_[MAX_FRAME + 1];
  size_t len_ = 0;
  bool synced_ = false;

  static void crcAdd(uint16_t &crc, uint8_t b) {
    uint8_t t = b ^ (uint8_t)(crc & 0xFF);
    t ^= t << 4;
    crc = (crc >> 8) ^ ((uint16_t)t << 8) ^ ((uint16_t)t << 3) ^ (t >> 4);
  }

  static bool isMagic(uint8_t b) { return b == 0xFD || b == 0xFE; }

  void drop(size_t n) {
    len_ -= n;
    memmove(buf_, buf_ + n, len_);
  }

  /** Frame length from the header, 0 while the header is incomplete, -1 when it cannot be a frame. */
  int frameLength() const {
    if (!isMagic(buf_[0])) return -1;
    if (buf_[0] == 0xFE) return len_ < 2 ? 0 : 8 + buf_[1];
    if (len_ < 3) return 0;
    if (buf_[2] & ~1) return -1;  // only the signing flag is defined
    return 12 + buf_[1] + (buf_[2] & 1 ? 13 : 0);
  }

  template <typename F>
  void drain(F &onFrame) {
    while (len_) {
      const int need = frameLength();
      if (need == 0) return;
      if (need < 0) { synced_ = false; drop(1); continue; }
      if (len_ < (size_t)need) return;
      Heartbeat hb;
      const bool beat = parseHeartbeat(buf_, need, hb);
      // A start byte can also occur inside a message. After lost bytes a frame only counts once another one
      // follows directly behind it, or its checksum proves it.
      if (!synced_ && !beat) {
        if (len_ == (size_t)need) return;
        if (!isMagic(buf_[need])) { drop(1); continue; }
      }
      synced_ = true;
      onFrame((const uint8_t *)buf_, (size_t)need, beat ? &hb : nullptr);
      drop(need);
    }
  }
};
