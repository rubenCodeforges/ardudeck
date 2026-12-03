/**
 * Side-effect bootstrap imported FIRST by remote-main.tsx so `window.electronAPI`
 * is installed before any renderer store or component module evaluates.
 */
import { installRemoteElectronAPI } from './remote-api';

installRemoteElectronAPI();
