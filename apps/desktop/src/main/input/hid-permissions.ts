import { session } from 'electron';

// HID usage pages a flight controller can live on: Generic Desktop (sticks, pads) and Simulation (throttles, pedals).
const GENERIC_DESKTOP = 0x01;
const SIMULATION = 0x02;
const JOYSTICK = 0x04;
const GAMEPAD = 0x05;
const MULTI_AXIS = 0x08;

function isOwnPage(origin: string): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  return origin.startsWith('file://') || (!!dev && new URL(dev).origin === new URL(origin).origin);
}

interface HidCollection { usagePage?: number; usage?: number }

function isGameController(collections: HidCollection[] | undefined): boolean {
  return (collections ?? []).some((c) =>
    c.usagePage === SIMULATION
    || (c.usagePage === GENERIC_DESKTOP && (c.usage === JOYSTICK || c.usage === GAMEPAD || c.usage === MULTI_AXIS)));
}

/** Lets ArduDeck's own pages read controllers over WebHID without a browser chooser, and see which ones are on USB. */
export function setupHidPermissions(): void {
  const ses = session.defaultSession;
  ses.setDevicePermissionHandler((details) => details.deviceType === 'hid' || (details.deviceType === 'usb' && isOwnPage(details.origin)));
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    // Never a keyboard or mouse: only something that reports as a stick, pad, throttle or pedals.
    const pick = details.deviceList.find((d) => isGameController((d as { collections?: HidCollection[] }).collections));
    callback(pick?.deviceId ?? '');
  });
}
