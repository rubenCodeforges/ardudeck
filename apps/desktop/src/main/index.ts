/**
 * Electron Main Process
 * Handles window management and native integrations
 */

import { holdCloseForFlash } from './firmware/flash-running.js';
import { DesktopSurfaces, SURFACE_TITLE_PREFIX, type SurfaceWindow } from './desktop-surface.js';
import { app, BrowserWindow, dialog, protocol, shell } from 'electron';
import { existsSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { setupIpcHandlers, cleanupOnShutdown, isCleanExitSafe } from './ipc-handlers.js';
import { setupModuleIpc } from './modules/module-ipc.js';
import { setupAppIpc } from './apps/app-ipc.js';
import { TILE_CACHE_SCHEME_PRIVILEGES, setupTileCacheProtocol, setupTileCacheHandlers } from './tile-cache.js';
import { setupBasemapIpc } from './basemaps/basemap-ipc.js';
import { setupBuildingCacheHandlers } from './building-cache.js';
import { MODULE_SCHEME_PRIVILEGES, setupModuleProtocol } from './modules/module-protocol.js';
import { ASSET_SCHEME_PRIVILEGES, setupAssetProtocol } from './terrain/asset-protocol.js';
import { MEDIA_SCHEME_PRIVILEGES, setupMediaProtocol } from './media/media-library.js';
import { setupDeepLinks, handleStartupArgs, flushPendingDeepLink, deliverDeepLinkUrl, serveDevCockpitLinks } from './modules/deep-link.js';
import { initWindowManager, restoreDetachedWindows, setupWindowManagerIpc, getMainFullScreen, setMainFullScreen, registerSecondaryWindow } from './window-manager.js';
import { createSplashWindow, splashSetStatus, closeSplash } from './splash-window.js';
import { initMainI18n, setupI18nIpc } from './i18n-main.js';
import { setupHidPermissions } from './input/hid-permissions.js';
import { Worker } from 'node:worker_threads';
import Store from 'electron-store';
import { registerArduDeckDialect } from '@ardudeck/mavlink-ts';
import { t } from '../shared/i18n/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Handle uncaught exceptions gracefully - especially network errors
// ECONNRESET happens when SITL is killed while connected
process.on('uncaughtException', (error: Error) => {
  // Network errors are expected when SITL/connection is killed
  const isNetworkError = error.message.includes('ECONNRESET') ||
    error.message.includes('ECONNREFUSED') ||
    error.message.includes('EPIPE') ||
    error.message.includes('ETIMEDOUT');

  if (isNetworkError) {
    console.warn('[Main] Network error (expected during disconnect):', error.message);
    return; // Don't crash
  }

  // Log other uncaught exceptions but don't crash
  console.error('[Main] Uncaught exception:', error);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason: unknown) => {
  const message = reason instanceof Error ? reason.message : String(reason);

  // Network errors are expected
  const isNetworkError = message.includes('ECONNRESET') ||
    message.includes('ECONNREFUSED') ||
    message.includes('EPIPE') ||
    message.includes('ETIMEDOUT');

  if (isNetworkError) {
    console.warn('[Main] Network rejection (expected during disconnect):', message);
    return;
  }

  console.error('[Main] Unhandled rejection:', reason);
  console.error('[Main] Rejection type:', typeof reason, reason?.constructor?.name);
  console.error('[Main] Rejection stack:', new Error('rejection trace').stack); // i18n-exempt
});

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

// ArduDeck OS desktop surface: a second, chrome-less instance that the OS shell
// pins to the desktop layer (map, synthetic vision, instruments). It gets its
// own profile so it holds its own single-instance lock and runs next to the
// normal app, and it skips splash, updater, pop-out restore and deep links.
const isDesktopSurface = process.argv.includes('--desktop-surface');
if (isDesktopSurface) {
  process.env['ARDUDECK_DESKTOP_SURFACE'] = '1';
  app.setPath('userData', join(app.getPath('appData'), 'ardudeck-desktop-surface'));
}

// Single-instance lock so ardudeck:// deep links route to the running app
// instead of spawning a second one.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

// Track the main window so deep-link handlers can focus/message it.
let mainWindowRef: BrowserWindow | null = null;
setupDeepLinks(() => mainWindowRef);

// Set app name early to ensure consistent userData path in dev mode
// This ensures electron-store saves to %APPDATA%/ardudeck/ instead of %APPDATA%/Electron/
app.name = 'ardudeck';

// Desktop app, not a web page: voice alerts (incl. the boot greeting) must
// play without waiting for a first click.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Any-address ICE sockets, as Chrome uses: per-adapter ones never reach the hub on 127.0.0.1 on Windows.
app.on('web-contents-created', (_event, contents) => {
  contents.setWebRTCIPHandlingPolicy('default_public_and_private_interfaces');
});

/**
 * Make Linux machines actually use the GPU they have.
 *
 * Two things stop them by default. Electron takes X11, so on a Wayland session
 * everything goes through XWayland and composites on the CPU. And Chromium
 * ships a conservative driver blocklist that disables GPU rasterization on a
 * lot of perfectly good Mesa/Intel configurations, which is how an integrated
 * GPU that could run this at 60 fps ends up drawing the map in software.
 *
 * `graphics.mode` in settings is the escape hatch for the machine where
 * forcing it really does break: 'auto' is this, 'safe' is Chromium's defaults,
 * 'off' is no acceleration at all.
 */
interface GraphicsPrefs {
  graphicsMode: 'auto' | 'safe' | 'off';
  lastLaunchUnclean: boolean;
}
const graphicsPrefs = new Store<GraphicsPrefs>({
  name: 'graphics',
  defaults: { graphicsMode: 'auto', lastLaunchUnclean: false },
});
const graphicsMode = graphicsPrefs.get('graphicsMode', 'auto');

/** Adds a Chromium feature without dropping ones set elsewhere (the switch keeps only its last value). */
function enableFeature(name: string): void {
  const current = app.commandLine.getSwitchValue('enable-features');
  app.commandLine.appendSwitch('enable-features', current ? `${current},${name}` : name);
}

// Lets a frozen page report where its JavaScript is stuck (see the 'unresponsive' handler).
enableFeature('DocumentPolicyIncludeJSCallStacksInCrashReports');

if (graphicsMode === 'off') {
  app.disableHardwareAcceleration();
} else if (process.platform === 'linux') {
  if (!process.argv.some((a) => a.startsWith('--ozone-platform'))) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
    enableFeature('WaylandWindowDecorations');
  }
  if (graphicsMode === 'auto') {
    app.commandLine.appendSwitch('ignore-gpu-blocklist');
    app.commandLine.appendSwitch('enable-gpu-rasterization');
    app.commandLine.appendSwitch('enable-zero-copy');
  }
}

