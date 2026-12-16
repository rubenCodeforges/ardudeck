// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
/*
 * Copyright (c) 20222 Graham Sanderson
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * TypeScript port of rp2040-doom src/whd_gen/huffman.h, huff_sink.h and the
 * decoder size helpers of src/tiny_huff.c.
 *
 * Symbols are plain numbers. Composite C++ symbol types are mapped to numbers
 * whose numeric order equals the C++ std::less order:
 *   std::pair<bool, uint8_t>          -> (first ? 256 : 0) + second
 *   std::pair<uint16_t, seq_event>    -> channel * 8 + event
 */

export class WhdError extends Error {}

export function fail(msg: string): never {
    throw new WhdError(msg);
}

/** byte_vector_bit_output: little endian bit packer. */
export class BitOutput {
    private acc = 0;
    private bits = 0;
    private out: number[] = [];

    write(value: number, length: number): void {
        if (length > 32 || (length < 32 && value >= 2 ** length) || value < 0) {
            fail(`bit_sequence out of range ${value} / ${length}`);
        }
        if (length === 0) return;
        // C: accumulator |= bits << bits (uint32 arithmetic)
        this.acc = (this.acc | (value << this.bits)) >>> 0;
        this.bits += length;
        while (this.bits >= 8) {
            this.out.push(this.acc & 0xff);
            this.acc >>>= 8;
            this.bits -= 8;
        }
    }

    bitSize(): number {
        return this.out.length * 8 + this.bits;
    }

    bitIndex(): number {
        return this.bits;
    }

    writeTo(bo: BitOutput): void {
        const out = this.out;
        for (let i = 0; i < out.length; i++) bo.write(out[i], 8);
        if (this.bits) bo.write(this.acc, this.bits);
    }

    padToByte(): void {
        if (this.bits) this.write(0, 8 - this.bits);
    }

    /** Note: like the C++ version this pads the stream to a byte boundary. */
    getOutput(): number[] {
        this.padToByte();
        return this.out.slice();
    }

    clone(): BitOutput {
        const c = new BitOutput();
        c.acc = this.acc;
        c.bits = this.bits;
        c.out = this.out.slice();
        return c;
    }
}

interface HNode {
    si: number;
    count: number;
    zero: HNode | null;
    one: HNode | null;
}

// Exact libc++ priority_queue replica: ties in count are resolved by the heap algorithm, so it must match.
function heapComp(a: HNode, b: HNode): boolean {
    return a.count > b.count;
}

function siftUp(v: HNode[], len: number): void {
    if (len > 1) {
        let last = len - 1;
        len = Math.floor((len - 2) / 2);
        let ptr = len;
        if (heapComp(v[ptr], v[last])) {
            const t = v[last];
            do {
                v[last] = v[ptr];
                last = ptr;
                if (len === 0) break;
                len = Math.floor((len - 1) / 2);
                ptr = len;
            } while (heapComp(v[ptr], t));
            v[last] = t;
        }
    }
}

function floydSiftDown(v: HNode[], len: number): number {
    let hole = 0;
    let childI = 0;
    let child = 0;
    for (;;) {
        childI += child + 1;
        child = 2 * child + 1;
        if (child + 1 < len && heapComp(v[childI], v[childI + 1])) {
            childI++;
            child++;
        }
        v[hole] = v[childI];
        hole = childI;
        if (child > Math.floor((len - 2) / 2)) return hole;
    }
}

function pqPush(v: HNode[], n: HNode): void {
    v.push(n);
    siftUp(v, v.length);
}

function pqPop(v: HNode[]): void {
    const len = v.length;
    if (len > 1) {
        const top = v[0];
        let hole = floydSiftDown(v, len);
        const last = len - 1;
        if (hole === last) {
            v[hole] = top;
        } else {
            v[hole] = v[last];
            hole++;
            v[last] = top;
            siftUp(v, hole);
        }
    }
    v.pop();
}

