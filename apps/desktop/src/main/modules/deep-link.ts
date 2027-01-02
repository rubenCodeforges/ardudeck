/**
 * ardudeck:// deep-link handling.
 *
 * Every link first goes through `handleDeepLink`, which opens nothing until the
 * renderer says that no vehicle is armed. New actions belong in `route`, behind it.
 *
 * Actions:
 *   ardudeck://install?slug=<slug>&name=<name>&key=<license-key>
 *     - validate the key's signature offline, then hand to the renderer to
 *       confirm with the user before installing. Without a key the renderer
 *       offers the free install for that slug (how a companion app asks for
 *       its cargo).
 *   ardudeck://open?view=<viewId>
 *     - navigate the renderer to a built-in view (no validation needed; the
 *       renderer rejects unknown/unavailable views).
 *   ardudeck://open?tool=area-editor
 *     - open a standalone tool that lives in its own window (not a renderer
 *       view), e.g. the Area Editor. Handled entirely in main.
 *   ardudeck://params?set=NAME:VALUE,NAME:VALUE&source=<label>
 *     - "Apply in ArduDeck" from a web page. Values go to the parameter review
 *       dialog and are written only when the pilot applies them there; a NAME
 *       without a value just opens it in Parameters. The link is untrusted:
 *       names and values are validated here, the renderer checks them against
 *       the vehicle's own parameter list.
 *   ardudeck://cockpit?c=<cockpit>&s=<instrument>,<instrument>&look=<look>&colors=<scheme>
 *     Also `setup=`, the whole of it: see shared/cockpit-setup.ts.
 *     - show a printed cockpit with these instruments on the Housings page. Only
 *       shown: the user's own cockpit changes when they say so there.
 */

import { createServer } from 'node:http';
import { app, BrowserWindow, ipcMain } from 'electron';
import { verifyLicenseKey } from './license-validator.js';
import { openAreaEditorWindow } from '../area-editor-window.js';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import type { CockpitLink } from '../../shared/cockpit-types.js';
import { decodeSetup } from '../../shared/cockpit-setup.js';

const PROTOCOL = 'ardudeck';

let getWindow: (() => BrowserWindow | null) | null = null;
// A deep link can arrive before the window/renderer is ready (cold start via
// the link). Hold the most recent one and ask once the renderer loads.
let waiting: { id: number; link: URL } | null = null;
let lastId = 0;

/**
 * Register the protocol and OS-level entry points. Call once, before the app
 * is ready. `resolveWindow` returns the main window (may be null early).
 */
export function setupDeepLinks(resolveWindow: () => BrowserWindow | null): void {
  getWindow = resolveWindow;

  ipcMain.handle(IPC_CHANNELS.EXTERNAL_LINK_ALLOW, (event, id: number) => {
    if (event.sender !== getWindow?.()?.webContents || waiting?.id !== id) return;
    const { link } = waiting;
    waiting = null;
    route(link);
  });

  // In dev (unpackaged), the OS must launch electron with the app path as an
  // argument for the protocol to resolve to this project.
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [process.argv[1]!]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }

  // macOS delivers the URL via this event (both cold and warm start).
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  // Windows/Linux deliver the URL as an argv entry to a second instance.
  app.on('second-instance', (_event, argv) => {
    const win = getWindow?.();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    const url = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
    if (url) handleDeepLink(url);
  });
}

/** Handle a deep link present in the launch argv (Windows/Linux cold start). */
export function handleStartupArgs(argv: string[]): void {
  const url = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (url) handleDeepLink(url);
}

/**
 * Route a deep-link URL as if the OS had delivered it. Used in dev (via the
 * ARDUDECK_DEEPLINK env var) to test the handler without OS scheme registration,
 * which is unavailable for an unpackaged macOS build.
 */
export function deliverDeepLinkUrl(url: string): void {
  handleDeepLink(url);
}

/** Flush any deep link captured before the renderer was ready. */
export function flushPendingDeepLink(): void {
  ask();
}

function handleDeepLink(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    console.warn('[DeepLink] Unparseable URL:', url);
    return;
  }
  waiting = { id: ++lastId, link: parsed };
  ask();
}

/** The renderer knows every vehicle's armed state; it answers on EXTERNAL_LINK_ALLOW, or not at all. */
function ask(): void {
  const win = getWindow?.();
  if (waiting && win && !win.webContents.isLoading()) win.webContents.send(IPC_CHANNELS.EXTERNAL_LINK_ASK, waiting.id);
}

function route(parsed: URL): void {
  switch (parsed.host) {
    case 'install':
      handleInstall(parsed);
      return;
    case 'open':
      handleOpen(parsed);
      return;
    case 'params':
      handleParams(parsed);
      return;
    case 'cockpit':
      handleCockpit(parsed);
      return;
    default:
      console.warn('[DeepLink] Unknown action:', parsed.host);
  }
}

