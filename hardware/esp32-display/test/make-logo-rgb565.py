#!/usr/bin/env python3
"""Key the supplied navy logo background to the firmware face and embed RGB565."""
from pathlib import Path
import sys
from PIL import Image

if len(sys.argv) != 2:
    raise SystemExit("usage: make-logo-rgb565.py /path/to/ardudeck-logo.png")
source_path = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / "src" / "display-logo.h"
base = Image.open(source_path).convert("RGBA")
key = base.getpixel((0, 0))[:3]
pixels = base.load()
for y in range(base.height):
    for x in range(base.width):
        r, g, b, _ = pixels[x, y]
        if max(abs(r - key[0]), abs(g - key[1]), abs(b - key[2])) <= 12:
            pixels[x, y] = (r, g, b, 0)

logo = base.resize((120, 94), Image.Resampling.LANCZOS)
face = (18, 20, 26)
background = Image.new("RGBA", logo.size, face + (255,))
logo = Image.alpha_composite(background, logo).convert("RGB")

def pack(rgb):
    r, g, b = rgb
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)

values = [pack(pixel) for pixel in logo.getdata()]
with output.open("w") as f:
    f.write("#pragma once\n#include <stdint.h>\n#include <pgmspace.h>\n")
    f.write("static const uint16_t ardudeckLogoRgb565[120 * 94] PROGMEM = {\n")
    for i in range(0, len(values), 12):
        f.write(",".join(f"0x{v:04x}" for v in values[i:i + 12]))
        f.write(",\n" if i + 12 < len(values) else "\n")
    f.write("};\n")
print(output)
