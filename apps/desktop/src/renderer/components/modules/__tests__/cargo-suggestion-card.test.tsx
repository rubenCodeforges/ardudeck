// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import enTours from '../../../../shared/i18n/locales/en/tours.json';
import enModules from '../../../../shared/i18n/locales/en/modules.json';
import enGuides from '../../../../shared/i18n/locales/en/guides.json';
import enCommon from '../../../../shared/i18n/locales/en/common.json';

const RESOURCES: Record<string, Record<string, unknown>> = {
  tours: enTours as unknown as Record<string, unknown>,
  modules: enModules as unknown as Record<string, unknown>,
  guides: enGuides as unknown as Record<string, unknown>,
  common: enCommon as unknown as Record<string, unknown>,
};

function resolveKey(key: string, opts?: Record<string, unknown>): string {
  const [ns, rest] = key.includes(':') ? key.split(':', 2) : ['common', key];
  let cur: unknown = RESOURCES[ns!];
  for (const part of (rest ?? '').split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      cur = undefined;
      break;
    }
  }
  let out = typeof cur === 'string' ? cur : (typeof opts?.defaultValue === 'string' ? opts.defaultValue : key);
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      if (k !== 'defaultValue') out = out.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v));
    }
  }
  return out;
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: resolveKey }),
}));

import { TourPrompt } from '../../tours/TourPrompt';
import { CargoSuggestionCard } from '../CargoSuggestionCard';
import { GuidesAndToursCard } from '../../guides/GuidesAndToursList';
import { getCargoSuggestionTrigger } from '../../../modules/cargo-suggestion-triggers';
import { useSettingsStore } from '../../../stores/settings-store';
import type { FeatureTour } from '../../../feature-tours';
import type { PublicCargo } from '../../../../shared/module-types';

const SAMPLE_TOUR: FeatureTour = {
  id: 'sample-tour',
  version: '1',
  view: 'telemetry',
  titleKey: 'guides:registry.cargo.title',
  blurbKey: 'guides:registry.cargo.blurb',
  steps: [],
};

const SONAR_CARGO: PublicCargo = {
  slug: 'com.ardudeck.sonar',
  name: 'Sonar',
  description: 'Depth sounder and bathymetry logging',
  category: 'marine',
  iconUrl: null,
  deliveryType: 'installable',
  version: '0.1.0',
  downloads: 42,
};

describe('CargoSuggestionCard visual parity with TourPrompt', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('reuses TourPrompt chrome, tokens, and Settings toggle row without raw i18n keys', () => {
    const noop = () => {};
    const trigger = getCargoSuggestionTrigger('boat-frame-connect')!;

    useSettingsStore.setState({
      tourPromptsEnabled: true,
      cargoSuggestionsEnabled: true,
      dismissedCargoSuggestions: { 'com.ardudeck.sonar': 'dismissed' },
      _isInitialized: false,
    });

    const renderPart = (el: React.ReactElement): string => {
      act(() => root.render(el));
      return container.innerHTML;
    };

    const tourHtml = renderPart(
      <TourPrompt
        tour={SAMPLE_TOUR}
        onAccept={noop}
        onDecline={noop}
        onLater={noop}
        onDisableAll={noop}
      />,
    );

    const cardOfferHtml = renderPart(
      <CargoSuggestionCard
        inline
        trigger={trigger}
        cargo={SONAR_CARGO}
        installState="idle"
        installError={null}
        progress={null}
        onInstall={noop}
        onDismiss={noop}
        onDisableAll={noop}
        onOpenHangar={noop}
      />,
    );

    const cardInstallingHtml = renderPart(
      <CargoSuggestionCard
        inline
        trigger={trigger}
        cargo={SONAR_CARGO}
        installState="installing"
        installError={null}
        progress={{ stage: 'downloading', message: 'Downloading Sonar...', percent: 64 }}
        onInstall={noop}
        onDismiss={noop}
        onDisableAll={noop}
        onOpenHangar={noop}
      />,
    );

    const settingsHtml = renderPart(<GuidesAndToursCard />);

    // Exact TourPrompt token & geometry parity
    expect(cardOfferHtml).toContain('w-[22rem] rounded-xl overflow-hidden');
    expect(cardOfferHtml).toContain('background: var(--bg-tooltip)');
    expect(cardOfferHtml).toContain('border: 1px solid var(--border-default)');
    expect(cardOfferHtml).toContain('from-blue-500 via-indigo-500 to-purple-500');
    expect(cardOfferHtml).toContain('Sonar Cargo');
    expect(cardOfferHtml).toContain('Blue Robotics Ping or KOGGER 2D');
    expect(cardOfferHtml).toContain('Install Cargo');
    expect(cardOfferHtml).toContain('Dismiss');
    expect(cardOfferHtml).toContain("Don't suggest Cargos");
    expect(cardOfferHtml).not.toContain('modules:cargoSuggestion');

    // Installing progress state
    expect(cardInstallingHtml).toContain('Downloading Sonar...');
    expect(cardInstallingHtml).toContain('64%');

    // Settings card reuses existing switch row
    expect(settingsHtml).toContain("Don't suggest Cargos");
    expect(settingsHtml).toContain('Reset dismissed suggestions (1)');
    expect(settingsHtml).not.toContain('modules:cargoSuggestion');

    // Optional snapshot dump when CARGO_PREVIEW_OUT is set (pure component render, zero Electron)
    const outDir = process.env.CARGO_PREVIEW_OUT;
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const inlineTourHtml = tourHtml.replace(
        'fixed bottom-6 right-6 z-[9999] ',
        'relative ',
      );
      const doc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <link rel="stylesheet" href="./app.css" />
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif; }
  </style>
</head>
<body class="bg-surface-base text-content antialiased">
  <div class="p-6 max-w-[1140px] mx-auto flex flex-col gap-6">
    <div class="flex items-center justify-between border-b border-subtle pb-3">
      <div>
        <h1 class="text-base font-semibold text-content">ArduDeck Real Component Render: CargoSuggestionCard vs TourPrompt</h1>
        <p class="text-xs text-content-secondary">Rendered directly from TourPrompt.tsx, CargoSuggestionCard.tsx, and GuidesAndToursList.tsx with real globals.css tokens and Tailwind.</p>
      </div>
    </div>
    <div class="grid grid-cols-3 gap-6 items-start">
      <div class="flex flex-col gap-2">
        <span class="text-[11px] font-semibold uppercase tracking-wider text-content-secondary">Existing TourPrompt (Reference)</span>
        ${inlineTourHtml}
      </div>
      <div class="flex flex-col gap-2">
        <span class="text-[11px] font-semibold uppercase tracking-wider text-content-secondary">New CargoSuggestionCard (Offer)</span>
        ${cardOfferHtml}
      </div>
      <div class="flex flex-col gap-2">
        <span class="text-[11px] font-semibold uppercase tracking-wider text-content-secondary">New CargoSuggestionCard (Installing)</span>
        ${cardInstallingHtml}
      </div>
    </div>
    <div class="max-w-xl">
      <div class="text-[11px] font-semibold uppercase tracking-wider text-content-secondary mb-2">Settings &gt; GuidesAndToursCard (New "Don't suggest Cargos" Toggle Row)</div>
      ${settingsHtml}
    </div>
  </div>
  <script>
    const theme = new URLSearchParams(location.search).get('theme');
    if (theme === 'light') {
      document.documentElement.classList.add('light');
      document.documentElement.dataset.theme = 'light';
    }
  </script>
</body>
</html>`;
      fs.writeFileSync(path.join(outDir, 'preview.html'), doc, 'utf8');
    }
  });
});
