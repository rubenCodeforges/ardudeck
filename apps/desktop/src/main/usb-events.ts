// One app-wide "USB devices changed" signal from libusb attach/detach, so port lists refresh on plug instead of on a poll.

import { createRequire } from 'module';

type Listener = () => void;

const DEBOUNCE_MS = 300;
/** The serial device node can show up a moment after the USB attach, so listeners hear once more. */
const SETTLE_MS = 1500;

const listeners = new Set<Listener>();
let state: 'idle' | 'on' | 'failed' = 'idle';
let debounce: ReturnType<typeof setTimeout> | null = null;
let settle: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const l of [...listeners]) {
    try { l(); } catch (e) { console.warn('[usb-events] listener failed:', e); } // i18n-exempt
  }
}

function changed(): void {
  if (debounce) clearTimeout(debounce);
  if (settle) clearTimeout(settle);
  debounce = setTimeout(() => { debounce = null; emit(); }, DEBOUNCE_MS);
  settle = setTimeout(() => { settle = null; emit(); }, SETTLE_MS);
}

function start(): boolean {
  if (state !== 'idle') return state === 'on';
  try {
    const require = createRequire(import.meta.url);
    const { usb } = require('usb') as typeof import('usb');
    usb.on('attach', changed);
    usb.on('detach', changed);
    // libusb's hotplug thread must not keep the app from quitting.
    usb.unrefHotplugEvents();
    state = 'on';
  } catch (e) {
    state = 'failed';
    console.warn('[usb-events] attach events unavailable, callers poll instead:', e instanceof Error ? e.message : e); // i18n-exempt
  }
  return state === 'on';
}

/** True when attach/detach events run; false means the caller should keep polling. */
export function usbEventsAvailable(): boolean {
  return start();
}

/** Calls back (debounced) whenever a USB device is plugged or unplugged. Returns the unsubscribe. */
export function onUsbDevicesChanged(listener: Listener): () => void {
  start();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
