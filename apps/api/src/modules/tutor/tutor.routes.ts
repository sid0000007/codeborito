import {
  budgetSources,
  buildTutorPrompt,
  type ChatStreamer,
  conversationTitle,
  type EmbeddingProvider,
  extractCitations,
  LlmError,
  rankLessons,
  TUTOR_PROMPT_VERSION,
  type TutorSource,
} from '@app/ai-engine';
import {
  concepts,
  lectures,
  lessons,
  llmUsage,
  ragIndexes,
  repositories,
  repositorySnapshots,
  searchChunks,
  tutorConversations,
  tutorMessages,
  type Database,
} from '@app/db';
import {
  apiSuccessSchema,
  AppError,
  askSchema,
  conversationDetailSchema,
  conversationListSchema,
  conversationSummarySchema,
  createConversationSchema,
  ErrorCode,
} from '@app/shared';
import { and, asc, count, desc, eq, gt, lt, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { assertSameOrigin, currentLearner } from '../auth/session';

export interface TutorModule {
  chat: ChatStreamer;
  embedder: EmbeddingProvider | null;
  dailyBudgetUsd: number;
  /** Per-project share of the budget (rolling 24 hours). */
  projectDailyBudgetUsd?: number;
}

export interface TutorRoutesOptions {
  db: Database;
  webOrigin: string;
  /** Absent when no LLM key is configured: the tutor reports itself disabled. */
  tutor?: TutorModule;
}

const idParams = z.object({ id: z.uuid() });
const DEFAULT_TITLE = 'New conversation';
/** A reply still "streaming" after this long is treated as abandoned. */
const STALE_STREAM_MS = 3 * 60_000;
const CODE_SOURCES = 6;
const LESSON_SOURCES = 2;

type Message = typeof tutorMessages.$inferSelect;
const messageDto = (m: Message) => ({
  id: m.id,
  role: m.role,
  content: m.content,
  citations: m.citations,
  status: m.status,
  error: m.error,
  createdAt: m.createdAt.toISOString(),
});

/** Conversations with the tutor: grounded in the repository's index and its lessons. */
export const tutorRoutes: FastifyPluginAsyncZod<TutorRoutesOptions> = async (
  app,
  { db, webOrigin, tutor },
) => {
  async function ownedRepository(projectId: string, id: string) {
    const [repo] = await db
      .select({
        id: repositories.id,
        fullName: repositories.fullName,
        projectId: repositories.projectId,
      })
      .from(repositories)
      .where(and(eq(repositories.id, id), eq(repositories.projectId, projectId)));
    if (!repo) throw new AppError(ErrorCode.NOT_FOUND, 'Repository not found.');
    return repo;
  }

  async function ownedConversation(learner: { userId: string; projectId: string }, id: string) {
    const [row] = await db
      .select({
        conversation: tutorConversations,
        repo: { id: repositories.id, fullName: repositories.fullName },
      })
      .from(tutorConversations)
      .innerJoin(repositories, eq(repositories.id, tutorConversations.repositoryId))
      .where(
        and(
          eq(tutorConversations.id, id),
          eq(tutorConversations.userId, learner.userId),
          eq(repositories.projectId, learner.projectId),
        ),
      );
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Conversation not found.');
    return row;
  }

  const summary = (c: typeof tutorConversations.$inferSelect, messages: number) => ({
    id: c.id,
    repositoryId: c.repositoryId,
    title: c.title,
    messages,
    updatedAt: c.updatedAt.toISOString(),
  });

  app.get(
    '/repositories/:id/conversations',
    { schema: { params: idParams, response: { 200: apiSuccessSchema(conversationListSchema) } } },
    async (req) => {
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      const rows = await db
        .select({ conversation: tutorConversations, messages: count(tutorMessages.id) })
        .from(tutorConversations)
        .leftJoin(tutorMessages, eq(tutorMessages.conversationId, tutorConversations.id))
        .where(
          and(
            eq(tutorConversations.repositoryId, repo.id),
            eq(tutorConversations.userId, learner.userId),
          ),
        )
        .groupBy(tutorConversations.id)
        .orderBy(desc(tutorConversations.updatedAt))
        .limit(50);
      return {
        data: {
          conversations: rows.map((r) => summary(r.conversation, r.messages)),
          enabled: Boolean(tutor),
        },
      };
    },
  );

  app.post(
    '/repositories/:id/conversations',
    {
      schema: {
        params: idParams,
        body: createConversationSchema,
        response: { 201: apiSuccessSchema(conversationSummarySchema) },
      },
    },
    async (req, reply) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      const [created] = await db
        .insert(tutorConversations)
        .values({
          repositoryId: repo.id,
          userId: learner.userId,
          title: req.body.title ?? DEFAULT_TITLE,
        })
        .returning();
      return reply.status(201).send({ data: summary(created!, 0) });
    },
  );

  app.get(
    '/conversations/:id',
    { schema: { params: idParams, response: { 200: apiSuccessSchema(conversationDetailSchema) } } },
    async (req) => {
      const learner = await currentLearner(db, req);
      const { conversation, repo } = await ownedConversation(learner, req.params.id);
      // An answer still "streaming" long after it started was interrupted (e.g. an API restart).
      await db
        .update(tutorMessages)
        .set({ status: 'failed', error: 'The answer was interrupted.', updatedAt: new Date() })
        .where(
          and(
            eq(tutorMessages.conversationId, conversation.id),
            eq(tutorMessages.status, 'streaming'),
            lt(tutorMessages.createdAt, new Date(Date.now() - STALE_STREAM_MS)),
          ),
        );
      const messages = await db
        .select()
        .from(tutorMessages)
        .where(eq(tutorMessages.conversationId, conversation.id))
        .orderBy(asc(tutorMessages.createdAt), asc(tutorMessages.role));
      return {
        data: {
          conversation: summary(conversation, messages.length),
          repository: repo,
          messages: messages.map(messageDto),
        },
      };
    },
  );

  app.delete('/conversations/:id', { schema: { params: idParams } }, async (req, reply) => {
    assertSameOrigin(req, webOrigin);
    const learner = await currentLearner(db, req);
    const { conversation } = await ownedConversation(learner, req.params.id);
    await db.delete(tutorConversations).where(eq(tutorConversations.id, conversation.id));
    return reply.status(204).send();
  });

  async function spentLastDay(projectId?: string): Promise<number> {
    const recent = gt(llmUsage.createdAt, sql`now() - interval '1 day'`);
    const [row] = await db
      .select({ usd: sql<string>`coalesce(sum(${llmUsage.costUsd}), 0)` })
      .from(llmUsage)
      .where(projectId ? and(recent, eq(llmUsage.projectId, projectId)) : recent);
    return Number(row?.usd ?? 0);
  }

  /** Code excerpts from the newest index plus the most relevant generated lessons. */
  async function gatherSources(
    repo: { id: string; projectId: string },
    question: string,
    record: (
      row: Omit<typeof llmUsage.$inferInsert, 'projectId' | 'repositoryId'>,
    ) => Promise<void>,
  ): Promise<TutorSource[]> {
    const [index] = await db
      .select({ id: ragIndexes.id, embeddingModel: ragIndexes.embeddingModel })
      .from(ragIndexes)
      .innerJoin(repositorySnapshots, eq(repositorySnapshots.id, ragIndexes.snapshotId))
      .where(and(eq(ragIndexes.repositoryId, repo.id), eq(ragIndexes.status, 'succeeded')))
      .orderBy(desc(repositorySnapshots.createdAt))
      .limit(1);
    const sources: TutorSource[] = [];
    if (index) {
      let vector: number[] | null = null;
      if (tutor?.embedder && index.embeddingModel === tutor.embedder.model) {
        try {
          const res = await tutor.embedder.embed([question]);
          vector = res.vectors[0] ?? null;
          await record({
            purpose: 'tutor.embed',
            provider: tutor.embedder.name,
            model: res.model,
            status: 'ok',
            inputTokens: res.inputTokens,
            costUsd: res.costUsd,
          });
        } catch {
          vector = null; // full-text search still works
        }
      }
      const hits = await searchChunks(db, {
        indexId: index.id,
        text: question,
        vector,
        limit: CODE_SOURCES,
      });
      hits.forEach((h, i) =>
        sources.push({
          id: `S${i + 1}`,
          kind: 'code',
          path: h.path,
          startLine: h.startLine,
          endLine: h.endLine,
          language: h.language,
          content: h.content,
        }),
      );
    }
    const latest = await db
      .selectDistinctOn([lectures.lessonId], {
        lessonId: lectures.lessonId,
        spec: lectures.spec,
        title: concepts.name,
      })
      .from(lectures)
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .innerJoin(concepts, eq(concepts.key, lessons.conceptKey))
      .where(
        and(
          eq(lessons.repositoryId, repo.id),
          eq(lessons.status, 'active'),
          eq(lectures.status, 'succeeded'),
        ),
      )
      .orderBy(lectures.lessonId, desc(lectures.version));
    const lessonTexts = latest.map((l) => {
      const spec = (l.spec ?? {}) as {
        summary?: string;
        sections?: { heading: string; body: string }[];
        takeaways?: string[];
      };
      const text = [
        spec.summary ?? '',
        ...(spec.sections ?? []).map((s) => `${s.heading}: ${s.body}`),
        ...(spec.takeaways ?? []).map((t) => `- ${t}`),
      ]
        .join('\n')
        .slice(0, 2500);
      return { lessonId: l.lessonId, title: l.title, text };
    });
    rankLessons(question, lessonTexts, LESSON_SOURCES).forEach((l, i) =>
      sources.push({
        id: `L${i + 1}`,
        kind: 'lesson',
        lessonId: l.lessonId,
        title: l.title,
        content: l.text,
      }),
    );
    return budgetSources(sources);
  }

  app.post(
    '/conversations/:id/messages',
    { schema: { params: idParams, body: askSchema } },
    async (req, reply) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const { conversation, repo } = await ownedConversation(learner, req.params.id);
      if (!tutor)
        throw new AppError(
          ErrorCode.SERVICE_UNAVAILABLE,
          'The tutor needs OPENROUTER_API_KEY on the server.',
        );
      const [busy] = await db
        .select({ id: tutorMessages.id })
        .from(tutorMessages)
        .where(
          and(
            eq(tutorMessages.conversationId, conversation.id),
            eq(tutorMessages.status, 'streaming'),
            gt(tutorMessages.createdAt, new Date(Date.now() - STALE_STREAM_MS)),
          ),
        )
        .limit(1);
      if (busy)
        throw new AppError(
          ErrorCode.CONFLICT,
          'The tutor is still answering in this conversation.',
        );
      if (
        (await spentLastDay()) >= tutor.dailyBudgetUsd ||
        (tutor.projectDailyBudgetUsd !== undefined &&
          (await spentLastDay(learner.projectId)) >= tutor.projectDailyBudgetUsd)
      )
        throw new AppError(
          ErrorCode.RATE_LIMITED,
          'The daily LLM budget is spent; try again tomorrow.',
        );

      const question = req.body.content;
      const repoScope = { id: repo.id, projectId: learner.projectId };
      const record = (row: Omit<typeof llmUsage.$inferInsert, 'projectId' | 'repositoryId'>) =>
        db
          .insert(llmUsage)
          .values({ ...row, projectId: repoScope.projectId, repositoryId: repoScope.id })
          .then(() => undefined);
      const history = (
        await db
          .select({ role: tutorMessages.role, content: tutorMessages.content })
          .from(tutorMessages)
          .where(
            and(
              eq(tutorMessages.conversationId, conversation.id),
              eq(tutorMessages.status, 'complete'),
            ),
          )
          .orderBy(desc(tutorMessages.createdAt))
          .limit(6)
      ).reverse();
      const sources = await gatherSources(repoScope, question, record);

      const [userMessage, answer] = await db.transaction(async (tx) => {
        const now = Date.now();
        const [u] = await tx
          .insert(tutorMessages)
          .values({
            conversationId: conversation.id,
            role: 'user',
            content: question,
            status: 'complete',
            createdAt: new Date(now),
          })
          .returning();
        const [a] = await tx
          .insert(tutorMessages)
          .values({
            conversationId: conversation.id,
            role: 'assistant',
            content: '',
            status: 'streaming',
            model: tutor.chat.model,
            promptVersion: TUTOR_PROMPT_VERSION,
            createdAt: new Date(now + 1),
          })
          .returning();
        await tx
          .update(tutorConversations)
          .set({
            updatedAt: new Date(),
            ...(conversation.title === DEFAULT_TITLE && { title: conversationTitle(question) }),
          })
          .where(eq(tutorConversations.id, conversation.id));
        return [u!, a!];
      });

      // From here on the response is a server-sent event stream.
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      const send = (event: string, data: unknown) => {
        if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      send('user', messageDto(userMessage));

      const prompt = buildTutorPrompt({ repository: repo.fullName, question, history, sources });
      try {
        const out = await tutor.chat.stream(
          {
            purpose: 'tutor.answer',
            system: prompt.system,
            messages: prompt.messages,
            maxTokens: 1500,
            signal: abort.signal,
          },
          (text) => send('delta', { text }),
        );
        const { text, citations } = extractCitations(out.text, sources);
        const [saved] = await db
          .update(tutorMessages)
          .set({
            content: text,
            citations,
            status: 'complete',
            model: out.model,
            updatedAt: new Date(),
          })
          .where(eq(tutorMessages.id, answer.id))
          .returning();
        await record({
          purpose: 'tutor.answer',
          provider: tutor.chat.name,
          model: out.model,
          status: 'ok',
          inputTokens: out.usage.inputTokens,
          outputTokens: out.usage.outputTokens,
          costUsd: out.usage.costUsd,
          latencyMs: out.latencyMs,
        });
        send('done', messageDto(saved!));
      } catch (error) {
        const message = abort.signal.aborted
          ? 'The answer was stopped.'
          : error instanceof LlmError
            ? error.message
            : 'The tutor could not answer.';
        req.log.warn({ err: error, conversationId: conversation.id }, 'tutor answer failed');
        await db
          .update(tutorMessages)
          .set({ status: 'failed', error: message, updatedAt: new Date() })
          .where(eq(tutorMessages.id, answer.id));
        await record({
          purpose: 'tutor.answer',
          provider: tutor.chat.name,
          model: tutor.chat.model,
          status: 'error',
          inputTokens: error instanceof LlmError ? (error.usage?.inputTokens ?? 0) : 0,
          outputTokens: error instanceof LlmError ? (error.usage?.outputTokens ?? 0) : 0,
          costUsd: error instanceof LlmError ? (error.usage?.costUsd ?? null) : null,
        }).catch(() => undefined);
        send('error', { code: abort.signal.aborted ? 'ABORTED' : 'LLM_ERROR', message });
      } finally {
        res.end();
      }
    },
  );
};
