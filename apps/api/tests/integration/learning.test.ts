import { randomInt } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  diagrams,
  simulations,
  lectures,
  mediaAssets,
  lessons,
  ragIndexes,
  analysisRuns,
  conceptPrerequisites,
  concepts,
  createDatabase,
  phaseDefinitions,
  phaseDetections,
  repositoryConcepts,
  repositorySnapshots,
  githubInstallations,
  jobRuns,
  projects,
  repositories,
  repositoryConfiguration,
  sessions,
  users,
  type Database,
  type JobEventMessage,
} from '@app/db';
import { digest, nonce } from '@app/github';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { exampleSimulation } from '@app/simulation-engine';
import { buildApp } from '../../src/app';
import { filesystemStorage } from '@app/video/storage';
import type { JobEventHub, JobEventListener } from '../../src/infrastructure/job-events';

const WEB_ORIGIN = 'http://localhost:3000';

/** In-memory hub: lets the test emit events the way the Redis subscriber would. */
function fakeHub() {
  const listeners = new Map<string, Set<JobEventListener>>();
  const hub: JobEventHub = {
    subscribe(projectId, listener) {
      const set = listeners.get(projectId) ?? new Set();
      set.add(listener);
      listeners.set(projectId, set);
      return () => set.delete(listener);
    },
    close: async () => {},
  };
  const emit = (m: JobEventMessage) => listeners.get(m.projectId)?.forEach((l) => l(m));
  return { hub, emit, count: (p: string) => listeners.get(p)?.size ?? 0 };
}

it('scopes repositories, jobs, sync, retry and live events to the signed-in learner', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const base = 9_100_000_000 + randomInt(1_000_000);
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        const db = tx as unknown as Database;
        async function learner(offset: number) {
          const [user] = await db
            .insert(users)
            .values({ githubUserId: base + offset, login: `learner${offset}` })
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
          return { projectId: project!.id, cookies: { elp_session: token } };
        }
        const owner = await learner(1);
        const other = await learner(2);
        await db
          .insert(githubInstallations)
          .values({ id: base, accountId: base, login: 'fixture', status: 'active' });
        const [repo] = await db
          .insert(repositories)
          .values({
            projectId: owner.projectId,
            installationId: base,
            githubId: base,
            fullName: 'fixture/app',
            defaultBranch: 'main',
            isPrivate: false,
          })
          .returning();
        await db
          .insert(repositoryConfiguration)
          .values({ repositoryId: repo!.id, monitoringEnabled: true });

        const events = fakeHub();
        const app = await buildApp({
          version: 'test',
          healthChecks: {},
          logger: createLogger({ service: 'learning-test', level: 'silent', pretty: false }),
          learning: { db, events: events.hub, webOrigin: WEB_ORIGIN },
        });
        const url = '/api/v1';
        try {
          expect((await app.inject({ url: `${url}/repositories` })).statusCode).toBe(401);
          const listed = await app.inject({ url: `${url}/repositories`, cookies: owner.cookies });
          expect(listed.json().data).toMatchObject([
            { id: repo!.id, fullName: 'fixture/app', latestSnapshot: null, latestJob: null },
          ]);
          expect(
            (await app.inject({ url: `${url}/repositories`, cookies: other.cookies })).json().data,
          ).toEqual([]);

          const sync = (cookies: object, origin = WEB_ORIGIN) =>
            app.inject({
              method: 'POST',
              url: `${url}/repositories/${repo!.id}/sync`,
              cookies: cookies as Record<string, string>,
              headers: { origin },
            });
          expect((await sync(owner.cookies, 'https://evil.invalid')).statusCode).toBe(403);
          expect((await sync(other.cookies)).statusCode).toBe(404);
          const first = await sync(owner.cookies);
          expect(first.statusCode).toBe(202);
          expect(first.json().data).toMatchObject({ kind: 'repo.sync', status: 'pending' });
          // A second click while the sync is active returns the same job.
          expect((await sync(owner.cookies)).json().data.id).toBe(first.json().data.id);

          const jobs = await app.inject({
            url: `${url}/jobs?repositoryId=${repo!.id}`,
            cookies: owner.cookies,
          });
          expect(jobs.json().data).toHaveLength(1);
          const jobId = first.json().data.id as string;
          expect(
            (await app.inject({ url: `${url}/jobs/${jobId}`, cookies: other.cookies })).statusCode,
          ).toBe(404);

          const retry = () =>
            app.inject({
              method: 'POST',
              url: `${url}/jobs/${jobId}/retry`,
              cookies: owner.cookies,
              headers: { origin: WEB_ORIGIN },
            });
          expect((await retry()).statusCode).toBe(409);
          await db
            .update(jobRuns)
            .set({ status: 'failed', error: 'boom' })
            .where(eq(jobRuns.id, jobId));
          const retried = await retry();
          expect(retried.statusCode).toBe(202);
          expect(retried.json().data).toMatchObject({ status: 'pending', retryOf: jobId });

          const analysis = await app.inject({
            url: `${url}/repositories/${repo!.id}/analysis`,
            cookies: owner.cookies,
          });
          expect(analysis.json().data).toMatchObject({
            snapshot: null,
            analysis: null,
            recentCommits: [],
          });

          // Live events: only the owner's stream receives the owner's job events.
          const address = await app.listen({ port: 0, host: '127.0.0.1' });
          const controller = new AbortController();
          const stream = await fetch(`${address}${url}/events`, {
            headers: { cookie: `elp_session=${owner.cookies.elp_session}` },
            signal: controller.signal,
          });
          expect(stream.headers.get('content-type')).toContain('text/event-stream');
          const reader = stream.body!.getReader();
          const decoder = new TextDecoder();
          let received = '';
          while (!received.includes('retry:'))
            received += decoder.decode((await reader.read()).value);
          const job = retried.json().data;
          events.emit({ projectId: other.projectId, job: { ...job, status: 'failed' } });
          events.emit({ projectId: owner.projectId, job: { ...job, status: 'running' } });
          while (!received.includes('event: job'))
            received += decoder.decode((await reader.read()).value);
          const data = JSON.parse(received.split('data: ')[1]!.split('\n')[0]!);
          expect(data).toMatchObject({ type: 'job', job: { id: job.id, status: 'running' } });
          controller.abort();
          await new Promise((r) => setTimeout(r, 50));
          expect(events.count(owner.projectId)).toBe(0);
        } finally {
          await app.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await conn.close();
  }
});

