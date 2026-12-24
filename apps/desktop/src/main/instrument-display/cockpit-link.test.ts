import { describe, expect, it, vi } from 'vitest';

vi.mock('./display-link.js', () => ({ cockpitAnswers: new Map(), hasUsbFeed: () => false, isUsbFeedPaused: () => false, serialCapture: vi.fn(async (_p: string, line: string) => ({ text: line.startsWith('#AD SET') ? '#AD ERR bad screen\n' : 'boot\n#AD OK\n' })) }));
const { cockpitHello, cockpitIdentify, cockpitSet, parseCockpitHello } = await import('./cockpit-link');

describe('cockpit board', () => {
  it('finds the answer between boot text and MAVLink', () => {
    expect(parseCockpitHello('rst:0x1\n#AD {"fw":"ardudeck-cockpit","ver":"1.0","mac":"AA:BB"}\r\n\xfd\x01')).toMatchObject({ ver: '1.0', mac: 'aa:bb' });
  });
  it('ignores an instrument display and a cut line', () => {
    expect(parseCockpitHello('#AD {"fw":"ardudeck-display","ver":"1"}\n#AD {"fw":"ardudeck-cock')).toBeNull();
  });
  it('never opens a port for a background check', async () => {
    expect(await cockpitHello('/dev/x', 'open')).toBeNull();
  });
  it('tells why the board refused', async () => {
    expect(await cockpitSet('/dev/x', { name: 'a' })).toEqual({ ok: false, error: 'bad screen' });
    expect(await cockpitIdentify('/dev/x')).toEqual({ ok: true });
  });
});
