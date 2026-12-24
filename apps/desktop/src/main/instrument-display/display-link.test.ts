import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('serialport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('serialport')>();
  return { ...actual, SerialPort: actual.SerialPortMock };
});
vi.mock('./housings.js', () => ({ displayAssetRoots: () => [] }));

import { SerialPort, SerialPortMock } from 'serialport';
import { cockpitAnswers, displayHello, otherAnswers, displaySet, setFeedRoi, forwardToUsbFeeds, hasUsbFeed, serialCapture, setUsbFeed, withFeedPaused } from './display-link.js';

const PORT = '/dev/board';
const SHOT_BYTES = 240 * 240 * 2;

beforeEach(() => SerialPortMock.binding.createPort(PORT, { echo: false, record: true }));
afterEach(async () => {
  await setUsbFeed(PORT, false);
  SerialPortMock.binding.reset();
});

/** Answers commands written to whichever port object is open. */
function board(reply: (command: string) => Buffer[]): void {
  const write = SerialPort.prototype.write;
  vi.spyOn(SerialPort.prototype, 'write').mockImplementation(function (this: InstanceType<typeof SerialPortMock>, data: unknown, ...rest: unknown[]) {
    const text = String(data).trim();
    if (text.startsWith('#AD')) {
      reply(text).forEach((chunk, i) => setTimeout(() => (this.port as unknown as { emitData(d: Buffer): void } | undefined)?.emitData(chunk), 5 + i * 5));
    }
    return (write as (...a: unknown[]) => boolean).call(this, data, ...rest);
  } as never);
}