it('serves the latest phase detection and the concepts in use, only to the owner', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const base = 9_200_000_000 + randomInt(1_000_000);
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        const db = tx as unknown as Database;
        const [user] = await db
          .insert(users)
          .values({ githubUserId: base, login: 'phases' })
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
        const [stranger] = await db
          .insert(users)
          .values({ githubUserId: base + 1, login: 'stranger' })
          .returning();
        await db.insert(projects).values({ ownerId: stranger!.id, name: 'q' });
        const strangerToken = nonce();
        await db.insert(sessions).values({
          userId: stranger!.id,
          tokenHash: digest(strangerToken),
          expiresAt: new Date(Date.now() + 60_000),
        });
        await db
          .insert(githubInstallations)
          .values({ id: base, accountId: base, login: 'fixture', status: 'active' });
        const [repo] = await db
          .insert(repositories)
          .values({
            projectId: project!.id,
            installationId: base,
            githubId: base,
            fullName: 'fixture/phases',
            defaultBranch: 'main',
            isPrivate: false,
          })
          .returning();
        await db
          .insert(repositoryConfiguration)
          .values({ repositoryId: repo!.id, monitoringEnabled: true });

        // Catalog rows (the worker seeds the full catalog; these may already exist).
        await db
          .insert(phaseDefinitions)
          .values([
            {
              key: 'api',
              name: 'HTTP API',
              ordinal: 3,
              description: 'Routes.',
              signalKinds: ['http.route'],
            },
            {
              key: 'auth',
              name: 'Authentication and security',
              ordinal: 5,
              description: 'Sign-in.',
              signalKinds: ['auth.'],
            },
          ])
          .onConflictDoNothing();
        await db
          .insert(concepts)
          .values([
            {
              key: 'http-routing',
              name: 'HTTP routing',
              phaseKey: 'api',
              description: 'Routes.',
              signalKinds: ['http.route'],
            },
            {
              key: 'sessions-cookies',
              name: 'Sessions and cookies',
              phaseKey: 'auth',
              description: 'Sessions.',
              signalKinds: ['auth.session'],
            },
            {
              key: 'auth-libraries',
              name: 'Authentication libraries',
              phaseKey: 'auth',
              description: 'Libraries.',
              signalKinds: ['auth.library'],
            },
          ])
          .onConflictDoNothing();
        await db
          .insert(conceptPrerequisites)
          .values([
            { conceptKey: 'sessions-cookies', prerequisiteKey: 'http-routing' },
            { conceptKey: 'auth-libraries', prerequisiteKey: 'sessions-cookies' },
          ])
          .onConflictDoNothing();

        const url = '/api/v1';
        const app = await buildApp({
          version: 'test',
          healthChecks: {},
          logger: createLogger({ service: 'phases-test', level: 'silent', pretty: false }),
          learning: { db, events: fakeHub().hub, webOrigin: WEB_ORIGIN },
        });
        const get = (path: string, t = token) =>
          app.inject({
            url: `${url}/repositories/${repo!.id}/${path}`,
            cookies: { elp_session: t },
          });
        try {
          expect((await get('phases')).json().data.detection).toBeNull();
          expect((await get('concepts')).json().data).toEqual({ detectionId: null, concepts: [] });

          const [snapshot] = await db
            .insert(repositorySnapshots)
            .values({
              repositoryId: repo!.id,
              commitSha: 'a'.repeat(40),
              ref: 'main',
              committedAt: new Date(),
              fileCount: 3,
              totalBytes: 10,
            })
            .returning();
          const [run] = await db
            .insert(analysisRuns)
            .values({ snapshotId: snapshot!.id, analyzerVersion: 3, status: 'succeeded' })
            .returning();
          const evidence = [{ path: 'src/auth.ts', startLine: 4, endLine: 4 }];
          const [detection] = await db
            .insert(phaseDetections)
            .values({
              repositoryId: repo!.id,
              snapshotId: snapshot!.id,
              analysisRunId: run!.id,
              detectorVersion: 1,
              status: 'succeeded',
              currentPhase: 'auth',
              method: 'llm',
              confidence: 0.8,
              rationale: 'Sessions were added.',
              finishedAt: new Date(),
              result: {
                phases: [
                  {
                    key: 'auth',
                    established: 0.7,
                    activity: 0.6,
                    status: 'current',
                    evidence,
                    commits: [{ sha: 'b'.repeat(40), subject: 'Add sessions' }],
                  },
                  {
                    key: 'api',
                    established: 0.9,
                    activity: 0.4,
                    status: 'established',
                    evidence: [],
                    commits: [],
                  },
                ],
                timeline: [
                  {
                    week: '2026-12-14',
                    commits: 2,
                    phases: { auth: 1.2, api: 0.8 },
                    dominant: 'auth',
                  },
                ],
                rules: { phase: 'auth', confidence: 0.5, margin: 0.2, rationale: 'rules' },
                llm: {
                  status: 'accepted',
                  model: 'deepseek/deepseek-v4.1-flash',
                  promptVersion: 1,
                },
                citations: [{ kind: 'code', ...evidence[0]! }],
              },
            })
            .returning();
          await db.insert(repositoryConcepts).values([
            {
              detectionId: detection!.id,
              conceptKey: 'sessions-cookies',
              confidence: 0.9,
              occurrences: 3,
              evidence,
            },
            {
              detectionId: detection!.id,
              conceptKey: 'auth-libraries',
              confidence: 0.8,
              occurrences: 1,
              evidence,
            },
          ]);

          const phases = await get('phases');
          expect(phases.statusCode).toBe(200);
          const d = phases.json().data.detection;
          expect(d).toMatchObject({
            status: 'succeeded',
            commitSha: 'a'.repeat(40),
            method: 'llm',
            confidence: 0.8,
            current: { key: 'auth', name: 'Authentication and security' },
            rulePhase: 'auth',
            llm: { status: 'accepted', model: 'deepseek/deepseek-v4.1-flash' },
            citations: [{ kind: 'code', path: 'src/auth.ts', startLine: 4, endLine: 4 }],
            timeline: [{ week: '2026-12-14', dominant: 'auth' }],
          });
          // Every catalog phase is listed in order; unscored ones are absent.
          const listed = d.phases.map((p: { key: string }) => p.key);
          expect(listed.indexOf('api')).toBeLessThan(listed.indexOf('auth'));
          expect(d.phases.find((p: { key: string }) => p.key === 'auth')).toMatchObject({
            status: 'current',
            activity: 0.6,
          });

          const conceptList = (await get('concepts')).json().data;
          expect(conceptList.detectionId).toBe(detection!.id);
          expect(conceptList.concepts).toEqual([
            expect.objectContaining({
              key: 'auth-libraries',
              phaseName: 'Authentication and security',
              prerequisites: ['sessions-cookies'],
              missingPrerequisites: [],
            }),
            expect.objectContaining({
              key: 'sessions-cookies',
              prerequisites: ['http-routing'],
              missingPrerequisites: ['http-routing'],
            }),
          ]);

          expect((await get('phases', strangerToken)).statusCode).toBe(404);
          expect((await get('concepts', strangerToken)).statusCode).toBe(404);
          expect(
            (await app.inject({ url: `${url}/repositories/${repo!.id}/phases` })).statusCode,
          ).toBe(401);
        } finally {
          await app.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await conn.close();
  }
});

