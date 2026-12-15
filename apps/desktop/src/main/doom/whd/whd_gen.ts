// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
/*
 * Copyright (c) 20222 Graham Sanderson
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * TypeScript port of rp2040-doom src/whd_gen/whd_gen.cpp (super tiny WHX path).
 * Statistics, debug dumps and the decode-back self checks of the original are
 * not ported; they do not influence the output bytes.
 */
export { WhdError } from './huffman.js';
import {
    BitOutput, fail, outputMinMaxBest, outputRawPixels, SymbolSink, thDecoderSize, thDecoderSize16, toZig,
} from './huffman.js';
import type { HuffmanEncoding } from './huffman.js';
import { adpcmEncodeData } from './adpcm.js';
import { compressMus } from './mus.js';
import { extraPatches } from './extra_patches.js';
import {
    pushU16, pushU32, rdS16, rdS32, rdU16, rdU32, toLower, toUpper, Wad, wadString,
} from './wad.js';
import type { Bytes, Lump } from './wad.js';
import {
    alpha16ShpalRedVpatches, alpha16ShpalWhiteVpatches, alpha16StatusVpatches, alphaShpalGreyGraphics,
    musicLumpnames, namedLumps, run16MenuVpatches, run16MiscVpatches, run256MiscVpatches, run64FaceVpatches,
    run64MiscVpatches, sfxLumpnames, specialFlats, specialPlayerBackgroundVpatches, specialTextures,
    splashGraphics, spriteNames, vpatchNames,
} from './names.js';

const VP4_SOLID = 0;
const VP4_RUNS = 1;
const VP4_ALPHA = 2;
const VP6_RUNS = 3;
const VP8_RUNS = 4;
const VP_BORDER = 5;

const WHD_MAX_COL_SEGS = 8;
const WHD_MAX_COL_UNIQUE_PATCHES = 4;
const WHD_COL_SEG_MEMCPY = 0x80;
const WHD_COL_SEG_EXPLICIT_Y = 0x40;
const WHD_COL_SEG_MEMCPY_SOURCE = 0x20;
const WHD_COL_SEG_MEMCPY_IS_BACKWARDS = 0x10;
const WHD_FLAT_DECODER_MAX_SIZE = 512;

const ML_THINGS = 1;
const ML_LINEDEFS = 2;
const ML_SIDEDEFS = 3;
const ML_VERTEXES = 4;
const ML_SEGS = 5;
const ML_SSECTORS = 6;
const ML_NODES = 7;
const ML_SECTORS = 8;
const ML_REJECT = 9;
const ML_BLOCKMAP = 10;

const ML_NO_PREDICT_SIDE = 256;
const ML_NO_PREDICT_V1 = 512;
const ML_NO_PREDICT_V2 = 1024;
const ML_HAS_SPECIAL = 2048;
const ML_HAS_TAG = 4096;

const LOOKAHEAD = 3; // whd_gen config.h value for builds without NDEBUG (the reference build)

const bitcount8 = (v: number): number => {
    if (v < 0 || v >= 256) fail('bitwidth out of range');
    return v ? 32 - Math.clz32(v) : 0;
};
const idiv = (a: number, b: number): number => Math.trunc(a / b);
const s16 = (v: number): number => (v << 16) >> 16;
const int8 = (v: number): number => (v << 24) >> 24;

interface PatchHeader {
    width: number;
    height: number;
    leftoffset: number;
    topoffset: number;
}

function patchHeader(d: Bytes): PatchHeader {
    return { width: rdS16(d, 0), height: rdS16(d, 2), leftoffset: rdS16(d, 4), topoffset: rdS16(d, 6) };
}

function unpackPatch(d: Bytes): Int32Array {
    const ph = patchHeader(d);
    const pixels = new Int32Array(ph.width * ph.height).fill(-1);
    for (let col = 0; col < ph.width; col++) {
        let p = rdU32(d, 8 + col * 4);
        while (d[p] !== 0xff) {
            const len = d[p + 1];
            for (let y = 3; y < 3 + len; y++) {
                const index = col + (d[p] + y - 3) * ph.width;
                if (index >= pixels.length) fail('patch pixel out of range');
                pixels[index] = d[p + y];
            }
            p += 4 + len;
        }
    }
    return pixels;
}

interface MergedPosts {
    posts: number[][];
    same: number[];
    haveSame: boolean;
}

function toMergedPosts(pix: Int32Array, width: number, height: number): MergedPosts {
    const posts: number[][] = [];
    for (let i = 0; i < width; i++) posts.push([]);
    const same = new Array<number>(width).fill(0);
    let haveSame = false;
    for (let i = 1; i < width; i++) {
        let match = 0;
        for (let j = 0; j < i; j++) {
            let diff = 0;
            for (let y = 0; y < height && !diff; y++) {
                if (pix[i + y * width] !== pix[j + y * width]) diff++;
            }
            if (!diff) {
                match = j + 1;
                break;
            }
        }
        if (match) {
            same[i] = match;
            haveSame = true;
        }
    }
    for (let x = 0; x < width; x++) {
        if (!same[x]) {
            for (let y = 0; y < width * height; y += width) {
                if (pix[x + y] >= 0) posts[x].push(pix[x + y]);
            }
        }
    }
    return { posts, same, haveSame };
}

interface Compressed {
    size: number;
    decoder: BitOutput;
    zposts: BitOutput[];
    decoderSize: number;
}

function totalBytes(decoder: BitOutput, zposts: BitOutput[]): number {
    let bits = decoder.bitSize();
    for (const z of zposts) bits += z.bitSize();
    return Math.ceil(bits / 8);
}

function considerCompress3(posts: number[][], width: number): Compressed {
    const sink = new SymbolSink();
    const zposts: BitOutput[] = new Array(width);
    const decoder = new BitOutput();
    let lastColor = -1;
    let colorChangeCount = 0;
    for (let pass = 0; pass < 2; pass++) {
        for (let x = 0; x < width; x++) {
            const post = posts[x];
            if (pass) {
                zposts[x] = new BitOutput();
                sink.beginOutput(zposts[x]);
            }
            if (!post.length) continue;
            sink.output(post[0]);
            for (let y = 1; y < post.length; y++) {
                const d1 = post[y] - post[y - 1];
                if (Math.abs(d1) < 4) {
                    sink.output(256 + d1 + 3);
                } else {
                    if (lastColor !== post[y]) {
                        lastColor = post[y];
                        colorChangeCount++;
                    }
                    sink.output(post[y]);
                }
            }
        }
        if (!pass) {
            if (colorChangeCount === 0) {
                sink.output(0);
                sink.output(1);
            } else if (colorChangeCount === 1) {
                sink.output((lastColor + 1) & 0xff);
            }
            sink.beginOutput(decoder);
            const huff = sink.huff!;
            outputRawPixels(decoder, huff, true);
            const minCl = huff.minCodeLength;
            const bitCount = 32 - Math.clz32(1 + huff.maxCodeLength - huff.minCodeLength);
            for (let i = 0; i < 7; i++) {
                const len = huff.codeLength(256 + i);
                decoder.write(len ? len - minCl : (1 << bitCount) - 1, bitCount);
            }
        }
    }
    const huff = sink.huff!;
    return {
        size: totalBytes(decoder, zposts),
        decoder,
        zposts,
        decoderSize: thDecoderSize16(huff.symbols.length, huff.maxCodeLength),
    };
}

function considerCompressPixelsOnly(posts: number[][], width: number): Compressed {
    const sink = new SymbolSink(0xff);
    const zposts: BitOutput[] = new Array(width);
    const decoder = new BitOutput();
    let lastColor = -1;
    let colorChangeCount = 0;
    for (let pass = 0; pass < 2; pass++) {
        for (let x = 0; x < width; x++) {
            const post = posts[x];
            if (pass) {
                zposts[x] = new BitOutput();
                sink.beginOutput(zposts[x]);
            }
            for (let y = 0; y < post.length; y++) {
                if (lastColor !== post[y]) {
                    lastColor = post[y];
                    colorChangeCount++;
                }
                sink.output(post[y]);
            }
        }
        if (!pass) {
            if (colorChangeCount === 0) {
                sink.output(0);
                sink.output(1);
            } else if (colorChangeCount === 1) {
                sink.output(lastColor + 1);
            }
            sink.beginOutput(decoder);
            writeBestDecoder(decoder, sink.huff!);
        }
    }
    const huff = sink.huff!;
    return {
        size: totalBytes(decoder, zposts),
        decoder,
        zposts,
        decoderSize: thDecoderSize(huff.symbols.length, huff.maxCodeLength),
    };
}

function writeBestDecoder(out: BitOutput, huff: HuffmanEncoding): void {
    const bo2 = new BitOutput();
    outputRawPixels(bo2, huff);
    const bo3 = new BitOutput();
    outputMinMaxBest(bo3, huff);
    if (bo2.bitSize() < bo3.bitSize()) {
        out.write(0, 1);
        bo2.writeTo(out);
    } else {
        out.write(1, 1);
        bo3.writeTo(out);
    }
}

function considerCompressData(input: Bytes): BitOutput {
    const sink = new SymbolSink(0xff);
    const output = new BitOutput();
    for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < input.length; i++) sink.output(input[i]);
        if (!pass) {
            sink.beginOutput(output);
            writeBestDecoder(output, sink.huff!);
        }
    }
    return output;
}

export interface ConvertOptions {
    /** WAD file name stored in the WHX header (the native tool uses the input file basename) */
    name?: string;
    /** receives progress / warning lines similar to the native tool's printf output */
    log?: (line: string) => void;
}

class Converter {
    readonly wad: Wad;
    hash = 0;
    readonly clearedLumps: number[] = [];
    readonly nameRequired = new Set<string>();
    readonly log: (line: string) => void;
    texLookup = new Map<string, number>();

    constructor(wad: Wad, log: (line: string) => void) {
        this.wad = wad;
        this.log = log;
    }

    clearLump(name: string): void {
        const l = this.wad.getLumpByName(name);
        if (l) {
            l.data = [];
            this.clearedLumps.push(l.num);
            this.wad.updateLump(l);
        }
    }

