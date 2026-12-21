import { identityOf, matchController, usbId, type ControllerMatch, type DeviceIdentity, type HidUsageHints } from './input-catalog';

// Minimal WebHID shapes: the DOM lib in this TS version does not ship them.
interface HidReportItem {
  usages?: number[];
  usageMinimum?: number;
  usageMaximum?: number;
  isRange?: boolean;
  isArray?: boolean;
  isConstant?: boolean;
  hasNull?: boolean;
  reportSize?: number;
  reportCount?: number;
  logicalMinimum?: number;
  logicalMaximum?: number;
}
interface HidReportInfo { reportId?: number; items?: HidReportItem[] }
interface HidCollectionInfo {
  usagePage?: number;
  usage?: number;
  inputReports?: HidReportInfo[];
}
interface HidDeviceLike extends EventTarget {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  collections: HidCollectionInfo[];
  open(): Promise<void>;
}
interface HidInputReportEventLike extends Event { device: HidDeviceLike; reportId: number; data: DataView }
interface HidLike extends EventTarget {
  getDevices(): Promise<HidDeviceLike[]>;
  requestDevice(o: { filters: Array<{ usagePage?: number; usage?: number }> }): Promise<HidDeviceLike[]>;
}

const PAGE_DESKTOP = 0x01;
const PAGE_SIM = 0x02;
const PAGE_BUTTON = 0x09;
const USAGE_HAT = 0x39;
const USAGE_STEERING = 0xc8;
// Axis numbers match the Gamepad API (usage minus 0x30, hat on 9), so a saved setup fits whichever API reads the device.
const FIRST_AXIS = 0x30;
const LAST_AXIS = 0x38;
const HAT_AXIS = USAGE_HAT - FIRST_AXIS;
const HAT_RELEASED = 9 / 7;

export const HID_FILTERS = [
  { usagePage: PAGE_DESKTOP, usage: 0x04 },
  { usagePage: PAGE_DESKTOP, usage: 0x05 },
  { usagePage: PAGE_DESKTOP, usage: 0x08 },
  { usagePage: PAGE_SIM },
];

type Field =
  | { type: 'axis'; slot: number; bit: number; size: number; min: number; max: number }
  | { type: 'button'; slot: number; bit: number; size: number }
  | { type: 'hat'; slot: number; bit: number; size: number; min: number; max: number };

interface ParsedReport { fields: Field[]; bits: number }

export interface HidSnapshot extends DeviceIdentity {
  match: ControllerMatch;
  axes: number[];
  buttons: number[];
}

function hid(): HidLike | null {
  return typeof navigator !== 'undefined' && 'hid' in navigator ? (navigator as unknown as { hid: HidLike }).hid : null;
}

function readBits(dv: DataView, bit: number, size: number, signed: boolean): number {
  let v = 0;
  for (let i = 0; i < size; i++) {
    const b = bit + i;
    const byte = b >> 3;
    if (byte >= dv.byteLength) break;
    if ((dv.getUint8(byte) >> (b & 7)) & 1) v |= 1 << i;
  }
  if (signed && size < 32 && v & (1 << (size - 1))) v -= 1 << size;
  return v;
}

class HidDeviceReader {
  readonly snapshot: HidSnapshot;
  private reports = new Map<number, ParsedReport>();

