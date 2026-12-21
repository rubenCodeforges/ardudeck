// apps/desktop/src/main/testing/tools.ts
import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'crypto';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { TESTING_CHANNELS } from '../../shared/testing-channels';

const SCREENSHOT_DIR = join(homedir(), '.ardudeck', 'screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

let mainWindow: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win;
  // Keep painting while the window is covered, or screenshots return stale frames.
  win.webContents.setBackgroundThrottling(false);
}

async function callRenderer(channel: string, params: any = {}, timeoutMs = 30000): Promise<any> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Main window not available');
  }

  const requestId = randomUUID();
  const responseChannel = `${channel}:response`;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ipcMain.removeListener(responseChannel, handler);
      reject(new Error(`Renderer timeout (${timeoutMs}ms) for ${channel}`));
    }, timeoutMs);

    const handler = (_event: any, id: string, result: any) => {
      if (id !== requestId) return;
      clearTimeout(timeout);
      ipcMain.removeListener(responseChannel, handler);
      if (result.success) {
        resolve(result.data);
      } else {
        const err = new Error(result.error);
        (err as any).selector = result.selector;
        (err as any).timeout = result.timeout;
        reject(err);
      }
    };

    ipcMain.on(responseChannel, handler);
    mainWindow!.webContents.send(channel, requestId, params);
  });
}

// --- Tool implementations ---

export async function screenshot(params?: {
  region?: { x: number; y: number; width: number; height: number };
  maxWidth?: number;
  format?: 'jpeg' | 'png';
  viewport?: { width: number; height: number };
}): Promise<string> {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window not available');

  if (params?.viewport) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    mainWindow.setContentSize(params.viewport.width, params.viewport.height);
    await new Promise((r) => setTimeout(r, 600));
  }

  const rect = params?.region
    ? { x: params.region.x, y: params.region.y, width: params.region.width, height: params.region.height }
    : undefined;

  // A covered window paints nothing, so the first capture is stale: wake it, let it repaint, capture again.
  const wc = mainWindow.webContents;
  await wc.capturePage(rect);
  wc.invalidate();
  await new Promise((r) => setTimeout(r, 400));
  let image = await wc.capturePage(rect);

  // Default stays small for agents reading the image; maxWidth 0 keeps full Retina resolution.
  const maxWidth = params?.maxWidth ?? 1024;
  const size = image.getSize();
  if (maxWidth > 0 && size.width > maxWidth) {
    const scale = maxWidth / size.width;
    image = image.resize({
      width: Math.round(size.width * scale),
      height: Math.round(size.height * scale),
      quality: 'best',
    });
  }

  // Save to file and return the path: no base64 over the wire
  const png = params?.format === 'png';
  const filePath = join(SCREENSHOT_DIR, `screenshot-${Date.now()}.${png ? 'png' : 'jpg'}`);
  writeFileSync(filePath, png ? image.toPNG() : image.toJPEG(80));
  return filePath;
}

export async function findElementsTool(params: { query: string; by?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.FIND_ELEMENTS, params);
}

export async function getPageStateTool(): Promise<any> {
  return callRenderer(TESTING_CHANNELS.GET_PAGE_STATE);
}

export async function getStoreStateTool(params: { storeName: string; path?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.GET_STORE_STATE, params);
}

export async function getElementTextTool(params: { selector: string; by?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.GET_ELEMENT_TEXT, params);
}

export async function listTestIdsTool(params?: { scope?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.LIST_TEST_IDS, params || {});
}

export async function getAppInfoTool(): Promise<any> {
  const rendererInfo = await callRenderer(TESTING_CHANNELS.GET_APP_INFO);
  return {
    ...rendererInfo,
    platform: process.platform,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    devMode: true,
  };
}

export async function getViewsTool(): Promise<any> {
  return callRenderer(TESTING_CHANNELS.GET_VIEWS);
}

export async function clickTool(params: { selector: string; by?: string; options?: any }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.CLICK, params);
}

export async function typeTool(params: { selector: string; text: string; by?: string; options?: any }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.TYPE, params);
}

export async function selectTool(params: { selector: string; value: string; by?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.SELECT, params);
}

export async function scrollTool(params: { selector?: string; direction: string; amount?: number }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.SCROLL, params);
}

export async function keyboardTool(params: { key: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.KEYBOARD, params);
}

export async function hoverTool(params: { selector: string; by?: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.HOVER, params);
}

export async function navigateTool(params: { view: string }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.NAVIGATE, params);
}

export async function waitForElementTool(params: { selector: string; by?: string; options?: any }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.WAIT_FOR_ELEMENT, params);
}

export async function waitForStoreTool(params: { storeName: string; path: string; value: any; timeout?: number }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.WAIT_FOR_STORE, params);
}

// --- Control flow -----------------------------------------------------------

export async function waitForIdleTool(params?: { timeout?: number }): Promise<any> {
  return callRenderer(TESTING_CHANNELS.WAIT_FOR_IDLE, params || {});
}

export async function sitlStatusTool(): Promise<any> {
  return callRenderer(TESTING_CHANNELS.SITL_STATUS);
}

export async function sitlStartTool(params: unknown): Promise<any> {
  return callRenderer(TESTING_CHANNELS.SITL_START, params, 60000);
}

export async function sitlStopTool(): Promise<any> {
  return callRenderer(TESTING_CHANNELS.SITL_STOP, {}, 30000);
}

// --- Onboard flight logs (no save dialog) ------------------------------------

const TEST_LOG_DIR = join(homedir(), '.ardudeck', 'test-logs');

export async function fcLogListTool(): Promise<any> {
  const bridge = (await import('./log-bridge.js')).getFcLogBridge();
  if (!bridge) throw new Error('Log download is not ready yet');
  return bridge.list();
}

export async function fcLogDownloadTool(params: { logId?: number }): Promise<any> {
  const bridge = (await import('./log-bridge.js')).getFcLogBridge();
  if (!bridge) throw new Error('Log download is not ready yet');
  const logs = await bridge.list();
  if (logs.length === 0) throw new Error('The vehicle has no logs');
  const entry = params.logId != null
    ? logs.find((l) => l.id === params.logId)
    : logs.reduce((a, b) => (b.id > a.id ? b : a));
  if (!entry) throw new Error(`No log ${params.logId}; available: ${logs.map((l) => l.id).join(', ')}`);
  const started = Date.now();
  const { data, source } = await bridge.download(entry.id, entry.size);
  const ms = Date.now() - started;
  if (!data) throw new Error(`Download of log ${entry.id} failed after ${ms} ms`);
  mkdirSync(TEST_LOG_DIR, { recursive: true });
  const path = join(TEST_LOG_DIR, `log_${entry.id}_${started}.bin`);
  writeFileSync(path, data);
  return {
    logId: entry.id,
    bytes: data.length,
    expectedBytes: entry.size,
    ms,
    kbPerSec: Math.round(data.length / 1024 / Math.max(0.001, ms / 1000)),
    source,
    path,
  };
}
