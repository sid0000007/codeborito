import type { Pcm } from './wav';

/** Text to speech. Implementations return mono float PCM. */
export interface TtsProvider {
  readonly name: string;
  readonly voice: string;
  synthesize(text: string): Promise<Pcm>;
}

/** Splits narration into sentences of bounded length (the model handles ~500 tokens per call). */
export function sentences(text: string, maxChars = 300): string[] {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?;]+[.!?;]*\s*/g) ?? [text];
  const out: string[] = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (p.length <= maxChars) out.push(p);
    else for (let i = 0; i < p.length; i += maxChars) out.push(p.slice(i, i + maxChars));
  }
  return out;
}

/** Spoken form of text written for reading: code punctuation and paths become words. */
export function speakable(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\b([\w-]+)\.(ts|tsx|js|jsx|py|md|json|yml|yaml)\b/g, '$1 dot $2')
    .replace(/=>/g, ' arrow ')
    .replace(/[_*#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function join(parts: Pcm[], gapMs: number): Pcm {
  const rate = parts[0]?.sampleRate ?? 24_000;
  const gap = Math.round((gapMs / 1000) * rate);
  const total = parts.reduce((n, p) => n + p.samples.length + gap, 0) - (parts.length ? gap : 0);
  const out = new Float32Array(Math.max(total, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p.samples, at);
    at += p.samples.length + gap;
  }
  return { samples: out, sampleRate: rate };
}

/**
 * Kokoro-82M (Apache-2.0) run locally through kokoro-js / ONNX on the CPU. The model (~90 MB,
 * q8) is downloaded from Hugging Face on first use and cached. Only narration text is processed,
 * locally.
 */
export function kokoroTts(
  options: { voice?: string; dtype?: 'q8' | 'fp32' | 'q4' } = {},
): TtsProvider {
  const voice = options.voice ?? 'af_heart';
  type Model = {
    generate(
      text: string,
      o: { voice: string },
    ): Promise<{ audio: Float32Array; sampling_rate: number }>;
  };
  let model: Promise<Model> | undefined;
  const load = async (): Promise<Model> => {
    const { KokoroTTS } = await import('kokoro-js');
    return (await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: options.dtype ?? 'q8',
      device: 'cpu',
    })) as unknown as Model;
  };
  return {
    name: 'kokoro',
    voice,
    async synthesize(text) {
      model ??= load().catch((error: unknown) => {
        model = undefined;
        throw error;
      });
      const m = await model;
      const parts: Pcm[] = [];
      for (const s of sentences(speakable(text))) {
        const out = await m.generate(s, { voice: voice as never });
        parts.push({ samples: out.audio, sampleRate: out.sampling_rate });
      }
      return join(parts, 120);
    },
  };
}

/**
 * Deterministic stand-in for tests and machines without the model: a soft tone whose length
 * follows a speaking rate of ~150 words per minute.
 */
export function toneTts(sampleRate = 24_000): TtsProvider {
  return {
    name: 'tone',
    voice: 'tone',
    async synthesize(text) {
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const n = Math.round(Math.max(0.5, words * 0.4) * sampleRate);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
      return { samples, sampleRate };
    },
  };
}