  constructor(readonly device: HidDeviceLike) {
    const hints: HidUsageHints = { gamepad: false, joystick: false, wheel: false };
    const used = new Set<number>();
    const unplaced: Array<Extract<Field, { type: 'axis' }>> = [];
    let buttonCount = 0;
    const take = (slot: number): number => { used.add(slot); return slot; };
    // Chromium already lists nested items on the top collection, so children are not walked again.
    for (const c of device.collections) {
      if (c.usagePage === PAGE_DESKTOP && c.usage === 0x04) hints.joystick = true;
      if (c.usagePage === PAGE_DESKTOP && c.usage === 0x05) hints.gamepad = true;
      for (const r of c.inputReports ?? []) {
        const id = r.reportId ?? 0;
        const parsed = this.reports.get(id) ?? { fields: [], bits: 0 };
        for (const it of r.items ?? []) {
          const size = it.reportSize ?? 0;
          const count = it.reportCount ?? 0;
          for (let i = 0; i < count; i++) {
            const bit = parsed.bits;
            parsed.bits += size;
            if (it.isConstant || it.isArray) continue;
            const usage = it.isRange ? (it.usageMinimum ?? 0) + i : it.usages?.[Math.min(i, (it.usages?.length ?? 1) - 1)] ?? 0;
            const page = usage >>> 16;
            const id16 = usage & 0xffff;
            const min = it.logicalMinimum ?? 0;
            const max = it.logicalMaximum ?? 1;
            if (page === PAGE_BUTTON) {
              const slot = id16 > 0 ? id16 - 1 : buttonCount;
              buttonCount = Math.max(buttonCount, slot + 1);
              parsed.fields.push({ type: 'button', slot, bit, size });
            } else if (page === PAGE_DESKTOP && id16 === USAGE_HAT) {
              // A second hat has no place in the Gamepad layout and is left out, as Chromium does.
              if (!used.has(HAT_AXIS)) parsed.fields.push({ type: 'hat', slot: take(HAT_AXIS), bit, size, min, max });
            } else if (page === PAGE_DESKTOP && id16 >= FIRST_AXIS && id16 <= LAST_AXIS && !used.has(id16 - FIRST_AXIS)) {
              parsed.fields.push({ type: 'axis', slot: take(id16 - FIRST_AXIS), bit, size, min, max });
            } else if (page === PAGE_SIM || (page === PAGE_DESKTOP && id16 >= FIRST_AXIS && id16 <= LAST_AXIS)) {
              if (page === PAGE_SIM && id16 === USAGE_STEERING) hints.wheel = true;
              const f: Extract<Field, { type: 'axis' }> = { type: 'axis', slot: -1, bit, size, min, max };
              parsed.fields.push(f);
              unplaced.push(f);
            }
          }
        }
        this.reports.set(id, parsed);
      }
    }
    let free = 0;
    for (const f of unplaced) {
      while (used.has(free) || free === HAT_AXIS) free++;
      f.slot = take(free);
    }
    const ident = identityOf(usbId(device.vendorId, device.productId), device.productName);
    const axes = new Array<number>(used.size ? Math.max(...used) + 1 : 0).fill(0);
    if (used.has(HAT_AXIS)) axes[HAT_AXIS] = HAT_RELEASED;
    this.snapshot = { ...ident, match: matchController(ident, false, hints), axes, buttons: new Array<number>(buttonCount).fill(0) };
  }

  onReport(reportId: number, data: DataView): void {
    const r = this.reports.get(reportId);
    if (!r) return;
    for (const f of r.fields) {
      if (f.type === 'button') {
        this.snapshot.buttons[f.slot] = readBits(data, f.bit, f.size, false) !== 0 ? 1 : 0;
        continue;
      }
      const v = readBits(data, f.bit, f.size, f.min < 0) - f.min;
      const span = f.max - f.min;
      if (f.type === 'axis') this.snapshot.axes[f.slot] = span > 0 ? Math.min(1, Math.max(-1, (v / span) * 2 - 1)) : 0;
      else this.snapshot.axes[f.slot] = v >= 0 && v <= span ? (Math.round((v / (span + 1)) * 8) / 7) * 2 - 1 : HAT_RELEASED;
    }
  }
}

const readers = new Map<HidDeviceLike, HidDeviceReader>();
let listening = false;

async function attach(device: HidDeviceLike): Promise<void> {
  if (readers.has(device)) return;
  try {
    if (!device.opened) await device.open();
    readers.set(device, new HidDeviceReader(device));
    device.addEventListener('inputreport', onInputReport);
  } catch {
    // Claimed by the OS or another app: it may still show up through the Gamepad API.
  }
}

function onInputReport(e: Event): void {
  const ev = e as HidInputReportEventLike;
  readers.get(ev.device)?.onReport(ev.reportId, ev.data);
}

// macOS asks for Input Monitoring the first time HID is enumerated, so it only happens after the pilot asks for it.
const HID_OPT_IN_KEY = 'ardudeck.input.hidOptIn';

export function hidOptedIn(): boolean {
  try { return localStorage.getItem(HID_OPT_IN_KEY) === '1'; } catch { return false; }
}

/** Open every HID game controller this app may use and keep reading it; a no-op until the pilot opted in. */
export async function startHid(): Promise<void> {
  const api = hid();
  if (!api || !hidOptedIn()) return;
  if (!listening) {
    listening = true;
    api.addEventListener('connect', (e) => void attach((e as unknown as { device: HidDeviceLike }).device));
    api.addEventListener('disconnect', (e) => { readers.delete((e as unknown as { device: HidDeviceLike }).device); });
  }
  for (const d of await api.getDevices()) await attach(d);
}

/** Ask for a controller the OS has not shared yet (HOTAS, pedals, button boxes). */
export async function pairHidDevice(): Promise<void> {
  const api = hid();
  if (!api) return;
  try { localStorage.setItem(HID_OPT_IN_KEY, '1'); } catch { /* opt-in lasts this session only */ }
  const picked = await api.requestDevice({ filters: HID_FILTERS });
  for (const d of picked) await attach(d);
  await startHid();
}

export function hidSnapshots(): HidSnapshot[] {
  return Array.from(readers.values()).map((r) => r.snapshot);
}

export function hidAvailable(): boolean {
  return hid() !== null;
}
