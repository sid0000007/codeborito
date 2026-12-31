import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { HEIGHT, sceneSvg, WIDTH } from './scenes';
import { type SceneTiming, type VideoScript, videoScriptSchema } from './script';
import { encodeWav, joinClips, type Pcm } from './wav';

const run = promisify(execFile);
export const FPS = 30;
/** Silence after each scene's narration before the next scene starts. */
const SCENE_GAP_MS = 600;
/** Silence before the first word. */
const LEAD_IN_MS = 400;

export interface RenderedVideo {
  videoPath: string;
  thumbnailPath: string;
  captionsVttPath: string | null;
  durationMs: number;
  timings: SceneTiming[];
  /** Measured from the file by ffprobe. */
  probe: { videoMs: number; audioMs: number; width: number; height: number };
}

/** Rasterises one scene. resvg is a native addon, loaded only when rendering. */
async function rasterise(svg: string): Promise<Buffer> {
  const { Resvg } = await import('@resvg/resvg-js');
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: WIDTH },
    font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica' },
  });
  return Buffer.from(r.render().asPng());
}

const toMs = (t: string) => {
  const [h, m, sec] = t.split(':').map(Number);
  return Math.round(((h ?? 0) * 3600 + (m ?? 0) * 60 + (sec ?? 0)) * 1000);
};

/**
 * Measures a file by decoding each stream with ffmpeg (more trustworthy than container
 * metadata): the last progress time of a full decode is the stream's real length.
 */
/** The bundled ffmpeg binary, loaded on first use (video is an optional add-on in the CLI). */
async function ffmpeg(): Promise<string> {
  const { default: path } = (await import('ffmpeg-static')) as unknown as {
    default: string | null;
  };
  if (!path) throw new Error('ffmpeg binary is not available on this platform');
  return path;
}

export async function probeMedia(path: string) {
  const ffmpegPath = await ffmpeg();
  const decode = async (map: string) => {
    const { stderr } = await run(
      ffmpegPath,
      ['-v', 'info', '-stats', '-i', path, '-map', map, '-f', 'null', '-'],
      {
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    const times = [...stderr.matchAll(/time=(\d+:\d+:\d+(?:\.\d+)?)/g)].map((m) => m[1]!);
    const size = /Stream #\d+:\d+[^:]*: Video:[^\n]*?, (\d{2,5})x(\d{2,5})/.exec(stderr);
    return {
      ms: times.length ? toMs(times.at(-1)!) : 0,
      width: Number(size?.[1] ?? 0),
      height: Number(size?.[2] ?? 0),
    };
  };
  const video = await decode('0:v:0');
  const audio = await decode('0:a:0');
  return { videoMs: video.ms, audioMs: audio.ms, width: video.width, height: video.height };
}

/**
 * Renders a narrated MP4. Each scene lasts exactly as long as its narration clip (plus a short
 * pause), snapped to whole frames, so pictures and voice stay in sync by construction; the
 * result is then measured with ffprobe.
 */
export async function renderVideo(input: {
  script: VideoScript;
  clips: Pcm[];
  outDir: string;
}): Promise<RenderedVideo> {
  const script = videoScriptSchema.parse(input.script);
  if (input.clips.length !== script.scenes.length)
    throw new Error('one narration clip per scene is required');
  const ffmpegPath = await ffmpeg();
  await mkdir(input.outDir, { recursive: true });

  const rate = input.clips[0]!.sampleRate;
  const lead = {
    samples: new Float32Array(Math.round((LEAD_IN_MS / 1000) * rate)),
    sampleRate: rate,
  };
  const [first, ...rest] = input.clips;
  const withLead = [
    { samples: concatSamples(lead.samples, first!.samples), sampleRate: rate },
    ...rest,
  ];
  const { pcm, boundaries } = joinClips(withLead, SCENE_GAP_MS);

  // Snap scene ends to frames; the audio is padded to the same length.
  const frameMs = 1000 / FPS;
  let previous = 0;
  const timings: SceneTiming[] = boundaries.map((b, i) => {
    const endFrame = Math.max(previous + 1, Math.round(b.endMs / frameMs));
    const t = {
      index: i,
      heading: script.scenes[i]!.heading,
      narration: script.scenes[i]!.narration,
      startMs: Math.round(previous * frameMs),
      endMs: Math.round(endFrame * frameMs),
    };
    previous = endFrame;
    return t;
  });
  const totalMs = timings.at(-1)!.endMs;
  const totalSamples = Math.round((totalMs / 1000) * rate);
  const audio = new Float32Array(totalSamples);
  audio.set(pcm.samples.subarray(0, totalSamples));

  const list: string[] = [];
  for (const [i, t] of timings.entries()) {
    const png = join(input.outDir, `scene-${i}.png`);
    await writeFile(png, await rasterise(sceneSvg(script, i)));
    list.push(
      `file '${png.replace(/'/g, "'\\''")}'`,
      `duration ${((t.endMs - t.startMs) / 1000).toFixed(4)}`,
    );
  }
  // The concat demuxer needs the last file repeated for its duration to apply.
  list.push(list[list.length - 2]!);
  const listPath = join(input.outDir, 'scenes.txt');
  const wavPath = join(input.outDir, 'narration.wav');
  const videoPath = join(input.outDir, 'lesson.mp4');
  await writeFile(listPath, `${list.join('\n')}\n`);
  await writeFile(wavPath, encodeWav({ samples: audio, sampleRate: rate }));
  await run(
    ffmpegPath,
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listPath,
      '-i',
      wavPath,
      '-vf',
      `fps=${FPS},scale=${WIDTH}:${HEIGHT},format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-tune',
      'stillimage',
      '-crf',
      '23',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-t',
      (totalMs / 1000).toFixed(3),
      '-movflags',
      '+faststart',
      videoPath,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const probe = await probeMedia(videoPath);
  return {
    videoPath,
    thumbnailPath: join(input.outDir, 'scene-0.png'),
    captionsVttPath: null,
    durationMs: totalMs,
    timings,
    probe,
  };
}

function concatSamples(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