describe('a flash gets the port to itself', () => {
  const openPorts = () => [...made].filter((p) => p.isOpen).length;
  let made: Set<{ isOpen: boolean }>;
  beforeEach(() => {
    made = new Set(); const open = SerialPort.prototype.open;
    vi.spyOn(SerialPort.prototype, 'open').mockImplementation(function (this: InstanceType<typeof SerialPort>, cb?: (e: Error | null) => void) { made.add(this); return open.call(this, cb); } as never);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('closes a feed that was still opening, and brings it back', async () => {
    void setUsbFeed(PORT, true); let during = -1;
    const { feedResumed } = await withFeedPaused(PORT, async () => { await new Promise((r) => setTimeout(r, 60)); during = openPorts(); });
    expect(during).toBe(0); expect(feedResumed).toBe(true);
  });
  it('closes a command that has the port open, and opens none meanwhile', async () => {
    void displaySet({ port: PORT }, {} as never); await new Promise((r) => setTimeout(r, 30)); expect(openPorts()).toBe(1); let during = -1;
    await withFeedPaused(PORT, async () => { void serialCapture(PORT, '#AD HELLO'); void displaySet({ port: PORT }, {} as never); await new Promise((r) => setTimeout(r, 60)); during = openPorts(); });
    expect(during).toBe(0);
  });
  it('leaves no port open after a write error', async () => {
    await setUsbFeed(PORT, true); expect(openPorts()).toBe(1);
    (made.values().next().value as unknown as { emit(e: string, x: Error): void }).emit('error', new Error('write failed')); await new Promise((r) => setTimeout(r, 60));
    expect(openPorts()).toBe(0); expect(hasUsbFeed(PORT)).toBe(false);
  });
  it('opens one port for two requests, and none when it was switched off meanwhile', async () => {
    await Promise.all([setUsbFeed(PORT, true), setUsbFeed(PORT, true)]); expect(made.size).toBe(1);
    await setUsbFeed(PORT, false); void setUsbFeed(PORT, true); await setUsbFeed(PORT, false); await new Promise((r) => setTimeout(r, 60)); expect(openPorts()).toBe(0);
  });
});

describe('display board serial', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('answers a command through the open feed and leaves the feed on', async () => {
    await setUsbFeed(PORT, true);
    board(() => [Buffer.from('noise\n#AD {"fw":"ardu'), Buffer.from('deck-display"}\n')]);
    const r = await serialCapture(PORT, '#AD HELLO');
    expect(r.viaFeed).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('#AD {"fw":"ardudeck-display"}');
    expect(hasUsbFeed(PORT)).toBe(true);
  });

  it('keeps a background status check and a settings change apart', async () => {
    await setUsbFeed(PORT, true);
    board((c) => (c.startsWith('#AD HELLO') ? [Buffer.from('#AD {"fw":"ardudeck-display","mac":"m"}\n')] : [Buffer.from('#AD ERR invalid config\n')]));
    const target = { port: PORT, openOnly: true };
    const [status, set] = await Promise.all([displayHello(target).catch(() => null), new Promise((r) => setTimeout(r, 20)).then(() => displaySet(target, {} as never))]);
    expect(status?.mac).toBe('m');
    expect(set).toEqual({ ok: false, error: 'invalid config' });
  });

  it('does not open the port for a background status check, nor ask during a flash', async () => {
    const open = vi.spyOn(SerialPort.prototype, 'open');
    await expect(displayHello({ port: PORT, openOnly: true })).rejects.toThrow();
    await setUsbFeed(PORT, true);
    open.mockClear();
    await withFeedPaused(PORT, () => expect(displayHello({ port: PORT, openOnly: true })).rejects.toThrow());
  });

  it('sends the board whole packets it can read, not raw chunks', async () => {
    await setUsbFeed(PORT, true);
    const sent: Buffer[] = [];
    vi.spyOn(SerialPort.prototype, 'write').mockImplementation(((d: Buffer) => { sent.push(d); return true; }) as never);
    const heartbeat = Buffer.from([0xfd, 1, 0, 0, 1, 1, 1, 0, 0, 0, 9, 0xaa, 0xbb]);
    const paramValue = Buffer.from([0xfd, 1, 0, 0, 1, 1, 1, 22, 0, 0, 9, 0xaa, 0xbb]);
    forwardToUsbFeeds(Buffer.concat([paramValue, heartbeat.subarray(0, 5)]));
    expect(sent).toHaveLength(0);
    forwardToUsbFeeds(heartbeat.subarray(5));
    expect(Buffer.concat(sent)).toEqual(heartbeat);
  });

  it('returns all SHOT pixels, also when they contain newlines and "#AD "', async () => {
    const pixels = Buffer.alloc(SHOT_BYTES, 0x0a);
    pixels.write('#AD OK\n', 5000, 'latin1');
    board(() => [Buffer.from('#AD SHOT 115200\r\n'), pixels.subarray(0, 60000), pixels.subarray(60000)]);
    const r = await serialCapture(PORT, '#AD SHOT battery sample');
    expect(r.error).toBeUndefined();
    expect(r.shot?.equals(pixels)).toBe(true);
    expect(hasUsbFeed(PORT)).toBe(false);
  });

  it('reports a SHOT that stops early', async () => {
    board(() => [Buffer.from('#AD SHOT 115200\n'), Buffer.alloc(100)]);
    const r = await serialCapture(PORT, '#AD SHOT', { waitMs: 300 });
    expect(r.shot).toBeUndefined();
    expect(r.error).toContain('100 of 115200');
  });

  it('says when the board does not answer', async () => {
    const r = await serialCapture(PORT, '#AD HELLO', { waitMs: 200 });
    expect(r.error).toBe('the board did not answer');
  });

  it('runs commands one after the other', async () => {
    await setUsbFeed(PORT, true);
    board((c) => [Buffer.from(`#AD ${c.slice(4)}\n`)]);
    const [a, b] = await Promise.all([serialCapture(PORT, '#AD ONE'), serialCapture(PORT, '#AD TWO')]);
    expect([a.text, b.text]).toEqual(['#AD ONE\n', '#AD TWO\n']);
  });

  it('frees the port for a flash and puts the feed back, also after a failure', async () => {
    await setUsbFeed(PORT, true);
    const { feedResumed } = await withFeedPaused(PORT, async () => {
      expect(hasUsbFeed(PORT)).toBe(true);
      const other = new SerialPort({ path: PORT, baudRate: 115200, autoOpen: false });
      await new Promise<void>((ok, fail) => other.open((e) => (e ? fail(e) : ok())));
      await new Promise<void>((ok) => other.close(() => ok()));
      expect((await serialCapture(PORT, '#AD HELLO')).error).toContain('being flashed');
    });
    expect(feedResumed).toBe(true);
    await expect(withFeedPaused(PORT, async () => { throw new Error('flash failed'); })).rejects.toThrow('flash failed');
    expect((await serialCapture(PORT, '#AD HELLO', { waitMs: 50 })).viaFeed).toBe(true);
  }, 15000);

  it('remembers a feed change asked for during the flash', async () => {
    const on = await withFeedPaused(PORT, async () => { await setUsbFeed(PORT, true); });
    expect(on.feedResumed).toBe(true);
    const off = await withFeedPaused(PORT, async () => { await setUsbFeed(PORT, false); });
    expect(off.feedResumed).toBe(false);
    expect(hasUsbFeed(PORT)).toBe(false);
  }, 15000);
});

describe('opening a port', () => {
  it('starts the board with one clean reset, so it cannot stay halted', async () => {
    const set = vi.spyOn(SerialPort.prototype, 'set'); await setUsbFeed(PORT, true);
    expect(set.mock.calls.map((c) => c[0])).toEqual([{ dtr: false, rts: true }, { dtr: false, rts: false }]); set.mockRestore();
  });
  it('keeps the port of one of our boards open after HELLO, so it is not restarted again', async () => {
    board(() => [Buffer.from('#AD {"fw":"ardudeck-display","ver":"1","chip":"ESP32","mac":"AA"}\n')]);
    expect((await displayHello({ port: PORT }))?.mac).toBe('aa'); expect(hasUsbFeed(PORT)).toBe(true); vi.restoreAllMocks();
  });
  it('frees the port of a board with other firmware, and remembers what it runs', async () => {
    board(() => [Buffer.from('#BRIDGE ver=1.0.0 ip=192.168.4.1 tx=17 rx=16 pass= ssid=Plane\n')]);
    expect(await displayHello({ port: PORT })).toBeNull(); expect(hasUsbFeed(PORT)).toBe(false); expect(otherAnswers.get(PORT)).toMatchObject({ fw: 'bridge', ssid: 'Plane' }); vi.restoreAllMocks();
  });
});

describe('what the camera looks at', () => {
  afterEach(() => { setFeedRoi(null); cockpitAnswers.delete(PORT); vi.useRealTimers(); });
  it('is repeated to a cockpit board that can show it, until it is cleared', async () => {
    await setUsbFeed(PORT, true); const sent: string[] = []; const spy = vi.spyOn(SerialPort.prototype, 'write').mockImplementation(((d: unknown) => { sent.push(String(d).trim()); return true; }) as never);
    cockpitAnswers.set(PORT, { bearings: 1 } as never); vi.useFakeTimers(); setFeedRoi({ lat: 42.5, lon: 19.25 }); vi.advanceTimersByTime(4100);
    expect(sent).toEqual(Array(3).fill('#AD ROI {"lat":42.5,"lon":19.25}')); setFeedRoi(null); vi.advanceTimersByTime(4100); expect(sent.slice(3)).toEqual(['#AD ROI null']); spy.mockRestore();
  });
  it('is not sent to older firmware', async () => {
    await setUsbFeed(PORT, true); const spy = vi.spyOn(SerialPort.prototype, 'write').mockImplementation((() => true) as never); cockpitAnswers.set(PORT, {} as never); setFeedRoi({ lat: 1, lon: 2 }); expect(spy).not.toHaveBeenCalled(); spy.mockRestore();
  });
});
