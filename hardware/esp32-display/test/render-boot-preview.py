#!/usr/bin/env python3
"""Render the firmware boot screen from its embedded RGB565 logo data."""
from pathlib import Path
import re
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
HEADER = ROOT / "src" / "display-logo.h"
OUTPUT = ROOT / "test" / "boot-screen-preview.png"
source = HEADER.read_text()
body = source.split("{", 1)[1].split("}", 1)[0]
pixels565 = [int(value, 16) for value in re.findall(r"0x[0-9a-fA-F]+", body)]
assert len(pixels565) == 120 * 94, f"unexpected logo size: {len(pixels565)} pixels"

def rgb565(pixel):
    r = (pixel >> 11) & 31
    g = (pixel >> 5) & 63
    b = pixel & 31
    return (r * 255 // 31, g * 255 // 63, b * 255 // 31)

logo = Image.new("RGB", (120, 94))
logo.putdata([rgb565(pixel) for pixel in pixels565])
face = logo.getpixel((0, 0))
image = Image.new("RGB", (240, 240), face)
draw = ImageDraw.Draw(image)
draw.ellipse((4, 4, 236, 236), outline=(110, 115, 125), width=1)
image.paste(logo, (60, 35))
font_dir = Path("/System/Library/Fonts")
font_bold = ImageFont.truetype(str(font_dir / "HelveticaNeue.ttc"), 19, index=1)
font_status = ImageFont.truetype(str(font_dir / "HelveticaNeue.ttc"), 16, index=1)

def centered(text, y, font, color):
    bounds = draw.textbbox((0, 0), text, font=font)
    draw.text((120 - (bounds[2] - bounds[0]) / 2, y - (bounds[3] - bounds[1]) / 2), text, font=font, fill=color)

centered("ArduDeck", 151, font_bold, (255, 255, 255))
centered("Wi-Fi PilotNet  OK", 190, font_status, (40, 190, 90))
# The round panel masks the corner pixels outside its active area.
mask = Image.new("L", (240, 240), 0)
ImageDraw.Draw(mask).ellipse((0, 0, 239, 239), fill=255)
image.putalpha(mask)
image.save(OUTPUT)
print(OUTPUT)
