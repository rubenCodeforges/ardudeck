import { describe, expect, it } from 'vitest';
import { COMPACT_BELOW_PX, overlayScale } from './use-box-size';
import { DEFAULT_HUD_OVERLAYS, normalizeHudConfig } from './hud-config';

describe('overlay sizing', () => {
  it('scales with the short side and stays within its bounds', () => {
    expect(overlayScale(135)).toBe(0.6);
    expect(overlayScale(270)).toBeCloseTo(0.643, 2);
    expect(overlayScale(420)).toBe(1);
    expect(overlayScale(2000)).toBe(1.15);
  });

  it('collapses the two small Vision windows and keeps the large one full', () => {
    expect(135).toBeLessThan(COMPACT_BELOW_PX);
    expect(180).toBeLessThan(COMPACT_BELOW_PX);
    expect(270).toBeGreaterThanOrEqual(COMPACT_BELOW_PX);
  });
});

describe('overlay switches', () => {
  it('default to on and survive a config saved before they existed', () => {
    expect(normalizeHudConfig(undefined).overlays).toEqual(DEFAULT_HUD_OVERLAYS);
    expect(normalizeHudConfig({ style: 'glass' } as Parameters<typeof normalizeHudConfig>[0]).overlays).toEqual(DEFAULT_HUD_OVERLAYS);
  });

  it('keep a stored off switch and fill the missing ones', () => {
    const cfg = normalizeHudConfig({ overlays: { guidePanel: false } } as Parameters<typeof normalizeHudConfig>[0]);
    expect(cfg.overlays).toEqual({ guidePanel: false, roiPanel: true, fps: true });
  });
});
