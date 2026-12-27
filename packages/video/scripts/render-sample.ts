/**
 * Renders the sample lesson to an MP4 so the pipeline can be checked by eye and ear:
 *   pnpm --filter @app/video render:sample [outDir] [kokoro|tone]
 * Kokoro downloads its model (~90 MB) on first use.
 */
import { resolve } from 'node:path';
import { exampleScript } from '../src/fixtures';
import { renderVideo } from '../src/render';
import { kokoroTts, toneTts } from '../src/tts';

const outDir = resolve(process.argv[2] ?? 'sample-output');
const tts = process.argv[3] === 'tone' ? toneTts() : kokoroTts();
const started = Date.now();
const clips = [];
for (const scene of exampleScript.scenes) clips.push(await tts.synthesize(scene.narration));
const synthesized = Date.now();
const video = await renderVideo({ script: exampleScript, clips, outDir });
process.stdout.write(
  `${JSON.stringify(
    {
      video: video.videoPath,
      tts: tts.name,
      durationMs: video.durationMs,
      probe: video.probe,
      timings: video.timings.map((t) => [t.startMs, t.endMs]),
      ttsMs: synthesized - started,
      renderMs: Date.now() - synthesized,
    },
    null,
    2,
  )}\n`,
);
