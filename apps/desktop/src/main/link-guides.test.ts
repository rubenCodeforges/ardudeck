import { describe, it, expect, afterEach } from 'vitest';
import dgram from 'dgram';
import { gunzipSync } from 'node:zlib';
import { buildGuideSnapshot, requestedChunks } from './link-guides.js';
import { clientHello, finishHello, LINK_SECRET_BYTES, newLinkKeyPair, parseFrame, type LinkSession } from './link-secure.js';
import { phoneRelay } from './mavlink-tee.js';
import type { MapGuide } from '../shared/guide-types.js';

const PORT = 14587;
const TOKEN = Buffer.alloc(LINK_SECRET_BYTES, 7).toString('base64url');
const WRONG = Buffer.alloc(LINK_SECRET_BYTES, 8).toString('base64url');

const runway: MapGuide = {
  id: 'rwy', name: 'Runway 18/36', kind: 'line', role: 'takeoff', color: '#22c55e', visible: true, holes: [],
  polygon: [{ lat: 42.4, lng: 19.2 }, { lat: 42.41, lng: 19.2 }], activeGuide: true, runwayWidthM: 25, scope: 'project', unsaved: true,
};
const many = (n: number): MapGuide[] => Array.from({ length: n }, (_, i) => ({
  id: `m${i}`, name: `Marker ${Math.sin(i)}`, kind: 'points' as const, color: '#facc15', visible: true, holes: [],
  polygon: [{ lat: Math.sin(i) * 80, lng: Math.cos(i) * 170 }],
}));
const read = (chunks: Buffer[]) => JSON.parse(gunzipSync(Buffer.concat(chunks)).toString('utf8')) as MapGuide[];

describe('guide snapshot', () => {
  it('carries what a viewer draws and leaves out hidden guides and editor state', () => {
    const [g, ...rest] = read(buildGuideSnapshot([runway, { ...runway, id: 'hidden', visible: false }]).chunks);
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ id: 'rwy', activeGuide: true, runwayWidthM: 25 });
    expect(g).not.toHaveProperty('scope');
    expect(g).not.toHaveProperty('unsaved');
  });

  it('changes revision only when the content does', () => {
    expect(buildGuideSnapshot([runway]).rev).toBe(buildGuideSnapshot([{ ...runway }]).rev);
    expect(buildGuideSnapshot([runway]).rev).not.toBe(buildGuideSnapshot([]).rev);
    expect(buildGuideSnapshot([runway]).rev).toMatch(/^\d{1,15}$/);
  });

  it('drops the biggest shapes when the list is too large', () => {
    const big = { ...runway, id: 'big', polygon: many(3000).map((m) => m.polygon[0]!) };
    const s = buildGuideSnapshot([runway, big], 5000);
    expect(s.skipped).toBe(1);
    expect(read(s.chunks).map((g) => g.id)).toEqual(['rwy']);
  });

  it('ignores requests for another revision and unknown chunks', () => {
    const s = buildGuideSnapshot(many(100));
    expect(requestedChunks('nope', s)).toBeNull();
    expect(requestedChunks(`${s.rev} 1,1,-2,x,9999`, s)).toEqual([1]);
  });
});

describe('guides over Link', () => {
  const sockets: dgram.Socket[] = [];
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    await phoneRelay.stop();
  });

  /** A phone that loses the first copy of chunk 1, to prove lost packets are repaired. */
  async function phone(token: string) {
    const sock = dgram.createSocket('udp4');
    sockets.push(sock);
    await new Promise<void>((r) => sock.bind(0, () => r()));
    const secret = Buffer.from(token, 'base64url');
    const keys = newLinkKeyPair();
    let session: LinkSession | null = null;
    const say = (s: string) => {
      const line = Buffer.from(`ADPAIR1 ${s}`);
      sock.send(session ? session.seal(line) : line, PORT, '127.0.0.1');
    };
    const state = { rev: '', total: 0, parts: new Map<number, Buffer>(), lists: [] as string[][], lost: false, data: 0 };
    sock.on('message', (datagram) => {
      const got = parseFrame(datagram);
      if (got?.type === 'W') {
        session = finishHello(secret, keys, got.body);
        if (session) say('HELLO Test phone');
        return;
      }
      const msg = got?.type === 'D' ? session?.open(got.body) : datagram;
      if (!msg) return;
      const text = msg.toString('latin1');
      const announce = /^ADPAIR1 GUIDES (\w+)$/.exec(text);
      if (announce && announce[1] !== state.rev) {
        Object.assign(state, { rev: announce[1], total: 0, parts: new Map() });
        say(`GGET ${state.rev}`);
      }
      const head = /^ADPAIR1 GDATA (\w+) (\d+) (\d+) /.exec(text);
      if (!head || head[1] !== state.rev) return;
      state.data++;
      const i = Number(head[2]);
      if (i === 1 && !state.lost) {
        state.lost = true;
        setTimeout(() => say(`GGET ${state.rev} 1`), 100);
        return;
      }
      state.total = Number(head[3]);
      state.parts.set(i, msg.subarray(head[0].length));
      if (state.parts.size === state.total) {
        state.lists.push(read([...state.parts.keys()].sort((a, b) => a - b).map((k) => state.parts.get(k)!)).map((g) => g.id));
      }
    });
    sock.send(clientHello(secret, keys), PORT, '127.0.0.1');
    return { state, say };
  }

  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 60 && !ok(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(ok()).toBe(true);
  };

  it('a phone gets the full list, recovers a lost packet, then sees adds and deletes', async () => {
    const list = many(400);
    phoneRelay.setGuides(buildGuideSnapshot(list));
    await phoneRelay.start({ listenPort: PORT, pairToken: TOKEN });
    const { state } = await phone(TOKEN);
    await until(() => state.lists.length === 1);
    expect(state.lost).toBe(true);
    expect(state.lists[0]).toEqual(list.map((g) => g.id));

    phoneRelay.setGuides(buildGuideSnapshot([runway]));
    await until(() => state.lists.length === 2);
    expect(state.lists[1]).toEqual(['rwy']);

    phoneRelay.setGuides(buildGuideSnapshot([]));
    await until(() => state.lists.length === 3);
    expect(state.lists[2]).toEqual([]);
  });

  it('gives nothing to a device without the token', async () => {
    const snapshot = buildGuideSnapshot([runway]);
    phoneRelay.setGuides(snapshot);
    await phoneRelay.start({ listenPort: PORT, pairToken: TOKEN });
    const { state, say } = await phone(WRONG);
    say(`GGET ${snapshot.rev}`);
    await new Promise((r) => setTimeout(r, 1300));
    expect(state).toMatchObject({ rev: '', data: 0 });
  });
});