/**
 * A GPU that takes the app down with it must not take it down twice. The flag
 * is written before the window opens and cleared once the renderer has painted,
 * so a launch that never got that far drops to Chromium's defaults next time.
 */
if (graphicsMode === 'auto' && graphicsPrefs.get('lastLaunchUnclean') === true) {
  console.warn('[Main] Previous launch did not reach first paint; falling back to safe graphics');
  graphicsPrefs.set('graphicsMode', 'safe');
  app.commandLine.appendSwitch('disable-gpu-rasterization');
}
graphicsPrefs.set('lastLaunchUnclean', true);

// Custom schemes BEFORE app.ready, in ONE call: each call replaces the previous list, which
// left only the last scheme fetchable (cargo meshes failed with "Failed to fetch").
protocol.registerSchemesAsPrivileged([
  TILE_CACHE_SCHEME_PRIVILEGES,
  MODULE_SCHEME_PRIVILEGES,
  ASSET_SCHEME_PRIVILEGES,
  MEDIA_SCHEME_PRIVILEGES,
]);

/**
 * macOS shows a scary system prompt ("ardudeck wants to access your
 * confidential information") the first time a build with a new code signature
 * reads the "ardudeck Safe Storage" keychain entry created by an older,
 * differently-signed build. That read happens as soon as the first
 * BrowserWindow's session initialises, so this notice must run BEFORE
 * createWindow() and before any safeStorage call. Fresh installs create the
 * entry silently and never see the system prompt, so only warn when a
 * previous install is detected (settings.json is written on every run).
 * Shown at most once per machine.
 */
