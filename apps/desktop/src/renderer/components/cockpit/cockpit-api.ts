import type { CockpitAsk, CockpitConfig, CockpitHello } from '../../../shared/cockpit-types';
import { useCockpitStore } from '../../stores/cockpit-store';
import { ensureForward } from '../instrument-displays/display-api';
import { sameWiring } from './cockpit-model';

/** False until the app restarts with the cockpit parts in main and preload. */
export const cockpitReady = (): boolean => typeof window.electronAPI.cockpitHello === 'function';

export async function askCockpit(port: string, how?: CockpitAsk): Promise<CockpitHello | null> {
  return cockpitReady() ? window.electronAPI.cockpitHello(port, how).catch(() => null) : null;
}
/** Null until the app restarts with it. */
export const pairCockpit = (): ((port: string) => Promise<{ ok: boolean }>) | null => (typeof window.electronAPI.cockpitPair === 'function' ? (port) => window.electronAPI.cockpitPair(port).catch(() => ({ ok: false })) : null);
export async function sendCockpit(port: string, config: Partial<CockpitConfig>): Promise<{ ok: boolean; error?: string }> {
  return cockpitReady() ? window.electronAPI.cockpitSet(port, config).catch((e: unknown) => ({ ok: false, error: String(e) })) : { ok: false };
}

export function isCockpitPort(path: string, usbSerial: string | undefined): boolean {
  const board = useCockpitStore.getState().board;
  return !!board && ((!!usbSerial && board.usbSerial === usbSerial) || board.port === path);
}

/** Telemetry over USB; off frees the port. The board takes it whenever the source it prefers is silent. */
export async function feedCockpit(port: string, on: boolean): Promise<boolean> {
  return typeof window.electronAPI.instrumentDisplayUsbFeed === 'function' ? window.electronAPI.instrumentDisplayUsbFeed(port, on).catch(() => false) : false;
}
/** False until the app restarts with the main process that starts a board cleanly; before that, opening its port could halt it. */
export const portsReady = (): boolean => typeof window.electronAPI.boardFirmware === 'function';
/** Closing and opening the port starts the board again. */
export async function restartCockpit(port: string): Promise<void> { await feedCockpit(port, false); await feedCockpit(port, true); }

/** Makes this the board the page works with, showing what it has. */
export function adoptCockpit(port: string, usbSerial: string | undefined, hello: CockpitHello): void {
  const { board, sent, setBoard, setSent } = useCockpitStore.getState(); const mac = hello.mac.toLowerCase(); const cfg = hello.cfg;
  setBoard({ mac, chip: hello.chip, ver: hello.ver, areas: hello.areas, usbSerial, port });
  if (!cfg?.screens) return;
  let was: Parameters<typeof sameWiring>[0] | null = null; try { was = JSON.parse(sent) as typeof was; } catch { /* nothing sent yet */ }
  const now = { screens: cfg.screens, hud: cfg.hud ?? null };
  if (board?.mac !== mac || !was || !sameWiring(was, now)) setSent(JSON.stringify({ ...cfg, ...now }));
}

/** Called for a port that did not answer as a display. Its answer when a cockpit board is on it. */
export async function cockpitPluggedIn(port: string, usbSerial: string | undefined): Promise<CockpitHello | null> {
  const hello = await askCockpit(port, 'heard');
  if (!hello) return null;
  const { board, kit } = useCockpitStore.getState();
  if (!board?.port || board.port === port || board.mac === hello.mac?.toLowerCase()) adoptCockpit(port, usbSerial, hello);
  await feedCockpit(port, true);
  if (kit.source === 'wifi' && hello.ip) await ensureForward(hello.ip);
  return hello;
}

export function noteCockpitGone(paths: Set<string>): void {
  const { board, setBoard } = useCockpitStore.getState();
  if (board?.port && !paths.has(board.port)) setBoard({ ...board, port: undefined });
}
