#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

extern int32_t ardudeckTftSpiFrequency;

#ifdef __cplusplus
}
#endif

// On the C3, TFT_eSPI asks for SPI port 1, which the chip's header answers with address 0. There is only one usable port.
#if !defined(__ASSEMBLER__) && __has_include(<soc/soc.h>)
#include <sdkconfig.h>
#if CONFIG_IDF_TARGET_ESP32C3
#include <soc/soc.h>
#undef REG_SPI_BASE
#define REG_SPI_BASE(i) (DR_REG_SPI2_BASE)
#endif
#endif
