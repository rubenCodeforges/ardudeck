// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
//
// Copyright(C) 1993-1996 Id Software, Inc.
// Copyright(C) 2005-2014 Simon Howard
// Copyright(C) 2006 Ben Ryves 2006
// Copyright(C) 2021-2022 Graham Sanderson
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License
// as published by the Free Software Foundation; either version 2
// of the License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// mus2mid.c - Ben Ryves 2006 - http://benryves.com - benryves@benryves.com
//
// TypeScript port of rp2040-doom src/whd_gen/mus2seq.cpp (GPL-2.0-or-later, above)
// and compress_seq()/compress_mus() from src/whd_gen/compress_mus.cpp
// (Copyright (c) 20222 Graham Sanderson, SPDX-License-Identifier: BSD-3-Clause).

import {
    BitOutput, BitSink, fail, outputMinMaxBest, SymbolSink, toZig,
} from './huffman.js';
import type { HuffmanEncoding } from './huffman.js';
import type { Bytes } from './wad.js';

const SEQ_MAX_CHANNEL_COUNT = 16;
const MIDI_PERCUSSION_CHAN = 9;
const MUS_PERCUSSION_CHAN = 15;

const MUSX_CHANNEL_COUNT = 16;
const MUSX_RELEASE_DIST_COUNT = 16;
const MUSX_NOTE_LIMIT = 24;
const MUSX_INITIAL_CHANNEL_VOLUME = 100;
const MUSX_INITIAL_CHANNEL_WHEEL = 128;
const MUSX_GAP_MAX = 255;

const VOL_LAST_CHANNEL = 128;
const VOL_LAST_GLOBAL = 129;

const EV_SYSTEM_EVENT = 0;
const EV_SCORE_END = 1;
const EV_RELEASE_KEY = 2;
const EV_PRESS_KEY = 3;
const EV_CHANGE_CONTROLLER = 4;
const EV_DELTA_PITCH = 5;
const EV_DELTA_VOLUME = 6;
const EV_DELTA_VIBRATO = 7;

interface SeqItem {
    event: number;
    channel: number;
    p1: number;
    p2: number;
}

interface SeqGroup {
    items: SeqItem[];
    gap: number;
}

function item(event: number, channel: number, p1: number, p2: number): SeqItem {
    return { event, channel: channel & 0xff, p1: p1 & 0xff, p2: p2 & 0xff };
}

