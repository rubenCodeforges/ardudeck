/**
 * Entry point for remote.html (phone/tablet browser instruments).
 *
 * `./remote-bootstrap` MUST remain the first import so the WebSocket-backed
 * read-only `window.electronAPI` shim exists before any store module loads.
 */
import './remote-bootstrap';

import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerArduDeckDialect } from '@ardudeck/mavlink-ts/dialect';
import { initRendererI18n, I18nRoot } from '../i18n';
import { RemoteRoot } from './RemoteRoot';
import '../styles/globals.css';

registerArduDeckDialect();

void initRendererI18n().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <I18nRoot>
        <RemoteRoot />
      </I18nRoot>
    </React.StrictMode>,
  );
});