    getFreeLump(): Lump {
        const l: Lump = { name: '', data: [], num: -1 };
        if (this.clearedLumps.length) {
            l.num = this.clearedLumps.pop()!;
        } else {
            l.num = this.wad.lastNum() + 1;
        }
        return l;
    }

    convertPatch(num: number, patch: Lump): void {
        const d = patch.data;
        const ph = patchHeader(d);
        const pix = unpackPatch(d);
        if (ph.height >= 256) fail('patch too tall');
        const { posts, same } = toMergedPosts(pix, ph.width, ph.height);
        let choice = 0;
        let best = considerCompressPixelsOnly(posts, ph.width);
        const c3 = considerCompress3(posts, ph.width);
        if (c3.size < best.size) {
            choice = 1;
            best = c3;
        }

        let fullOrSame = 0;
        for (let col = 0; col < ph.width; col++) {
            if (posts[col].length === ph.height || same[col]) fullOrSame++;
        }
        const w = ph.width & 0xffff;
        const h = ph.height & 0xffff;
        const lo = ph.leftoffset & 0xffff;
        const to = ph.topoffset & 0xffff;
        const extra = (lo >> 8) !== 0 || (to >> 8) !== 0;
        const fullyOpaque = fullOrSame === ph.width;
        let flags = (extra ? 1 : 0) | (fullyOpaque ? 2 : 0);

        let colOffsets: number[] = [];
        const writeMeta = (bitAligned: boolean): BitOutput => {
            const bo = new BitOutput();
            colOffsets = new Array<number>(ph.width + 1).fill(0);
            for (let x = 0; x < ph.width; x++) {
                if (same[x]) {
                    colOffsets[x] = -same[x];
                    continue;
                }
                colOffsets[x] = Math.floor(bo.bitSize() / (bitAligned ? 1 : 8));
                best.zposts[x].writeTo(bo);
                if (!fullyOpaque) {
                    const meta: [number, number][] = [];
                    let p = rdU32(d, 8 + x * 4);
                    let last = 0;
                    while (last < ph.height) {
                        let run = d[p] - last;
                        if (d[p] === 0xff) run = ph.height - last;
                        if (run === 0 && last !== 0) {
                            if (d[p] === 0xff) break;
                        }
                        meta.push([run, bitcount8(ph.height - last)]);
                        last += run;
                        if (last >= ph.height) break;
                        run = d[p + 1];
                        if (!(run > 0)) fail('zero length post');
                        meta.push([run, bitcount8(ph.height - last)]);
                        last += run;
                        p += 4 + d[p + 1];
                    }
                    if (last !== ph.height) fail('post metadata mismatch');
                    let metadataBits = 0;
                    for (const m of meta) metadataBits += m[1];
                    if (!bitAligned) bo.write(0, (8 - bo.bitSize() - metadataBits) & 7);
                    for (let i = meta.length - 1; i >= 0; i--) bo.write(meta[i][0], meta[i][1]);
                } else if (!bitAligned) {
                    bo.padToByte();
                }
            }
            colOffsets[ph.width] = Math.floor(bo.bitSize() / (bitAligned ? 1 : 8));
            return bo;
        };
        let metadata = writeMeta(true);
        if (metadata.bitSize() >= 0xff00) {
            metadata = writeMeta(false);
            flags |= 4;
        }

        const p2: number[] = [];
        p2.push(flags);
        p2.push(w & 0xff);
        if ((best.decoderSize >> 2) > 127) fail('decoder size too big');
        p2.push(((w >> 8) | ((best.decoderSize >> 2) << 1)) & 0xff);
        p2.push(h & 0xff);
        p2.push(lo & 0xff);
        p2.push(to & 0xff);
        if (extra) {
            p2.push(lo >> 8);
            p2.push(to >> 8);
        }
        const prefixed = new BitOutput();
        prefixed.write(choice, 1);
        best.decoder.writeTo(prefixed);
        const decoder = prefixed.getOutput();
        if (decoder.length >= 512) fail('decoder too big');
        p2.push((Math.floor(decoder.length / 2) + 1) & 0xff);
        for (const b of decoder) p2.push(b);
        if (!(decoder.length & 1)) p2.push(0);
        for (const co of colOffsets) {
            if (co >= 0xff00) fail('column offset too big');
            if (co < 0) {
                p2.push((-co - 1) & 0xff);
                p2.push(0xff);
            } else {
                p2.push(co & 0xff);
                p2.push((co >> 8) & 0xff);
            }
        }
        for (const b of metadata.getOutput()) p2.push(b);
        this.log(`      encoding ${choice} ${d.length}->${p2.length} ds ${best.decoderSize}`);
        patch.data = p2;
        this.wad.updateLump(patch);
    }

    convertVpatch(patch: Lump, maxColors: number, useRuns: boolean, colorsIn: Set<number>, shared: number, first: boolean): void {
        const ph = patchHeader(patch.data);
        let pix = unpackPatch(patch.data);
        const colors = new Set(colorsIn);
        if (!colors.size) for (const p of pix) colors.add(p);
        const palette = this.wad.getLumpByName('playpal')!.data;
        if (useRuns && colors.has(-1)) maxColors++;
        while (colors.size > maxColors) {
            const sorted = [...colors].sort((a, b) => a - b);
            let lowestScore = Infinity;
            let lowestC0 = 0;
            let lowestC1 = 0;
            for (const c0 of sorted) {
                if (c0 === -1) continue;
                for (const c1 of sorted) {
                    if (c1 <= c0) continue;
                    const dr = Math.fround(palette[c0 * 3] - palette[c1 * 3]);
                    const dg = Math.fround(palette[c0 * 3 + 1] - palette[c1 * 3 + 1]);
                    const db = Math.fround(palette[c0 * 3 + 2] - palette[c1 * 3 + 2]);
                    const score = Math.fround(Math.fround(Math.fround(dr * dr) + Math.fround(dg * dg)) + Math.fround(db * db));
                    if (score < lowestScore) {
                        lowestScore = score;
                        lowestC0 = c0;
                        lowestC1 = c1;
                    }
                }
            }
            for (let i = 0; i < pix.length; i++) if (pix[i] === lowestC0) pix[i] = lowestC1;
            colors.delete(lowestC0);
        }
        let sortedColors = [...colors].sort((a, b) => a - b);
        const mapping = new Map<number, number>();
        sortedColors.forEach((c, i) => mapping.set(c, i));
        pix = pix.map((p) => mapping.get(p)!);

        const out: number[] = [];
        const hasTransparent = colors.has(-1);
        if (useRuns && hasTransparent) {
            pix = pix.map((p) => p - 1);
            colors.delete(-1);
            sortedColors = sortedColors.filter((c) => c !== -1);
        }
        out.push(ph.width & 0xff);
        out.push(ph.height & 0xff);
        out.push(shared === -1 || first ? colors.size & 0xff : 0);
        const bpp = 31 - Math.clz32(maxColors);
        let vpt = -1;
        if (bpp === 4) {
            if (useRuns) vpt = VP4_RUNS;
            else if (hasTransparent) vpt = VP4_ALPHA;
            else vpt = VP4_SOLID;
        } else if (bpp === 6) {
            if (useRuns) vpt = VP6_RUNS;
        } else if (bpp === 8) {
            if (useRuns) vpt = VP8_RUNS;
        }
        if (vpt === -1) fail('Unknown vpt type'); // i18n-exempt: internal WAD converter error
        out.push(((vpt << 2) | ((ph.width & 0x100) >> 7) | (shared >= 0 ? 1 : 0)) & 0xff);
        out.push(ph.topoffset & 0xff);
        out.push(ph.leftoffset & 0xff);
        if (shared === -1 || first) {
            for (const c of sortedColors) out.push(c & 0xff);
        }
        if (shared >= 0) out.push(shared);
        for (let i = 0, y = 0; y < ph.height; y++) {
            let x = 0;
            while (x < ph.width) {
                let xend: number;
                if (useRuns) {
                    xend = x;
                    while (xend < ph.width && pix[i + xend] === -1) xend++;
                    if (xend === ph.width) {
                        out.push(0xff);
                        break;
                    }
                    if (xend - x >= 255) fail('gap too big');
                    out.push(xend - x);
                    x = xend;
                    while (xend < ph.width && pix[i + xend] !== -1) xend++;
                    if (xend - x > 255) fail('run too big');
                    out.push(xend - x);
                } else {
                    xend = ph.width;
                }
                let accum = 0;
                let bits = 0;
                for (; x < xend; x++) {
                    accum = (accum | (pix[i + x] << bits)) >>> 0;
                    bits += bpp;
                    if (bits >= 8) {
                        out.push(accum & 0xff);
                        accum >>>= 8;
                        bits -= 8;
                    }
                }
                if (bits) out.push(accum & 0xff);
            }
            i += ph.width;
        }
        this.log(`VPATCH ${patch.name} ${patch.data.length}->${out.length}`);
        patch.data = out;
        this.wad.updateLump(patch);
    }

    convertVpatches(names: string[], maxColors: number, useRuns: boolean, shared = -1): void {
        const colors = new Set<number>();
        if (shared >= 0) {
            for (const n of names) {
                const l = this.wad.getLumpByName(n);
                if (l) for (const p of unpackPatch(l.data)) colors.add(p);
            }
        }
        let first = true;
        for (const n of names) {
            const l = this.wad.getLumpByName(n);
            if (l) {
                this.convertVpatch(l, maxColors, useRuns, colors, shared, first);
                first = false;
            } else {
                this.log(`MISSING named patch ${n}`);
            }
        }
    }

    convertPatches(fromName: string, toName: string): void {
        const start = this.wad.getLumpIndex(fromName);
        const end = this.wad.getLumpIndex(toName);
        for (let num = start + 1; num < end; num++) {
            const patch = this.wad.getLumpByNum(num);
            if (!patch) continue;
            if (this.wad.getLumpIndex(patch.name) !== num) {
                patch.data = [];
                this.wad.updateLump(patch);
                continue;
            }
            this.convertPatch(num, patch);
        }
    }

    texFind(name: string): number {
        if (name === '-') return 0;
        const v = this.texLookup.get(toLower(name));
        if (v === undefined) fail(`Unable to locate texture ${name}`);
        return v;
    }

