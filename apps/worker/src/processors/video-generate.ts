import {
  generateNarration,
  LlmError,
  type LectureSpec,
  type LlmProvider,
  NARRATION_PROMPT_VERSION,
} from '@app/ai-engine';
import { lectures, lessons, mediaAssets } from '@app/db';
import { toWebVtt, VIDEO_RENDERER_VERSION } from '@app/video';
import { renderVideo } from '@app/video/render';
import type { MediaStorage } from '@app/video/storage';
import type { TtsProvider } from '@app/video/tts';
import type { Pcm } from '@app/video';
import { UnrecoverableError } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import { overLlmBudget, recordUsage } from './llm-usage';
import { loadMonitoredRepository, type RepositoryAccessDeps } from './repository-access';

export interface VideoDeps extends RepositoryAccessDeps {
  llm: LlmProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
  /** Null when TTS_PROVIDER=none: videos cannot be made. */
  tts: TtsProvider | null;
  media: MediaStorage;
  /** Scratch space for rendering; cleaned after each job. */
  workDir: string;
}

const payloadSchema = z.object({ lectureId: z.uuid(), force: z.boolean().optional() });

/**
 * video.generate: the narrated video of a succeeded lecture, made on request. Narration script
 * (LLM with validation, else built from the lecture) → speech per scene (local TTS) → scenes
 * rendered and muxed with ffmpeg, each scene exactly as long as its narration → uploaded to media
 * storage. Rows are written only after every upload succeeded; a re-recording uses new keys, so
 * the old video keeps playing until the switch, and is then deleted.
 */
export function videoGenerateHandler(deps: VideoDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('video.generate requires a lectureId');
    if (!deps.tts)
      throw new UnrecoverableError('Videos need text-to-speech (TTS_PROVIDER) on the worker.');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [row] = await deps.db
      .select({ lecture: lectures })
      .from(lectures)
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .where(and(eq(lectures.id, payload.data.lectureId), eq(lessons.repositoryId, repo.id)));
    if (!row) throw new SkipJob('The lecture no longer exists.');
    if (row.lecture.status !== 'succeeded' || !row.lecture.spec)
      throw new SkipJob('The lecture has no content to narrate.');
    const previous = await deps.db
      .select({ kind: mediaAssets.kind, storageKey: mediaAssets.storageKey })
      .from(mediaAssets)
      .where(eq(mediaAssets.lectureId, row.lecture.id));
    if (!payload.data.force && previous.some((a) => a.kind === 'video'))
      throw new SkipJob('This lecture already has a video.');

    const lecture = row.lecture.spec as unknown as LectureSpec;
    const llm = deps.llm && !(await overLlmBudget(deps, repo.projectId)) ? deps.llm : null;
    await progress(5, llm ? 'Writing the narration' : 'Building the narration from the lecture');
    let narration;
    try {
      narration = await generateNarration(llm, lecture, repo.fullName, (call) =>
        recordUsage(deps.db, {
          projectId: repo.projectId,
          repositoryId: repo.id,
          jobRunId: run.id,
          purpose: 'narration.generate',
          provider: llm!.name,
          model: call.model,
          status: call.status,
          inputTokens: call.usage?.inputTokens ?? 0,
          outputTokens: call.usage?.outputTokens ?? 0,
          costUsd: call.usage?.costUsd ?? null,
          latencyMs: call.latencyMs,
        }),
      );
    } catch (error) {
      if (error instanceof LlmError && !error.retryable)
        throw new UnrecoverableError(error.message);
      throw error;
    }
    const { script } = narration;

    const clips: Pcm[] = [];
    for (const [i, scene] of script.scenes.entries()) {
      await progress(
        15 + Math.round((55 * i) / script.scenes.length),
        `Recording narration (${i + 1}/${script.scenes.length})`,
      );
      clips.push(await deps.tts.synthesize(scene.narration));
    }

    await progress(72, 'Rendering video');
    const outDir = join(deps.workDir, run.id);
    await mkdir(outDir, { recursive: true });
    try {
      const video = await renderVideo({ script, clips, outDir });
      // The file must match the plan: picture and narration end together (within two frames).
      const drift = Math.max(
        Math.abs(video.probe.videoMs - video.durationMs),
        Math.abs(video.probe.audioMs - video.durationMs),
      );
      if (drift > 120 || video.probe.width !== 1280)
        throw new Error(`rendered video failed its check (drift ${drift} ms)`);

      await progress(88, 'Uploading');
      const base = `lessons/${repo.id}/${row.lecture.id}/${run.id}`;
      const files = [
        {
          kind: 'video' as const,
          key: `${base}/lesson.mp4`,
          type: 'video/mp4',
          body: await readFile(video.videoPath),
        },
        {
          kind: 'thumbnail' as const,
          key: `${base}/thumbnail.png`,
          type: 'image/png',
          body: await readFile(video.thumbnailPath),
        },
        {
          kind: 'captions' as const,
          key: `${base}/captions.vtt`,
          type: 'text/vtt; charset=utf-8',
          body: Buffer.from(toWebVtt(video.timings)),
        },
      ];
      await deps.media.ensureReady();
      for (const f of files) await deps.media.put(f.key, f.body, f.type);

      const metadata = {
        rendererVersion: VIDEO_RENDERER_VERSION,
        method: narration.method,
        promptVersion: narration.method === 'llm' ? NARRATION_PROMPT_VERSION : null,
        model: narration.method === 'llm' ? (llm?.model ?? null) : null,
        voice: `${deps.tts.name}:${deps.tts.voice}`,
        scenes: video.timings.map(({ index, heading, startMs, endMs }) => ({
          index,
          heading,
          startMs,
          endMs,
        })),
        measured: video.probe,
      };
      let videoId = '';
      await deps.db.transaction(async (tx) => {
        for (const f of files) {
          const values = {
            storage: deps.media.kind,
            storageKey: f.key,
            contentType: f.type,
            bytes: f.body.length,
            durationMs: f.kind === 'video' ? video.durationMs : null,
            metadata: f.kind === 'video' ? metadata : {},
            updatedAt: new Date(),
          };
          const [saved] = await tx
            .insert(mediaAssets)
            .values({ lectureId: row.lecture.id, kind: f.kind, ...values })
            .onConflictDoUpdate({ target: [mediaAssets.lectureId, mediaAssets.kind], set: values })
            .returning({ id: mediaAssets.id });
          if (f.kind === 'video') videoId = saved!.id;
        }
      });
      // The old recording is no longer referenced.
      for (const old of previous)
        if (!files.some((f) => f.key === old.storageKey))
          await deps.media.delete(old.storageKey).catch(() => undefined);
      return {
        videoId,
        durationMs: video.durationMs,
        scenes: script.scenes.length,
        method: narration.method,
        attempts: narration.attempts,
        bytes: files[0]!.body.length,
      };
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  };
}
