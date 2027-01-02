import { useEffect, useRef } from 'react';
import { OSD_CHAR_HEIGHT, OSD_CHAR_WIDTH, loadFont, type CachedFont } from '../../utils/osd/font-renderer';
import { fcOsdGlyph } from '../../utils/osd/fc-osd-symbols';
import { BUNDLED_FONTS, useOsdStore } from '../../stores/osd-store';
import { latestFcOsdFrame, onFcOsdFrame } from '../../stores/fc-osd-store';
import type { FcOsdFrame } from '../../../shared/fc-osd-types';

const BLINK_MS = 500;
const fonts = new Map<string, CachedFont>();

/** The font chosen in the OSD editor. */
function fontNamed(name: string): CachedFont {
  const key = name in BUNDLED_FONTS ? name : 'default';
  let font = fonts.get(key);
  if (!font) fonts.set(key, (font = loadFont(BUNDLED_FONTS[key]!, key)));
  return font;
}

/** The flight controller's own OSD, drawn cell by cell as the goggles would. */
export function FcOsdOverlay() {
  const ref = useRef<HTMLCanvasElement>(null);
  const fontName = useOsdStore((s) => s.currentFontName);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const font = fontNamed(fontName);
    let blinks = false;
    const draw = (f: FcOsdFrame): void => {
      const w = f.cols * OSD_CHAR_WIDTH;
      const h = f.rows * OSD_CHAR_HEIGHT;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      } else {
        ctx.clearRect(0, 0, w, h);
      }
      const dark = Math.floor(Date.now() / BLINK_MS) % 2 === 1;
      blinks = false;
      f.cells.forEach((cell, i) => {
        if (cell & 0x8000) {
          blinks = true;
          if (dark) return;
        }
        const glyph = fcOsdGlyph(cell, f.symbols);
        const image = glyph === 0x20 || glyph === 0 ? undefined : font.imageCache.get(glyph);
        if (image) ctx.putImageData(image, (i % f.cols) * OSD_CHAR_WIDTH, Math.floor(i / f.cols) * OSD_CHAR_HEIGHT);
      });
    };
    const first = latestFcOsdFrame();
    if (first) draw(first);
    const off = onFcOsdFrame(draw);
    const timer = setInterval(() => {
      const f = latestFcOsdFrame();
      if (f && blinks) draw(f);
    }, BLINK_MS);
    return () => { off(); clearInterval(timer); };
  }, [fontName]);

  return <canvas ref={ref} className="pointer-events-none absolute inset-0 z-10 h-full w-full object-contain" data-testid="fc-osd" />;
}