    convertTextures(): void {
        const wad = this.wad;
        const pnames = wad.getLumpByName('pnames');
        if (!pnames) fail('No PNAMES lump'); // i18n-exempt: internal WAD converter error
        const pcount = rdS32(pnames.data, 0);
        const pnameLookup: number[] = [];
        for (let i = 0; i < pcount; i++) pnameLookup.push(wad.getLumpIndex(wadString(pnames.data, 4 + i * 8)));

        const tex1 = wad.getLumpByName('texture1');
        if (!tex1) fail('no texture1 lump');
        const numTextures1 = rdS32(tex1.data, 0);
        let numTextures = numTextures1;
        const tex2 = wad.getLumpByName('texture2');
        if (tex2) {
            numTextures += rdS32(tex2.data, 0);
            this.clearLump('texture2');
        }

        interface WhdTexture { width: number; height: number; patchCount: number; patch0: number }
        const textures: WhdTexture[] = [];
        const ensure = (n: number): void => {
            while (textures.length < n) textures.push({ width: 0, height: 0, patchCount: 0, patch0: 0 });
        };
        let newTextureCount = specialTextures.length;
        const allMetadata: number[] = [];
        const origTexNumbers = new Map<string, number>();
        let directoryOffset = 4;
        let texData = tex1.data;
        for (let i = 0; i < numTextures; i++, directoryOffset += 4) {
            if (i === numTextures1) {
                texData = tex2!.data;
                directoryOffset = 4;
            }
            let offset = rdS32(texData, directoryOffset);
            if (offset > texData.length) fail('bad texture directory');
            const name = toLower(wadString(texData, offset));
            const mWidth = rdS16(texData, offset + 12);
            const mHeight = rdS16(texData, offset + 14);
            const mPatchCount = rdS16(texData, offset + 20);
            offset += 22;
            origTexNumbers.set(name, i);
            if (this.texLookup.has(name)) fail(`Duplicate texture ${name}`);
            const special = specialTextures.indexOf(toUpper(name));
            const index = special >= 0 ? special : newTextureCount++;
            this.texLookup.set(name, index);
            ensure(newTextureCount);
            const tex = textures[index];
            tex.width = mWidth & 0xffff;
            const pow2 = (1 << (31 - Math.clz32(tex.width))) >>> 0;
            if (mWidth !== pow2) tex.width = pow2 & 0xffff;
            if (mHeight >= 256) fail('Texture too tall'); // i18n-exempt: internal WAD converter error
            tex.height = mHeight & 0xff;
            tex.patch0 = 0;
            tex.patchCount = mPatchCount & 0xff;
            this.log(`Texture ${index} ${name} ${mWidth}x${mHeight}, ${mPatchCount} patches`);

            interface MPatch { originx: number; originy: number; patch: number }
            const mpatches: MPatch[] = [];
            const columnPixels: number[][] = [];
            for (let x = 0; x < mWidth; x++) columnPixels.push([]);
            const pixelPatch = new Int32Array(Math.max(0, mWidth * mHeight)).fill(-1);
            for (let j = 0; j < mPatchCount; j++) {
                const mp: MPatch = {
                    originx: rdS16(texData, offset),
                    originy: rdS16(texData, offset + 2),
                    patch: rdS16(texData, offset + 4),
                };
                offset += 10;
                mpatches.push(mp);
                if (pnameLookup[mp.patch] === -1) fail(`Missing pname mapping for patch ${j}`);
                const patch = wad.getLumpByNum(pnameLookup[mp.patch]);
                if (!patch) fail(`Patch ${pnameLookup[j]} missing`);
                const pd = patch.data;
                const pw = rdS16(pd, 0);
                for (let col = 0; col < pw; col++) {
                    const xp = col + mp.originx;
                    if (xp < 0) continue;
                    if (xp >= tex.width) break;
                    if (!columnPixels[xp].length) {
                        for (let k = 0; k < tex.height; k++) columnPixels[xp].push(-1);
                    }
                    let p = rdU32(pd, 8 + col * 4);
                    if (mp.originy < -128 || mp.originy > 127) fail(`originY is ${mp.originy}`);
                    while (pd[p] !== 0xff) {
                        let yp = pd[p] + mp.originy;
                        for (let k = 3; k < 3 + pd[p + 1]; k++, yp++) {
                            if (yp >= tex.height) break;
                            if (yp < 0) continue;
                            pixelPatch[yp * tex.width + xp] = j;
                            columnPixels[xp][yp] = pd[p + k];
                        }
                        p += 4 + pd[p + 1];
                    }
                }
            }

            if (mpatches.length === 1 && mpatches[0].originx === 0 && mpatches[0].originy === 0) {
                tex.patchCount = 0;
                tex.patch0 = pnameLookup[mpatches[0].patch] & 0xffff;
            }
            let maxUniqueColPatches = 0;
            let maxSegCount = 0;
            let metadata: number[] = [];
            if (tex.patchCount) {
                const localPatches: number[] = [];
                const patchRuns: number[][] = [];
                for (let x = 0; x < tex.width; x++) {
                    const runs: number[] = [];
                    patchRuns.push(runs);
                    const uniqueColPatches = new Set<number>();
                    let last = -1;
                    let run = 0;
                    let localp = -1;
                    for (let y = 0; y < tex.height; y++) {
                        const p = pixelPatch[y * tex.width + x];
                        if (p !== last) {
                            if (run) {
                                if (localp === -1) fail(`unsupported texture column layout (uninitialised local patch) ${name}`);
                                if (localp !== 0xff) {
                                    runs.push(localp);
                                    if (run > 128) fail(`run is too long ${run}`);
                                    runs.push(run - 1);
                                    runs.push(mpatches[last].originx & 0xff);
                                    runs.push((int8(y - run) - mpatches[last].originy) & 0xff);
                                }
                            }
                            last = p;
                            if (p !== -1) {
                                const lump = pnameLookup[mpatches[p].patch];
                                let f = localPatches.indexOf(lump);
                                if (f < 0) {
                                    f = localPatches.length;
                                    localPatches.push(lump);
                                }
                                localp = f;
                                uniqueColPatches.add(localp);
                            } else {
                                localp = 0xff;
                            }
                            run = 1;
                        } else {
                            run++;
                        }
                    }
                    if (run) {
                        if (localp === -1) fail(`unsupported texture column layout (uninitialised local patch) ${name}`);
                        if (localp === 0xff) {
                            if (runs.length) runs[runs.length - 3] |= 0x80;
                        } else {
                            runs.push(localp);
                            if (run > 128) fail(`run is too long ${run}`);
                            runs.push(128 | (run - 1));
                            runs.push(mpatches[last].originx & 0xff);
                            runs.push((int8(tex.height - run) - mpatches[last].originy) & 0xff);
                        }
                    }
                    if (runs.length === 4) runs[3] = 0;
                    maxUniqueColPatches = Math.max(maxUniqueColPatches, uniqueColPatches.size);
                }
                if (!localPatches.length || localPatches.length > tex.patchCount) fail('bad local patch count');
                tex.patchCount = localPatches.length & 0xff;
                if (localPatches.length > 16) fail(`too many local patches ${localPatches.length}`);
                for (let n = 0; n < tex.patchCount; n++) {
                    metadata.push(localPatches[n] & 0xff);
                    metadata.push((localPatches[n] >> 8) & 0xff);
                }
                const spm: number[] = [];
                let spLast = -1;
                let spStart = 0;
                let spXoffLast = 0;
                let spLpnLast = 0;
                for (let x = 0; x < tex.width; x++) {
                    const zeroPatch = patchRuns[x].length === 0;
                    const single = zeroPatch || (patchRuns[x][1] & 0x80) !== 0 ? 1 : 0;
                    const xoff = zeroPatch ? 0 : patchRuns[x][2] * single;
                    const lpn = zeroPatch ? -1 : patchRuns[x][0];
                    if (single !== spLast || xoff !== spXoffLast || lpn !== spLpnLast || x - spStart === 0x80) {
                        if (x !== spStart) {
                            spm.push(((spLast << 7) | ((x - spStart - 1) & 0x7f)) & 0xff);
                            if (spLast) {
                                spm.push(spLpnLast & 0xff);
                                spm.push(spXoffLast & 0xff);
                            }
                            spStart = x;
                        }
                        spLast = single;
                        spXoffLast = xoff;
                        spLpnLast = lpn;
                    }
                }
                if (spStart < tex.width) {
                    spm.push(((spLast << 7) | ((tex.width - spStart - 1) & 0x7f)) & 0xff);
                    if (spLast) {
                        spm.push(spLpnLast & 0xff);
                        spm.push(spXoffLast & 0xff);
                    }
                }
                metadata.push(...spm);
                const isSingle = (r: number[]): boolean => r.length === 0 || (r[1] & 0x80) !== 0;
                for (let x = 0; x < patchRuns.length;) {
                    let x0 = x;
                    for (; x0 < patchRuns.length; x0++) if (!isSingle(patchRuns[x0])) break;
                    if (x0 !== x) {
                        metadata.push((x0 - x - 1) & 0xff, 0xff, 0x80);
                        x = x0;
                    }
                    let x2 = x + 1;
                    if (x2 > patchRuns.length) break;
                    for (; x2 < patchRuns.length; x2++) if (!arrEq(patchRuns[x], patchRuns[x2])) break;
                    if (x2 - x > 256) x2 = x + 256;
                    const pr = patchRuns[x];
                    for (let e = 0; e < pr.length; e += 4) pr[e + 2] = (x - pr[e + 2]) & 0xff;
                    let haveRepeat = false;
                    for (let e = 0; e < pr.length; e += 4) {
                        for (let e2 = 0; e2 < e; e2 += 4) {
                            if (pr[e2] === pr[e] && pr[e2 + 2] === pr[e + 2]) {
                                haveRepeat = true;
                                break;
                            }
                        }
                    }
                    let segCount = pr.length / 4;
                    if (haveRepeat) {
                        const r = optimizeColumn(pr, tex.height, segCount);
                        patchRuns[x] = r.cmds;
                        segCount = r.segCount;
                    }
                    maxSegCount = Math.max(segCount, maxSegCount);
                    metadata.push((x2 - x - 1) & 0xff);
                    metadata.push(...patchRuns[x]);
                    x = x2;
                }
            }
            if (maxSegCount > WHD_MAX_COL_SEGS || maxUniqueColPatches > WHD_MAX_COL_UNIQUE_PATCHES) {
                const np = this.getFreeLump();
                np.name = `_SYN${np.num}`;
                this.log(`warning: overly complex texture ${name} rendering as new patch ${np.num}`);
                tex.patchCount = 0;
                tex.patch0 = np.num & 0xffff;
                metadata = [];
                const pixels: number[] = new Array(tex.width * tex.height);
                for (let x = 0; x < tex.width; x++) {
                    for (let y = 0; y < tex.height; y++) {
                        const v = columnPixels[x][y];
                        if (v === undefined) fail(`unsupported synthetic texture ${name} (uncovered column)`);
                        pixels[x + y * tex.width] = v;
                    }
                }
                np.data = imageToPatch(pixels, tex.width, tex.height);
                this.convertPatch(np.num, np);
            }
            if (tex.patchCount) {
                if (!metadata.length) fail('empty texture metadata');
                tex.patch0 = allMetadata.length;
                allMetadata.push(...metadata);
            }
        }
        const out: number[] = [];
        pushU16(out, textures.length);
        const metadataStart = textures.length * 6;
        for (const t of textures) {
            if (t.patchCount) {
                const n = metadataStart + t.patch0;
                if (n >= 65536) fail('texture metadata too big');
                t.patch0 = n;
            }
            pushU16(out, t.width);
            out.push(t.height & 0xff, t.patchCount & 0xff);
            pushU16(out, t.patch0);
        }
        out.push(...allMetadata);
        tex1.data = out;
        wad.updateLump(tex1);
        for (const [first, last] of texAnimdefs) {
            const a = this.texLookup.get(toLower(first));
            const b = this.texLookup.get(toLower(last));
            if (a !== undefined && b !== undefined) {
                const orig = (origTexNumbers.get(toLower(last)) ?? 0) - (origTexNumbers.get(toLower(first)) ?? 0);
                if (b - a !== orig) fail(`Mismatch in anim textures original range ${orig} not equal to remapped range ${b - a}`);
            }
        }
    }

