import { useLivePush } from './live-push';
import { DISPLAY_NEEDS_USB, type DisplayConfig, type DisplayHello, type HousingCatalog, type DisplayInputId, type DisplayTarget } from '../../../shared/instrument-display-types';
import { useInstrumentDisplayStore, type InstrumentDisplay } from '../../stores/instrument-display-store';

const NET_MAVLINK_PORT = 14550;
const PUSH_DEBOUNCE_MS = 400;

/** False until the app restarts with the display IPC in main and preload. */
export function displayLinkReady(): boolean {
  return typeof window.electronAPI.instrumentDisplayHello === 'function';
}

export function targetOf(display: InstrumentDisplay): DisplayTarget | null {
  if (display.port) return { port: display.port };
  if (display.ip) return { ip: display.ip };
  return null;
}

export async function hello(target: DisplayTarget): Promise<DisplayHello | null> {
  if (!displayLinkReady()) return null;
  return window.electronAPI.instrumentDisplayHello(target).catch(() => null);
}

/** The input the board takes its data from: what it last reported, or else how this computer reaches it. */
export function linkOf(display: InstrumentDisplay): DisplayInputId | 'none' {
  if (!display.silent && display.live && display.live !== 'none') return display.live;
  if (display.port && !display.config.off.includes('usb')) return 'usb';
  if (display.ip && !display.config.off.includes('net')) return 'net';
  return 'none';
}

export const DOOM_ON_BOARD_KEY = 'ardudeck.doom.onBoard';
/** Doom owns the port while it is on the board (DoomCard keeps that in this key). */
function doomOnBoard(display: InstrumentDisplay): boolean {
  try {
    const id = localStorage.getItem(DOOM_ON_BOARD_KEY);
    return !!id && (id === display.id || id === display.port);
  } catch {
    return false;
  }
}

/** When a board last reported its page by itself: a HELLO asked before that is older news. */
const pageAt = new Map<string, number>();

export function boardShows(id: string, page: string | undefined): void {
  pageAt.set(id, Date.now());
  useInstrumentDisplayStore.getState().patchDisplay(id, { page });
}

/** Jumps the board to one page. False when it did not answer. */
export async function showPageOnBoard(display: InstrumentDisplay, page: string): Promise<boolean> {
  const target = targetOf(display);
  if (!target || typeof window.electronAPI.instrumentDisplayShow !== 'function') return false;
  await syncUsbFeed(display);
  const r = await window.electronAPI.instrumentDisplayShow(target, page).catch(() => null);
  if (r?.ok) boardShows(display.id, page);
  return r?.ok ?? false;
}

/** Asks a board again what it is using. The answer at plug-in comes before any telemetry, so it says "none". */
export async function refreshDisplay(display: InstrumentDisplay): Promise<void> {
  if (display.pending || !displayLinkReady()) return;
  const usb = !!display.port && !display.config.off.includes('usb');
  if (!usb && !display.ip) return;
  // A flash or setup closed without finishing leaves the feed off, and the check below only talks over a running feed.
  // A board that stopped answering may run other firmware by now: leave its port free until it is plugged in again or used.
  if (usb && !display.silent && !doomOnBoard(display)) await syncUsbFeed(display);
  const target: DisplayTarget = usb ? { port: display.port, openOnly: true } : { ip: display.ip };
  let reply: DisplayHello | null;
  let asked = 0;
  try {
    asked = Date.now();
    reply = await window.electronAPI.instrumentDisplayHello(target);
    // Undefined: its port is not open right now, which says nothing about the board.
    if (reply === undefined) return;
    reply ??= await window.electronAPI.instrumentDisplayHello(target);
    if (reply === undefined) return;
  } catch {
    return;
  }
  const store = useInstrumentDisplayStore.getState();
  if (!store.displays.some((d) => d.id === display.id)) return;
  if (!reply) { store.patchDisplay(display.id, { silent: true }); return; }
  if (reply.mac?.toLowerCase() !== display.id.toLowerCase()) return;
  store.patchDisplay(display.id, { silent: false, live: reply.live, wifi: reply.wifi, ip: reply.ip ?? display.ip, fw: reply.ver, fwPages: reply.pages, fwPageModes: reply.pageModes, lastSeen: Date.now(), ...((pageAt.get(display.id) ?? 0) > asked ? {} : { page: reply.page }) });
}