function maybeShowKeychainNotice(): void {
  if (process.platform !== 'darwin' || !app.isPackaged) return;
  const userData = app.getPath('userData');
  const marker = join(userData, '.keychain-notice-shown');
  if (existsSync(marker)) return;
  const isUpgrade = existsSync(join(userData, 'settings.json'));
  try {
    writeFileSync(marker, '1');
  } catch {
    /* best effort - worst case the notice shows again next launch */
  }
  if (!isUpgrade) return;
  dialog.showMessageBoxSync({
    type: 'info',
    title: 'ArduDeck', // i18n-exempt
    message: t('main:mainIndex.keychainNoticeTitle'),
    detail: t('main:mainIndex.keychainNoticeDetail'),
    buttons: [t('main:mainIndex.gotIt')],
  });
}

/**
 * One desktop for one workspace: borderless, no taskbar entry, rendering
 * SurfaceRoot with the chosen scene. Joins the IPC broadcast set so telemetry
 * reaches it like any pop-out. The shell extension pins it by its title.
 */
function createSurfaceWindow(workspace: number, scene: string): SurfaceWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    frame: false,
    skipTaskbar: true,
    backgroundColor: '#0a0a0f',
    title: `${SURFACE_TITLE_PREFIX} ${workspace}`,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.showInactive());
  registerSecondaryWindow(win);
  const search = new URLSearchParams({ surface: '1', scene, workspace: String(workspace) }).toString();
  const rendererUrl = isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined;
  if (rendererUrl) void win.loadURL(`${rendererUrl}?${search}`).catch(() => {});
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { search }).catch(() => {});
  return { scene, close: () => { if (!win.isDestroyed()) win.destroy(); } };
}

