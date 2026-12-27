import {
  conceptPrerequisites,
  diagrams,
  simulations,
  concepts,
  enqueueJob,
  jobRunDto,
  jobRuns,
  learnerProgress,
  lectureDedupeKey,
  latestSnapshot,
  outdatedLectures,
  lectures,
  lessons,
  mediaAssets,
  videoDedupeKey,
  phaseDefinitions,
  ragIndexes,
  repositories,
  repositoryConfiguration,
  repositorySnapshots,
  type Database,
} from '@app/db';
import {
  apiSuccessSchema,
  AppError,
  ErrorCode,
  jobRunSchema,
  lectureSpecSchema,
  lessonDetailSchema,
  lessonListSchema,
  lessonProgressInputSchema,
  lessonProgressSchema,
  type LessonVideo,
  videoRequestSchema,
} from '@app/shared';
import { VIDEO_RENDERER_VERSION } from '@app/video';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { assertSameOrigin, currentLearner } from '../auth/session';
import { mediaUrl } from '../media/media.routes';

export interface LessonsModuleOptions {
  db: Database;
  webOrigin: string;
  /** True when the worker can narrate videos (TTS on). */
  videoEnabled?: boolean;
}

const idParams = z.object({ id: z.uuid() });

/** Lessons of a repository, their lectures (generated lazily on open) and learner progress. */
export const lessonRoutes: FastifyPluginAsyncZod<LessonsModuleOptions> = async (
  app,
  { db, webOrigin, videoEnabled = false },
) => {
  const summaryColumns = {
    id: lessons.id,
    repositoryId: lessons.repositoryId,
    conceptKey: lessons.conceptKey,
    title: concepts.name,
    description: concepts.description,
    phaseKey: lessons.phaseKey,
    phaseName: phaseDefinitions.name,
    ordinal: lessons.ordinal,
    status: lessons.status,
    reason: lessons.reason,
  };

  /** Lesson rows (owner-scoped) with their newest lecture and the learner's progress. */
  async function summaries(userId: string, where: ReturnType<typeof and>) {
    const rows = await db
      .select(summaryColumns)
      .from(lessons)
      .innerJoin(concepts, eq(concepts.key, lessons.conceptKey))
      .innerJoin(phaseDefinitions, eq(phaseDefinitions.key, lessons.phaseKey))
      .innerJoin(repositories, eq(repositories.id, lessons.repositoryId))
      .where(where)
      .orderBy(sql`${lessons.status} = 'retired'`, asc(lessons.ordinal));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [latest, progress] = await Promise.all([
      db
        .selectDistinctOn([lectures.lessonId], {
          lessonId: lectures.lessonId,
          status: lectures.status,
          version: lectures.version,
        })
        .from(lectures)
        .where(inArray(lectures.lessonId, ids))
        .orderBy(lectures.lessonId, desc(lectures.version)),
      db
        .select()
        .from(learnerProgress)
        .where(and(eq(learnerProgress.userId, userId), inArray(learnerProgress.lessonId, ids))),
    ]);
    const lectureBy = new Map(latest.map((l) => [l.lessonId, l]));
    const progressBy = new Map(progress.map((p) => [p.lessonId, p]));
    return rows.map((r) => {
      const l = lectureBy.get(r.id);
      const p = progressBy.get(r.id);
      return {
        row: r,
        dto: {
          id: r.id,
          conceptKey: r.conceptKey,
          title: r.title,
          description: r.description,
          phase: { key: r.phaseKey, name: r.phaseName },
          ordinal: r.ordinal,
          status: r.status,
          reason: r.reason,
          lecture: l ? { status: l.status, version: l.version } : null,
          progress: p
            ? {
                status: p.status,
                quizCorrect: p.quizCorrect,
                quizTotal: p.quizTotal,
                completedAt: p.completedAt?.toISOString() ?? null,
              }
            : null,
        },
      };
    });
  }

  async function ownedLesson(learner: { userId: string; projectId: string }, id: string) {
    const [found] = await summaries(
      learner.userId,
      and(eq(lessons.id, id), eq(repositories.projectId, learner.projectId)),
    );
    if (!found) throw new AppError(ErrorCode.NOT_FOUND, 'Lesson not found.');
    return found;
  }

  app.get(
    '/repositories/:id/lessons',
    { schema: { params: idParams, response: { 200: apiSuccessSchema(lessonListSchema) } } },
    async (req) => {
      const learner = await currentLearner(db, req);
      const [repo] = await db
        .select({ id: repositories.id })
        .from(repositories)
        .where(
          and(eq(repositories.id, req.params.id), eq(repositories.projectId, learner.projectId)),
        );
      if (!repo) throw new AppError(ErrorCode.NOT_FOUND, 'Repository not found.');
      const rows = await summaries(learner.userId, and(eq(lessons.repositoryId, repo.id)));
      const [index] = await db
        .select({
          status: ragIndexes.status,
          chunks: ragIndexes.chunks,
          embedded: ragIndexes.embedded,
          embeddingModel: ragIndexes.embeddingModel,
        })
        .from(ragIndexes)
        .innerJoin(repositorySnapshots, eq(repositorySnapshots.id, ragIndexes.snapshotId))
        .where(eq(ragIndexes.repositoryId, repo.id))
        .orderBy(desc(repositorySnapshots.createdAt), desc(ragIndexes.chunkerVersion))
        .limit(1);
      return { data: { lessons: rows.map((r) => r.dto), index: index ?? null } };
    },
  );

  app.get(
    '/lessons/:id',
    { schema: { params: idParams, response: { 200: apiSuccessSchema(lessonDetailSchema) } } },
    async (req) => {
      const learner = await currentLearner(db, req);
      const { row, dto } = await ownedLesson(learner, req.params.id);
      const [[repo], prereqs, [lecture], [job]] = await Promise.all([
        db
          .select({ id: repositories.id, fullName: repositories.fullName })
          .from(repositories)
          .where(eq(repositories.id, row.repositoryId)),
        db
          .select({ key: concepts.key, name: concepts.name, lessonId: lessons.id })
          .from(conceptPrerequisites)
          .innerJoin(concepts, eq(concepts.key, conceptPrerequisites.prerequisiteKey))
          .leftJoin(
            lessons,
            and(
              eq(lessons.conceptKey, concepts.key),
              eq(lessons.repositoryId, row.repositoryId),
              eq(lessons.status, 'active'),
            ),
          )
          .where(eq(conceptPrerequisites.conceptKey, row.conceptKey))
          .orderBy(asc(concepts.key)),
        db
          .select({ lecture: lectures, commitSha: repositorySnapshots.commitSha })
          .from(lectures)
          .innerJoin(repositorySnapshots, eq(repositorySnapshots.id, lectures.snapshotId))
          .where(eq(lectures.lessonId, row.id))
          .orderBy(desc(lectures.version))
          .limit(1),
        db
          .select()
          .from(jobRuns)
          .where(
            and(
              eq(jobRuns.kind, 'lecture.generate'),
              sql`${jobRuns.payload}->>'lessonId' = ${row.id}`,
            ),
          )
          .orderBy(desc(jobRuns.createdAt))
          .limit(1),
      ]);
      const lectureId = lecture?.lecture.id;
      const [shownDiagrams, [diagramJob], [simulation], [simulationJob], media, [videoJob]] =
        lectureId
          ? await Promise.all([
              db
                .select()
                .from(diagrams)
                .where(eq(diagrams.lectureId, lectureId))
                .orderBy(asc(diagrams.ordinal)),
              latestJob('diagram.generate', lectureId),
              db.select().from(simulations).where(eq(simulations.lectureId, lectureId)),
              latestJob('simulation.generate', lectureId),
              db.select().from(mediaAssets).where(eq(mediaAssets.lectureId, lectureId)),
              latestJob('video.generate', lectureId),
            ])
          : [[], [], [], [], [], []];
      const spec = lecture?.lecture.spec ? lectureSpecSchema.safeParse(lecture.lecture.spec) : null;
      const newest =
        lecture?.lecture.status === 'succeeded' ? await latestSnapshot(db, row.repositoryId) : null;
      const [outdated] =
        newest && newest.id !== lecture!.lecture.snapshotId
          ? await outdatedLectures(db, row.repositoryId, newest.id, row.id)
          : [];
      return {
        data: {
          lesson: dto,
          repository: repo!,
          prerequisites: prereqs,
          lecture: lecture
            ? {
                id: lecture.lecture.id,
                version: lecture.lecture.version,
                status: lecture.lecture.status,
                model: lecture.lecture.model,
                commitSha: lecture.commitSha,
                error: lecture.lecture.error,
                createdAt: lecture.lecture.createdAt.toISOString(),
                spec: spec?.success ? spec.data : null,
                outdated: outdated
                  ? { changedPaths: outdated.changedPaths, latestCommitSha: newest!.commitSha }
                  : null,
              }
            : null,
          job: job ? jobRunDto(job) : null,
          diagrams: shownDiagrams.map((d) => ({
            id: d.id,
            ordinal: d.ordinal,
            kind: d.kind,
            title: d.title,
            caption: d.caption,
            mermaid: d.mermaidSource,
            method: d.method,
            refs: d.refs,
          })),
          diagramJob: diagramJob ? jobRunDto(diagramJob) : null,
          simulation: simulation
            ? {
                id: simulation.id,
                title: simulation.title,
                goal: String(simulation.spec.goal ?? ''),
                spec: simulation.spec,
                schemaVersion: simulation.schemaVersion,
                method: simulation.method,
                refs: simulation.refs,
              }
            : null,
          simulationJob: simulationJob ? jobRunDto(simulationJob) : null,
          video: videoDto(media),
          videoJob: videoJob ? jobRunDto(videoJob) : null,
          videoEnabled,
        },
      };
    },
  );

  function videoDto(media: (typeof mediaAssets.$inferSelect)[]): LessonVideo | null {
    const video = media.find((m) => m.kind === 'video');
    if (!video) return null;
    const thumbnail = media.find((m) => m.kind === 'thumbnail');
    const captions = media.find((m) => m.kind === 'captions');
    const meta = video.metadata as {
      method?: 'llm' | 'fallback';
      voice?: string;
      scenes?: LessonVideo['scenes'];
    };
    // Asset ids are stable across re-recordings; the version query busts browser caches.
    const v = `?v=${video.updatedAt.getTime()}`;
    return {
      id: video.id,
      videoUrl: mediaUrl(video.id) + v,
      thumbnailUrl: thumbnail ? mediaUrl(thumbnail.id) + v : null,
      captionsUrl: captions ? mediaUrl(captions.id) + v : null,
      durationMs: video.durationMs ?? 0,
      method: meta.method ?? 'fallback',
      voice: meta.voice ?? 'unknown',
      scenes: meta.scenes ?? [],
      createdAt: video.updatedAt.toISOString(),
    };
  }

  /** The newest job of a kind for a lecture (diagram, simulation and video jobs carry lectureId). */
  function latestJob(
    kind: 'diagram.generate' | 'simulation.generate' | 'video.generate',
    lectureId: string,
  ) {
    return db
      .select()
      .from(jobRuns)
      .where(and(eq(jobRuns.kind, kind), sql`${jobRuns.payload}->>'lectureId' = ${lectureId}`))
      .orderBy(desc(jobRuns.createdAt))
      .limit(1);
  }

  async function requestLecture(
    req: Parameters<typeof currentLearner>[1],
    id: string,
    force: boolean,
  ) {
    assertSameOrigin(req, webOrigin);
    const learner = await currentLearner(db, req);
    const { row, dto } = await ownedLesson(learner, id);
    const [config] = await db
      .select({ monitoringEnabled: repositoryConfiguration.monitoringEnabled })
      .from(repositoryConfiguration)
      .where(eq(repositoryConfiguration.repositoryId, row.repositoryId));
    if (!config?.monitoringEnabled)
      throw new AppError(ErrorCode.CONFLICT, 'Turn on monitoring for this repository first.');
    if (!force && dto.lecture?.status === 'succeeded')
      throw new AppError(
        ErrorCode.CONFLICT,
        'This lesson already has a lecture; regenerate it instead.',
      );
    const { job } = await enqueueJob(db, {
      kind: 'lecture.generate',
      projectId: learner.projectId,
      repositoryId: row.repositoryId,
      dedupeKey: lectureDedupeKey(row.id),
      payload: { lessonId: row.id, ...(force && { force: true }) },
    });
    return jobRunDto(job);
  }

  const lectureRoute = {
    schema: { params: idParams, response: { 202: apiSuccessSchema(jobRunSchema) } },
  };
  app.post('/lessons/:id/generate', lectureRoute, async (req, reply) =>
    reply.status(202).send({ data: await requestLecture(req, req.params.id, false) }),
  );
  app.post('/lessons/:id/regenerate', lectureRoute, async (req, reply) =>
    reply.status(202).send({ data: await requestLecture(req, req.params.id, true) }),
  );

  /** A narrated video of the lesson's current lecture, rendered by the worker on request. */
  app.post(
    '/lessons/:id/video',
    {
      schema: {
        params: idParams,
        body: videoRequestSchema.optional(),
        response: { 202: apiSuccessSchema(jobRunSchema) },
      },
    },
    async (req, reply) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const { row } = await ownedLesson(learner, req.params.id);
      if (!videoEnabled)
        throw new AppError(
          ErrorCode.SERVICE_UNAVAILABLE,
          'Videos need text-to-speech on the server (TTS_PROVIDER).',
        );
      const force = req.body?.force === true;
      const [config] = await db
        .select({ monitoringEnabled: repositoryConfiguration.monitoringEnabled })
        .from(repositoryConfiguration)
        .where(eq(repositoryConfiguration.repositoryId, row.repositoryId));
      if (!config?.monitoringEnabled)
        throw new AppError(ErrorCode.CONFLICT, 'Turn on monitoring for this repository first.');
      const [lecture] = await db
        .select({ id: lectures.id, status: lectures.status })
        .from(lectures)
        .where(eq(lectures.lessonId, row.id))
        .orderBy(desc(lectures.version))
        .limit(1);
      if (lecture?.status !== 'succeeded')
        throw new AppError(ErrorCode.CONFLICT, 'Generate the lecture before its video.');
      if (!force) {
        const [existing] = await db
          .select({ id: mediaAssets.id })
          .from(mediaAssets)
          .where(and(eq(mediaAssets.lectureId, lecture.id), eq(mediaAssets.kind, 'video')));
        if (existing)
          throw new AppError(
            ErrorCode.CONFLICT,
            'This lesson already has a video; re-record it instead.',
          );
      }
      const { job } = await enqueueJob(db, {
        kind: 'video.generate',
        projectId: learner.projectId,
        repositoryId: row.repositoryId,
        dedupeKey: videoDedupeKey(lecture.id, VIDEO_RENDERER_VERSION),
        payload: { lectureId: lecture.id, ...(force && { force: true }) },
      });
      return reply.status(202).send({ data: jobRunDto(job) });
    },
  );

  app.put(
    '/lessons/:id/progress',
    {
      schema: {
        params: idParams,
        body: lessonProgressInputSchema,
        response: { 200: apiSuccessSchema(lessonProgressSchema) },
      },
    },
    async (req) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const { row } = await ownedLesson(learner, req.params.id);
      const { status, quizCorrect, quizTotal } = req.body;
      if (quizCorrect !== undefined && (quizTotal === undefined || quizCorrect > quizTotal))
        throw new AppError(
          ErrorCode.VALIDATION_ERROR,
          'quizCorrect needs a quizTotal at least as large.',
        );
      const values = {
        status,
        quizCorrect: quizCorrect ?? null,
        quizTotal: quizTotal ?? null,
        completedAt: status === 'completed' ? new Date() : null,
      };
      const [saved] = await db
        .insert(learnerProgress)
        .values({ userId: learner.userId, lessonId: row.id, ...values })
        .onConflictDoUpdate({
          target: [learnerProgress.userId, learnerProgress.lessonId],
          // Completing is sticky: reopening a completed lesson does not undo it.
          set:
            status === 'completed'
              ? { ...values, updatedAt: new Date() }
              : {
                  status: sql`case when ${learnerProgress.status} = 'completed' then 'completed' else 'in_progress' end`,
                  updatedAt: new Date(),
                },
        })
        .returning();
      return {
        data: {
          status: saved!.status,
          quizCorrect: saved!.quizCorrect,
          quizTotal: saved!.quizTotal,
          completedAt: saved!.completedAt?.toISOString() ?? null,
        },
      };
    },
  );
};
