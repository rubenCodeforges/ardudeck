type UsbApi = { usbWatchStart?: () => Promise<boolean>; onUsbDeviceChanged?: (cb: () => void) => () => void };

/** Calls back on USB plug/unplug from main. Resolves false when events are unavailable, so the caller keeps polling. */
export async function subscribeUsbChanges(cb: () => void): Promise<{ events: boolean; off: () => void }> {
  const api = window.electronAPI as unknown as UsbApi;
  if (!api.usbWatchStart || !api.onUsbDeviceChanged) return { events: false, off: () => undefined };
  const events = await api.usbWatchStart().catch(() => false);
  if (!events) return { events: false, off: () => undefined };
  return { events: true, off: api.onUsbDeviceChanged(cb) };
}