/** mus2seq(); returns null on error (the C++ returns true) */
function mus2seq(input: Bytes): SeqGroup[] | null {
    const groups: SeqGroup[] = [];
    const channelMap = new Array<number>(SEQ_MAX_CHANNEL_COUNT).fill(-1);
    if (input.length < 14) return null;
    let pos = input[6] | (input[7] << 8);
    const read = (): number => {
        if (pos + 1 > input.length) return -1;
        return input[pos++];
    };

    const allocateMIDIChannel = (): number => {
        let max = -1;
        for (let i = 0; i < SEQ_MAX_CHANNEL_COUNT; i++) if (channelMap[i] > max) max = channelMap[i];
        let result = max + 1;
        if (result === MIDI_PERCUSSION_CHAN) result++;
        return result;
    };

    let seqItems: SeqItem[] = [];
    const getMIDIChannel = (musChannel: number): number => {
        if (musChannel === MUS_PERCUSSION_CHAN) return MIDI_PERCUSSION_CHAN;
        if (channelMap[musChannel] === -1) {
            channelMap[musChannel] = allocateMIDIChannel();
            seqItems.push(item(EV_SYSTEM_EVENT, channelMap[musChannel], 0xb, 0));
        }
        return channelMap[musChannel];
    };

    const channelNotes: number[][] = [];
    for (let i = 0; i < SEQ_MAX_CHANNEL_COUNT; i++) channelNotes.push([]);
    let lastVolume = 0;
    const lastVolumes = new Array<number>(SEQ_MAX_CHANNEL_COUNT).fill(MUSX_INITIAL_CHANNEL_VOLUME);
    const lastPressVolumes = new Array<number>(SEQ_MAX_CHANNEL_COUNT).fill(MUSX_INITIAL_CHANNEL_VOLUME);
    const lastVibratos = new Array<number>(SEQ_MAX_CHANNEL_COUNT).fill(0);
    const lastWheel = new Array<number>(SEQ_MAX_CHANNEL_COUNT).fill(MUSX_INITIAL_CHANNEL_WHEEL);

    let hitScoreEnd = false;
    while (!hitScoreEnd) {
        while (!hitScoreEnd) {
            const ed = read();
            if (ed < 0) return null;
            const channel = getMIDIChannel(ed & 0x0f);
            switch (ed & 0x70) {
                case 0x00: {
                    const key = read();
                    if (key < 0) return null;
                    const notes = channelNotes[channel];
                    const dist = notes.indexOf(key);
                    if (dist < 0) return null;
                    const maxDist = notes.length;
                    notes.splice(dist, 1);
                    seqItems.push(item(EV_RELEASE_KEY, channel, dist, maxDist));
                    break;
                }
                case 0x10: {
                    let key = read();
                    if (key < 0) return null;
                    let vol = VOL_LAST_CHANNEL;
                    if (key & 0x80) {
                        vol = read();
                        if (vol < 0) return null;
                        lastVolumes[channel] = vol;
                        lastPressVolumes[channel] = vol;
                        if (vol === lastVolume) {
                            vol = VOL_LAST_GLOBAL;
                        } else {
                            lastVolume = vol;
                        }
                        key &= 0x7f;
                    }
                    seqItems.push(item(EV_PRESS_KEY, channel, key, vol));
                    channelNotes[channel].push(key);
                    break;
                }
                case 0x20: {
                    const wheel = read();
                    if (wheel < 0) return null;
                    seqItems.push(item(EV_DELTA_PITCH, channel, wheel - lastWheel[channel], 0));
                    lastWheel[channel] = wheel;
                    break;
                }
                case 0x30: {
                    const cn = read();
                    if (cn < 0) return null;
                    if (cn < 10 || cn > 14) return null;
                    seqItems.push(item(EV_SYSTEM_EVENT, channel, cn, 0));
                    break;
                }
                case 0x40: {
                    const cn = read();
                    if (cn < 0) return null;
                    const cv = read();
                    if (cv < 0) return null;
                    if (cn > 9) return null;
                    if (cn === 2) {
                        seqItems.push(item(EV_DELTA_VIBRATO, channel, cv - lastVibratos[channel], 0));
                        lastVibratos[channel] = cv;
                    } else if (cn === 3) {
                        seqItems.push(item(EV_DELTA_VOLUME, channel, cv - lastVolumes[channel], 0));
                        lastVolumes[channel] = cv;
                    } else {
                        seqItems.push(item(EV_CHANGE_CONTROLLER, channel, cn, cv));
                    }
                    break;
                }
                case 0x60:
                    seqItems.push(item(EV_SCORE_END, 0, 0, 0));
                    hitScoreEnd = true;
                    break;
                default:
                    return null;
            }
            if (ed & 0x80) break;
        }
        if (!hitScoreEnd) {
            let gap = 0;
            let b: number;
            do {
                b = read();
                if (b < 0) return null;
                gap = ((gap << 7) + (b & 0x7f)) >>> 0;
            } while (b & 0x80);
            groups.push({ items: seqItems, gap });
            seqItems = [];
        } else {
            groups.push({ items: seqItems, gap: 0 });
        }
    }
    return groups;
}

function outputChannelEvents(bo: BitOutput, huff: HuffmanEncoding): void {
    if (huff.empty()) fail('output_channel_events on empty huffman');
    const minCl = huff.minCodeLength;
    const maxCl = huff.maxCodeLength;
    bo.write(minCl, 4);
    bo.write(maxCl, 4);
    const bitCount = 32 - Math.clz32(maxCl - minCl);
    for (let ch = 0; ch < MUSX_CHANNEL_COUNT; ch++) {
        let eventMask = 0;
        for (const key of huff.stats.keys()) {
            if ((key >> 3) === ch) eventMask |= 1 << (key & 7);
        }
        bo.write(eventMask !== 0 ? 1 : 0, 1);
        if (eventMask) {
            for (let bit = 0; bit < 8; bit++) {
                if (eventMask & (1 << bit)) {
                    bo.write(1, 1);
                    const length = huff.codeLength(ch * 8 + bit);
                    if (minCl !== maxCl) bo.write(length - minCl, bitCount);
                } else {
                    bo.write(0, 1);
                }
            }
        }
    }
}

const int8 = (v: number): number => (v << 24) >> 24;

