import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { exampleScript } from './fixtures';
import { FPS, renderVideo } from './render';
import { escapeXml, sceneSvg, wrap } from './scenes';
import { toWebVtt, videoScriptSchema } from './script';
import { filesystemStorage, mediaKey, parseRange } from './storage';
import { sentences, speakable, toneTts } from './tts';
import { encodeWav, joinClips } from './wav';

const dirs: string[] = [];
const tempDir = async () => {
  const d = await mkdtemp(join(tmpdir(), 'video-test-'));
  dirs.push(d);
  return d;
};
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe('scenes', () => {
  it('escapes text and draws every scene kind deterministically', () => {
    for (let i = 0; i < exampleScript.scenes.length; i++) {
      const svg = sceneSvg(exampleScript, i);
      expect(svg).toMatch(/^<svg /);
      expect(svg).toBe(sceneSvg(structuredClone(exampleScript), i));
      expect(svg).not.toContain('<declares>');
    }
    expect(sceneSvg(exampleScript, 1)).toContain('src/routes/todos.ts:3–6');
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;');
  });

  it('wraps text within limits', () => {
    const lines = wrap('one two three four five six seven eight nine ten', 10, 3);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(10);
  });
});

describe('script', () => {
  it('validates code scenes, highlights and length', () => {
    expect(videoScriptSchema.safeParse(exampleScript).success).toBe(true);
    const bad = structuredClone(exampleScript);
    bad.scenes[1]!.code!.highlight = [1, 99];
    expect(videoScriptSchema.safeParse(bad).success).toBe(false);
    const long = structuredClone(exampleScript);
    long.scenes = Array.from({ length: 6 }, () => ({
      ...exampleScript.scenes[0]!,
      narration: 'word '.repeat(100),
    }));
    expect(videoScriptSchema.safeParse(long).error?.issues[0]?.message).toMatch(/under 480/);
  });

  it('writes WebVTT cues inside each scene', () => {
    const vtt = toWebVtt([
      { index: 0, heading: 'h', narration: 'One. Two --> three!', startMs: 0, endMs: 2000 },
    ]);
    expect(vtt).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:00.444\nOne.\n\n00:00:00.444 --> 00:00:02.000\nTwo → three!\n',
    );
  });
});

describe('audio helpers', () => {
  it('encodes WAV and joins clips with exact boundaries', () => {
    const clip = { samples: new Float32Array(24_000), sampleRate: 24_000 };
    expect(encodeWav(clip).length).toBe(44 + 48_000);
    const { boundaries } = joinClips([clip, clip], 500);
    expect(boundaries).toEqual([
      { startMs: 0, endMs: 1500 },
      { startMs: 1500, endMs: 3000 },
    ]);
  });

  it('prepares text for speech', () => {
    expect(speakable('Open `app.ts` => see **routes**')).toBe('Open app dot ts arrow see routes');
    expect(sentences('One. Two! Three?')).toEqual(['One.', 'Two!', 'Three?']);
  });
});

describe('storage', () => {
  it('parses byte ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
  });

  it('stores and serves ranges from the filesystem, refusing escaping keys', async () => {
    const fs = filesystemStorage(await tempDir());
    await fs.ensureReady();
    const key = mediaKey('repo', 'lecture', 'a.bin');
    await fs.put(key, Buffer.from('0123456789'), 'application/x-test');
    const part = await fs.get(key, { start: 2, end: 5 });
    const chunks: Buffer[] = [];
    for await (const c of part!.body as Readable) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('2345');
    expect(part).toMatchObject({ size: 10, contentType: 'application/x-test' });
    expect(await fs.get('lessons/missing.bin')).toBeNull();
    await expect(fs.put('../escape', Buffer.from('x'), 'x')).rejects.toThrow(/invalid storage key/);
  });
});

describe('renderVideo (acceptance: an MP4 with synchronised narration)', () => {
  it('renders an H.264/AAC MP4 whose scenes last exactly as long as their narration', async () => {
    const tts = toneTts();
    const clips = await Promise.all(exampleScript.scenes.map((s) => tts.synthesize(s.narration)));
    const out = await renderVideo({ script: exampleScript, clips, outDir: await tempDir() });
    const frame = 1000 / FPS;

    // Each scene covers its clip (plus lead-in for the first and a pause after each), to the frame.
    out.timings.forEach((t, i) => {
      const clipMs = (clips[i]!.samples.length / clips[i]!.sampleRate) * 1000;
      const expected = clipMs + 600 + (i === 0 ? 400 : 0);
      expect(Math.abs(t.endMs - t.startMs - expected)).toBeLessThanOrEqual(frame * 2);
      if (i > 0) expect(t.startMs).toBe(out.timings[i - 1]!.endMs);
    });
    // The file agrees: picture and sound end together and match the planned length.
    expect(out.probe.width).toBe(1280);
    expect(out.probe.height).toBe(720);
    expect(Math.abs(out.probe.videoMs - out.durationMs)).toBeLessThanOrEqual(frame * 2);
    expect(Math.abs(out.probe.audioMs - out.durationMs)).toBeLessThanOrEqual(60);
    const head = await readFile(out.videoPath);
    expect(head.subarray(4, 8).toString()).toBe('ftyp');
    expect((await readFile(out.thumbnailPath)).subarray(1, 4).toString()).toBe('PNG');
  }, 60_000);
});