it('serves lessons, starts lecture generation once, and records progress per learner', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const base = 9_300_000_000 + randomInt(1_000_000);
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        const db = tx as unknown as Database;
        async function learner(offset: number) {
          const [user] = await db
            .insert(users)
            .values({ githubUserId: base + offset, login: `l${offset}` })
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
          return { projectId: project!.id, token };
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
            fullName: 'fixture/lessons',
            defaultBranch: 'main',
            isPrivate: false,
          })
          .returning();
        await db
          .insert(repositoryConfiguration)
          .values({ repositoryId: repo!.id, monitoringEnabled: true });
        await db
          .insert(phaseDefinitions)
          .values([
            {
              key: 'api',
              name: 'HTTP API',
              ordinal: 3,
              description: 'Routes.',
              signalKinds: ['http.route'],
            },
            {
              key: 'auth',
              name: 'Authentication and security',
              ordinal: 5,
              description: 'Sign-in.',
              signalKinds: ['auth.'],
            },
            {
              key: 'delivery',
              name: 'Delivery and operations',
              ordinal: 8,
              description: 'Ops.',
              signalKinds: ['infra.'],
            },
          ])
          .onConflictDoNothing();
        await db
          .insert(concepts)
          .values([
            {
              key: 'http-routing',
              name: 'HTTP routing',
              phaseKey: 'api',
              description: 'Routes.',
              signalKinds: ['http.route'],
            },
            {
              key: 'sessions-cookies',
              name: 'Sessions and cookies',
              phaseKey: 'auth',
              description: 'Sessions.',
              signalKinds: ['auth.session'],
            },
            {
              key: 'containers',
              name: 'Containers',
              phaseKey: 'delivery',
              description: 'Docker.',
              signalKinds: ['infra.container'],
            },
          ])
          .onConflictDoNothing();
        await db
          .insert(conceptPrerequisites)
          .values({ conceptKey: 'sessions-cookies', prerequisiteKey: 'http-routing' })
          .onConflictDoNothing();
        const [snapshot] = await db
          .insert(repositorySnapshots)
          .values({
            repositoryId: repo!.id,
            commitSha: 'c'.repeat(40),
            ref: 'main',
            committedAt: new Date(),
            fileCount: 3,
            totalBytes: 10,
          })
          .returning();
        await db.insert(ragIndexes).values({
          repositoryId: repo!.id,
          snapshotId: snapshot!.id,
          chunkerVersion: 1,
          status: 'succeeded',
          embeddingModel: 'openai/text-embedding-3-small',
          chunks: 12,
          embedded: 12,
        });
        const [routing, sessionsLesson, retired] = await db
          .insert(lessons)
          .values([
            {
              repositoryId: repo!.id,
              conceptKey: 'http-routing',
              phaseKey: 'api',
              ordinal: 1,
              reason: 'Comes before Sessions and cookies, which builds on it.',
            },
            {
              repositoryId: repo!.id,
              conceptKey: 'sessions-cookies',
              phaseKey: 'auth',
              ordinal: 2,
              reason: 'Your recent work is in authentication and security.',
            },
            {
              repositoryId: repo!.id,
              conceptKey: 'containers',
              phaseKey: 'delivery',
              ordinal: 3,
              status: 'retired',
              reason: 'Used in your code.',
            },
          ])
          .returning();
        const spec = {
          title: 'Sessions here',
          summary: 'How sessions work.',
          objectives: ['a', 'b'],
          sections: [
            {
              heading: 'H',
              body: 'Body text.',
              code: {
                path: 'src/s.ts',
                startLine: 1,
                endLine: 2,
                language: 'TypeScript',
                content: 'x\ny',
                note: null,
              },
            },
          ],
          takeaways: ['t1', 't2'],
          quiz: [
            { question: 'Q?', options: ['a', 'b', 'c', 'd'], answer: 1, explanation: 'Because.' },
          ],
          sources: [{ path: 'src/s.ts', startLine: 1, endLine: 2, cited: true }],
        };
        const mediaStore = filesystemStorage(await mkdtemp(join(tmpdir(), 'media-test-')));
        const [lectureRow] = await db
          .insert(lectures)
          .values({
            lessonId: sessionsLesson!.id,
            snapshotId: snapshot!.id,
            version: 1,
            status: 'succeeded',
            spec,
            model: 'deepseek/deepseek-v4.1-flash',
            promptVersion: 1,
            finishedAt: new Date(),
          })
          .returning();
        const ref = { label: 'Session store', path: 'src/s.ts', startLine: 1, endLine: 2 };
        await db.insert(diagrams).values(
          [2, 1].map((ordinal) => ({
            lectureId: lectureRow!.id,
            ordinal,
            kind: 'flowchart' as const,
            title: `Diagram ${ordinal}`,
            caption: 'How a session is found.',
            spec: {},
            mermaidSource: 'flowchart LR\n  n_a --> n_b',
            isValid: true,
            method: 'llm' as const,
            refs: [ref],
            engineVersion: 1,
          })),
        );
        await db.insert(simulations).values({
          lectureId: lectureRow!.id,
          title: 'Reading through a cache',
          spec: { ...exampleSimulation },
          schemaVersion: 1,
          dryRunPassed: true,
          dryRuns: 6,
          method: 'llm',
          refs: [{ actor: 'api', ...ref }],
        });
        await expect(
          db.transaction((t) =>
            t.insert(simulations).values({
              lectureId: lectureRow!.id,
              title: 'x',
              spec: {},
              schemaVersion: 1,
              dryRunPassed: false,
              dryRuns: 0,
              method: 'llm',
              refs: [],
            }),
          ),
        ).rejects.toThrow();
        // The database refuses diagrams that were not verified to parse.
        await expect(
          db.transaction((t) =>
            t.insert(diagrams).values({
              lectureId: lectureRow!.id,
              ordinal: 9,
              kind: 'flowchart',
              title: 'x',
              caption: 'x',
              spec: {},
              mermaidSource: 'nope',
              isValid: false,
              method: 'llm',
              refs: [],
              engineVersion: 1,
            }),
          ),
        ).rejects.toThrow();

        const app = await buildApp({
          version: 'test',
          healthChecks: {},
          logger: createLogger({ service: 'lessons-test', level: 'silent', pretty: false }),
          learning: {
            db,
            events: fakeHub().hub,
            webOrigin: WEB_ORIGIN,
            media: { storage: mediaStore, videoEnabled: true },
          },
        });
        const url = '/api/v1';
        const call = (
          method: 'GET' | 'POST' | 'PUT',
          path: string,
          token = owner.token,
          body?: object,
          origin = WEB_ORIGIN,
        ) =>
          app.inject({
            method,
            url: `${url}${path}`,
            cookies: { elp_session: token },
            headers: { origin },
            ...(body && { payload: body }),
          });
        try {
          const list = (await call('GET', `/repositories/${repo!.id}/lessons`)).json().data;
          expect(list.index).toEqual({
            status: 'succeeded',
            chunks: 12,
            embedded: 12,
            embeddingModel: 'openai/text-embedding-3-small',
          });
          expect(list.lessons.map((l: { conceptKey: string }) => l.conceptKey)).toEqual([
            'http-routing',
            'sessions-cookies',
            'containers',
          ]);
          expect(list.lessons[1]).toMatchObject({
            title: 'Sessions and cookies',
            phase: { key: 'auth' },
            lecture: { status: 'succeeded', version: 1 },
            progress: null,
          });
          expect(list.lessons[2].status).toBe('retired');

          const detail = (await call('GET', `/lessons/${sessionsLesson!.id}`)).json().data;
          expect(detail).toMatchObject({
            repository: { id: repo!.id, fullName: 'fixture/lessons' },
            prerequisites: [{ key: 'http-routing', name: 'HTTP routing', lessonId: routing!.id }],
            lecture: {
              version: 1,
              status: 'succeeded',
              commitSha: 'c'.repeat(40),
              spec: { title: 'Sessions here' },
            },
            job: null,
            diagrams: [
              {
                ordinal: 1,
                title: 'Diagram 1',
                kind: 'flowchart',
                method: 'llm',
                mermaid: 'flowchart LR\n  n_a --> n_b',
                refs: [ref],
              },
              { ordinal: 2, title: 'Diagram 2' },
            ],
            diagramJob: null,
            simulation: {
              title: 'Reading through a cache',
              goal: exampleSimulation.goal,
              method: 'llm',
              schemaVersion: 1,
              refs: [{ actor: 'api', label: 'Session store', path: 'src/s.ts' }],
              spec: { seed: 7 },
            },
            simulationJob: null,
          });

          // Generation: refused when a lecture exists, queued once otherwise, origin-checked.
          expect((await call('POST', `/lessons/${sessionsLesson!.id}/generate`)).statusCode).toBe(
            409,
          );
          expect(
            (
              await call(
                'POST',
                `/lessons/${routing!.id}/generate`,
                owner.token,
                undefined,
                'https://evil.example',
              )
            ).statusCode,
          ).toBe(403);
          const first = await call('POST', `/lessons/${routing!.id}/generate`);
          expect(first.statusCode).toBe(202);
          expect(first.json().data).toMatchObject({
            kind: 'lecture.generate',
            status: 'pending',
            repositoryId: repo!.id,
          });
          const second = await call('POST', `/lessons/${routing!.id}/generate`);
          expect(second.json().data.id).toBe(first.json().data.id);
          expect((await call('GET', `/lessons/${routing!.id}`)).json().data.job).toMatchObject({
            id: first.json().data.id,
            status: 'pending',
          });
          expect((await call('POST', `/lessons/${sessionsLesson!.id}/regenerate`)).statusCode).toBe(
            202,
          );

          // Progress: completion is sticky and quiz scores are validated.
          const progress = (body: object) =>
            call('PUT', `/lessons/${sessionsLesson!.id}/progress`, owner.token, body);
          expect((await progress({ status: 'in_progress' })).json().data).toMatchObject({
            status: 'in_progress',
            completedAt: null,
          });
          expect(
            (await progress({ status: 'completed', quizCorrect: 3, quizTotal: 2 })).statusCode,
          ).toBe(400);
          const done = (
            await progress({ status: 'completed', quizCorrect: 1, quizTotal: 1 })
          ).json().data;
          expect(done).toMatchObject({ status: 'completed', quizCorrect: 1, quizTotal: 1 });
          expect(done.completedAt).toBeTruthy();
          expect((await progress({ status: 'in_progress' })).json().data.status).toBe('completed');
          const after = (await call('GET', `/repositories/${repo!.id}/lessons`)).json().data
            .lessons[1];
          expect(after.progress).toMatchObject({ status: 'completed', quizCorrect: 1 });

          // Another learner sees none of it.
          for (const [method, path] of [
            ['GET', `/repositories/${repo!.id}/lessons`],
            ['GET', `/lessons/${routing!.id}`],
            ['POST', `/lessons/${routing!.id}/generate`],
            ['PUT', `/lessons/${routing!.id}/progress`],
          ] as const)
            expect(
              (
                await call(
                  method,
                  path,
                  stranger.token,
                  method === 'PUT' ? { status: 'in_progress' } : undefined,
                )
              ).statusCode,
              `${method} ${path}`,
            ).toBe(404);
          expect(retired).toBeTruthy();

          // Videos: requested once per lecture, then served with byte ranges to the owner only.
          const lessonVideo = async () =>
            (await call('GET', `/lessons/${sessionsLesson!.id}`)).json().data;
          expect(await lessonVideo()).toMatchObject({
            video: null,
            videoJob: null,
            videoEnabled: true,
          });
          const requested = await call(
            'POST',
            `/lessons/${sessionsLesson!.id}/video`,
            owner.token,
            {},
          );
          expect(requested.statusCode).toBe(202);
          expect(requested.json().data).toMatchObject({
            kind: 'video.generate',
            status: 'pending',
          });
          expect((await lessonVideo()).videoJob.id).toBe(requested.json().data.id);
          expect(
            (await call('POST', `/lessons/${sessionsLesson!.id}/video`, stranger.token, {}))
              .statusCode,
          ).toBe(404);
          const bytes = Buffer.from('....ftypisom-fake-video-bytes');
          await mediaStore.put('lessons/r/l/j/lesson.mp4', bytes, 'video/mp4');
          await mediaStore.put('lessons/r/l/j/captions.vtt', Buffer.from('WEBVTT\n'), 'text/vtt');
          const [videoAsset] = await db
            .insert(mediaAssets)
            .values([
              {
                lectureId: lectureRow!.id,
                kind: 'video',
                storage: 'filesystem',
                storageKey: 'lessons/r/l/j/lesson.mp4',
                contentType: 'video/mp4',
                bytes: bytes.length,
                durationMs: 4000,
                metadata: {
                  method: 'fallback',
                  voice: 'kokoro:af_heart',
                  scenes: [
                    { index: 0, heading: 'Intro', startMs: 0, endMs: 1500 },
                    { index: 1, heading: 'Recap', startMs: 1500, endMs: 4000 },
                  ],
                },
              },
              {
                lectureId: lectureRow!.id,
                kind: 'captions',
                storage: 'filesystem',
                storageKey: 'lessons/r/l/j/captions.vtt',
                contentType: 'text/vtt',
                bytes: 7,
              },
            ])
            .returning();
          const shown = (await lessonVideo()).video;
          expect(shown).toMatchObject({
            id: videoAsset!.id,
            durationMs: 4000,
            method: 'fallback',
            thumbnailUrl: null,
            scenes: [{ heading: 'Intro' }, { heading: 'Recap' }],
          });
          expect(shown.videoUrl).toMatch(new RegExp(`^/api/v1/media/${videoAsset!.id}\\?v=\\d+$`));
          expect(shown.captionsUrl).toMatch(/^\/api\/v1\/media\//);
          expect(
            (await call('POST', `/lessons/${sessionsLesson!.id}/video`, owner.token, {}))
              .statusCode,
          ).toBe(409);
          const media = (range?: string, token: string | null = owner.token) =>
            app.inject({
              url: `${url}/media/${videoAsset!.id}`,
              ...(token && { cookies: { elp_session: token } }),
              ...(range && { headers: { range } }),
            });
          const whole = await media();
          expect(whole.statusCode).toBe(200);
          expect(whole.headers).toMatchObject({
            'content-type': 'video/mp4',
            'accept-ranges': 'bytes',
          });
          expect(whole.rawPayload.equals(bytes)).toBe(true);
          const part = await media('bytes=4-7');
          expect(part.statusCode).toBe(206);
          expect(part.headers['content-range']).toBe(`bytes 4-7/${bytes.length}`);
          expect(part.body).toBe('ftyp');
          expect((await media('bytes=999-')).statusCode).toBe(416);
          expect((await media(undefined, stranger.token)).statusCode).toBe(404);
          expect((await media(undefined, null)).statusCode).toBe(401);
        } finally {
          await app.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await conn.close();
  }
});