function createWindow(splash?: BrowserWindow | null): BrowserWindow {
  // Get the icon path based on platform
  // In dev: __dirname is out/main/, resources is at ../../resources/
  // In prod: app.getAppPath() points to the app root
  const resourcesPath = isDev
    ? join(__dirname, '../../resources')
    : join(app.getAppPath(), 'resources');

  const iconPath = process.platform === 'win32'
    ? join(resourcesPath, 'icon.ico')
    : process.platform === 'darwin'
    ? join(resourcesPath, 'icon.icns')
    : join(resourcesPath, 'icon.png');

  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    // Surface mode: this is only an invisible IPC host; the visible desktops
    // are per-workspace windows from desktop-surface.ts.
    ...(isDesktopSurface ? { frame: false, skipTaskbar: true, width: 1, height: 1, minWidth: 1, minHeight: 1, title: `${SURFACE_TITLE_PREFIX} host` } : {}),
    // Match the app's dark canvas (--bg-base). Without this the window defaults
    // to white, so any moment it's shown before the renderer's first paint (e.g.
    // the handoff fallback below on a slow load) flashes a blank WHITE screen.
    // Dark bg means a not-yet-painted window reads as "loading", not "broken".
    backgroundColor: '#0a0a0f',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Milestone: the renderer bundle has parsed and is executing.
  mainWindow.webContents.once('did-finish-load', () => {
    splashSetStatus(splash ?? null, t('main:mainIndex.splashLoadingInterface'));
  });

  // Last-resort safety net: ready-to-show (below) is the clean handoff - it
  // only fires after the renderer's first paint, so a slow load simply keeps the
  // splash up until it's genuinely ready. This timeout exists ONLY for the case
  // where ready-to-show never fires at all; it's generous (20s) so a merely-slow
  // first paint is never force-shown as an unpainted window. Even if it does
  // fire, the dark backgroundColor above means the fallback isn't a white flash.
  const handoffTimeout = setTimeout(() => {
    if (!isDesktopSurface && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.warn('[Main] ready-to-show never fired after 20s; forcing window handoff');
      closeSplash(splash ?? null);
      mainWindow.show();
    }
  }, 20000);

  mainWindow.on('ready-to-show', () => {
    graphicsPrefs.set('lastLaunchUnclean', false);
    clearTimeout(handoffTimeout);
    splashSetStatus(splash ?? null, t('main:mainIndex.splashReady'));
    closeSplash(splash ?? null);
    if (!isDesktopSurface) mainWindow.show();
  });

  // True fullscreen: on a field tablet the desktop's top bar and the title bar
  // are wasted rows over the map. F11 toggles, and the choice is remembered.
  if (getMainFullScreen() && !isDesktopSurface) mainWindow.setFullScreen(true);
  // The shell extension finds the surface by its title; keep the page from renaming it.

  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11' || mainWindow.isDestroyed()) return;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    setMainFullScreen(next);
  });

  // 'window-all-closed' needs EVERY window gone, so one detached panel left open
  // means quit is never started at all.
  mainWindow.on('close', (event) => {
    if (!shuttingDown && holdCloseForFlash(mainWindow)) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    if (shuttingDown) return;
    console.log('[Shutdown] main window closed, closing the rest');
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.destroy();
    }
    app.quit();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: 'deny' };
  });

  // Open DevTools in development
  if (isDev && !isDesktopSurface) {
    mainWindow.webContents.openDevTools();
  }

  // Load the app. Wrapped in a retry because an intermittent failed load leaves
  // the window blank (white/grey screen) forever with nothing to recover it -
  // e.g. the dev server not being up yet on a cold start, or a transient
  // navigation abort. did-fail-load re-tries with backoff instead of stranding
  // the user on an empty window.
  const rendererUrl = isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined;
  const MAX_LOAD_ATTEMPTS = 5;
  let loadAttempts = 0;
  function loadRenderer(): void {
    loadAttempts++;
    if (isDesktopSurface) {
      mainWindow.loadURL('about:blank').catch(() => { /* nothing to render in the host */ });
      return;
    }
    const search = '';
    if (rendererUrl) {
      mainWindow.loadURL(search ? `${rendererUrl}?${search}` : rendererUrl).catch(() => { /* handled by did-fail-load */ });
    } else {
      mainWindow.loadFile(join(__dirname, '../renderer/index.html'), search ? { search } : undefined)
        .catch(() => { /* handled by did-fail-load */ });
    }
  }

  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => {
    // -3 = ERR_ABORTED: a superseded navigation, not a real failure. Only the
    // main frame failing to load produces the blank-window symptom.
    if (!isMainFrame || errorCode === -3) return;
    if (loadAttempts < MAX_LOAD_ATTEMPTS && !mainWindow.isDestroyed()) {
      const delay = 300 * loadAttempts;
      console.warn(`[Main] renderer load failed (${errorCode} ${errorDescription}); retry ${loadAttempts}/${MAX_LOAD_ATTEMPTS} in ${delay}ms`);
      setTimeout(() => { if (!mainWindow.isDestroyed()) loadRenderer(); }, delay);
    } else {
      console.error(`[Main] renderer failed to load after ${loadAttempts} attempts: ${errorCode} ${errorDescription}`);
    }
  });

  // A frozen page keeps playing video but nothing drawn by JavaScript moves; log where it is stuck.
  let frozenAt = 0;
  mainWindow.on('unresponsive', () => {
    frozenAt = Date.now();
    console.error(`[Main] window stopped responding at ${new Date(frozenAt).toISOString()}`);
    // Electron 34+; the bundled typings are older than the runtime
    const frame = mainWindow.webContents.mainFrame as unknown as { collectJavaScriptCallStack?: () => Promise<string | undefined> };
    if (!frame.collectJavaScriptCallStack) return;
    frame.collectJavaScriptCallStack()
      .then((stack) => console.error('[Main] JavaScript call stack of the frozen page:\n' + (stack ?? '(not available)')))
      .catch((err: unknown) => console.error('[Main] could not read the frozen page stack:', err));
  });
  mainWindow.on('responsive', () => {
    if (frozenAt) console.error(`[Main] window responding again after ${((Date.now() - frozenAt) / 1000).toFixed(1)} s`);
    frozenAt = 0;
  });

  // Errors of the page go into the app log too: its own list is gone after a reload.
  let pageErrors = 0;
  mainWindow.webContents.on('console-message', (...args: unknown[]) => {
    const event = args[0] as { level?: unknown; message?: unknown };
    const level = typeof args[1] === 'number' ? args[1] : event.level;
    const message = String(typeof args[2] === 'string' ? args[2] : event.message ?? '');
    if ((level !== 3 && level !== 'error') || message.startsWith('Failed to load resource' /* i18n-exempt: browser text */) || pageErrors >= 500) return;
    pageErrors++;
    console.error(`[Page] ${message.slice(0, 2000)}`);
  });

  // Recover from a renderer crash (also surfaces as a blank window) by reloading.
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[Main] renderer process gone:', details.reason);
    if (details.reason !== 'clean-exit' && !mainWindow.isDestroyed()) {
      loadAttempts = 0;
      loadRenderer();
    }
  });

  loadRenderer();

  return mainWindow;
}

