#pragma once
// Commands over Wi-Fi: AES-256-GCM with a key the board only takes and tells over USB, and a one-time number against replays.
#include <Arduino.h>
#include <Preferences.h>
#include <esp_random.h>
#include <mbedtls/gcm.h>
#include <mbedtls/sha256.h>

namespace sealed {

static const size_t KEY_LEN = 32, BOX_IV_LEN = 12, BOX_TAG_LEN = 16, NONCE_LEN = 16;
static const uint32_t NONCE_MS = 10000;

static uint8_t key[KEY_LEN];
static bool hasKey = false;
static char keyId[17] = "";
static uint8_t nonce[NONCE_LEN];
static uint32_t nonceAtMs = 0;
static bool nonceOpen = false;

inline void toHex(const uint8_t *from, size_t bytes, char *out) {
  for (size_t i = 0; i < bytes; ++i) sprintf(out + i * 2, "%02x", from[i]);
  out[bytes * 2] = '\0';
}

inline bool fromHex(const char *from, uint8_t *out, size_t bytes) {
  if (strlen(from) != bytes * 2) return false;
  for (size_t i = 0; i < bytes; ++i) {
    if (!isxdigit((uint8_t)from[i * 2]) || !isxdigit((uint8_t)from[i * 2 + 1])) return false;
    const char pair[3] = {from[i * 2], from[i * 2 + 1], '\0'};
    out[i] = (uint8_t)strtoul(pair, nullptr, 16);
  }
  return true;
}

inline void useKey() {
  uint8_t hash[32];
  mbedtls_sha256(key, KEY_LEN, hash, 0);
  toHex(hash, 8, keyId);
  hasKey = true;
}

inline void begin(Preferences &store) {
  if (store.isKey("netKey") && store.getBytes("netKey", key, KEY_LEN) == KEY_LEN) useKey();
}

/** USB only. The first key stays, so every computer the board is plugged into gets the same one. */
inline bool takeKey(Preferences &store, const char *offered, char *out) {
  if (!hasKey) {
    if (!fromHex(offered, key, KEY_LEN)) return false;
    if (store.putBytes("netKey", key, KEY_LEN) != KEY_LEN) return false;
    useKey();
  }
  toHex(key, KEY_LEN, out);
  return true;
}

/** The number the next command has to be sealed with. Asking again does not replace one that is still good. */
inline void currentNonce(char *out) {
  if (!nonceOpen || millis() - nonceAtMs > NONCE_MS / 2) {
    esp_fill_random(nonce, NONCE_LEN);
    nonceAtMs = millis();
    nonceOpen = true;
  }
  toHex(nonce, NONCE_LEN, out);
}

/** Opens iv + tag + text in place and ends the text with a zero. The number is used up by a good command only. */
inline char *open(uint8_t *box, size_t length) {
  if (!hasKey || !nonceOpen || millis() - nonceAtMs > NONCE_MS || length <= BOX_IV_LEN + BOX_TAG_LEN) return nullptr;
  uint8_t *text = box + BOX_IV_LEN + BOX_TAG_LEN;
  const size_t size = length - BOX_IV_LEN - BOX_TAG_LEN;
  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  int bad = mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key, KEY_LEN * 8);
  if (!bad) bad = mbedtls_gcm_auth_decrypt(&gcm, size, box, BOX_IV_LEN, nonce, NONCE_LEN, box + BOX_IV_LEN, BOX_TAG_LEN, text, text);
  mbedtls_gcm_free(&gcm);
  if (bad) return nullptr;
  nonceOpen = false;
  text[size] = '\0';
  return (char *)text;
}

}  // namespace sealed