/** Asks the display how its Wi-Fi is doing until it has joined or given up, at most about 20 s. */
export async function watchWifi(target: DisplayTarget, id: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const reply = await hello(target);
    const display = useInstrumentDisplayStore.getState().displays.find((d) => d.id === id);
    if (!reply || !display) return;
    useInstrumentDisplayStore.getState().patchDisplay(id, { wifi: reply.wifi, ip: reply.ip ?? display.ip });
    if (!reply.wifi || reply.wifi !== 'joining') return;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** 'usb' when the board wants to meet this computer over USB first. */
export async function trySendConfig(target: DisplayTarget, config: Partial<DisplayConfig>): Promise<'ok' | 'usb' | 'failed'> {
  if (!displayLinkReady()) return 'failed';
  const r = await window.electronAPI.instrumentDisplaySet(target, config as DisplayConfig).catch(() => null);
  return r?.ok ? 'ok' : r?.error === DISPLAY_NEEDS_USB ? 'usb' : 'failed';
}

export async function sendConfig(target: DisplayTarget, config: Partial<DisplayConfig>): Promise<boolean> {
  return (await trySendConfig(target, config)) === 'ok';
}

export async function identify(display: InstrumentDisplay): Promise<boolean> {
  const target = targetOf(display);
  if (!target || !displayLinkReady()) return false;
  const r = await window.electronAPI.instrumentDisplayIdentify(target).catch(() => null);
  return r?.ok ?? false;
}

export async function testAlert(display: InstrumentDisplay, word: string, detail: string): Promise<boolean> {
  const target = targetOf(display);
  if (!target || !displayLinkReady()) return false;
  const r = await window.electronAPI.instrumentDisplayAlert(target, word, detail).catch(() => null);
  return r?.ok ?? false;
}

/** Displays plugged into this computer get the vehicle stream on USB unless that input is off. */
export async function syncUsbFeed(display: InstrumentDisplay): Promise<void> {
  if (!display.port || typeof window.electronAPI.instrumentDisplayUsbFeed !== 'function') return;
  await window.electronAPI.instrumentDisplayUsbFeed(display.port, !display.config.off.includes('usb')).catch(() => false);
}

/** The merged image for one board build; an app started before per-board builds only knows the ESP32 one. */
export async function firmwarePath(firmware: string): Promise<string | null> {
  if (typeof window.electronAPI.instrumentDisplayFirmware !== 'function') return null;
  const found = await window.electronAPI.instrumentDisplayFirmware(firmware).catch(() => null);
  return found && found.endsWith(`ardudeck-display-${firmware}.bin`) ? found : null;
}

/** Housings and cockpits shipped with the app; asked each time, so a new import shows without a restart (the main side keeps it until the file changes). */
export function housingCatalog(): Promise<HousingCatalog | null> {
  if (typeof window.electronAPI.instrumentDisplayHousings !== 'function') return Promise.resolve(null);
  return window.electronAPI.instrumentDisplayHousings().catch(() => null);
}

export async function housingFile(rel: string): Promise<Uint8Array | null> {
  if (typeof window.electronAPI.instrumentDisplayHousingFile !== 'function') return null;
  return window.electronAPI.instrumentDisplayHousingFile(rel).catch(() => null);
}

export async function saveHousing(id: string, what: 'stl' | 'cutout'): Promise<{ success: boolean; folder?: string; count?: number; error?: string }> {
  if (typeof window.electronAPI.instrumentDisplayHousingSave !== 'function') return { success: false };
  return window.electronAPI.instrumentDisplayHousingSave(id, what).catch((e: unknown) => ({ success: false, error: String(e) }));
}

interface ForwardStatus {
  running: boolean;
  listenPort: number | null;
  endpoints: { host: string; port: number }[];
}

/** Wi-Fi displays get MAVLink through Link's UDP forward, added next to whatever is already forwarded. */
export async function ensureForward(ip: string, port = NET_MAVLINK_PORT): Promise<boolean> {
  try {
    const status = await window.electronAPI.mavlinkForwardStatus() as ForwardStatus | null;
    const endpoints = status?.endpoints ?? [];
    if (status?.running && endpoints.some((e) => e.host === ip && e.port === port)) return true;
    const next = [...endpoints.filter((e) => e.host !== ip), { host: ip, port }];
    if (status?.running) await window.electronAPI.mavlinkForwardStop();
    // A display only listens. On 14550 the forward could take packets from a vehicle that is connected there.
    await window.electronAPI.mavlinkForwardStart({ listenPort: status?.listenPort ?? 0, endpoints: next });
    return true;
  } catch {
    return false;
  }
}

export async function dropForward(ip: string): Promise<void> {
  try {
    const status = await window.electronAPI.mavlinkForwardStatus() as ForwardStatus | null;
    if (!status?.running || !status.endpoints.some((e) => e.host === ip)) return;
    const next = status.endpoints.filter((e) => e.host !== ip);
    await window.electronAPI.mavlinkForwardStop();
    if (next.length > 0) await window.electronAPI.mavlinkForwardStart({ listenPort: status.listenPort ?? undefined, endpoints: next });
  } catch {
    // The Link popover shows the real forward state.
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Live changes: every edit reaches the display a moment later, over USB or Wi-Fi. */
export function pushLater(displayId: string): void {
  const prev = timers.get(displayId);
  if (prev) clearTimeout(prev);
  timers.set(displayId, setTimeout(() => {
    timers.delete(displayId);
    const display = useInstrumentDisplayStore.getState().displays.find((d) => d.id === displayId);
    const target = display ? targetOf(display) : null;
    if (!display || !target) return;
    // Wi-Fi and screen settings are set on the board by the wizard; this copy can be older than the board's.
    const { wifi: _wifi, screen: _screen, ...config } = display.config;
    void syncUsbFeed(display).then(() => trySendConfig(target, config)).then((sent) => {
      if (sent !== 'failed') useInstrumentDisplayStore.getState().patchDisplay(displayId, { needsUsb: sent === 'usb' });
      if (sent === 'ok') useLivePush.getState().note(displayId);
    });
  }, PUSH_DEBOUNCE_MS));
}