    convertFlats(): void {
        const wad = this.wad;
        const fstart = wad.getLumpIndex('f_start');
        const fend = wad.getLumpIndex('f_end');
        if (fstart === -1 || fend === -1) fail('missing f_start/f_end marker');
        const specialToFlat = new Array<number>(specialFlats.length).fill(0xff);
        const flatToSpecial: number[] = [];
        for (let f = fstart + 1; f < fend; f++) {
            const lump = wad.getLumpByNum(f);
            if (!lump) {
                flatToSpecial.push(0xff);
                continue;
            }
            const ff = specialFlats.indexOf(toUpper(lump.name));
            if (ff >= 0) {
                specialToFlat[ff] = (f - fstart - 1) & 0xff;
                flatToSpecial.push(ff);
            } else {
                flatToSpecial.push(0xff);
            }
            if (lump.data.length !== 64 * 64) fail(`flat ${lump.name} is not 64x64`);
            const pix = new Int32Array(4096);
            for (let i = 0; i < 4096; i++) pix[i] = lump.data[i];
            const merged = toMergedPosts(pix, 64, 64);
            const same = merged.same;
            let haveSame = merged.haveSame;
            const c = considerCompressPixelsOnly(merged.posts, 64);
            if (c.decoderSize > WHD_FLAT_DECODER_MAX_SIZE) fail(`flat decoder is too big ${lump.name} ${c.decoderSize}`);
            if (haveSame) {
                let savings = 0;
                for (let i = 0; i < 64; i++) {
                    if (same[i]) {
                        savings += c.zposts[same[i] - 1].bitSize();
                        savings -= 1 + bitcount8(i);
                    }
                }
                if (savings < 0) haveSame = false;
            }
            const fbo = new BitOutput();
            c.decoder.writeTo(fbo);
            fbo.write(haveSame ? 1 : 0, 1);
            for (let x = 0; x < 64; x++) {
                if (haveSame) {
                    fbo.write(same[x] !== 0 ? 1 : 0, 1);
                    if (same[x]) fbo.write(same[x] - 1, bitcount8(x));
                    else c.zposts[x].writeTo(fbo);
                } else {
                    c.zposts[x].writeTo(fbo);
                }
            }
            lump.data = fbo.getOutput();
            wad.updateLump(lump);
        }
        const fs = wad.getLumpByName('f_start')!;
        fs.data = [...specialToFlat, ...flatToSpecial];
        wad.updateLump(fs);
    }

    convertSprites(): void {
        const wad = this.wad;
        const sStart = wad.getLumpIndex('s_start');
        const sEnd = wad.getLumpIndex('s_end');
        const FLAG = 1 << 15;
        const info: number[][][] = spriteNames.map(() => []);
        const newFrame = (): number[] => new Array<number>(9).fill(-1);
        for (let l = sStart + 1; l < sEnd; l++) {
            const sprite = wad.getLumpByNum(l);
            if (!sprite) continue;
            const num = spriteNames.indexOf(toUpper(sprite.name.substring(0, 4)));
            if (num < 0 || (sprite.name.length !== 6 && sprite.name.length !== 8)) {
                this.log(`Unexpected sprite name ${sprite.name}`);
                continue;
            }
            let frame = toUpper(sprite.name[4]).charCodeAt(0) - 65;
            let rotation = sprite.name.charCodeAt(5) - 48;
            while (info[num].length <= frame) info[num].push(newFrame());
            info[num][frame][rotation] = l - (sStart + 1);
            if (sprite.name.length === 8) {
                frame = toUpper(sprite.name[6]).charCodeAt(0) - 65;
                rotation = sprite.name.charCodeAt(7) - 48;
                if (!rotation) fail("didn't expect a flipped sprite for non rotated version");
                while (info[num].length <= frame) info[num].push(newFrame());
                info[num][frame][rotation] = FLAG | (l - (sStart + 1));
            }
        }
        const spriteOffset: number[] = [];
        const frame0: number[] = [];
        const rotationFrames: number[] = [];
        for (let i = 0; i < spriteNames.length; i++) {
            spriteOffset.push(frame0.length);
            for (let j = 0; j < info[i].length; j++) {
                const rot = info[i][j];
                let c = 0;
                for (let k = 1; k < 9; k++) if (rot[k] !== -1) c++;
                if (rot[0] !== -1) {
                    if (c !== 0) fail(`${i} ${j} EXTRA FRAMES FOR SINGLE FRAME`);
                    frame0.push(rot[0] & 0xffff);
                } else if (c === 8) {
                    frame0.push((FLAG | rotationFrames.length) & 0xffff);
                    for (let k = 1; k < 9; k++) rotationFrames.push(rot[k] & 0xffff);
                } else if (c === 0) {
                    fail(`${i} ${j} MISSING`);
                } else {
                    fail(`${i} ${j} INVALID WITH ${c} ANGLES`);
                }
            }
        }
        spriteOffset.push(frame0.length);
        const data: number[] = [];
        let off = spriteOffset.length;
        for (const e of spriteOffset) pushU16(data, e + off);
        off += frame0.length;
        for (const e of frame0) pushU16(data, e & FLAG ? e + off : e);
        for (const e of rotationFrames) pushU16(data, e);
        const se = wad.getLumpByName('S_END')!;
        se.data = data;
        wad.updateLump(se);
    }

    convertSidedefs(lump: Lump): number[] {
        const d = lump.data;
        if (d.length % 30) fail('bad SIDEDEFS size');
        const count = d.length / 30;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        const mapping: number[] = [];
        const z: number[] = [];
        const hasA = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
        const hasB = [0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1];
        const hasC = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
        for (let i = 0; i < count; i++) {
            const o = i * 30;
            const textureoffset = rdS16(d, o);
            const rowoffset = rdS16(d, o + 2);
            const top = s16(this.texFind(wadString(d, o + 4)));
            const bottom = s16(this.texFind(wadString(d, o + 12)));
            const mid = s16(this.texFind(wadString(d, o + 20)));
            const sector = rdS16(d, o + 28);
            if (z.length >= 65536) fail('sidedefs too big');
            mapping.push(z.length);
            if (top < 0 || mid < 0 || bottom < 0) fail('Missing sidedef texture'); // i18n-exempt: internal WAD converter error
            const onebyteTexture = (!top || top < 256) && (!mid || mid < 256) && (!bottom || bottom < 256);
            let enc: number;
            if (top === 0) {
                if (mid === 0) enc = bottom === 0 ? 0 : 1;
                else enc = bottom === 0 ? 2 : bottom === top ? 3 : 4;
            } else if (!mid) {
                enc = bottom === 0 ? 5 : bottom === top ? 6 : 7;
            } else if (mid === top) {
                if (!bottom) enc = 8;
                else if (bottom === top) enc = 9;
                else if (bottom === mid) enc = 10;
                else enc = 11;
            } else if (!bottom) enc = 12;
            else if (bottom === top) enc = 13;
            else if (bottom === mid) enc = 14;
            else enc = 15;
            const haveRowoff = rowoffset !== 0;
            let toffSize: number;
            if (textureoffset === 0) toffSize = 0;
            else if (textureoffset >= 0 && !(textureoffset & 1) && idiv(textureoffset, 2) < 256) toffSize = 1;
            else toffSize = 2;
            const onebyte = sector < 256 || onebyteTexture;
            if (!onebyte) fail('sidedef needs two byte encoding');
            z.push((enc | ((onebyte ? 0 : 1) << 7) | ((haveRowoff ? 1 : 0) << 6) | (toffSize << 4)) & 0xff);
            z.push(sector & 0xff);
            if (hasA[enc]) z.push(top & 0xff);
            if (hasB[enc]) z.push(mid & 0xff);
            if (hasC[enc]) z.push(bottom & 0xff);
            if (toffSize === 1) {
                z.push(idiv(textureoffset, 2) & 0xff);
            } else if (toffSize === 2) {
                z.push((textureoffset >> 8) & 0xff);
                z.push(textureoffset & 0xff);
            }
            if (haveRowoff) {
                if (rowoffset >= 0 && !(rowoffset & 1) && idiv(rowoffset, 2) < 128) {
                    z.push(idiv(rowoffset, 2) & 0xff);
                } else {
                    z.push((0x80 | (rowoffset >> 8)) & 0xff);
                    z.push(rowoffset & 0xff);
                }
            }
        }
        lump.data = z;
        this.wad.updateLump(lump);
        return mapping;
    }

