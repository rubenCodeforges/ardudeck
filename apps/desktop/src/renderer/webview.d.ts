import type { DetailedHTMLProps, HTMLAttributes } from 'react';

/**
 * Electron's <webview> tag. Only available because the main window enables
 * `webviewTag` in its webPreferences; the guest page runs without Node access.
 */
declare global {
  namespace JSX {
    interface IntrinsicElements {
      webview: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
      };
    }
  }
}