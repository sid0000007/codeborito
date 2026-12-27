import { lectures, lessons, mediaAssets, repositories, type Database } from '@app/db';
import { AppError, ErrorCode } from '@app/shared';
import { type MediaStorage, parseRange } from '@app/video/storage';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentLearner } from '../auth/session';

export interface MediaModuleOptions {
  db: Database;
  storage: MediaStorage;
}

/** Public path of a stored asset; same-origin for the web app (it proxies /api). */
export const mediaUrl = (assetId: string) => `/api/v1/media/${assetId}`;

/**
 * Lesson media, owner-scoped and streamed from storage. Supports single byte ranges so the
 * browser can seek in videos without downloading them whole.
 */
export const mediaRoutes: FastifyPluginAsyncZod<MediaModuleOptions> = async (
  app,
  { db, storage },
) => {
  app.get('/media/:id', { schema: { params: z.object({ id: z.uuid() }) } }, async (req, reply) => {
    const learner = await currentLearner(db, req);
    const [asset] = await db
      .select({
        storageKey: mediaAssets.storageKey,
        storage: mediaAssets.storage,
        contentType: mediaAssets.contentType,
        bytes: mediaAssets.bytes,
        updatedAt: mediaAssets.updatedAt,
      })
      .from(mediaAssets)
      .innerJoin(lectures, eq(lectures.id, mediaAssets.lectureId))
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .innerJoin(repositories, eq(repositories.id, lessons.repositoryId))
      .where(and(eq(mediaAssets.id, req.params.id), eq(repositories.projectId, learner.projectId)));
    if (!asset || asset.storage !== storage.kind)
      throw new AppError(ErrorCode.NOT_FOUND, 'Media not found.');

    const range = parseRange(req.headers.range, asset.bytes);
    if (range === 'unsatisfiable')
      return reply.status(416).header('content-range', `bytes */${asset.bytes}`).send();
    const object = await storage.get(asset.storageKey, range);
    if (!object) throw new AppError(ErrorCode.NOT_FOUND, 'Media not found.');
    reply
      .header('content-type', asset.contentType)
      .header('accept-ranges', 'bytes')
      .header('content-length', object.range.end - object.range.start + 1)
      // Keys are never reused (a re-recording gets new keys and a new asset row version).
      .header('cache-control', 'private, max-age=3600')
      .header('last-modified', asset.updatedAt.toUTCString())
      .header('x-content-type-options', 'nosniff');
    if (range)
      reply
        .status(206)
        .header('content-range', `bytes ${object.range.start}-${object.range.end}/${object.size}`);
    return reply.send(object.body);
  });
};