    convertLinedefs(lump: Lump, sidedefMapping: number[]): number[] {
        const d = lump.data;
        if (d.length % 14) fail('bad LINEDEFS size');
        const count = d.length / 14;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        let maxSideNum = 0;
        let maxV = 0;
        for (let i = 0; i < count; i++) {
            const o = i * 14;
            const v1 = rdS16(d, o);
            const sn0 = rdS16(d, o + 10);
            const sn1 = rdS16(d, o + 12);
            if (sn0 >= 0) maxSideNum = Math.max(maxSideNum, sidedefMapping[sn0] & 0xffff);
            if (sn1 >= 0) maxSideNum = Math.max(maxSideNum, sidedefMapping[sn1] & 0xffff);
            maxV = Math.max(v1, maxV);
        }
        const u32div = (a: number, b: number): number => Math.floor((a >>> 0) / (b >>> 0)) >>> 0;
        const tryEncode = (sizeGuess: number): [number[], number[]] => {
            const vmul = u32div(Math.imul(65536, maxV), sizeGuess);
            if (vmul >= 65536) fail('linedef vmul out of range');
            const smul = u32div(Math.imul(65536, maxSideNum), sizeGuess);
            if (smul >= 65536) fail('linedef smul out of range');
            const result: number[] = [];
            const offsets: number[] = [];
            for (let i = 0; i < count; i++) {
                const o = i * 14;
                offsets.push(result.length);
                const v1 = rdS16(d, o);
                const v2 = rdS16(d, o + 2);
                const mflags = rdS16(d, o + 4);
                const special = rdS16(d, o + 6);
                const tag = rdS16(d, o + 8);
                const sn0 = rdS16(d, o + 10);
                const sn1 = rdS16(d, o + 12);
                const base = result.length;
                let flags = mflags >>> 0;
                if (flags >= 256) fail('linedef flags too big');
                result.push(flags & 0xff);
                result.push(0);
                const sidenum = sidedefMapping[sn0];
                if (sn1 !== -1) {
                    const delta = (sidedefMapping[sn1] - sidenum) >>> 0;
                    if (!(delta > 0 && delta <= 7)) fail('linedef side delta out of range');
                    flags = (flags | (delta << 13)) >>> 0;
                }
                const sEst = ((base * smul) >>> 0) >>> 16;
                if (Math.abs(sidenum - sEst) <= 127) {
                    result.push((sidenum - sEst) & 0xff);
                } else {
                    flags |= ML_NO_PREDICT_SIDE;
                    result.push(sidenum & 0xff);
                    result.push((sidenum >> 8) & 0xff);
                }
                const vEst = ((base * vmul) >>> 0) >>> 16;
                if (Math.abs(v1 - vEst) <= 127) {
                    result.push((v1 - vEst) & 0xff);
                } else {
                    flags |= ML_NO_PREDICT_V1;
                    result.push(v1 & 0xff);
                    result.push((v1 >> 8) & 0xff);
                }
                if (Math.abs(v2 - vEst) <= 127) {
                    result.push((v2 - vEst) & 0xff);
                } else {
                    flags |= ML_NO_PREDICT_V2;
                    result.push(v2 & 0xff);
                    result.push((v2 >> 8) & 0xff);
                }
                if (special) {
                    if (special >= 256) fail('linedef special too big');
                    flags |= ML_HAS_SPECIAL;
                    result.push(special & 0xff);
                }
                if (tag) {
                    if (tag >= 256) fail('linedef tag too big');
                    flags |= ML_HAS_TAG;
                    result.push(tag & 0xff);
                }
                result[base + 1] = (flags >>> 8) & 0xff;
            }
            return [result, offsets];
        };
        let sizeGuess = 5 * count;
        let lastEncoding = tryEncode(sizeGuess);
        for (;;) {
            const encoding = tryEncode(lastEncoding[0].length);
            if (encoding[0].length >= lastEncoding[0].length) break;
            sizeGuess = lastEncoding[0].length;
            lastEncoding = encoding;
        }
        const smul = u32div(Math.imul(65536, maxSideNum), sizeGuess);
        const vmul = u32div(Math.imul(65536, maxV), sizeGuess);
        const out: number[] = [];
        pushU16(out, count);
        pushU16(out, smul);
        pushU16(out, vmul);
        if (lastEncoding[0].length >= 65536) fail('linedefs too big');
        out.push(...lastEncoding[0]);
        lump.data = out;
        this.wad.updateLump(lump);
        return lastEncoding[1];
    }

    convertSegs(lump: Lump, linedefMapping: number[]): number[] {
        const d = lump.data;
        if (d.length % 12) fail('bad SEGS size');
        const count = d.length / 12;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        const nd: number[] = [];
        const rc: number[] = [];
        for (let i = 0; i < count; i++) {
            const o = i * 12;
            rc.push(nd.length);
            const v1 = rdS16(d, o);
            const v2 = rdS16(d, o + 2);
            const linedef = rdS16(d, o + 6);
            const side = rdS16(d, o + 8);
            const offset = rdS16(d, o + 10);
            const l = linedefMapping[linedef] & 0xffff;
            if (v1 >= 2048 || v2 >= 2048) fail('seg vertex out of range');
            if (side !== 0 && side !== 1) fail('bad seg side');
            nd.push(((side << 7) | ((offset !== 0 ? 1 : 0) << 6) | ((v2 >> 5) & 0x38) | ((v1 >> 8) & 0x7)) & 0xff);
            nd.push(v1 & 0xff);
            nd.push(v2 & 0xff);
            nd.push(l & 0xff);
            nd.push(l >> 8);
            if (offset) {
                if (!(offset & 3) && offset >= 0 && offset < 512) {
                    nd.push((offset >> 2) & 0x7f);
                } else {
                    if (Math.abs(offset) >= 16384) fail('seg offset out of range');
                    nd.push((128 | (offset >> 8)) & 0xff);
                    nd.push(offset & 0xff);
                }
            }
        }
        rc.push(nd.length);
        lump.data = nd;
        this.wad.updateLump(lump);
        return rc;
    }

    convertVertexes(lump: Lump): void {
        if (lump.data.length % 4) fail('bad VERTEXES size');
        this.hash = (Math.imul(this.hash, 31) + lump.data.length / 4) >>> 0;
    }

    convertNodes(lump: Lump): void {
        const d = lump.data;
        if (d.length % 28) fail('bad NODES size');
        const count = d.length / 28;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        const BOXTOP = 0;
        const BOXBOTTOM = 1;
        const BOXLEFT = 2;
        const BOXRIGHT = 3;
        interface MNode { x: number; y: number; dx: number; dy: number; bbox: number[][]; children: number[] }
        interface WNode { x: number; y: number; dx: number; dy: number; coded: number; lw: number[]; th: number[] }
        const mn: MNode[] = [];
        const wn: WNode[] = [];
        for (let i = 0; i < count; i++) {
            const o = i * 28;
            mn.push({
                x: rdS16(d, o), y: rdS16(d, o + 2), dx: rdS16(d, o + 4), dy: rdS16(d, o + 6),
                bbox: [
                    [rdS16(d, o + 8), rdS16(d, o + 10), rdS16(d, o + 12), rdS16(d, o + 14)],
                    [rdS16(d, o + 16), rdS16(d, o + 18), rdS16(d, o + 20), rdS16(d, o + 22)],
                ],
                children: [rdU16(d, o + 24), rdU16(d, o + 26)],
            });
            wn.push({ x: 0, y: 0, dx: 0, dy: 0, coded: 0, lw: [0, 0], th: [0, 0] });
        }
        const isLeaf = (n: MNode, w: number): boolean => n.children[w] >= 32768;
        const pushBbox = (i: number, bbox: number[]): void => {
            const m = mn[i];
            const w = wn[i];
            w.x = m.x;
            w.y = m.y;
            w.dx = m.dx;
            w.dy = m.dy;
            if (isLeaf(m, 1)) {
                const deltaL = i - (m.children[1] & 0x7fff);
                if (isLeaf(m, 0)) {
                    const deltaR = i - (m.children[0] & 0x7fff);
                    if (deltaL < -64 || deltaL > 63 || deltaR < -64 || deltaR > 63) fail(`Out of range/non standard node tree, node ${i}`);
                    w.coded = 0xc000 | ((deltaL & 0x7f) << 7) | (deltaR & 0x7f);
                } else {
                    if (m.children[0] !== i - 1) fail(`Non standard tree, node ${i}`);
                    if (deltaL < -64 || deltaL > 63) fail(`Out of range/non standard node tree, node ${i}`);
                    w.coded = 0x8000 | ((deltaL & 0x7f) << 7);
                }
            } else {
                if (m.children[1] !== i - 1) fail(`Non standard tree, node ${i}`);
                const deltaR = i - (m.children[0] & 0x7fff);
                if (isLeaf(m, 0)) {
                    if (deltaR < -64 || deltaR > 63) fail(`Out of range/non standard node tree, node ${i}`);
                    w.coded = 0x4000 | (deltaR & 0x7f);
                } else {
                    if (deltaR < 2 || deltaR > 16383) fail(`Out of range/non standard node tree, node ${i}`);
                    w.coded = deltaR & 0x3fff;
                }
            }
            for (let s = 0; s < 2; s++) {
                const mb = m.bbox[s];
                if (bbox[BOXRIGHT] === bbox[BOXLEFT] || bbox[BOXBOTTOM] === bbox[BOXTOP]) fail('degenerate node bbox');
                let l = idiv(16 * (mb[BOXLEFT] - bbox[BOXLEFT]), bbox[BOXRIGHT] - bbox[BOXLEFT]);
                if (l === 16) l = 15;
                const ldash = bbox[BOXLEFT] + idiv(l * (bbox[BOXRIGHT] - bbox[BOXLEFT]), 16);
                const wv = bbox[BOXRIGHT] === ldash ? 0 : idiv(16 * (mb[BOXRIGHT] - ldash) - 1, bbox[BOXRIGHT] - ldash);
                const rdash = ldash + idiv((bbox[BOXRIGHT] - ldash) * (1 + wv), 16);
                let b = idiv(16 * (mb[BOXBOTTOM] - bbox[BOXBOTTOM]), bbox[BOXTOP] - bbox[BOXBOTTOM]);
                if (b === 16) b = 15;
                const bdash = bbox[BOXBOTTOM] + idiv(b * (bbox[BOXTOP] - bbox[BOXBOTTOM]), 16);
                const hv = bbox[BOXTOP] === bdash ? 0 : idiv(16 * (mb[BOXTOP] - bdash) - 1, bbox[BOXTOP] - bdash);
                const tdash = bdash + idiv((bbox[BOXTOP] - bdash) * (1 + hv), 16);
                if (l < 0 || l > 15 || b < 0 || b > 15 || wv < 0 || wv > 15 || hv < 0 || (hv >> 15) !== 0) {
                    fail(`Bad bounding box conversion ${i}.${s}`);
                }
                if (ldash > mb[BOXLEFT] || rdash < mb[BOXRIGHT] || bdash > mb[BOXBOTTOM] || tdash < mb[BOXTOP]) {
                    fail(`Bad bounding box conversion ${i}.${s}`);
                }
                w.lw[s] = ((l << 4) | wv) & 0xff;
                w.th[s] = ((b << 4) | hv) & 0xff;
                if (m.children[s] < 32768) {
                    const child = [0, 0, 0, 0];
                    child[BOXLEFT] = s16(ldash);
                    child[BOXRIGHT] = s16(rdash);
                    child[BOXTOP] = s16(tdash);
                    child[BOXBOTTOM] = s16(bdash);
                    pushBbox(m.children[s], child);
                }
            }
        };
        pushBbox(count - 1, [32767, -32768, -32768, 32767]);
        const out: number[] = [];
        for (const w of wn) {
            pushU16(out, w.x);
            pushU16(out, w.y);
            pushU16(out, w.dx);
            pushU16(out, w.dy);
            pushU16(out, w.coded);
            out.push(w.lw[0], w.lw[1], w.th[0], w.th[1]);
        }
        lump.data = out;
        this.wad.updateLump(lump);
    }

