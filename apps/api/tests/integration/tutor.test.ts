import { randomInt } from 'node:crypto';
import { fakeChatStreamer, LlmError } from '@app/ai-engine';
import {
  concepts,
  createDatabase,
  type Database,
  githubInstallations,
  knowledgeChunks,
  lectures,
  lessons,
  llmUsage,
  phaseDefinitions,
  projects,
  ragIndexes,
  repositories,
  repositoryConfiguration,
  repositorySnapshots,
  sessions,
  tutorMessages,
  users,
} from '@app/db';
import { digest, nonce } from '@app/github';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import type { TutorModule } from '../../src/modules/tutor/tutor.routes';

const WEB_ORIGIN = 'http://localhost:3000';
const hub = { subscribe: () => () => {}, close: async () => {} };

/** Parses a server-sent event body into [event, data] pairs. */
function events(body: string): [string, unknown][] {
  return body
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? '';
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? 'null';
      return [event, JSON.parse(data)];
    });
}

it('answers in a stream with citations that always name real code or lessons', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const base = 9_400_000_000 + randomInt(1_000_000);
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        const db = tx as unknown as Database;
        async function learner(offset: number) {
          const [user] = await db
            .insert(users)
            .values({ githubUserId: base + offset, login: `t${offset}` })
            .returning();
          const [project] = await db
            .insert(projects)
            .values({ ownerId: user!.id, name: 'p' })
            .returning();
          const token = nonce();
          await db.insert(sessions).values({
            userId: user!.id,
            tokenHash: digest(token),
            expiresAt: new Date(Date.now() + 60_000),
          });
          return { userId: user!.id, projectId: project!.id, token };
        }
        const owner = await learner(1);
        const stranger = await learner(2);
        await db
          .insert(githubInstallations)
          .values({ id: base, accountId: base, login: 'fixture', status: 'active' });
        const [repo] = await db
          .insert(repositories)
          .values({
            projectId: owner.projectId,
            installationId: base,
            githubId: base,
            fullName: 'fixture/tutor',
            defaultBranch: 'main',
            isPrivate: false,
          })
          .returning();
        await db
          .insert(repositoryConfiguration)
          .values({ repositoryId: repo!.id, monitoringEnabled: true });
        const [snapshot] = await db
          .insert(repositorySnapshots)
          .values({
            repositoryId: repo!.id,
            commitSha: 'd'.repeat(40),
            ref: 'main',
            committedAt: new Date(),
            fileCount: 2,
            totalBytes: 10,
          })
          .returning();
        const [index] = await db
          .insert(ragIndexes)
          .values({
            repositoryId: repo!.id,
            snapshotId: snapshot!.id,
            chunkerVersion: 1,
            status: 'succeeded',
            chunks: 3,
            embedded: 0,
          })
          .returning();
        const chunk = (path: string, startLine: number, content: string) => ({
          indexId: index!.id,
          repositoryId: repo!.id,
          sourceKind: 'code' as const,
          path,
          startLine,
          endLine: startLine + content.split('\n').length - 1,
          language: 'TypeScript',
          content,
          contentHash: digest(path + content),
        });
        await db
          .insert(knowledgeChunks)
          .values([
            chunk(
              'src/routes/todos.ts',
              3,
              'export const todosRouter = Router();\ntodosRouter.get("/todos", listTodos);\ntodosRouter.post("/todos", validate(todoSchema), createTodo);',
            ),
            chunk('src/app.ts', 1, 'const app = express();\napp.use("/api", todosRouter);'),
            chunk('src/db.ts', 1, 'export const pool = new Pool({ connectionString });'),
          ]);
        await db
          .insert(phaseDefinitions)
          .values({
            key: 'api',
            name: 'HTTP API',
            ordinal: 3,
            description: 'Routes.',
            signalKinds: ['http.route'],
          })
          .onConflictDoNothing();
        await db
          .insert(concepts)
          .values({
            key: 'http-routing',
            name: 'HTTP routing',
            phaseKey: 'api',
            description: 'Routes.',
            signalKinds: ['http.route'],
          })
          .onConflictDoNothing();
        const [lesson] = await db
          .insert(lessons)
          .values({
            repositoryId: repo!.id,
            conceptKey: 'http-routing',
            phaseKey: 'api',
            ordinal: 1,
            reason: 'Used in your code.',
          })
          .returning();
        await db.insert(lectures).values({
          lessonId: lesson!.id,
          snapshotId: snapshot!.id,
          version: 1,
          status: 'succeeded',
          promptVersion: 1,
          finishedAt: new Date(),
          spec: {
            summary: 'Routers map HTTP routes to handlers.',
            sections: [{ heading: 'Routers', body: 'A router groups todos routes.' }],
            takeaways: ['Mount routers on the app.'],
          },
        });

        // Cites sources by whatever ids retrieval gave them, plus one id it was never given.
        const idOf = (system: string, path: string) =>
          new RegExp(`\\[(S\\d+)\\] ${path} lines`).exec(system)?.[1] ?? 'none';
        let firstAnswer = '';
        const answers: Parameters<typeof fakeChatStreamer>[0] = [
          (req) =>
            (firstAnswer = `Todo routes are declared on a router [${idOf(req.system, 'src/routes/todos.ts')}] and mounted in the express app [${idOf(req.system, 'src/app.ts')}]. Your lesson covers this [L1]. Line 99 does magic [S9].`),
          'I could not find that in the sources.',
          new LlmError('LLM provider error 503', true),
        ];
        const chat = fakeChatStreamer(answers);
        const tutor: TutorModule = { chat, embedder: null, dailyBudgetUsd: 1 };
        const make = (t?: TutorModule) =>
          buildApp({
            version: 'test',
            healthChecks: {},
            logger: createLogger({ service: 'tutor-test', level: 'silent', pretty: false }),
            learning: { db, events: hub, webOrigin: WEB_ORIGIN, tutor: t },
          });
        const app = await make(tutor);
        const disabled = await make(undefined);
        const call = (
          method: 'GET' | 'POST' | 'DELETE',
          path: string,
          token = owner.token,
          body?: object,
          origin = WEB_ORIGIN,
          on = app,
        ) =>
          on.inject({
            method,
            url: `/api/v1${path}`,
            cookies: { elp_session: token },
            headers: { origin },
            ...(body && { payload: body }),
          });
        try {
          expect(
            (await call('GET', `/repositories/${repo!.id}/conversations`)).json().data,
          ).toEqual({ conversations: [], enabled: true });
          expect(
            (
              await call(
                'GET',
                `/repositories/${repo!.id}/conversations`,
                owner.token,
                undefined,
                WEB_ORIGIN,
                disabled,
              )
            ).json().data.enabled,
          ).toBe(false);
          const created = await call(
            'POST',
            `/repositories/${repo!.id}/conversations`,
            owner.token,
            {},
          );
          expect(created.statusCode).toBe(201);
          const convo = created.json().data.id as string;

          // A streamed, cited answer.
          const ask = await call('POST', `/conversations/${convo}/messages`, owner.token, {
            content: 'How are the todo routes mounted in the express app?',
          });
          expect(ask.statusCode).toBe(200);
          expect(ask.headers['content-type']).toContain('text/event-stream');
          const stream = events(ask.body);
          expect(stream[0]![0]).toBe('user');
          const deltas = stream
            .filter(([e]) => e === 'delta')
            .map(([, d]) => (d as { text: string }).text)
            .join('');
          expect(deltas).toBe(firstAnswer);
          const [doneEvent, done] = stream.at(-1)! as [
            string,
            {
              content: string;
              citations: { id: string; path?: string; lessonId?: string }[];
              status: string;
            },
          ];
          expect(doneEvent).toBe('done');
          expect(done.status).toBe('complete');
          expect(done.content).not.toContain('[S9]');
          // Ids depend on retrieval order, so match by what they point at.
          expect(done.citations).toHaveLength(3);
          expect(done.citations).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                kind: 'code',
                path: 'src/routes/todos.ts',
                startLine: 3,
                endLine: 5,
              }),
              expect.objectContaining({
                kind: 'code',
                path: 'src/app.ts',
                startLine: 1,
                endLine: 2,
              }),
              expect.objectContaining({
                id: 'L1',
                kind: 'lesson',
                lessonId: lesson!.id,
                title: 'HTTP routing',
              }),
            ]),
          );
          // The prompt carried the retrieved code and the lesson, and the question.
          const prompt = chat.requests[0]!;
          expect(prompt.system).toContain('src/routes/todos.ts lines 3-5');
          expect(prompt.system).toContain('[L1] Lesson "HTTP routing"');
          expect(prompt.messages.at(-1)).toEqual({
            role: 'user',
            content: 'How are the todo routes mounted in the express app?',
          });

          // An uncited answer is stored as such; history is sent on the next question.
          const second = events(
            (
              await call('POST', `/conversations/${convo}/messages`, owner.token, {
                content: 'And who wrote the database layer?',
              })
            ).body,
          );
          expect(second.at(-1)![1]).toMatchObject({ status: 'complete', citations: [] });
          expect(chat.requests[1]!.messages.map((m) => m.role)).toEqual([
            'user',
            'assistant',
            'user',
          ]);

          // A provider failure ends the stream with an error and a failed message.
          const failed = events(
            (
              await call('POST', `/conversations/${convo}/messages`, owner.token, {
                content: 'One more?',
              })
            ).body,
          );
          expect(failed.at(-1)).toEqual([
            'error',
            { code: 'LLM_ERROR', message: 'LLM provider error 503' },
          ]);

          const detail = (await call('GET', `/conversations/${convo}`)).json().data;
          expect(detail.conversation).toMatchObject({
            title: 'How are the todo routes mounted in the express app?',
            messages: 6,
          });
          expect(
            detail.messages.map((m: { role: string; status: string }) => `${m.role}:${m.status}`),
          ).toEqual([
            'user:complete',
            'assistant:complete',
            'user:complete',
            'assistant:complete',
            'user:complete',
            'assistant:failed',
          ]);

          // Acceptance: every stored citation names a chunk of the index or a lesson of the repo.
          const stored = await db
            .select()
            .from(tutorMessages)
            .where(eq(tutorMessages.role, 'assistant'));
          for (const m of stored.filter((x) => x.conversationId === convo))
            for (const c of m.citations) {
              if (c.kind === 'code') {
                const [hit] = await db
                  .select()
                  .from(knowledgeChunks)
                  .where(
                    and(
                      eq(knowledgeChunks.indexId, index!.id),
                      eq(knowledgeChunks.path, c.path),
                      eq(knowledgeChunks.startLine, c.startLine),
                      eq(knowledgeChunks.endLine, c.endLine),
                    ),
                  );
                expect(hit, `${c.id} ${c.path}`).toBeTruthy();
              } else
                expect(
                  (await db.select().from(lessons).where(eq(lessons.id, c.lessonId))).length,
                ).toBe(1);
            }
          const usage = await db.select().from(llmUsage).where(eq(llmUsage.repositoryId, repo!.id));
          expect(usage.map((u) => `${u.purpose}:${u.status}`)).toEqual([
            'tutor.answer:ok',
            'tutor.answer:ok',
            'tutor.answer:error',
          ]);

          // Guards: one answer at a time, origin, disabled tutor, other learners, validation.
          await db
            .insert(tutorMessages)
            .values({ conversationId: convo, role: 'assistant', content: '', status: 'streaming' });
          expect(
            (await call('POST', `/conversations/${convo}/messages`, owner.token, { content: 'q' }))
              .statusCode,
          ).toBe(409);
          expect(
            (
              await call(
                'POST',
                `/conversations/${convo}/messages`,
                owner.token,
                { content: 'q' },
                'https://evil.example',
              )
            ).statusCode,
          ).toBe(403);
          expect(
            (
              await call(
                'POST',
                `/conversations/${convo}/messages`,
                owner.token,
                { content: 'q' },
                WEB_ORIGIN,
                disabled,
              )
            ).statusCode,
          ).toBe(503);
          expect(
            (
              await call('POST', `/conversations/${convo}/messages`, owner.token, {
                content: 'x'.repeat(2001),
              })
            ).statusCode,
          ).toBe(400);
          for (const [method, path] of [
            ['GET', `/conversations/${convo}`],
            ['POST', `/conversations/${convo}/messages`],
            ['DELETE', `/conversations/${convo}`],
            ['GET', `/repositories/${repo!.id}/conversations`],
          ] as const)
            expect(
              (
                await call(
                  method,
                  path,
                  stranger.token,
                  method === 'POST' ? { content: 'q' } : undefined,
                )
              ).statusCode,
              `${method} ${path}`,
            ).toBe(404);
          // A reply abandoned long ago no longer blocks the conversation.
          await db
            .update(tutorMessages)
            .set({ createdAt: new Date(Date.now() - 10 * 60_000) })
            .where(
              and(eq(tutorMessages.conversationId, convo), eq(tutorMessages.status, 'streaming')),
            );
          const healed = (await call('GET', `/conversations/${convo}`)).json().data.messages as {
            status: string;
            error: string | null;
          }[];
          expect(healed.filter((m) => m.status === 'streaming')).toEqual([]);
          expect(healed.filter((m) => m.error === 'The answer was interrupted.')).toHaveLength(1);
          expect(
            (
              await call(
                'POST',
                `/conversations/${convo}/messages`,
                owner.token,
                { content: 'q' },
                WEB_ORIGIN,
                disabled,
              )
            ).statusCode,
          ).toBe(503);
          expect((await call('DELETE', `/conversations/${convo}`)).statusCode).toBe(204);
          expect((await call('GET', `/conversations/${convo}`)).statusCode).toBe(404);
        } finally {
          await app.close();
          await disabled.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await conn.close();
  }
});