app.whenReady().then(() => {
  // A second instance is quitting; don't open another window.
  if (!gotSingleInstanceLock) return;

  // Before anything builds a parser: every MAVLinkParser is seeded from
  // getAllMessageInfos(), so a vehicle-SDK message registered after that point would
  // decode nowhere.
  registerArduDeckDialect();
  initMainI18n();

  // Set macOS dock icon
  if (process.platform === 'darwin') {
    const resourcesPath = isDev
      ? join(__dirname, '../../resources')
      : join(app.getAppPath(), 'resources');
    app.dock?.setIcon(join(resourcesPath, 'icon.png'));
  }

  // Setup tile cache protocol handler (must be after app.ready)
  setupTileCacheProtocol();
  setupModuleProtocol();
  setupAssetProtocol();
  setupMediaProtocol();

  // Must run before the first BrowserWindow exists: creating a session is
  // what triggers the Safe Storage keychain read on macOS.
  maybeShowKeychainNotice();
  setupHidPermissions();

  // Instant branded launch card; covers the gap while the renderer boots hidden.
  const splash = isDesktopSurface ? null : createSplashWindow();

  const mainWindow = createWindow(splash);
  mainWindowRef = mainWindow;

  // Register the main window with the detachable-windows manager BEFORE any
  // IPC handlers wire up, so safeSend's broadcast() helper can see it.
  initWindowManager(mainWindow);
  setupWindowManagerIpc();
  setupI18nIpc();

  // Setup IPC handlers
  setupIpcHandlers(mainWindow);
  setupModuleIpc(mainWindow);
  setupAppIpc(mainWindow);
  setupTileCacheHandlers(mainWindow);
  setupBasemapIpc();
  setupBuildingCacheHandlers(mainWindow);

  splashSetStatus(splash, t('main:mainIndex.splashInitializing'));

  // Restore any detached windows the user had open last time.
  // Defer until after the main window is ready so the renderer has subscribed
  // to the push channels by the time pop-outs spawn (they share the broadcast).
  mainWindow.webContents.once('did-finish-load', () => {
    if (isDesktopSurface) return;
    restoreDetachedWindows();
    // Deliver any deep link captured before the renderer was ready, and handle
    // a link present in the initial launch argv (Windows/Linux cold start).
    flushPendingDeepLink();
    handleStartupArgs(process.argv);
    // Dev: macOS can't OS-register the scheme for an unpackaged build, so allow
    // testing the deep-link path by feeding a URL in directly.
    //   ARDUDECK_DEEPLINK="ardudeck://open?view=mission" npm run dev
    if (isDev) serveDevCockpitLinks();
    if (isDev && process.env['ARDUDECK_DEEPLINK']) {
      deliverDeepLinkUrl(process.env['ARDUDECK_DEEPLINK']);
    }
  });

  if (isDesktopSurface) {
    void new DesktopSurfaces((workspace, scene) => createSurfaceWindow(workspace, scene)).start();
  }

  if (!isDesktopSurface) {
    import('./ai-tools/index.js').then((m) => m.initAiTools(mainWindow)).catch(console.error);
  }
  // Dev-only: start test driver MCP server
  if (isDev && !isDesktopSurface) {
    import('./testing/index.js').then((m) => m.initTestingMcp(mainWindow)).catch(console.error);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  console.log('[Shutdown] all windows closed');
  armExitWatchdog();
  app.quit();
});

// Cleanup runs with the quit cancelled, so anything in it that never settles
// (a dead TCP link whose FIN is never flushed) leaves a running process with no
// window. Quit anyway once the deadline passes.
const SHUTDOWN_DEADLINE_MS = 2500;
let shuttingDown = false;

/**
 * Kill the process from a thread of its own.
 *
 * A native call that blocks the main loop (a serial port closing mid-write is
 * the one seen in the wild) freezes every timer with it, so a setTimeout
 * SIGKILL never fires: the guard needs its own event loop. A worker's timer
 * runs regardless, and a signal is delivered to the whole process.
 */
let watchdogArmed = false;

function armExitWatchdog(): void {
  if (watchdogArmed) return;
  watchdogArmed = true;
  try {
    const worker = new Worker(
      `setTimeout(() => { try { process.kill(${process.pid}, 'SIGKILL'); } catch {} }, ${SHUTDOWN_DEADLINE_MS + 1500});`,
      { eval: true },
    );
    // Never a reason for this thread to hold the app open by itself.
    worker.unref();
  } catch (err) {
    console.warn('[App] Could not arm the exit watchdog:', err);
  }
}

async function cleanupWithDeadline(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      cleanupOnShutdown(),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[App] Cleanup did not finish in ${SHUTDOWN_DEADLINE_MS} ms, quitting anyway`);
          resolve();
        }, SHUTDOWN_DEADLINE_MS);
      }),
    ]);
  } catch (err) {
    console.error('[App] Cleanup error:', err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// BSOD Prevention: Clean up serial/USB connections before app quits
// This is CRITICAL for Windows USB drivers (CH340, CP210x, FTDI)
// Without proper cleanup, drivers may not release, causing issues on reconnect
app.on('before-quit', async (event) => {
  if (!shuttingDown && holdCloseForFlash(mainWindowRef)) {
    event.preventDefault();
    return;
  }
  // A second quit while the first is still cleaning up must not restart it.
  if (shuttingDown) {
    event.preventDefault();
    return;
  }
  shuttingDown = true;
  event.preventDefault();

  console.log('[Shutdown] before-quit, running cleanup');
  armExitWatchdog();

  await cleanupWithDeadline();

  // app.exit() runs Node's environment teardown. That is only safe once the
  // native serial handle is gone; with it still registered the teardown aborts
  // and macOS reports a crash on every quit. A signal skips the teardown.
  if (isCleanExitSafe()) {
    console.log('[Shutdown] cleanup done, exiting');
    app.exit(0);
  } else {
    console.log('[Shutdown] cleanup done, exiting by signal');
    process.kill(process.pid, 'SIGKILL');
  }
});

// Also handle SIGINT/SIGTERM for graceful shutdown in dev mode
process.on('SIGINT', async () => {
  await cleanupWithDeadline();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await cleanupWithDeadline();
  process.exit(0);
});