    convertSectors(lump: Lump): void {
        const d = lump.data;
        if (d.length % 26) fail('bad SECTORS size');
        const count = d.length / 26;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        const fstart = this.wad.getLumpIndex('f_start') + 1;
        const out: number[] = [];
        for (let i = 0; i < count; i++) {
            const o = i * 26;
            const floorheight = rdS16(d, o);
            const ceilingheight = rdS16(d, o + 2);
            let floorpic = this.wad.getLumpIndex(wadString(d, o + 4));
            let ceilingpic = this.wad.getLumpIndex(wadString(d, o + 12));
            const lightlevel = rdS16(d, o + 20);
            const special = rdS16(d, o + 22);
            let tag = rdS16(d, o + 24);
            if (!(tag === 999 || tag === 666 || tag === 667 || tag < 254)) fail(`Tag out of range ${tag}`);
            if (floorpic < 0 || ceilingpic < 0) fail('Missing sector flat'); // i18n-exempt: internal WAD converter error
            floorpic -= fstart;
            ceilingpic -= fstart;
            if (floorpic < 0 || floorpic > 255 || ceilingpic < 0 || ceilingpic > 255) fail('Expect <256 flats');
            if (tag === 666) tag = 254;
            if (tag === 667) tag = 255;
            if (tag === 999) tag = 0;
            pushU16(out, floorheight);
            pushU16(out, ceilingheight);
            pushU16(out, floorpic & 0xff);
            pushU16(out, ceilingpic & 0xff);
            pushU16(out, lightlevel);
            pushU16(out, special);
            pushU16(out, tag);
        }
        lump.data = out;
        this.wad.updateLump(lump);
    }

    convertSubsectors(lump: Lump, segMapping: number[]): void {
        const d = lump.data;
        if (d.length % 4) fail('bad SSECTORS size');
        const count = d.length / 4;
        this.hash = (Math.imul(this.hash, 31) + count) >>> 0;
        const out: number[] = [];
        const append = (val: number): void => {
            if (val > 65535) fail(`segment no ${val} is too big`);
            pushU16(out, val);
        };
        let expected = 0;
        for (let i = 0; i < count; i++) {
            const numsegs = rdS16(d, i * 4);
            const firstseg = rdS16(d, i * 4 + 2);
            if (firstseg !== expected) fail('subsector segs are not sequential');
            expected = firstseg + numsegs;
            append(segMapping[firstseg]);
        }
        if (segMapping.length !== expected + 1) fail('subsector seg count mismatch');
        append(segMapping[expected]);
        lump.data = out;
        this.wad.updateLump(lump);
    }

    convertBlockmap(lump: Lump, linedefMapping: number[]): void {
        const d = lump.data;
        const bm = (i: number): number => rdS16(d, i * 2);
        const w = bm(2);
        const h = bm(3);
        const headerSpan = 2 + idiv(w + 7, 8);
        const nb: number[] = new Array(headerSpan * h).fill(0);
        const writeHword = (pos: number, word: number): void => {
            while (nb.length < pos + 2) nb.push(0);
            nb[pos] = word & 0xff;
            nb[pos + 1] = (word >> 8) & 0xff;
        };
        const blockmap: number[][][] = [];
        for (let y = 0; y < h; y++) {
            const row: number[][] = [];
            blockmap.push(row);
            let perRow = 0;
            for (let x = 0; x < w; x++) {
                let i = bm(y * w + x + 4);
                if (bm(i) !== 0) fail('block map cell without zero');
                i++;
                const cell: number[] = [];
                row.push(cell);
                if (bm(i) !== -1) {
                    if (bm(i + 1) === -1) {
                        cell.push(s16(linedefMapping[bm(i)]));
                    } else {
                        for (; bm(i) !== -1; i++) {
                            const delta = bm(i);
                            if (delta === 0) continue;
                            cell.push(s16(linedefMapping[bm(i)]));
                            if (delta < 0) fail('out of order delta');
                        }
                    }
                }
                if (cell.length) perRow++;
            }
            const rowStart = nb.length;
            writeHword(y * headerSpan, rowStart);
            while (nb.length < rowStart + perRow * 2) nb.push(0);
            nb.length = rowStart + perRow * 2;
            let nonEmpty = 0;
            for (let x = 0; x < w; x++) {
                const cell = row[x];
                if (!cell.length) continue;
                nb[y * headerSpan + 2 + (x >> 3)] |= 1 << (x & 7);
                const cellMeta = rowStart + nonEmpty * 2;
                let useList = true;
                if (cell.length === 1 && cell[0] <= 0xfff) {
                    writeHword(cellMeta, 0xf000 | cell[0]);
                    useList = false;
                }
                if (useList) {
                    const listOffset = nb.length - rowStart;
                    if (listOffset > 0x3ff) fail('blockmap sparse data too big');
                    writeHword(cellMeta, listOffset);
                    let last = 0;
                    for (const v of cell) {
                        let delta = v - last;
                        if (delta === 0) continue;
                        delta--;
                        if (delta < 127) {
                            nb.push(delta & 0xff);
                        } else {
                            if (delta > 37267) fail('duh');
                            nb.push((0x80 | (delta >> 8)) & 0xff);
                            nb.push(delta & 0xff);
                        }
                        last = v;
                    }
                    if (cell.length >= 0b111100 + 1) fail('block has too many lines');
                    nb[cellMeta + 1] = (nb[cellMeta + 1] | ((cell.length - 1) << 2)) & 0xff;
                }
                nonEmpty++;
            }
        }
        const out: number[] = [];
        for (let i = 0; i < 8; i++) out.push(d[i]);
        out.push(...nb);
        lump.data = out;
        this.wad.updateLump(lump);
    }

    convertDemo(l: Lump): void {
        this.nameRequired.add(l.name);
        const fbDelta = new SymbolSink(0xff);
        const strafes = new SymbolSink(0xff);
        const turnDelta = new SymbolSink(0xff);
        const buttonss = new SymbolSink(0xff);
        const changes = new SymbolSink(0xff);
        const sinks = [fbDelta, strafes, turnDelta, buttonss, changes];
        const bo = new BitOutput();
        const data = l.data;
        for (let pass = 0; pass < 2; pass++) {
            let pos = 13;
            let lastFb = 0;
            let lastTurn = 0;
            while (pos < data.length) {
                const fb = int8(data[pos++]);
                if (fb === -128) {
                    changes.output(16);
                    break;
                }
                const strafe = int8(data[pos++]);
                const turn = int8(data[pos++]);
                const buttons = data[pos++];
                changes.output((lastFb !== fb ? 1 : 0) | ((strafe !== 0 ? 1 : 0) << 1) | ((lastTurn !== turn ? 1 : 0) << 2) | ((buttons !== 0 ? 1 : 0) << 3));
                if (lastFb !== fb) fbDelta.output(toZig(fb - lastFb));
                if (strafe !== 0) strafes.output(toZig(strafe));
                if (lastTurn !== turn) turnDelta.output(toZig(turn - lastTurn));
                if (buttons !== 0) buttonss.output(buttons);
                lastFb = fb;
                lastTurn = turn;
            }
            if (pos !== data.length) fail(`unexpected data after demo end in ${l.name}`);
            if (!pass) {
                for (const s of sinks) s.beginOutput(bo);
                outputMinMaxBest(bo, changes.huff!);
                outputMinMaxBest(bo, fbDelta.huff!);
                outputMinMaxBest(bo, strafes.huff!);
                outputMinMaxBest(bo, turnDelta.huff!);
                outputMinMaxBest(bo, buttonss.huff!);
            }
        }
        const result = bo.getOutput();
        const dsize = [changes, fbDelta, strafes, turnDelta, buttonss]
            .map((s) => thDecoderSize(s.huff!.symbols.length, s.huff!.maxCodeLength))
            .reduce((a, b) => a + b, 0);
        if (dsize >= 256) fail('demo decoder size too big');
        const out: number[] = [];
        for (let i = 0; i < 13; i++) out.push(data[i]);
        out.push(dsize);
        out.push(...result);
        l.data = out;
        this.wad.updateLump(l);
    }

