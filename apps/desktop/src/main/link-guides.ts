/**
 * Markers and guides as a snapshot for paired phones. Desktop announces the revision (a content
 * hash); a phone that holds another one asks for the chunks, and again for any that got lost.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { MapGuide } from '../shared/guide-types.js';

/** Payload per datagram, under the usual MTU with the header. */
export const GUIDE_CHUNK_BYTES = 1000;
/** Past this the biggest shapes are left out: a huge import must not flood a radio or WiFi link. */
const MAX_BYTES = 1_000_000;

export interface GuideSnapshot {
  rev: string;
  chunks: Buffer[];
  /** Shapes left out because the list was too big. */
  skipped: number;
}

/** Only what a viewer draws: hidden guides and the editor's own bookkeeping stay on the desktop. */
function forViewer(g: MapGuide): MapGuide {
  const { scope: _scope, unsaved: _unsaved, draft: _draft, ...rest } = g;
  return rest;
}

const pointCount = (g: MapGuide) => g.holes.reduce((n, h) => n + h.length, g.polygon.length);

export function buildGuideSnapshot(guides: MapGuide[], maxBytes = MAX_BYTES): GuideSnapshot {
  let list = guides.filter((g) => g.visible).map(forViewer);
  const total = list.length;
  let data = gzipSync(JSON.stringify(list));
  while (data.length > maxBytes && list.length > 0) {
    const bySize = [...list].sort((a, b) => pointCount(b) - pointCount(a));
    const drop = new Set(bySize.slice(0, Math.ceil(list.length / 4)));
    list = list.filter((g) => !drop.has(g));
    data = gzipSync(JSON.stringify(list));
  }
  const chunks: Buffer[] = [];
  for (let i = 0; i < data.length; i += GUIDE_CHUNK_BYTES) chunks.push(data.subarray(i, i + GUIDE_CHUNK_BYTES));
  return {
    // A whole number: the phone parses it as one. 48 bits stay exact in both languages.
    rev: String(createHash('sha1').update(JSON.stringify(list)).digest().readUIntBE(0, 6)),
    chunks,
    skipped: total - list.length,
  };
}

/** Body of `GGET <rev> [i,j,...]`; null when it is not a valid request for this snapshot. */
export function requestedChunks(body: string, snapshot: GuideSnapshot): number[] | null {
  const [rev, wanted] = body.trim().split(' ');
  if (rev !== snapshot.rev) return null;
  if (!wanted) return snapshot.chunks.map((_, i) => i);
  const out = new Set<number>();
  for (const part of wanted.split(',')) {
    const i = Number(part);
    if (Number.isInteger(i) && i >= 0 && i < snapshot.chunks.length) out.add(i);
  }
  return [...out];
}
