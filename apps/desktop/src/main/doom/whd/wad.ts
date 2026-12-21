// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
/*
 * Copyright (c) 20222 Graham Sanderson
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * TypeScript port of rp2040-doom src/whd_gen/wad.h and wad.cpp (IWAD reader and
 * super tiny WHX writer).
 */
import { fail } from './huffman.js';

export type Bytes = number[] | Uint8Array;

export interface Lump {
    name: string;
    data: Bytes;
    num: number;
}

export function toLower(s: string): string {
    return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function toUpper(s: string): string {
    return s.replace(/[a-z]/g, (c) => c.toUpperCase());
}

export function rdU16(d: Bytes, o: number): number {
    return d[o] | (d[o + 1] << 8);
}

export function rdS16(d: Bytes, o: number): number {
    return ((d[o] | (d[o + 1] << 8)) << 16) >> 16;
}

export function rdS32(d: Bytes, o: number): number {
    return d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24);
}

export function rdU32(d: Bytes, o: number): number {
    return rdS32(d, o) >>> 0;
}

export function pushU16(a: number[], v: number): void {
    a.push(v & 0xff, (v >>> 8) & 0xff);
}

export function pushU32(a: number[], v: number): void {
    a.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
}

/** wad::wad_string: up to 8 chars, stops at the first NUL */
export function wadString(d: Bytes, o: number): string {
    let s = '';
    for (let i = 0; i < 8 && d[o + i]; i++) s += String.fromCharCode(d[o + i]);
    return s;
}

/** Sparse lump container mirroring the C++ std::map<int, lump> plus the name index. */
export class Wad {
    name = 'DOOM.WAD';
    readonly lumps = new Map<number, Lump>();
    readonly lumpNames = new Map<string, number>();

    static read(file: Uint8Array): Wad {
        const rc = new Wad();
        if (file.length < 12 || String.fromCharCode(file[0], file[1], file[2], file[3]) !== 'IWAD') {
            fail('file is not an IWAD');
        }
        const numLumps = rdS32(file, 4);
        const infoTableOfs = rdS32(file, 8);
        if (infoTableOfs < 0 || numLumps < 0 || infoTableOfs + numLumps * 16 > file.length) {
            fail('Failed to read WAD directory'); // i18n-exempt: internal WAD converter error
        }
        for (let i = 0; i < numLumps; i++) {
            const e = infoTableOfs + i * 16;
            const filepos = rdS32(file, e);
            const size = rdS32(file, e + 4);
            const name = wadString(file, e + 8);
            let data: Uint8Array;
            if (!size) {
                data = new Uint8Array(0);
            } else {
                if (filepos < 0 || size < 0 || filepos + size > file.length) {
                    fail(`Failed to read ${size} bytes from file`);
                }
                data = file.slice(filepos, filepos + size);
            }
            rc.lumps.set(i, { name, data, num: i });
            rc.lumpNames.set(toLower(name), i);
        }
        return rc;
    }

    setName(name: string): void {
        if (name.length && name.length <= 13) this.name = toUpper(name);
        else this.name = 'DOOM.WAD';
    }

    sortedNums(): number[] {
        return [...this.lumps.keys()].sort((a, b) => a - b);
    }

    lastNum(): number {
        let m = -1;
        for (const k of this.lumps.keys()) if (k > m) m = k;
        return m;
    }

    getLumpIndex(name: string): number {
        const v = this.lumpNames.get(toLower(name));
        return v === undefined ? -1 : v;
    }

    /** get_lump(name): returns a copy (or null), plus index + 1 like the C++ */
    getLumpByName(name: string): Lump | null {
        const idx = this.lumpNames.get(toLower(name));
        if (idx === undefined) return null;
        return { ...this.at(idx) };
    }

    /** get_lump(num): std::map operator[] semantics, false for empty lumps */
    getLumpByNum(num: number): Lump | null {
        const l = this.at(num);
        return l.data.length ? { ...l } : null;
    }

    private at(num: number): Lump {
        let l = this.lumps.get(num);
        if (!l) {
            l = { name: '', data: [], num: -1 };
            this.lumps.set(num, l);
        }
        return l;
    }

    updateLump(lump: Lump): void {
        if (lump.num < 0) fail('update_lump with invalid num');
        const cur = this.at(lump.num);
        if (toLower(cur.name) !== toLower(lump.name)) {
            // the C++ erases the entry keyed by the WAD name here (not the old lump name)
            this.lumpNames.delete(toLower(this.name));
            this.lumpNames.set(toLower(lump.name), lump.num);
            cur.name = lump.name;
        }
        cur.num = lump.num;
        cur.data = lump.data;
    }

    /** wad::write_whd (super tiny WHX variant) */
    writeWhd(nameRequired: Set<string>, hash: number, superTiny: boolean): Uint8Array {
        const lower = new Set<string>();
        for (const s of nameRequired) {
            if (this.getLumpIndex(s) >= 0) lower.add(toLower(s));
        }
        const nameRequiredLower = [...lower].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const nums = this.sortedNums();
        const numLumps = 1 + nums[nums.length - 1];
        const infoTableOfs = 12 + 24;
        const nameCount = nameRequiredLower.length;
        const out: number[] = [];
        out.push(0x49, 0x57, 0x48, superTiny ? 0x58 : 0x44);
        pushU32(out, numLumps);
        pushU32(out, infoTableOfs);
        const whdHeaderPos = out.length;
        for (let i = 0; i < 24; i++) out.push(0);

        const baseDataOffset = infoTableOfs + (numLumps + 1) * 4 + nameCount * 12;
        let dataOffset = baseDataOffset;
        let num = 0;
        for (const k of nums) {
            while (num < k) {
                pushU32(out, dataOffset);
                num++;
            }
            const size = this.lumps.get(k)!.data.length;
            pushU32(out, (dataOffset | ((4 - size) << 30)) >>> 0);
            dataOffset += size;
            dataOffset = (dataOffset + 3) & ~3;
            num++;
        }
        pushU32(out, dataOffset);
        for (const s of nameRequiredLower) {
            for (let i = 0; i < 10; i++) out.push(i < 8 && i < s.length ? s.charCodeAt(i) & 0xff : 0);
            const lnum = this.getLumpIndex(s);
            out.push(lnum & 0xff, (lnum >> 8) & 0xff);
        }
        if (out.length !== baseDataOffset) fail('WHD metadata size mismatch');
        const result = new Uint8Array(dataOffset);
        result.set(out, 0);
        let pos = out.length;
        for (const k of nums) {
            const d = this.lumps.get(k)!.data;
            if (d.length) {
                result.set(d, pos);
                pos += d.length;
                pos = (pos + 3) & ~3;
            }
        }
        if (pos !== dataOffset) fail('WHD data size mismatch');
        const hdr: number[] = [];
        pushU32(hdr, result.length);
        pushU32(hdr, hash >>> 0);
        for (let i = 0; i < 14; i++) hdr.push(i < this.name.length ? this.name.charCodeAt(i) & 0xff : 0);
        pushU16(hdr, nameCount);
        result.set(hdr, whdHeaderPos);
        return result;
    }
}
