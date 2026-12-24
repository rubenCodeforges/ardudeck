import type { ScreenPins } from './wiring';
import type { ConnectOptions } from '../../../shared/ipc-channels';

/** How a template's board is wired, which port settings it needs and how to reach it afterwards. Values are each project's own defaults. */
export interface TemplateLink {
  /** The other end of the wires. */
  to: 'fc' | 'gnss';
  ways: ('uart' | 'usb')[];
  /** The board's serial GPIOs per chip; `'*'` is every variant. A Jetson has header pin numbers here. */
  pins?: Record<string, { tx: number; rx: number }>;
  /** The firmware starts without pins; these are the ones to enter in its settings. */
  pinsToSet?: boolean;
  /** Optional round status screen the firmware draws on, by chip. */
  screen?: Record<string, ScreenPins>;
  /** ArduDeck enters them over the board's web API. Not for ESP-NOW: the ground board of a pair needs other pins. */
  autoPins?: boolean;
  /** Null: the board finds the rate by itself. */
  baud: number | null;
  /** 'port': the telemetry port's 5 V is enough. 'bec': needs its own 5 V 3 A. 'own': its own supply. */
  power: 'port' | 'bec' | 'own';
  wifi?: { ssid: string; pass?: string; /** Locale key under companion:link.pass, for one that is not fixed. */ passKey?: 'installer' | 'open' };
  page?: string;
  login?: string;
  video?: string;
  host?: string;
  udp?: 'listen' | 'client';
  tcp?: boolean;
  /** Locale key under companion:link.note. */
  note?: string;
  command?: string;
}

const PI = { '*': { tx: 14, rx: 15 } };
const JETSON = { '*': { tx: 8, rx: 10 } };
const DRONEBRIDGE_PINS = { ESP32: { tx: 17, rx: 16 }, 'ESP32-S2': { tx: 17, rx: 18 }, 'ESP32-S3': { tx: 6, rx: 5 }, 'ESP32-C3': { tx: 5, rx: 4 }, 'ESP32-C6': { tx: 21, rx: 2 } };
const DRONEBRIDGE = { to: 'fc', ways: ['uart'], pins: DRONEBRIDGE_PINS, pinsToSet: true, baud: 57600, power: 'port', wifi: { ssid: 'DroneBridge for ESP32', pass: 'dronebridge' }, page: 'http://192.168.2.1', host: '192.168.2.1' } satisfies TemplateLink;
/** Our install scripts: Wi-Fi made from the host name, MAVLink broadcast on it. */
const PI_AP = { to: 'fc', ways: ['uart', 'usb'], pins: PI, baud: 921600, power: 'bec', wifi: { ssid: 'ArduDeck-raspberrypi', passKey: 'installer' }, host: '10.42.0.1', udp: 'listen', tcp: true } satisfies TemplateLink;

export const TEMPLATE_LINKS: Record<string, TemplateLink> = {
  'dronebridge-wifi': { ...DRONEBRIDGE, autoPins: true, udp: 'client', tcp: true },
  'dronebridge-espnow': { ...DRONEBRIDGE, note: 'espnow' },
  'esp32-mavlink-bridge': {
    screen: { ESP32: { scl: 18, sda: 23, res: 4, dc: 2, cs: 15 }, 'ESP32-S3': { scl: 7, sda: 9, res: 4, dc: 3, cs: 2 }, 'ESP32-C3': { scl: 4, sda: 6, res: 3, dc: 5, cs: 7 }, 'ESP32-S2': { scl: 7, sda: 11, res: 5, dc: 9, cs: 12 }, 'ESP32-C6': { scl: 6, sda: 7, res: 1, dc: 0, cs: 10 } },
    to: 'fc', ways: ['uart'], pins: { ESP32: { tx: 17, rx: 16 }, 'ESP32-S3': { tx: 6, rx: 5 }, 'ESP32-C3': { tx: 1, rx: 0 }, 'ESP32-S2': { tx: 17, rx: 18 }, 'ESP32-C6': { tx: 21, rx: 20 } },
    baud: null, power: 'port', wifi: { ssid: 'ArduDeck-Bridge-XXXX', pass: 'ardudeck' }, page: 'http://192.168.4.1', host: '192.168.4.1', udp: 'client', tcp: true, note: 'ownPassword',
  },
  'esp32-xbee-ntrip': { to: 'gnss', ways: ['uart'], pins: { ESP32: { tx: 1, rx: 3 } }, baud: 115200, power: 'port', wifi: { ssid: 'ESP_XBee_XXXXXX', passKey: 'open' }, page: 'http://192.168.4.1', note: 'xbee' },
  'pi-telemetry-bridge': PI_AP,
  'pi-video-telemetry': { ...PI_AP, video: 'rtsp://10.42.0.1:8554/cam' },
  'rpanion-server': { to: 'fc', ways: ['uart', 'usb'], pins: PI, baud: 921600, power: 'bec', wifi: { ssid: 'rpanion', pass: 'rpanion123' }, page: 'http://10.0.2.100:3001', login: 'admin / admin', udp: 'listen', note: 'rpanion' },
  blueos: { to: 'fc', ways: ['usb'], baud: null, power: 'bec', wifi: { ssid: 'BlueOS (...)', pass: 'blueosap' }, page: 'http://192.168.42.1', host: '192.168.42.1', udp: 'client', note: 'blueos' },
  'pi-mavsdk-autonomy': { to: 'fc', ways: ['uart', 'usb'], pins: PI, baud: 921600, power: 'bec', tcp: true, note: 'yourNetwork' },
  'openhd-air': { to: 'fc', ways: ['uart'], pins: PI, baud: 115200, power: 'bec', udp: 'listen', note: 'openhd' },
  'pi-str2str-base': { to: 'gnss', ways: ['usb', 'uart'], pins: PI, baud: 115200, power: 'bec', note: 'str2str' },
  'pi-mavproxy-ntrip': { to: 'fc', ways: ['uart', 'usb'], pins: PI, baud: 921600, power: 'bec', note: 'mavproxy', command: 'mavproxy.py --master=/dev/serial0,921600 --load-module ntrip' },
  'jetson-cv-companion': { to: 'fc', ways: ['uart', 'usb'], pins: JETSON, baud: 921600, power: 'own', tcp: true, note: 'yourNetwork' },
};

export const UDP_PORT = 14550;
export const TCP_PORT = 5760;

export function connectOptions(kind: 'udp' | 'tcp', link: Pick<TemplateLink, 'udp'>, host: string): ConnectOptions {
  if (kind === 'tcp') return { type: 'tcp', host, tcpPort: TCP_PORT, protocol: 'mavlink' };
  if (link.udp === 'listen') return { type: 'udp', udpPort: UDP_PORT, udpMode: 'listen', protocol: 'mavlink' };
  return { type: 'udp', udpMode: 'client', udpRemoteHost: host, udpRemotePort: UDP_PORT, udpClientLocalPort: UDP_PORT, protocol: 'mavlink' };
}
