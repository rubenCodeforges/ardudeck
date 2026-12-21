// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
////////////////////////////////////////////////////////////////////////////
//                           **** ADPCM-XQ ****                           //
//                  Xtreme Quality ADPCM Encoder/Decoder                  //
//                    Copyright (c) 2015 David Bryant.                    //
//                          All Rights Reserved.                          //
//      Distributed under the BSD Software License (see license.txt)      //
////////////////////////////////////////////////////////////////////////////
//
// TypeScript port of the encoder half of rp2040-doom src/adpcm-xq/adpcm-lib.c
// plus adpcm_encode_data() from src/whd_gen/whd_gen.cpp
// (Copyright (c) 20222 Graham Sanderson, SPDX-License-Identifier: BSD-3-Clause).

const stepTable = [
    7, 8, 9, 10, 11, 12, 13, 14,
    16, 17, 19, 21, 23, 25, 28, 31,
    34, 37, 41, 45, 50, 55, 60, 66,
    73, 80, 88, 97, 107, 118, 130, 143,
    157, 173, 190, 209, 230, 253, 279, 307,
    337, 371, 408, 449, 494, 544, 598, 658,
    724, 796, 876, 963, 1060, 1166, 1282, 1411,
    1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024,
    3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
    7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
    32767,
];

const indexTable = [-1, -1, -1, -1, 2, 4, 6, 8];

interface Channel {
    pcmdata: number;
    index: number;
}

interface Context {
    channels: Channel[];
    numChannels: number;
    lookahead: number;
}

function clip(v: number, min: number, max: number): number {
    return v > max ? max : v < min ? min : v;
}

function createContext(numChannels: number, lookahead: number, initialDeltas: number[]): Context {
    const ctx: Context = {
        channels: [{ pcmdata: 0, index: 0 }, { pcmdata: 0, index: 0 }],
        numChannels,
        lookahead,
    };
    for (let ch = 0; ch < numChannels; ch++) {
        for (let i = 0; i <= 88; i++) {
            if (i === 88 || initialDeltas[ch] < Math.trunc((stepTable[i] + stepTable[i + 1]) / 2)) {
                ctx.channels[ch].index = i;
                break;
            }
        }
    }
    return ctx;
}

function trialDeltaFor(step: number, nibble: number): number {
    let t = step >> 3;
    if (nibble & 1) t += step >> 2;
    if (nibble & 2) t += step >> 1;
    if (nibble & 4) t += step;
    if (nibble & 8) t = -t;
    return t;
}

/** minimum_error(); returns [error, best nibble] */
function minimumError(
    pchan: Channel, nch: number, csample: number, sample: Int16Array, si: number, depth: number,
): [number, number] {
    const delta = csample - pchan.pcmdata;
    const step = stepTable[pchan.index];
    let nibble: number;
    if (delta < 0) {
        const mag = Math.trunc((-delta << 2) / step);
        nibble = 0x8 | (mag > 7 ? 7 : mag);
    } else {
        const mag = Math.trunc((delta << 2) / step);
        nibble = mag > 7 ? 7 : mag;
    }
    let pcm = clip(pchan.pcmdata + trialDeltaFor(step, nibble), -32768, 32767);
    let bestNibble = nibble;
    let minError = (pcm - csample) * (pcm - csample);
    if (!depth) return [minError, bestNibble];
    let index = clip(pchan.index + indexTable[nibble & 7], 0, 88);
    minError += minimumError({ pcmdata: pcm, index }, nch, sample[si + nch], sample, si + nch, depth - 1)[0];

    for (let nibble2 = 0; nibble2 <= 0xf; nibble2++) {
        if (nibble2 === nibble) continue;
        pcm = clip(pchan.pcmdata + trialDeltaFor(step, nibble2), -32768, 32767);
        let error = (pcm - csample) * (pcm - csample);
        if (error < minError) {
            index = clip(pchan.index + indexTable[nibble2 & 7], 0, 88);
            error += minimumError({ pcmdata: pcm, index }, nch, sample[si + nch], sample, si + nch, depth - 1)[0];
            if (error < minError) {
                bestNibble = nibble2;
                minError = error;
            }
        }
    }
    return [minError, bestNibble];
}