    convertSound(lump: Lump): boolean {
        const data = lump.data;
        const lumplen = data.length;
        if (lumplen < 8 || data[0] !== 0x03 || data[1] !== 0x00) return false;
        this.nameRequired.add(lump.name);
        let length = rdS32(data, 4);
        if (length > lumplen - 8 || length <= 48) return false;
        const out: number[] = [];
        for (let i = 0; i < 8; i++) out.push(data[i]);
        out[1] = 0x80;
        length -= 32;
        const input = new Int16Array(length);
        for (let i = 0; i < length; i++) input[i] = (data[16 + i] ^ 0x80) << 8;
        const blockSize = 128;
        const numChannels = 1;
        const samplesPerBlock = (blockSize - numChannels * 4) * (numChannels ^ 3) + 1;
        adpcmEncodeData(input, out, numChannels, samplesPerBlock, LOOKAHEAD);
        lump.data = out;
        return true;
    }

    convertMusic(lump: Lump): void {
        this.nameRequired.add(lump.name);
        const h = lump.data;
        if (h[0] === 0x4d && h[1] === 0x55 && h[2] === 0x53 && h[3] === 26) {
            const musx = compressMus(h, lump.name);
            this.log(`Compress ${lump.name} MUS ${h.length} -> ${musx.length}`);
            const out: number[] = [0x4d, 0x55, 0x53, 0x58];
            pushU32(out, musx.length);
            out.push(...musx);
            lump.data = out;
        } else {
            fail(`Expected MUS track ${lump.name}`);
        }
    }

    convertLevel(name: string, texturesReady: boolean): void {
        const wad = this.wad;
        const index = wad.getLumpIndex(name);
        if (index < 0) return;
        if (!texturesReady) fail('textures not converted');
        this.log(`Converting level ${name}`);
        this.nameRequired.add(name);
        const get = (off: number, expect: string): Lump => {
            const l = wad.getLumpByNum(index + off);
            if (!l || l.name !== expect) fail(`missing ${expect} for ${name}`);
            return l;
        };
        get(ML_THINGS, 'THINGS');
        const sidedefMapping = this.convertSidedefs(get(ML_SIDEDEFS, 'SIDEDEFS'));
        this.convertVertexes(get(ML_VERTEXES, 'VERTEXES'));
        const linedefMapping = this.convertLinedefs(get(ML_LINEDEFS, 'LINEDEFS'), sidedefMapping);
        const segMapping = this.convertSegs(get(ML_SEGS, 'SEGS'), linedefMapping);
        this.convertSubsectors(get(ML_SSECTORS, 'SSECTORS'), segMapping);
        this.convertNodes(get(ML_NODES, 'NODES'));
        this.convertSectors(get(ML_SECTORS, 'SECTORS'));
        get(ML_REJECT, 'REJECT');
        this.convertBlockmap(get(ML_BLOCKMAP, 'BLOCKMAP'), linedefMapping);
    }

    run(): Uint8Array {
        const wad = this.wad;
        for (const num of wad.sortedNums()) {
            const e = wad.lumps.get(num)!;
            const lower = toLower(e.name);
            if (lower[1] === 'p') {
                const ds = lower[0] + 's' + lower.substring(2);
                if (sfxLumpnames.has(ds)) {
                    e.data = [];
                    this.clearedLumps.push(num);
                }
            }
        }
        this.clearLump('dmxgus');
        this.clearLump('dmxgusc');
        this.clearLump('stdisk');
        this.clearLump('stcdrom');

        const palette = wad.getLumpByName('playpal');
        if (!palette) fail('missing PLAYPAL');
        let mismatch = false;
        const outpal = new Array<number>(768);
        const colorShift = (r: number, g: number, b: number, shift: number, steps: number): void => {
            const pd = palette.data;
            for (let i = 0; i < 256; i++) {
                outpal[i * 3] = (pd[i * 3] + idiv((r - pd[i * 3]) * shift, steps)) & 0xff;
                outpal[i * 3 + 1] = (pd[i * 3 + 1] + idiv((g - pd[i * 3 + 1]) * shift, steps)) & 0xff;
                outpal[i * 3 + 2] = (pd[i * 3 + 2] + idiv((b - pd[i * 3 + 2]) * shift, steps)) & 0xff;
            }
        };
        for (let i = 1; i < 14; i++) {
            if (i < 9) colorShift(255, 0, 0, i, 9);
            else if (i < 13) colorShift(215, 186, 69, i - 8, 8);
            else colorShift(0, 256, 0, 1, 8);
            for (let k = 0; k < 768; k++) {
                if (palette.data[i * 768 + k] !== outpal[k]) {
                    mismatch = true;
                    break;
                }
            }
        }
        if (!mismatch) {
            palette.data = Array.from(palette.data.slice(0, 768));
            wad.updateLump(palette);
        } else {
            this.log('warning: palettes are not standard');
        }

        const endoom = wad.getLumpByName('ENDOOM');
        if (endoom) {
            const text: number[] = [];
            const attr: number[] = [];
            for (let i = 0; i < endoom.data.length; i += 2) {
                text.push(endoom.data[i]);
                attr.push(endoom.data[i + 1]);
            }
            const combined = new BitOutput();
            considerCompressData(text).writeTo(combined);
            considerCompressData(attr).writeTo(combined);
            endoom.data = combined.getOutput();
            wad.updateLump(endoom);
        }

        for (const ep of extraPatches) {
            const l = this.getFreeLump();
            l.name = ep.name;
            l.data = base64ToBytes(ep.data);
            wad.updateLump(l);
        }

        this.convertTextures();

        for (const s of namedLumps) this.nameRequired.add(s);
        this.convertPatches('p_start', 'p_end');
        const vpatchLookup: number[] = [];
        for (const n of vpatchNames) {
            let index = wad.getLumpIndex(n);
            if (index < 0) {
                if (n.length) this.log(`Missing vpatch ${n}`);
                index = 0;
            }
            vpatchLookup.push(index & 0xff, (index >> 8) & 0xff);
        }
        const pstart = wad.getLumpByName('p_start')!;
        if (pstart.data.length) fail('P_START is not empty');
        pstart.data = vpatchLookup;
        wad.updateLump(pstart);

        this.convertSprites();
        const sStart = wad.getLumpIndex('s_start');
        const sEnd = wad.getLumpIndex('s_end');
        if (sStart < 0 || sEnd < 0) fail('missing s_start/s_end');
        const spriteMetadata: number[] = [];
        for (let s = sStart + 1; s < sEnd; s++) {
            let metadata = 0;
            const patch = wad.getLumpByNum(s);
            if (patch) {
                const ph = patchHeader(patch.data);
                if (ph.width > 0x3ff) fail(`patch width ${ph.width} too big`);
                if (ph.leftoffset < -0x400 || ph.leftoffset > 0x3ff) fail(`patch left offset ${ph.leftoffset} out of range`);
                if (ph.topoffset < -0x400 || ph.topoffset > 0x3ff) fail(`patch top offset ${ph.topoffset} out of range`);
                metadata = (ph.width | (ph.leftoffset << 21) | ((0x7ff & ph.topoffset) << 10)) >>> 0;
            }
            pushU32(spriteMetadata, metadata);
        }
        const ss = wad.getLumpByName('S_START')!;
        ss.data = spriteMetadata;
        wad.updateLump(ss);
        this.convertPatches('s_start', 's_end');
        for (const cg of splashGraphics) {
            const l = wad.getLumpByName(cg);
            if (l) this.convertPatch(wad.getLumpIndex(cg), l);
        }
        this.convertVpatches(run16MiscVpatches, 16, true);
        this.convertVpatches(run64MiscVpatches, 64, true);
        this.convertVpatches(run256MiscVpatches, 256, true);
        this.convertVpatches(alphaShpalGreyGraphics, 16, false, 0);
        this.convertVpatches(alpha16ShpalRedVpatches, 16, false, 1);
        this.convertVpatches(alpha16ShpalWhiteVpatches, 16, false, 2);
        for (const s of specialPlayerBackgroundVpatches) {
            const patch = wad.getLumpByName(s);
            if (!patch) continue;
            const ph = patchHeader(patch.data);
            const pix = unpackPatch(patch.data);
            let match = true;
            const lines: number[] = [];
            for (let y = 0; y < ph.height && match; y++) {
                lines.push(pix[y * ph.width] & 0xff);
                const c = pix[y * ph.width + 1];
                lines.push(c & 0xff);
                for (let x = 1; x < ph.width - 1; x++) {
                    if (pix[y * ph.width + x] !== c) {
                        match = false;
                        break;
                    }
                }
                lines.push(pix[y * ph.width + ph.width - 1] & 0xff);
            }
            if (match) {
                this.log(`Border patch ${patch.name}`);
                const out: number[] = [ph.width & 0xff, ph.height & 0xff, 0];
                out.push(((VP_BORDER << 2) | ((ph.width & 0x100) >> 7)) & 0xff);
                out.push(ph.topoffset & 0xff, ph.leftoffset & 0xff);
                out.push(...lines);
                patch.data = out;
                wad.updateLump(patch);
            } else {
                this.convertVpatch(patch, 16, false, new Set(), -1, false);
            }
        }
        this.convertVpatches(run64FaceVpatches, 64, true);
        this.convertVpatches(alpha16StatusVpatches, 16, false);
        this.convertVpatches(run16MenuVpatches, 16, true);

        this.convertFlats();
        for (const num of wad.sortedNums()) {
            const e = wad.lumps.get(num)!;
            if (sfxLumpnames.has(toLower(e.name))) {
                if (!this.convertSound(e)) this.log(`Failed to convert sound ${e.name}`);
            }
        }
        for (const num of wad.sortedNums()) {
            const e = wad.lumps.get(num)!;
            if (e.name.substring(0, 5) === 'WIMAP') {
                this.convertPatch(num, e);
                this.nameRequired.add(e.name);
            }
        }
        for (const num of wad.sortedNums()) {
            const e = wad.lumps.get(num)!;
            if (e.name.length > 4 && e.name.substring(0, 4) === 'BRDR') e.data = [];
        }
        for (let ep = 1; ep <= 4; ep++) {
            for (let m = 1; m <= 9; m++) this.convertLevel(`E${ep}M${m}`, true);
        }
        for (let m = 1; m <= 32; m++) this.convertLevel(`MAP${String(m).padStart(2, '0')}`, true);
        for (const num of wad.sortedNums()) {
            const e = wad.lumps.get(num)!;
            if (musicLumpnames.has(toLower(e.name))) this.convertMusic(e);
        }
        const sky = wad.getLumpByName('f_sky1');
        if (sky) {
            sky.data = [];
            wad.updateLump(sky);
        }
        for (const dn of ['demo1', 'demo2', 'demo3', 'demo4']) {
            const demo = wad.getLumpByName(dn);
            if (demo) this.convertDemo(demo);
        }
        return wad.writeWhd(this.nameRequired, this.hash, true);
    }
}

