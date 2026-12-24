// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { GuideNavHud, RoiNavHud } from './GuideNavHud';
import { useGuideStore } from '../../../stores/guide-store';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useRoiTargetStore } from '../../../stores/roi-target-store';
import { useHudStore } from '../../../stores/hud-store';
import { DEFAULT_HUD_OVERLAYS } from './hud-config';
import type { MapGuide } from '../../../../shared/guide-types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let boxW = 480;
let boxH = 270;
const observers: Array<() => void> = [];

class FakeResizeObserver {
  constructor(private cb: () => void) {}
  observe() { observers.push(this.cb); }
  disconnect() {}
}

const LINE: MapGuide = {
  id: 'g1',
  name: 'Ridge line',
  polygon: [{ lat: 45, lng: 15 }, { lat: 45.01, lng: 15 }],
  holes: [],
  visible: true,
  color: '#ff00ff',
  kind: 'line',
  activeGuide: true,
} as MapGuide;

let host: HTMLDivElement;
let root: Root;

function mountAt(w: number, h: number, node: React.ReactNode): void {
  boxW = w;
  boxH = h;
  act(() => { root.render(node); });
  act(() => { observers.forEach((cb) => cb()); });
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => boxW });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => boxH });
  useGuideStore.setState({ guides: [LINE] });
  useTelemetryStore.setState((s) => ({ position: { ...s.position, lat: 45.002, lon: 15.0002, alt: 200, relativeAlt: 50 } }));
  useRoiTargetStore.setState({ target: { lat: 45.005, lon: 15.001 } } as never);
  useHudStore.setState((s) => ({ config: { ...s.config, overlays: { ...DEFAULT_HUD_OVERLAYS } } }));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  observers.length = 0;
  vi.unstubAllGlobals();
});

describe('guide panel sizing', () => {
  it('is one compact line in the small and medium Vision windows', () => {
    for (const [w, h] of [[240, 135], [320, 180]] as const) {
      mountAt(w, h, <GuideNavHud />);
      expect(host.querySelector('[data-testid="guide-nav-compact"]')).not.toBeNull();
      expect(host.querySelectorAll('svg').length).toBe(0);
    }
  });

  it('is the full panel, scaled down, in the large window', () => {
    mountAt(480, 270, <GuideNavHud />);
    expect(host.querySelector('[data-testid="guide-nav-compact"]')).toBeNull();
    const panel = host.querySelector('[data-testid="guide-nav-hud"] > div') as HTMLElement;
    expect(panel.style.transform).toBe('scale(0.6428571428571429)');
    expect(host.querySelector('svg')).not.toBeNull();
  });

  it('draws nothing when its switch is off', () => {
    act(() => useHudStore.getState().setOverlay('guidePanel', false));
    mountAt(480, 270, <GuideNavHud />);
    expect(host.querySelector('[data-testid="guide-nav-hud"]')).toBeNull();
    expect(host.querySelector('[data-testid="guide-nav-compact"]')).toBeNull();
  });
});

describe('ROI panel', () => {
  it('collapses to one line when small and hides with its switch', () => {
    mountAt(240, 135, <RoiNavHud />);
    expect(host.querySelector('[data-testid="roi-nav-compact"]')).not.toBeNull();
    act(() => useHudStore.getState().setOverlay('roiPanel', false));
    expect(host.querySelector('[data-testid="roi-nav-hud"]')).toBeNull();
  });
});
