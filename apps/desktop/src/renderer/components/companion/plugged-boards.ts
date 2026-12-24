import { useEffect } from 'react';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useFlashGuard } from '../../stores/flash-guard-store';
import { useInstrumentDisplayStore, type InstrumentDisplay } from '../../stores/instrument-display-store';
import { useUsbBoards, type UsbBoard } from '../../stores/usb-board-store';
import { portsReady } from '../cockpit/cockpit-api';
import { DISPLAY_BOARDS, boardFits, chipId, defaultConfig } from '../instrument-displays/catalog';
import { ensureForward, hello, sendConfig, syncUsbFeed } from '../instrument-displays/display-api';

/** Restarts the board, so only on a click. A fresh install has not downloaded esptool yet. */
export async function readChip(port: string): Promise<{ chip: string; mac: string } | null> {
  const api = window.electronAPI;
  if (!(await api.esp32CheckEsptool().catch(() => false))) await api.esp32DownloadEsptool().catch(() => null);
  return (await api.esp32Detect(port, true).catch(() => null)) ?? (await api.esp32Detect(port, true).catch(() => null));
}

/** While a page shows the plugged-in boards itself: no popup for them, and those plugged in earlier or just flashed are read too. */
export function useBoardWatch(paused: boolean): void {
  const boards = useUsbBoards((s) => s.boards); const ask = useUsbBoards((s) => s.ask); const held = useUsbBoards((s) => s.held);
  const flashing = useFlashGuard((s) => s.running > 0);
  useEffect(() => { useUsbBoards.setState({ watching: true }); return () => useUsbBoards.setState({ watching: false }); }, []);
  useEffect(() => {
    if (paused || held || flashing || !ask || !portsReady()) return;
    for (const b of boards) if (b.state === 'new') ask(b.port, b.serial);
  }, [boards, ask, paused, held, flashing]);
}

/** Asks the board on this port once more what it runs. */
export const checkAgain = (port: string): void => useUsbBoards.getState().put(port, { state: 'new', fw: undefined });

/** The display this board was before it got another firmware. */
export const displayOfBoard = (displays: InstrumentDisplay[], mac: string | undefined): InstrumentDisplay | undefined =>
  (mac ? displays.find((d) => !d.pending && d.id.toLowerCase() === mac.toLowerCase()) : undefined);

/** Opens the display setup for a board: as the given waiting display, as the display it was before, or as a new one ('new' always does that). False when the board did not answer. */
export async function setUpAsDisplay(usb: UsbBoard, waitingId?: string): Promise<boolean> {
  const found = usb.chip && usb.mac ? { chip: usb.chip, mac: usb.mac } : await readChip(usb.port);
  if (!found) return false;
  const mac = found.mac.toLowerCase(); const store = useInstrumentDisplayStore.getState();
  const asId = waitingId === 'new' ? undefined : waitingId ?? displayOfBoard(store.displays, mac)?.id;
  store.openSetup({ port: usb.port, chip: found.chip, mac, usbSerial: usb.serial, ...(asId ? { asId } : {}) });
  return true;
}

/** Takes a board that has the display firmware already into the list, without flashing it: as the given waiting display, or as a new one with what is on it. False when it did not answer. */
export async function adoptAsDisplay(usb: UsbBoard, name: string, waitingId?: string): Promise<boolean> {
  const { port } = usb; const reply = await hello({ port });
  if (!reply?.mac) return false;
  const store = useInstrumentDisplayStore.getState(); const waiting = store.displays.find((d) => d.id === waitingId);
  const id = reply.mac.toLowerCase(); const chip = chipId(reply.chip) ?? 'esp32'; const { wifi: _w, ...onBoard } = reply.cfg ?? {};
  const brings = { id, chip, port, usbSerial: usb.serial, ip: reply.ip, fw: reply.ver, live: reply.live, wifi: reply.wifi, fwPages: reply.pages, fwPageModes: reply.pageModes };
  if (waiting) {
    // The screen is wired already, so the board keeps its own screen settings.
    const { wifi: _wifi, screen, ...config } = waiting.config; const pass = store.pendingPass[waiting.id];
    if (!(await sendConfig({ port }, { ...config, ...(pass && store.wifiSsid ? { wifi: { ssid: store.wifiSsid, pass } } : {}) }))) return false;
    store.claimDisplay(waiting.id, brings);
    store.patchConfig(id, { screen: { ...screen, ...onBoard.screen } });
  } else {
    const base = defaultConfig(name, (DISPLAY_BOARDS.find((b) => boardFits(b, chip)) ?? DISPLAY_BOARDS[0]!).id);
    store.upsertDisplay({ ...brings, lastSeen: Date.now(), config: { ...base, ...onBoard, name: reply.name || name, screen: { ...base.screen, ...onBoard.screen } } });
  }
  const saved = useInstrumentDisplayStore.getState().displays.find((d) => d.id === id);
  if (saved) await syncUsbFeed(saved);
  if (saved?.ip && !saved.config.off.includes('net')) await ensureForward(saved.ip);
  return true;
}

/** The board on this port got another firmware, so the Cockpit page must not treat it as its own. */
export function leaveCockpit(port: string): void {
  const { board, setBoard } = useCockpitStore.getState();
  if (board?.port === port) setBoard({ ...board, port: undefined, usbSerial: undefined });
}