function handleInstall(parsed: URL): void {
  const slug = parsed.searchParams.get('slug') ?? '';
  const name = parsed.searchParams.get('name') ?? slug;
  const key = parsed.searchParams.get('key') ?? '';

  if (!slug) {
    console.warn('[DeepLink] Missing slug');
    return;
  }

  // Validate the license signature offline before surfacing anything.
  if (key) {
    const verification = verifyLicenseKey(key);
    if (!verification.valid) {
      console.warn('[DeepLink] Rejected key:', verification.error);
      return;
    }
  }

  deliver(IPC_CHANNELS.MODULE_DEEP_LINK_INSTALL, { slug, name, key });
}

function handleOpen(parsed: URL): void {
  // Standalone tools open their own window from main, independent of the
  // renderer's view router.
  const tool = parsed.searchParams.get('tool');
  if (tool === 'area-editor') {
    // A cold-start link can arrive before the app is ready; defer until then
    // since opening a window requires it.
    if (app.isReady()) openAreaEditorWindow();
    else app.whenReady().then(() => openAreaEditorWindow());
    return;
  }
  if (tool) {
    console.warn('[DeepLink] open: unknown tool:', tool);
    return;
  }

  const view = parsed.searchParams.get('view') ?? '';
  if (!view) {
    console.warn('[DeepLink] open: missing view or tool');
    return;
  }
  // No validation here - the renderer validates against its known view ids
  // (and capability gating) before navigating.
  deliver(IPC_CHANNELS.NAV_DEEP_LINK_OPEN, { view });
}

const PARAM_NAME_RE = /^[A-Z][A-Z0-9_]{0,15}$/;
const MAX_LINK_PARAMS = 100;
const MAX_SOURCE_LEN = 80;

function handleParams(parsed: URL): void {
  const changes: Array<{ name: string; value: number }> = [];
  const open: string[] = [];
  const entries = (parsed.searchParams.get('set') ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  if (entries.length === 0 || entries.length > MAX_LINK_PARAMS) {
    console.warn('[DeepLink] params: missing or too many entries');
    return;
  }
  for (const entry of entries) {
    const [rawName, rawValue, ...rest] = entry.split(':');
    const name = (rawName ?? '').trim().toUpperCase();
    if (!PARAM_NAME_RE.test(name) || rest.length > 0) {
      console.warn('[DeepLink] params: rejected entry', entry);
      return;
    }
    if (rawValue === undefined || rawValue.trim() === '') {
      open.push(name);
      continue;
    }
    const value = Number(rawValue.trim());
    if (!Number.isFinite(value)) {
      console.warn('[DeepLink] params: rejected value', entry);
      return;
    }
    changes.push({ name, value });
  }
  // Shown to the pilot as where the link came from; plain text, one line.
  const source = (parsed.searchParams.get('source') ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_SOURCE_LEN);
  deliver(IPC_CHANNELS.PARAM_DEEP_LINK, { changes, open, source });
}

const LINK_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const MAX_LINK_FACES = 12;

function handleCockpit(parsed: URL): void {
  const cockpit = parsed.searchParams.get('c') ?? '';
  const faces = (parsed.searchParams.get('s') ?? '').split(',').filter(Boolean);
  const look = parsed.searchParams.get('look') || undefined;
  const colors = parsed.searchParams.get('colors') || undefined;
  if (faces.length > MAX_LINK_FACES || ![cockpit, ...faces, look ?? 'x', colors ?? 'x'].every((n) => LINK_NAME_RE.test(n))) {
    console.warn('[DeepLink] cockpit: rejected link');
    return;
  }
  const packed = parsed.searchParams.get('setup');
  const setup = packed ? decodeSetup(packed) : undefined;
  if (setup === null) {
    console.warn('[DeepLink] cockpit: rejected setup');
    return;
  }
  const link: CockpitLink = { cockpit, faces, look, colors, setup };
  deliver(IPC_CHANNELS.COCKPIT_DEEP_LINK, link);
}

const DEV_LINK_PORT = 47312;
const LOCAL_PAGE_RE = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;

/**
 * Development only: macOS gives an unpackaged build no scheme, so a page on this
 * computer asks http://127.0.0.1:47312/cockpit?... for what ardudeck://cockpit?... opens.
 */
export function serveDevCockpitLinks(): void {
  const server = createServer((req, res) => {
    const origin = req.headers.origin ?? '';
    const query = /^\/cockpit\?(.*)$/.exec(req.url ?? '')?.[1];
    if (req.method !== 'GET' || !LOCAL_PAGE_RE.test(origin) || query === undefined) {
      res.writeHead(404).end();
      return;
    }
    handleDeepLink(`${PROTOCOL}://cockpit?${query}`);
    res.writeHead(204, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }).end();
  });
  server.on('error', (err) => console.warn('[DeepLink] dev links unavailable:', err.message));
  server.listen(DEV_LINK_PORT, '127.0.0.1');
}

function deliver(channel: string, payload: unknown): void {
  const win = getWindow?.();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  win.webContents.send(channel, payload);
}
