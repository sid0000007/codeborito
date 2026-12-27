import { enqueueJob, jobRunDto, jobRuns, type Database } from '@app/db';
import { apiSuccessSchema, AppError, ErrorCode, jobListSchema, jobRunSchema } from '@app/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import type { JobEventHub } from '../../infrastructure/job-events';
import { assertSameOrigin, currentLearner } from '../auth/session';

export interface JobsModuleOptions {
  db: Database;
  events: JobEventHub;
  webOrigin: string;
  heartbeatMs?: number;
}

/** GET /jobs, GET /jobs/:id, POST /jobs/:id/retry and the GET /events SSE stream. */
export const jobsRoutes: FastifyPluginAsyncZod<JobsModuleOptions> = async (
  app,
  { db, events, webOrigin, heartbeatMs = 15_000 },
) => {
  const streams = new Set<ServerResponse>();
  app.addHook('onClose', async () => {
    for (const stream of streams) stream.end();
  });

  async function ownedJob(projectId: string, id: string) {
    const [row] = await db
      .select()
      .from(jobRuns)
      .where(and(eq(jobRuns.id, id), eq(jobRuns.projectId, projectId)));
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Job not found.');
    return row;
  }

  app.get(
    '/jobs',
    {
      schema: {
        querystring: z.object({
          repositoryId: z.uuid().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(25),
        }),
        response: { 200: apiSuccessSchema(jobListSchema) },
      },
    },
    async (req) => {
      const learner = await currentLearner(db, req);
      const rows = await db
        .select()
        .from(jobRuns)
        .where(
          and(
            eq(jobRuns.projectId, learner.projectId),
            req.query.repositoryId ? eq(jobRuns.repositoryId, req.query.repositoryId) : undefined,
          ),
        )
        .orderBy(desc(jobRuns.createdAt))
        .limit(req.query.limit);
      return { data: rows.map(jobRunDto) };
    },
  );

  app.get(
    '/jobs/:id',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 200: apiSuccessSchema(jobRunSchema) },
      },
    },
    async (req) => {
      const learner = await currentLearner(db, req);
      return { data: jobRunDto(await ownedJob(learner.projectId, req.params.id)) };
    },
  );

  app.post(
    '/jobs/:id/retry',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 202: apiSuccessSchema(jobRunSchema) },
      },
    },
    async (req, reply) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const failed = await ownedJob(learner.projectId, req.params.id);
      if (failed.status !== 'failed')
        throw new AppError(ErrorCode.CONFLICT, 'Only failed jobs can be retried.');
      const { job } = await enqueueJob(db, {
        kind: failed.kind,
        projectId: failed.projectId,
        repositoryId: failed.repositoryId,
        dedupeKey: failed.dedupeKey,
        payload: failed.payload,
        retryOf: failed.id,
      });
      return reply.status(202).send({ data: jobRunDto(job) });
    },
  );

  app.get('/events', { logLevel: 'warn' }, async (req, reply) => {
    const learner = await currentLearner(db, req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': req.id,
    });
    res.write('retry: 3000\n\n');
    streams.add(res);
    const unsubscribe = events.subscribe(learner.projectId, ({ job }) => {
      res.write(`event: job\ndata: ${JSON.stringify({ type: 'job', job })}\n\n`);
    });
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), heartbeatMs);
    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(res);
    };
    req.raw.once('close', cleanup);
    res.once('close', cleanup);
  });
};