function encodeSample(ctx: Context, ch: number, sample: Int16Array, si: number, numSamples: number): number {
    const pchan = ctx.channels[ch];
    const csample = sample[si];
    let depth = numSamples - 1;
    const step = stepTable[pchan.index];
    if (depth > ctx.lookahead) depth = ctx.lookahead;
    const nibble = minimumError(pchan, ctx.numChannels, csample, sample, si, depth)[1];
    pchan.pcmdata += trialDeltaFor(step, nibble);
    pchan.index = clip(pchan.index + indexTable[nibble & 7], 0, 88);
    pchan.pcmdata = clip(pchan.pcmdata, -32768, 32767);
    return nibble;
}

function encodeBlock(ctx: Context, out: number[], inbuf: Int16Array, inbufCount: number): number {
    let size = 0;
    if (!inbufCount) return 0;
    let ip = 0;
    for (let ch = 0; ch < ctx.numChannels; ch++) {
        const pcm = inbuf[ip++];
        out.push(pcm & 0xff, (pcm >> 8) & 0xff, ctx.channels[ch].index & 0xff, 0);
        ctx.channels[ch].pcmdata = pcm;
        size += 4;
    }
    let chunks = Math.trunc((inbufCount - 1) / 8);
    size += chunks * 4 * ctx.numChannels;
    while (chunks--) {
        for (let ch = 0; ch < ctx.numChannels; ch++) {
            let p = ip + ch;
            for (let i = 0; i < 4; i++) {
                let b = encodeSample(ctx, ch, inbuf, p, chunks * 8 + (3 - i) * 2 + 2);
                p += ctx.numChannels;
                b |= encodeSample(ctx, ch, inbuf, p, chunks * 8 + (3 - i) * 2 + 1) << 4;
                p += ctx.numChannels;
                out.push(b & 0xff);
            }
        }
        ip += 8 * ctx.numChannels;
    }
    return size;
}

/** adpcm_encode_data() from whd_gen.cpp (mono use only) */
export function adpcmEncodeData(
    input: Int16Array, out: number[], numChannels: number, samplesPerBlock: number, lookahead: number,
): void {
    let blockSize = Math.trunc((samplesPerBlock - 1) / (numChannels ^ 3)) + numChannels * 4;
    const pcmBlock = new Int16Array(samplesPerBlock * numChannels);
    let ctx: Context | null = null;
    let numSamples = input.length;
    let off = 0;
    while (numSamples) {
        let adpcmSamples = samplesPerBlock;
        let pcmSamples = samplesPerBlock;
        if (pcmSamples > numSamples) {
            adpcmSamples = ((numSamples + 6) & ~7) + 1;
            blockSize = Math.trunc((adpcmSamples - 1) / (numChannels ^ 3)) + numChannels * 4;
            pcmSamples = numSamples;
        }
        pcmBlock.set(input.subarray(off * numChannels, (off + pcmSamples) * numChannels), 0);
        if (adpcmSamples > pcmSamples) {
            let dst = pcmSamples * numChannels;
            let src = dst - numChannels;
            let dups = (adpcmSamples - pcmSamples) * numChannels;
            while (dups--) pcmBlock[dst++] = pcmBlock[src++];
        }
        if (!ctx) {
            const avg = [0, 0];
            for (let i = adpcmSamples * numChannels; (i -= numChannels);) {
                avg[0] -= avg[0] >> 3;
                avg[0] += Math.abs(pcmBlock[i] - pcmBlock[i - numChannels]);
                if (numChannels === 2) {
                    avg[1] -= avg[1] >> 3;
                    avg[1] += Math.abs(pcmBlock[i - 1] - pcmBlock[i + 1]);
                }
            }
            avg[0] >>= 3;
            avg[1] >>= 3;
            ctx = createContext(numChannels, lookahead, avg);
        }
        const numBytes = encodeBlock(ctx, out, pcmBlock, adpcmSamples);
        if (numBytes !== blockSize) {
            throw new Error(`adpcm_encode_block() did not return expected value (expected ${blockSize}, got ${numBytes})`);
        }
        numSamples -= pcmSamples;
        off += pcmSamples;
    }
}