function rev32(v: number): number {
    v = (((v & 0x55555555) << 1) | ((v >>> 1) & 0x55555555)) >>> 0;
    v = (((v & 0x33333333) << 2) | ((v >>> 2) & 0x33333333)) >>> 0;
    v = (((v & 0x0f0f0f0f) << 4) | ((v >>> 4) & 0x0f0f0f0f)) >>> 0;
    return ((v << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0;
}

export type SymbolStats = Map<number, number>;

function sortedKeys(m: Map<number, unknown>): number[] {
    return [...m.keys()].sort((a, b) => a - b);
}

const MAX_CODE_SIZE = 15;

function limitCodeSize(lengthCounts: number[], maxCodeSize: number): boolean {
    if (maxCodeSize >= lengthCounts.length) return false;
    for (let i = maxCodeSize + 1; i < lengthCounts.length; i++) {
        lengthCounts[maxCodeSize] += lengthCounts[i];
    }
    let total = 0;
    for (let i = maxCodeSize; i > 0; i--) {
        total = (total + ((lengthCounts[i] << (maxCodeSize - i)) >>> 0)) >>> 0;
    }
    let rc = false;
    while (total > (1 << maxCodeSize)) {
        lengthCounts[maxCodeSize]--;
        for (let i = maxCodeSize - 1; i > 0; i--) {
            if (lengthCounts[i]) {
                lengthCounts[i]--;
                lengthCounts[i + 1] += 2;
                break;
            }
        }
        total--;
        rc = true;
    }
    lengthCounts.length = maxCodeSize + 1;
    for (let i = 0; i < lengthCounts.length; i++) if (lengthCounts[i] === undefined) lengthCounts[i] = 0;
    return rc;
}

/** huffman_encoding<S, huffman_params<S>> */
export class HuffmanEncoding {
    /** symbol -> [code bits, code length] */
    readonly encodings = new Map<number, [number, number]>();
    /** symbols in std::map (ascending) order, only those with non zero count */
    readonly symbols: number[] = [];
    readonly stats: SymbolStats;
    minCodeLength = 0;
    maxCodeLength = 0;
    private sortedEnc: number[] = [];

    constructor(stats: SymbolStats) {
        this.stats = new Map(stats);
        const heap: HNode[] = [];
        for (const k of sortedKeys(stats)) {
            const c = stats.get(k)!;
            if (c) {
                pqPush(heap, { si: this.symbols.length, count: c, zero: null, one: null });
                this.symbols.push(k);
            }
        }
        while (heap.length > 1) {
            const n1 = heap[0];
            pqPop(heap);
            const n2 = heap[0];
            pqPop(heap);
            pqPush(heap, { si: -1, count: (n1.count + n2.count) >>> 0, zero: n1, one: n2 });
        }
        if (heap.length === 0) return;

        const sil: [number, number][] = [];
        const lengthCounts: number[] = [];
        const classify = (node: HNode, length: number): void => {
            if (node.si < 0) {
                classify(node.zero!, length + 1);
                classify(node.one!, length + 1);
            } else {
                sil.push([node.si, length]);
                while (lengthCounts.length <= length) lengthCounts.push(0);
                lengthCounts[length]++;
            }
        };
        classify(heap[0], 0);
        const symbols = this.symbols;
        const sorter = (a: [number, number], b: [number, number]): number => {
            if (a[1] !== b[1]) return a[1] - b[1];
            return symbols[a[0]] - symbols[b[0]];
        };
        sil.sort(sorter);
        if (limitCodeSize(lengthCounts, MAX_CODE_SIZE)) {
            let pos = 0;
            for (let l = 0; l < lengthCounts.length; l++) {
                for (let i = 0; i < lengthCounts[l]; i++) {
                    sil[pos++][1] = l;
                }
            }
            sil.sort(sorter);
        }
        let codeBits = 0;
        let lastLength = 0;
        for (const [s, length] of sil) {
            if (length < lastLength) fail('huffman length order');
            if (length >= 16) fail('huffman code too long');
            if (length > lastLength) {
                codeBits = (codeBits << (length - lastLength)) >>> 0;
                lastLength = length;
            }
            const reversed = length ? rev32(codeBits) >>> (32 - length) : 0;
            this.encodings.set(symbols[s], [reversed, length]);
            codeBits = (codeBits + 1) >>> 0;
        }
        this.sortedEnc = sortedKeys(this.encodings);
        let mn = MAX_CODE_SIZE;
        let mx = 0;
        for (let l = 0; l < lengthCounts.length; l++) {
            if (lengthCounts[l]) {
                mn = Math.min(mn, l);
                mx = Math.max(mx, l);
            }
        }
        this.minCodeLength = mn;
        this.maxCodeLength = mx;
    }

    empty(): boolean {
        return this.encodings.size === 0;
    }

    firstSymbol(): number {
        return this.sortedEnc[0];
    }

    lastSymbol(): number {
        return this.sortedEnc[this.sortedEnc.length - 1];
    }

    codeLength(symbol: number): number {
        const e = this.encodings.get(symbol);
        return e ? e[1] : 0;
    }

    encode(symbol: number): [number, number] {
        const e = this.encodings.get(symbol);
        if (!e) fail(`huffman symbol ${symbol} not encodable`);
        return e;
    }
}

/** symbol_sink<huffman_params<S>>: first pass gathers stats, second pass emits codes. */
export class SymbolSink {
    readonly stats: SymbolStats = new Map();
    huff: HuffmanEncoding | null = null;
    private bo: BitOutput | null = null;
    /** mask applied to emulate the implicit C++ conversion to the symbol type */
    private readonly mask: number;

    constructor(mask = 0xffffffff) {
        this.mask = mask;
    }

    output(symbol: number): void {
        const s = this.mask === 0xffffffff ? symbol : symbol & this.mask;
        if (this.bo) {
            const [bits, len] = this.huff!.encode(s);
            this.bo.write(bits, len);
        } else {
            this.stats.set(s, (this.stats.get(s) ?? 0) + 1);
        }
    }

    beginOutput(bo: BitOutput): void {
        if (!this.huff) this.huff = new HuffmanEncoding(this.stats);
        this.bo = bo;
    }
}

/** bit_sink: raw bits, only written once an output is attached */
export class BitSink {
    private bo: BitOutput | null = null;

    output(value: number, length: number): void {
        if (this.bo) this.bo.write(value, length);
    }

    beginOutput(bo: BitOutput): void {
        this.bo = bo;
    }
}

const clz32 = Math.clz32; // matches arm64 clz (returns 32 for 0)

/** output_min_max from huffman.h (symbol type uint8_t or uint16_t < 256) */
export function outputMinMax(bo: BitOutput, huff: HuffmanEncoding, zeroFlag: boolean, group8: boolean): void {
    if (huff.empty()) fail('output_min_max on empty huffman');
    const min = huff.firstSymbol();
    const max = huff.lastSymbol();
    bo.write(min, 8);
    bo.write(max, 8);
    const minCl = huff.minCodeLength;
    const maxCl = huff.maxCodeLength;
    if (min === max) return;
    bo.write(minCl, 4);
    bo.write(maxCl, 4);
    if (minCl === maxCl && zeroFlag) {
        for (let val = min; val <= max; val++) {
            bo.write(huff.codeLength(val) !== 0 ? 1 : 0, 1);
        }
    } else {
        const bitCount = 32 - clz32(maxCl - minCl + (zeroFlag ? 0 : 1));
        if (zeroFlag) {
            if (group8) {
                for (let baseVal = min; baseVal <= max; baseVal += 8) {
                    let mask = 0;
                    let bits = 0;
                    const n = Math.min(7, max - baseVal);
                    for (let i = 0; i <= n; i++) {
                        if (huff.codeLength(baseVal + i)) mask |= 1 << i;
                        bits |= 1 << i;
                    }
                    if (mask === 0) {
                        bo.write(0b01, 2);
                    } else if (mask === bits) {
                        bo.write(0b11, 2);
                        for (let i = 0; i <= n; i++) {
                            bo.write(huff.codeLength(baseVal + i) - minCl, bitCount);
                        }
                    } else {
                        bo.write(0, 1);
                        for (let i = 0; i <= n; i++) {
                            const length = huff.codeLength(baseVal + i);
                            bo.write(length !== 0 ? 1 : 0, 1);
                            if (length) bo.write(length - minCl, bitCount);
                        }
                    }
                }
            } else {
                for (let val = min; val <= max; val++) {
                    const length = huff.codeLength(val);
                    bo.write(length !== 0 ? 1 : 0, 1);
                    if (length) bo.write(length - minCl, bitCount);
                }
            }
        } else {
            for (let val = min; val <= max; val++) {
                const length = huff.codeLength(val);
                bo.write(length ? length - minCl : (1 << bitCount) - 1, bitCount);
            }
        }
    }
}

/** output_min_max_best from huffman.h */
export function outputMinMaxBest(bo: BitOutput, huff: HuffmanEncoding): void {
    bo.write(huff.empty() ? 0 : 1, 1);
    if (huff.empty()) return;
    const bo1 = new BitOutput();
    outputMinMax(bo1, huff, true, true);
    const bo2 = new BitOutput();
    outputMinMax(bo2, huff, true, false);
    const bo3 = new BitOutput();
    outputMinMax(bo3, huff, false, false);
    const s1 = bo1.bitSize();
    const s2 = bo2.bitSize();
    const min = Math.min(s1, s2, bo3.bitSize());
    if (s1 === min) {
        bo.write(1, 1);
        bo1.writeTo(bo);
    } else if (s2 === min) {
        bo.write(0, 1);
        bo2.writeTo(bo);
    } else if (s1 < s2) {
        bo.write(1, 1);
        bo1.writeTo(bo);
    } else {
        bo.write(0, 1);
        bo2.writeTo(bo);
    }
}

/** output_raw_pixels from whd_gen.cpp (uint8_t symbols) */
export function outputRawPixels(bo: BitOutput, huff: HuffmanEncoding, c3 = false): void {
    if (huff.empty()) fail('output_raw_pixels on empty huffman');
    const minCl = huff.minCodeLength;
    const maxCl = huff.maxCodeLength;
    bo.write(minCl, 4);
    bo.write(maxCl, 4);
    const bitCount = 32 - clz32(maxCl - minCl);
    const set = new Array<number>(32).fill(0);
    for (const e of huff.symbols) {
        if (c3) {
            if (e < 256) set[e >> 3] |= 1 << (e & 7);
        } else {
            set[e >> 3] |= 1 << (e & 7);
        }
    }
    for (let p = 0; p < 32; p++) {
        bo.write(set[p] !== 0 ? 1 : 0, 1);
        if (set[p] !== 0) {
            for (let bit = 0; bit < 8; bit++) {
                if (set[p] & (1 << bit)) {
                    bo.write(1, 1);
                    const length = huff.codeLength(p * 8 + bit);
                    if (minCl !== maxCl) bo.write(length - minCl, bitCount);
                } else {
                    bo.write(0, 1);
                }
            }
        }
    }
}

/** th_decoder_size from tiny_huff.c */
export function thDecoderSize(count: number, maxCodeLength: number): number {
    if (!count) return 1;
    if (count === 1) return 2;
    return 1 + maxCodeLength * 2 + Math.floor((count + 1) / 2);
}

/** th_decoder_size_16 from tiny_huff.c */
export function thDecoderSize16(count: number, maxCodeLength: number): number {
    if (!count) return 1;
    if (count === 1) return 2;
    return 1 + maxCodeLength * 2 + count;
}

/** to_zig from tiny_huff.h */
export function toZig(x: number): number {
    return x > 0 ? x * 2 - 1 : -x * 2;
}