const texAnimdefs: [string, string][] = [
    ['SLADRIP1', 'SLADRIP3'],
    ['BLODGR1', 'BLODGR4'],
    ['BLODRIP1', 'BLODRIP4'],
    ['FIREWALA', 'FIREWALL'],
    ['GSTFONT1', 'GSTFONT3'],
    ['FIRELAV3', 'FIRELAVA'],
    ['FIREMAG1', 'FIREMAG3'],
    ['FIREBLU1', 'FIREBLU2'],
    ['ROCKRED1', 'ROCKRED3'],
    ['BFALL1', 'BFALL4'],
    ['SFALL1', 'SFALL4'],
    ['WFALL1', 'WFALL4'],
    ['DBRAIN1', 'DBRAIN4'],
];

function arrEq(a: number[], b: number[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

type Seg = [number, number[]];

function cloneSegs(segs: Seg[]): Seg[] {
    return segs.map(([y, c]) => [y, c.slice()]);
}

function segsEq(a: Seg[], b: Seg[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i][0] !== b[i][0] || !arrEq(a[i][1], b[i][1])) return false;
    }
    return true;
}

/** optimize_column(); draw results are encoded as patch * 65536 + y, -1 for empty */
function optimizeColumn(cmdsIn: number[], height: number, segCountIn: number): { cmds: number[]; segCount: number } {
    const original: Seg[] = [];
    if (cmdsIn.length & 3) fail('bad column command size');
    let y = 0;
    for (let i = 0; i < cmdsIn.length; i += 4) {
        const cmd = cmdsIn.slice(i, i + 4);
        cmd[1] = (cmd[1] & 0x7f) + 1;
        original.push([y, cmd]);
        y += cmd[1];
    }
    if (segCountIn !== original.length) fail('seg count mismatch');
    const OOB = -2;

    const drawColumn = (segs: Seg[], lenient = false): number[] | null => {
        const out = new Array<number>(height).fill(-1);
        for (const [sy, cmds] of segs) {
            let yy = sy;
            let i = 0;
            const m0 = cmds[i];
            const length = cmds[i + 1];
            i += 2;
            if (m0 & WHD_COL_SEG_EXPLICIT_Y) yy = cmds[i++];
            if (yy + length > height) {
                if (lenient) return null;
                fail('column optimisation overflow');
            }
            if (m0 & WHD_COL_SEG_MEMCPY) {
                const from = cmds[i++];
                const src = (k: number): number => (k < height ? out[k] : OOB);
                if (!(m0 & WHD_COL_SEG_MEMCPY_IS_BACKWARDS)) {
                    for (let j = 0; j < length; j++) out[yy + j] = src(from + j);
                } else {
                    for (let j = length - 1; j >= 0; j--) out[yy + j] = src(from + j);
                }
            } else {
                const lp = m0 & 0xf;
                for (let j = 0; j < length; j++) out[yy + j] = lp * 65536 + j + cmds[i + 1];
            }
        }
        return out;
    };
    const resultEq = (a: number[], b: number[] | null): boolean => {
        if (!b || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
    };

    let segs = cloneSegs(original);
    const originalResult = drawColumn(original)!;
    for (let candidate = 1; candidate < segs.length;) {
        let removed = false;
        for (let match = 0; match < candidate && !removed; match++) {
            const c = segs[candidate];
            const m = segs[match];
            if (c[1][0] === m[1][0] && c[1][2] === m[1][2]) {
                if (c[1][3] === m[1][3] + c[0] - m[0]) {
                    const ns = cloneSegs([...segs.slice(0, candidate), ...segs.slice(candidate + 1)]);
                    ns[match][1][1] = (c[0] + c[1][1] - m[0]) & 0xff;
                    if (resultEq(originalResult, drawColumn(ns))) {
                        segs = ns;
                        removed = true;
                    }
                }
            }
        }
        if (!removed) candidate++;
    }

    for (let candidate = 1; candidate < segs.length; candidate++) {
        for (let match = 0; match < candidate; match++) {
            const c = segs[candidate];
            const m = segs[match];
            if (!(c[1][0] & 0x80) && !(m[1][0] & 0x80) && (c[1][0] & 0xf) === (m[1][0] & 0xf) && c[1][2] === m[1][2]) {
                const toTop = c[1][3];
                const toBottom = toTop + c[1][1];
                const fromTop = m[1][3];
                const fromBottom = fromTop + m[1][1];
                if (toTop >= fromTop) {
                    let ns = cloneSegs(segs.slice(0, candidate));
                    if (!(toBottom <= fromBottom)) ns[match][1][1] = (toBottom - fromTop) & 0xff;
                    ns[match][1][0] = (ns[match][1][0] | WHD_COL_SEG_MEMCPY_SOURCE) & 0xff;
                    ns.push([c[0], [0x80, c[1][1], (m[0] + toTop - fromTop) & 0xff]]);
                    ns.push(...cloneSegs(segs.slice(candidate + 1)));
                    if (resultEq(originalResult, drawColumn(ns))) {
                        segs = ns;
                    } else {
                        ns[candidate][1][0] |= WHD_COL_SEG_MEMCPY_IS_BACKWARDS;
                        if (resultEq(originalResult, drawColumn(ns))) {
                            segs = ns;
                        } else if (candidate > match + 1) {
                            ns = cloneSegs(segs.slice(0, match + 1));
                            if (!(toBottom <= fromBottom)) ns[match][1][1] = (c[0] + c[1][1] - m[0]) & 0xff;
                            ns[match][1][0] = (ns[match][1][0] | WHD_COL_SEG_MEMCPY_SOURCE) & 0xff;
                            ns.push([c[0], [0x80, c[1][1], (m[0] + toTop - fromTop) & 0xff]]);
                            ns.push(...cloneSegs(segs.slice(match + 1, candidate)));
                            ns.push(...cloneSegs(segs.slice(candidate + 1)));
                            if (resultEq(originalResult, drawColumn(ns))) {
                                segs = ns;
                            } else {
                                ns[candidate][1][0] |= WHD_COL_SEG_MEMCPY_IS_BACKWARDS;
                                if (resultEq(originalResult, drawColumn(ns))) segs = ns;
                            }
                        }
                    }
                }
            }
        }
    }

    for (let candidate = 2; candidate < segs.length;) {
        let removed = false;
        if (segs[candidate][1][0] & 128) {
            for (let earlier = 1; earlier < candidate; earlier++) {
                if (segs[earlier][1][0] & 128) {
                    if (segs[candidate][0] > segs[earlier][0]) {
                        const ns = cloneSegs([...segs.slice(0, candidate), ...segs.slice(candidate + 1)]);
                        ns[earlier][1][1] = (ns[earlier][1][1] + segs[candidate][1][1]) & 0xff;
                        if (resultEq(originalResult, drawColumn(ns, true))) {
                            segs = ns;
                            removed = true;
                            break;
                        }
                    }
                }
            }
        }
        if (!removed) candidate++;
    }

    if (segsEq(segs, original)) return { cmds: cmdsIn, segCount: segCountIn };
    if (!resultEq(originalResult, drawColumn(segs))) fail('column optimisation mismatch');
    const cmds: number[] = [];
    y = 0;
    for (let i = 0; i < segs.length; i++) {
        const [ey, ecmds] = segs[i];
        const length = ecmds[1];
        cmds.push((ecmds[0] | (y !== ey ? 0x40 : 0)) & 0xff);
        cmds.push(((length - 1) | (i === segs.length - 1 ? 0x80 : 0)) & 0xff);
        if (y !== ey) cmds.push(ey & 0xff);
        for (let k = 2; k < ecmds.length; k++) cmds.push(ecmds[k]);
        y = ey + length;
    }
    return { cmds, segCount: segs.length };
}

function imageToPatch(image: number[], w: number, h: number): number[] {
    const patch: number[] = [];
    pushU16(patch, w);
    pushU16(patch, h);
    pushU16(patch, 0);
    pushU16(patch, 0);
    const offsets: number[] = [];
    const posts: number[] = [];
    for (let col = 0; col < w; col++) {
        pushU32(offsets, 8 + 4 * w + posts.length);
        let y = 0;
        for (;;) {
            while (y < h && image[y * w + col] === -1) y++;
            if (y === h) {
                posts.push(0xff);
                break;
            }
            const base = y;
            while (y < h && image[y * w + col] !== -1) y++;
            posts.push(base & 0xff);
            posts.push((y - base) & 0xff);
            posts.push(0);
            for (let yy = base; yy < y; yy++) posts.push(image[col + yy * w] & 0xff);
            while (y < h && image[y * w + col] === -1) y++;
            posts.push(0);
        }
    }
    patch.push(...offsets, ...posts);
    return patch;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(s: string): number[] {
    const out: number[] = [];
    let acc = 0;
    let bits = 0;
    for (const ch of s) {
        if (ch === '=') break;
        acc = (acc << 6) | B64.indexOf(ch);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((acc >> bits) & 0xff);
        }
    }
    return out;
}

/**
 * Converts an IWAD (for example the shareware doom1.wad) to the rp2040-doom
 * "super tiny" WHX format. Output is byte identical to the native whd_gen tool.
 */
export function convertWadToWhx(wadBytes: Uint8Array, options: ConvertOptions = {}): Uint8Array {
    const log = options.log ?? ((): void => {});
    const wad = Wad.read(wadBytes);
    wad.setName(options.name ?? '');
    return new Converter(wad, log).run();
}