function compressSeq(groups: SeqGroup[]): number[] {
    const eventChannel = new SymbolSink();
    const deltaVolume = new SymbolSink(0xff);
    const deltaPitch = new SymbolSink(0xff);
    const deltaVibrato = new SymbolSink(0xff);
    const pressNote = new SymbolSink(0xff);
    const pressNote9 = new SymbolSink(0xff);
    const pressVolume = new SymbolSink(0xff);
    const gapSink = new SymbolSink(0xffff);
    const groupSize = new SymbolSink(0xff);
    const releaseDist: SymbolSink[] = [];
    for (let i = 0; i < MUSX_RELEASE_DIST_COUNT; i++) releaseDist.push(new SymbolSink(0xff));
    const rawBits = new BitSink();
    const all = [eventChannel, deltaVolume, deltaPitch, deltaVibrato, pressNote, pressNote9, pressVolume,
        gapSink, rawBits, groupSize, ...releaseDist];

    const bitoutput = new BitOutput();
    for (let pass = 0; pass < 2; pass++) {
        let done = false;
        let pressedNoteCount = 0;
        for (const g of groups) {
            groupSize.output(g.items.length);
            for (const e of g.items) {
                if (e.channel >= MUSX_CHANNEL_COUNT) fail(`MUSX_NUM_CHANNELS(${MUSX_CHANNEL_COUNT}) exceeded`);
                eventChannel.output(e.channel * 8 + e.event);
                if (done) fail('MUS events after score end');
                switch (e.event) {
                    case EV_CHANGE_CONTROLLER:
                        rawBits.output(e.p1, 4);
                        rawBits.output(e.p2, 8);
                        break;
                    case EV_DELTA_VOLUME:
                        deltaVolume.output(toZig(int8(e.p1)));
                        break;
                    case EV_DELTA_PITCH:
                        deltaPitch.output(toZig(int8(e.p1)));
                        break;
                    case EV_DELTA_VIBRATO:
                        deltaVibrato.output(toZig(int8(e.p1)));
                        break;
                    case EV_PRESS_KEY:
                        pressedNoteCount++;
                        if (pressedNoteCount > MUSX_NOTE_LIMIT) fail('too many simultaneous notes');
                        if (e.channel === 9) pressNote9.output(e.p1);
                        else pressNote.output(e.p1);
                        pressVolume.output(int8(e.p2));
                        break;
                    case EV_RELEASE_KEY:
                        pressedNoteCount--;
                        if (e.p2 > 1) {
                            if (e.p2 >= MUSX_RELEASE_DIST_COUNT) {
                                fail(`Release distance MUSX_RELEASE_DIST_COUNT(${MUSX_RELEASE_DIST_COUNT}) exceeded, consider increasing`);
                            }
                            releaseDist[e.p2].output(e.p1);
                        }
                        break;
                    case EV_SYSTEM_EVENT:
                        rawBits.output(e.p1 - 10, 3);
                        break;
                    case EV_SCORE_END:
                        done = true;
                        break;
                    default:
                        fail('bad MUS event');
                }
            }
            let gap = g.gap;
            if (!gap) {
                if (!done) fail('MUS zero gap before score end');
            } else {
                while (gap >= MUSX_GAP_MAX) {
                    gapSink.output(MUSX_GAP_MAX);
                    gap -= MUSX_GAP_MAX;
                }
                gapSink.output(gap);
            }
        }
        if (!pass) {
            for (const s of all) s.beginOutput(bitoutput);
            const bo2 = new BitOutput();
            outputChannelEvents(bo2, eventChannel.huff!);
            outputMinMaxBest(bo2, deltaVolume.huff!);
            outputMinMaxBest(bo2, deltaPitch.huff!);
            outputMinMaxBest(bo2, deltaVibrato.huff!);
            outputMinMaxBest(bo2, pressNote.huff!);
            outputMinMaxBest(bo2, pressNote9.huff!);
            outputMinMaxBest(bo2, pressVolume.huff!);
            outputMinMaxBest(bo2, groupSize.huff!);
            let lastNe = MUSX_RELEASE_DIST_COUNT - 1;
            if (!releaseDist[0].huff!.empty() || !releaseDist[1].huff!.empty()) fail('unexpected release dist');
            for (; lastNe >= 3 && releaseDist[lastNe].huff!.empty(); lastNe--);
            bo2.write(lastNe, 4);
            for (let i = 2; i <= lastNe; i++) outputMinMaxBest(bo2, releaseDist[i].huff!);
            outputMinMaxBest(bo2, gapSink.huff!);
            bo2.writeTo(bitoutput);
        }
    }
    return bitoutput.getOutput();
}

/** compress_mus(): MUS lump to MUSX payload (without the MUSX header) */
export function compressMus(data: Bytes, name: string): number[] {
    const groups = mus2seq(data);
    if (!groups) fail(`Error converting MUS track ${name}`);
    return compressSeq(groups);
}
