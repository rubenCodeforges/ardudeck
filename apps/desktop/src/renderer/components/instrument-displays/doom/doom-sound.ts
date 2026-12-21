// Plays the board's $SFX frames from the user's own WAD (DMX lumps: 8 byte header, unsigned 8 bit PCM).

const CHANNELS = 8;

export function readWadLumps(wad: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(wad.buffer, wad.byteOffset, wad.byteLength);
  const count = view.getInt32(4, true);
  const dir = view.getInt32(8, true);
  const lumps = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    const at = dir + i * 16;
    if (at + 16 > wad.length) break;
    const pos = view.getInt32(at, true);
    const size = view.getInt32(at + 4, true);
    let name = '';
    for (let c = 0; c < 8; c++) {
      const ch = wad[at + 8 + c]!;
      if (ch === 0) break;
      name += String.fromCharCode(ch);
    }
    if (pos >= 0 && size >= 0 && pos + size <= wad.length) lumps.set(name.toUpperCase(), wad.subarray(pos, pos + size));
  }
  return lumps;
}

function decodeDmx(ctx: AudioContext, lump: Uint8Array): AudioBuffer | null {
  if (lump.length < 8 + 32) return null;
  const view = new DataView(lump.buffer, lump.byteOffset, lump.byteLength);
  if (view.getUint16(0, true) !== 3) return null;
  const rate = view.getUint16(2, true) || 11025;
  const total = Math.min(view.getUint32(4, true), lump.length - 8);
  // The format pads 16 bytes before and after the samples.
  const samples = lump.subarray(8 + 16, 8 + Math.max(16, total - 16));
  if (samples.length === 0) return null;
  const buffer = ctx.createBuffer(1, samples.length, rate);
  const out = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) out[i] = (samples[i]! - 128) / 128;
  return buffer;
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
}

export class DoomSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private lumps = new Map<string, Uint8Array>();
  private cache = new Map<string, AudioBuffer | null>();
  private voices: (Voice | null)[] = new Array(CHANNELS).fill(null);
  private volume = 0.7;
  private muted = false;

  load(wad: Uint8Array): void {
    this.lumps = readWadLumps(wad);
    this.cache.clear();
  }

  setVolume(volume: number, muted: boolean): void {
    this.volume = volume;
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : volume;
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private buffer(name: string): AudioBuffer | null {
    if (!this.cache.has(name)) {
      const lump = this.lumps.get(name);
      this.cache.set(name, lump ? decodeDmx(this.context(), lump) : null);
    }
    return this.cache.get(name) ?? null;
  }

  private static gainOf(vol: number): number {
    return Math.max(0, Math.min(127, vol)) / 127;
  }

  private static panOf(sep: number): number {
    return Math.max(-1, Math.min(1, (sep - 128) / 127));
  }

  /** $SFX,<id>,<lump>,<vol>,<sep>,<channel> */
  play(lump: string, vol: number, sep: number, channel: number): void {
    if (channel < 0 || channel >= CHANNELS) return;
    const buffer = this.buffer(lump.toUpperCase());
    if (!buffer) return;
    this.stop(channel);
    const ctx = this.context();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = DoomSound.gainOf(vol);
    const pan = ctx.createStereoPanner();
    pan.pan.value = DoomSound.panOf(sep);
    source.connect(gain).connect(pan).connect(this.master!);
    const voice: Voice = { source, gain, pan };
    source.onended = () => { if (this.voices[channel] === voice) this.voices[channel] = null; };
    this.voices[channel] = voice;
    source.start();
  }

  update(channel: number, vol: number, sep: number): void {
    const v = this.voices[channel];
    if (!v) return;
    v.gain.gain.value = DoomSound.gainOf(vol);
    v.pan.pan.value = DoomSound.panOf(sep);
  }

  stop(channel: number): void {
    const v = this.voices[channel];
    this.voices[channel] = null;
    if (v) {
      try { v.source.stop(); } catch { /* already ended */ }
    }
  }

  close(): void {
    for (let i = 0; i < CHANNELS; i++) this.stop(i);
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }
}
