import { identityOf, matchUsbDevice, usbId, type ControllerMatch, type DeviceIdentity } from './input-catalog';

// WebUSB only lists what is on the bus here; controllers are never opened through it.
interface UsbDeviceLike { vendorId: number; productId: number; productName?: string }
interface UsbLike extends EventTarget { getDevices(): Promise<UsbDeviceLike[]> }

export interface UsbController extends DeviceIdentity { match: ControllerMatch }

let found: UsbController[] = [];
let started = false;

function usb(): UsbLike | null {
  return typeof navigator !== 'undefined' && 'usb' in navigator ? (navigator as unknown as { usb: UsbLike }).usb : null;
}

async function scan(api: UsbLike): Promise<void> {
  const list = await api.getDevices();
  found = list.flatMap((d) => {
    const ident = identityOf(usbId(d.vendorId, d.productId), d.productName ?? '');
    const match = matchUsbDevice(ident);
    return match ? [{ ...ident, match }] : [];
  });
}

/** Keep a list of known controllers on USB, so one is noticed before its first button press. */
export function startUsbPresence(): void {
  const api = usb();
  if (!api || started) return;
  started = true;
  const refresh = () => void scan(api).catch(() => {});
  api.addEventListener('connect', refresh);
  api.addEventListener('disconnect', refresh);
  refresh();
}

export const usbControllers = (): readonly UsbController[] => found;
