import { createSocket } from 'dgram';
import { EventEmitter } from 'node:events';
import {
  MISSION_ITEM_INT_CRC_EXTRA,
  MISSION_ITEM_INT_ID,
  deserializeMissionItemInt,
  serializeMissionItemInt,
  serializeV2,
} from '@ardudeck/mavlink-ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UdpTransport } from './udp-transport.js';

vi.mock('dgram', () => ({ createSocket: vi.fn() }));

function itemFrame(seq: number, packetSeq: number): Uint8Array {
  const payload = serializeMissionItemInt({
    seq, targetSystem: 1, targetComponent: 1, missionType: 0,
    command: 16, frame: 6, current: 0, autocontinue: 1,
    param1: 0, param2: 0, param3: 0, param4: 0, x: 0, y: 0, z: 80,
  });
  return serializeV2(MISSION_ITEM_INT_ID, payload, MISSION_ITEM_INT_CRC_EXTRA, {
    sysid: 255, compid: 190, sequence: packetSeq,
  });
}

describe('UdpTransport mission upload on a metered link', () => {
  let transport: UdpTransport | undefined;
  let socket: EventEmitter;

  afterEach(async () => {
    await transport?.close();
    transport = undefined;
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  async function open(deliver: (frame: Buffer) => void): Promise<UdpTransport> {
    vi.useFakeTimers();
    const mockSocket = Object.assign(new EventEmitter(), {
      bind: (_port: number, done: () => void) => done(),
      close: (done: () => void) => done(),
      send: (frame: Buffer, _port: number, _host: string, done: () => void) => {
        deliver(frame);
        done();
      },
    });
    socket = mockSocket;
    vi.mocked(createSocket).mockReturnValue(mockSocket as unknown as ReturnType<typeof createSocket>);
    // Use the Backpack uplink port so the fallback send to 14555 cannot
    // introduce a duplicate of its own.
    transport = new UdpTransport({ remoteHost: '127.0.0.1', remotePort: 14555 });
    await transport.open();
    expect(transport.narrowUplink).toBe(true);
    return transport;
  }

  function itemSequence(frame: Buffer): number {
    return deserializeMissionItemInt(frame.subarray(10, 10 + frame[1]!)).seq;
  }

  it('does not send a stale duplicate when the peer repeats a request before its item is sent', async () => {
    let expectedSeq = 0;
    const received: number[] = [];
    let ack: number | undefined;
    const link = await open((frame) => {
      const seq = itemSequence(frame);
      received.push(seq);
      if (ack !== undefined) return;
      if (seq !== expectedSeq) {
        ack = 13; // MAV_MISSION_INVALID_SEQUENCE
      } else if (++expectedSeq === 3) {
        ack = 0;
      }
    });
    const { signal: upload } = new AbortController();

    void link.write(itemFrame(0, 10), { upload, seq: 0 });
    await vi.advanceTimersByTimeAsync(1);
    expect(received).toEqual([0]);

    const item = itemFrame(1, 11);
    const retry = itemFrame(1, 12);
    expect(retry).not.toEqual(item);
    const pacingMs = item.length * 25; // 40 bytes/second
    void link.write(item, { upload, seq: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toEqual([0]);
    void link.write(retry, { upload, seq: 1 });
    expect(link.bytesToWrite).toBe(item.length);

    await vi.advanceTimersByTimeAsync(pacingMs - 1000);
    expect(received).toEqual([0, 1]);
    void link.write(itemFrame(2, 13), { upload, seq: 2 }); // peer advanced
    await vi.advanceTimersByTimeAsync(pacingMs * 2);

    expect({ ack, received }).toEqual({ ack: 0, received: [0, 1, 2] });
  });

  it('allows a retry after the previous copy leaves the queue', async () => {
    const received: number[] = [];
    const link = await open((frame) => received.push(itemSequence(frame)));
    const { signal: upload } = new AbortController();
    const item = itemFrame(0, 10);
    void link.write(item, { upload, seq: 0 });
    await vi.advanceTimersByTimeAsync(1);
    expect(received).toEqual([0]); // Simulate losing this copy after socket send.

    void link.write(itemFrame(0, 11), { upload, seq: 0 });
    await vi.advanceTimersByTimeAsync(item.length * 25);
    expect(received).toEqual([0, 0]);
  });

  it('replaces a queued retry when the peer requests a different item', async () => {
    const received: number[] = [];
    const link = await open((frame) => received.push(itemSequence(frame)));
    const { signal: upload } = new AbortController();
    const item = itemFrame(0, 10);
    void link.write(item, { upload, seq: 0 });
    await vi.advanceTimersByTimeAsync(1);

    void link.write(itemFrame(0, 11), { upload, seq: 0 });
    void link.write(itemFrame(1, 12), { upload, seq: 1 });
    await vi.advanceTimersByTimeAsync(item.length * 50);
    expect(received).toEqual([0, 1]);
  });

  it('cancels queued replies and ignores late replies from a settled upload', async () => {
    const received: number[] = [];
    const link = await open((frame) => received.push(frame[4]!));
    const ended = new AbortController();
    const next = new AbortController();
    const pending = link.write(itemFrame(0, 10), { upload: ended.signal, seq: 0 });
    ended.abort();
    expect(link.bytesToWrite).toBe(0);
    await pending;
    // A serialization that finishes after the old upload settles is ignored, too.
    await link.write(itemFrame(0, 11), { upload: ended.signal, seq: 0 });
    void link.write(itemFrame(0, 12), { upload: next.signal, seq: 0 });
    await vi.advanceTimersByTimeAsync(1);
    expect(received).toEqual([12]);
  });

  it('does not deduplicate replies across uploads', async () => {
    const received: number[] = [];
    const link = await open((frame) => received.push(itemSequence(frame)));
    const item = itemFrame(0, 10);
    void link.write(item, { upload: new AbortController().signal, seq: 0 });
    void link.write(item, { upload: new AbortController().signal, seq: 0 });
    await vi.advanceTimersByTimeAsync(1 + item.length * 25);
    expect(received).toEqual([0, 0]);
  });

  it('coalesces a retry while transitioning out of narrow mode', async () => {
    const received: number[] = [];
    const link = await open((frame) => received.push(itemSequence(frame)));
    const { signal: upload } = new AbortController();
    const item = itemFrame(0, 10);
    void link.write(item, { upload, seq: 0 });
    await vi.advanceTimersByTimeAsync(1);
    void link.write(itemFrame(1, 11), { upload, seq: 1 });

    // The one-second sample switches to wide mode before the queued item drains.
    socket.emit('message', Buffer.alloc(3001), { address: '127.0.0.1', port: 14555 });
    await vi.advanceTimersByTimeAsync(999);
    expect(link.narrowUplink).toBe(false);
    expect(received).toEqual([0]);
    void link.write(itemFrame(1, 12), { upload, seq: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(received).toEqual([0, 1]);
  });
});
