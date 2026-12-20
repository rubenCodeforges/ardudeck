import { expect, it, vi } from 'vitest';

it('loads the tiles layer without a browser navigator', async () => {
  vi.stubGlobal('navigator', undefined);
  try {
    const { createSvt3dTilesLayer } = await import('./svt-3d-tiles');
    expect(createSvt3dTilesLayer).toBeTypeOf('function');
  } finally {
    vi.unstubAllGlobals();
  }
});
