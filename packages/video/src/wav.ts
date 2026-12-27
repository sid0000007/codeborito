/** Mono audio as float samples in [-1, 1]. */
export interface Pcm {
  samples: Float32Array;
  sampleRate: number;
}

/** 16-bit PCM WAV encoding. */
export function encodeWav({ samples, sampleRate }: Pcm): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    data.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Concatenates clips with silence after each, returning the joined audio and clip boundaries. */
export function joinClips(
  clips: Pcm[],
  gapMs: number,
): { pcm: Pcm; boundaries: { startMs: number; endMs: number }[] } {
  if (!clips.length) throw new Error('no audio clips');
  const rate = clips[0]!.sampleRate;
  if (clips.some((c) => c.sampleRate !== rate))
    throw new Error('clips have different sample rates');
  const gap = Math.round((gapMs / 1000) * rate);
  const total = clips.reduce((n, c) => n + c.samples.length + gap, 0);
  const out = new Float32Array(total);
  const boundaries: { startMs: number; endMs: number }[] = [];
  let at = 0;
  for (const c of clips) {
    const start = at;
    out.set(c.samples, at);
    at += c.samples.length + gap;
    boundaries.push({ startMs: (start / rate) * 1000, endMs: (at / rate) * 1000 });
  }
  return { pcm: { samples: out, sampleRate: rate }, boundaries };
}
