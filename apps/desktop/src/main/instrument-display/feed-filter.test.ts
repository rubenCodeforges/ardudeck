import { describe, expect, it } from 'vitest';
import { FeedFilter } from './feed-filter.js';

function v2(id: number, payload: number[], signed = false): Buffer {
  return Buffer.from([0xfd, payload.length, signed ? 1 : 0, 0, 7, 1, 1, id & 255, (id >> 8) & 255, id >> 16, ...payload, 0xaa, 0xbb, ...(signed ? Array(13).fill(0xfd) : [])]);
}
const v1 = (id: number, payload: number[]) => Buffer.from([0xfe, payload.length, 7, 1, 1, id, ...payload, 0xaa, 0xbb]);

describe('display feed filter', () => {
  it('keeps display messages and drops the rest', () => {
    const keep = [v2(30, [1, 2, 3]), v1(0, [0xfd, 0xfe]), v2(330, [4], true)];
    const stream = Buffer.concat([keep[0]!, v2(22, [0xfd, 9]), keep[1]!, v2(27, [1]), keep[2]!]);
    expect(new FeedFilter().take(stream)).toEqual(Buffer.concat(keep));
  });

  it('gives the same packets however the stream is cut', () => {
    const stream = Buffer.concat([v2(30, [1, 0xfd, 3]), v2(22, [5, 6]), v2(74, [7, 8], true), v1(1, [9])]);
    const whole = new FeedFilter().take(stream);
    for (let size = 1; size < stream.length; size++) {
      const filter = new FeedFilter();
      const parts: Buffer[] = [];
      for (let i = 0; i < stream.length; i += size) parts.push(filter.take(stream.subarray(i, i + size)));
      expect(Buffer.concat(parts)).toEqual(whole);
    }
  });

  it('never ends in the middle of a packet', () => {
    const packet = v2(30, [1, 2, 3, 4]);
    const filter = new FeedFilter();
    expect(filter.take(packet.subarray(0, 9)).length).toBe(0);
    expect(filter.take(packet.subarray(9))).toEqual(packet);
  });

  it('finds the next packet after bytes that are not MAVLink', () => {
    const packet = v2(0, [1]);
    expect(new FeedFilter().take(Buffer.concat([Buffer.from('boot text\n'), packet]))).toEqual(packet);
  });
});
