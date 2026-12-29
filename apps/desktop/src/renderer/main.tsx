import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DetachedRoot } from './detached/DetachedRoot';
import { SurfaceRoot } from './surface/SurfaceRoot';
// Subpath, not the barrel: the barrel re-exports core/signing.js (node:crypto),
// which Vite externalizes in the renderer.
import { registerArduDeckDialect } from '@ardudeck/mavlink-ts/dialect';
import { initPseudoTx } from './stores/pseudo-tx-store';
import { initTrainerLink } from './stores/trainer-link-store';
import { initSimPilot } from './stores/sim-pilot-store';
import { initVehicleProfiles } from './stores/vehicle-profile-store';
import { initVehicleCalibration } from './stores/vehicle-calibration-store';
import { initRendererI18n, I18nRoot } from './i18n';
import { installNumberWheelGuard } from './utils/number-wheel-guard';
import { installLeafletPopupGuard } from './utils/leaflet-popup-guard';
import { initHazards } from './stores/hazards-store';
import './styles/globals.css';

// Pop-out windows share this same renderer bundle/entry. The main window opens
// `index.html` with no query; detached pop-outs open it with `?detached=1&…`
// and the component-registry chooses what to render. This avoids a second Vite
// entry and keeps Zustand/Tailwind/etc. cached between windows.
// The inspector names and decodes messages straight from MESSAGE_REGISTRY, so the
// renderer needs the dialect too, not just the main process.
registerArduDeckDialect();
initVehicleProfiles();
initVehicleCalibration();

const params = new URLSearchParams(window.location.search);
const isDetached = params.get('detached') === '1';
// ArduDeck OS desktop surface (`--desktop-surface`): map, SVT and instruments only.
const isSurface = params.get('surface') === '1';

// Every window, main and pop-out alike: the handset has to follow you into the popped-out
// 3D view, and only whichever window has focus gets to drive (see the store).
initPseudoTx({ main: !isDetached && !isSurface });
if (!isDetached && !isSurface) {
  initTrainerLink();
  initSimPilot();
}
installNumberWheelGuard();
installLeafletPopupGuard();
initHazards();

void initRendererI18n().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <I18nRoot>{isSurface ? <SurfaceRoot /> : isDetached ? <DetachedRoot /> : <App />}</I18nRoot>
    </React.StrictMode>,
  );
});

if (!isDetached && !isSurface) {
  void import('./ai-tools/bridge').then((m) => m.initAiToolBridge());
}

// Dev-only: initialize test driver IPC handlers (main window only — pop-outs
// don't need test driver hooks). Uses import.meta.env.DEV for Vite tree-shaking.
if (import.meta.env.DEV && !isDetached) {
  import('./testing/ipc-handlers');
}
