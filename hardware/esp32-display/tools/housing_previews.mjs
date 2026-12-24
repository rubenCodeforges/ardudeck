// Display-only .glb next to each STL (simplified, quantized, meshopt packed). Usage: node tools/housing_previews.mjs <housings dir>
import fs from 'node:fs';
import path from 'node:path';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

/** Largest allowed shape error, as a part of the mesh size: small enough to keep the engraved logo. */
const SHAPE_ERROR = 0.0006;

function readStl(buf) {
  const n = buf.readUInt32LE(80);
  const tris = [];
  if (84 + n * 50 === buf.length) {
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const o = 84 + i * 50 + 12 + k * 12; tris.push(buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)); }
  } else {
    for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) tris.push(+m[1], +m[2], +m[3]);
  }
  return Float32Array.from(tris);
}

/** Shared corners become one vertex, so the simplifier sees a connected surface. */
function weld(tris) {
  const map = new Map(); const pos = []; const idx = new Uint32Array(tris.length / 3);
  for (let v = 0; v < tris.length / 3; v++) {
    const x = tris[v * 3], y = tris[v * 3 + 1], z = tris[v * 3 + 2];
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let i = map.get(key); if (i === undefined) { i = pos.length / 3; map.set(key, i); pos.push(x, y, z); }
    idx[v] = i;
  }
  return { pos: Float32Array.from(pos), idx };
}

function glb(pos, idx) {
  const count = pos.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[i * 3 + k]); max[k] = Math.max(max[k], pos[i * 3 + k]); }
  const centre = min.map((m, k) => (m + max[k]) / 2);
  const scale = Math.max(...max.map((m, k) => m - min[k]), 1e-6) / 65532;
  const q = new Int16Array(count * 4);
  const qmin = [32767, 32767, 32767], qmax = [-32768, -32768, -32768];
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { const v = Math.round((pos[i * 3 + k] - centre[k]) / scale); q[i * 4 + k] = v; qmin[k] = Math.min(qmin[k], v); qmax[k] = Math.max(qmax[k], v); }
  const wide = count > 65535;
  const ind = wide ? idx : Uint16Array.from(idx);
  const isz = wide ? 4 : 2;
  const vEnc = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(q.buffer), count, 8, 'ATTRIBUTES');
  const iEnc = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(ind.buffer, ind.byteOffset, ind.byteLength), ind.length, isz, 'TRIANGLES');
  const pad = (n) => (n + 3) & ~3;
  const bin = Buffer.alloc(pad(vEnc.length) + pad(iEnc.length));
  Buffer.from(vEnc).copy(bin, 0); Buffer.from(iEnc).copy(bin, pad(vEnc.length));
  const vRaw = count * 8, iRaw = pad(ind.length * isz);
  const json = {
    asset: { version: '2.0', generator: 'ArduDeck housing_previews' },
    extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
    extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
    buffers: [{ byteLength: bin.length }, { byteLength: vRaw + iRaw, extensions: { EXT_meshopt_compression: { fallback: true } } }],
    bufferViews: [
      { buffer: 1, byteOffset: 0, byteLength: vRaw, byteStride: 8, target: 34962, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: vEnc.length, byteStride: 8, count, mode: 'ATTRIBUTES' } } },
      { buffer: 1, byteOffset: vRaw, byteLength: ind.length * isz, target: 34963, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: pad(vEnc.length), byteLength: iEnc.length, byteStride: isz, count: ind.length, mode: 'TRIANGLES' } } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5122, count, type: 'VEC3', min: qmin, max: qmax },
      { bufferView: 1, componentType: wide ? 5125 : 5123, count: ind.length, type: 'SCALAR' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0, translation: centre, scale: [scale, scale, scale] }],
    scenes: [{ nodes: [0] }], scene: 0,
  };
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc(pad(text.length) - text.length, 0x20)]);
  const out = Buffer.alloc(12 + 8 + text.length + 8 + bin.length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(text.length, 12); out.writeUInt32LE(0x4e4f534a, 16); text.copy(out, 20);
  out.writeUInt32LE(bin.length, 20 + text.length); out.writeUInt32LE(0x004e4942, 24 + text.length); bin.copy(out, 28 + text.length);
  return out;
}

async function main() {
  const root = path.resolve(process.argv[2] ?? 'housings');
  await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
  const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.stl')) files.push(p); } };
  walk(root);
  let before = 0, after = 0;
  for (const f of files) {
    const buf = fs.readFileSync(f); before += buf.length;
    const { pos, idx } = weld(readStl(buf));
    const [simple] = MeshoptSimplifier.simplify(idx, pos, 3, 0, SHAPE_ERROR, ['LockBorder']);
    const [remap, used] = MeshoptEncoder.reorderMesh(simple, true, false);
    const packed = new Float32Array(used * 3);
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) packed.set(pos.subarray(i * 3, i * 3 + 3), remap[i] * 3);
    const out = glb(packed, simple); after += out.length;
    fs.writeFileSync(f.replace(/\.stl$/, '.glb'), out);
  }
  console.log(`${files.length} previews, ${(before / 1e6).toFixed(1)} MB of STL to ${(after / 1e6).toFixed(1)} MB of GLB`);
}
await main();
