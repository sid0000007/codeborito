import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  fakeLlmProvider,
  hashingEmbeddings,
  type LlmProvider,
  retrievalMetrics,
} from '@app/ai-engine';
import { parseMermaid } from '@app/diagram-engine';
import { dryRun, exampleSimulation } from '@app/simulation-engine';
import {
  analysisRuns,
  commits,
  knowledgeChunks,
  diagrams,
  simulations,
  lectures,
  lessons,
  llmUsage,
  mediaAssets,
  ragIndexes,
  searchChunks,
  phaseDetections,
  repositoryConcepts,
  createDatabase,
  detectedSignals,
  detectedTechnologies,
  enqueueJob,
  githubInstallations,
  jobRuns,
  projects,
  repositories,
  repositoryConfiguration,
  repositorySnapshots,
  snapshotFiles,
  syncDedupeKey,
  users,
  type DatabaseConnection,
} from '@app/db';
import { createLogger, findWorkspaceRoot, loadWorkspaceEnv } from '@app/shared/node';
import type { Job } from 'bullmq';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type JobHandler, trackedProcessor } from '../../src/jobs/runtime';
import { seedCatalog } from '../../src/processors/catalog';
import { repoAnalyzeHandler } from '../../src/processors/repo-analyze';
import { diagramGenerateHandler } from '../../src/processors/diagram-generate';
import { simulationGenerateHandler } from '../../src/processors/simulation-generate';
import { videoGenerateHandler } from '../../src/processors/video-generate';
import { pollRepositories } from '../../src/jobs/poller';
import { s3Storage } from '@app/video/storage';
import { toneTts } from '@app/video/tts';
import { type Readable } from 'node:stream';
import { lectureGenerateHandler } from '../../src/processors/lecture-generate';
import { repoDetectHandler } from '../../src/processors/repo-detect';
import { repoIndexHandler } from '../../src/processors/repo-index';
import { repoSyncHandler } from '../../src/processors/repo-sync';
import type { RepositoryAccessDeps } from '../../src/processors/repository-access';

const logger = createLogger({ service: 'pipeline-test', level: 'silent', pretty: false });
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
  }).toString();

let conn: DatabaseConnection;
let root: string;
let origin: string;
let repositoryId: string;
let projectId: string;
let userId: string;
const installationId = 9_000_000_000 + randomInt(1_000_000);
const events: string[] = [];
let detectJobId: string;
let indexJobId: string;

/** Runs one job run through the same lifecycle wrapper BullMQ uses. */
async function runJob(jobRunId: string, handler: JobHandler, attemptsMade = 0) {
  const process = trackedProcessor(
    { db: conn.db, logger, events: { publish: async (_c, m) => events.push(m) } },
    handler,
  );
  const job = {
    data: { jobRunId },
    attemptsMade,
    opts: { attempts: 3 },
    updateProgress: async () => {},
  } as unknown as Job<{ jobRunId: string }>;
  return process(job);
}

const jobRun = async (id: string) =>
  (await conn.db.select().from(jobRuns).where(eq(jobRuns.id, id)))[0]!;

beforeAll(async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  conn = createDatabase(process.env.DATABASE_URL);
  root = await mkdtemp(join(tmpdir(), 'codeborito-pipeline-'));
  origin = join(root, 'origin');
  const fixture = resolve(findWorkspaceRoot()!, 'packages/ai-engine/fixtures/node-api');
  await cp(fixture, origin, { recursive: true });
  git(origin, 'init', '--quiet', '--initial-branch=main');
  git(origin, 'add', '.');
  git(origin, 'commit', '--quiet', '-m', 'Add todo API with queue and auth');

  const [user] = await conn.db
    .insert(users)
    .values({ githubUserId: installationId, login: 'pipeline-fixture' })
    .returning();
  userId = user!.id;
  const [project] = await conn.db
    .insert(projects)
    .values({ ownerId: userId, name: 'fixture' })
    .returning();
  projectId = project!.id;
  await conn.db
    .insert(githubInstallations)
    .values({ id: installationId, accountId: installationId, login: 'fixture', status: 'active' });
  const [repo] = await conn.db
    .insert(repositories)
    .values({
      projectId,
      installationId,
      githubId: installationId,
      fullName: 'fixture/node-api',
      defaultBranch: 'main',
      isPrivate: true,
    })
    .returning();
  repositoryId = repo!.id;
  await conn.db.insert(repositoryConfiguration).values({ repositoryId, monitoringEnabled: true });
  await seedCatalog(conn.db);
});

afterAll(async () => {
  if (userId) await conn.db.delete(users).where(eq(users.id, userId)); // cascades to all rows
  await conn.db.delete(githubInstallations).where(eq(githubInstallations.id, installationId));
  await conn.close();
  await rm(root, { recursive: true, force: true });
});

describe('sync → analysis pipeline', () => {
  const deps = (): RepositoryAccessDeps => ({
    db: conn.db,
    storageDir: join(root, 'storage'),
    githubApp: null,
    token: async () => 'installation-token-for-test',
    remoteUrl: () => origin,
  });

  it('syncs a snapshot, analyses it and records progress', async () => {
    const { job: sync } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    // A second request while the first is active joins it instead of queueing a duplicate.
    const again = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    expect(again).toMatchObject({ created: false, job: { id: sync.id } });

    const syncResult = await runJob(sync.id, repoSyncHandler(deps()));
    const committed = git(origin, 'ls-files').trim().split('\n').length;
    expect(syncResult).toMatchObject({ newSnapshot: true, files: committed });
    expect(await jobRun(sync.id)).toMatchObject({
      status: 'succeeded',
      progress: 100,
      attempts: 1,
    });

    const [snapshot] = await conn.db
      .select()
      .from(repositorySnapshots)
      .where(eq(repositorySnapshots.repositoryId, repositoryId));
    expect(snapshot!.commitSha).toBe(git(origin, 'rev-parse', 'HEAD').trim());
    const files = await conn.db
      .select()
      .from(snapshotFiles)
      .where(eq(snapshotFiles.snapshotId, snapshot!.id));
    expect(files.find((f) => f.path === 'certs/server.pem')?.skipReason).toBe('sensitive');
    expect(
      (await conn.db.select().from(commits).where(eq(commits.repositoryId, repositoryId)))[0],
    ).toMatchObject({ subject: 'Add todo API with queue and auth' });

    indexJobId = (syncResult as { indexJobId: string }).indexJobId;
    expect(indexJobId).toBeTruthy();
    const analyzeId = (syncResult as { analysisJobId: string }).analysisJobId;
    const analyzeResult = await runJob(analyzeId, repoAnalyzeHandler(deps()));
    expect((analyzeResult as { analysedFiles: number }).analysedFiles).toBeGreaterThan(5);
    const [run] = await conn.db
      .select()
      .from(analysisRuns)
      .where(eq(analysisRuns.snapshotId, snapshot!.id));
    expect(run!.status).toBe('succeeded');
    const technologies = await conn.db
      .select()
      .from(detectedTechnologies)
      .where(eq(detectedTechnologies.analysisRunId, run!.id));
    expect(technologies.map((t) => t.key)).toEqual(
      expect.arrayContaining(['fastify', 'drizzle', 'bullmq', 'postgresql', 'jwt', 'zod']),
    );
    const routes = await conn.db
      .select()
      .from(detectedSignals)
      .where(
        and(eq(detectedSignals.analysisRunId, run!.id), eq(detectedSignals.kind, 'http.route')),
      );
    expect(routes[0]).toMatchObject({ key: 'fastify', occurrences: 3 });
    expect(routes[0]!.evidence[0]).toEqual({ path: 'src/server.ts', startLine: 11, endLine: 11 });
    expect(run!.fileKinds?.['src/auth.ts']).toContain('auth.token');
    detectJobId = (analyzeResult as { detectionJobId: string }).detectionJobId;
    expect(detectJobId).toBeTruthy();

    // Progress was announced for the UI, scoped to the project.
    const announced = events.map(
      (e) => JSON.parse(e) as { projectId: string; job: { status: string } },
    );
    expect(announced.every((e) => e.projectId === projectId)).toBe(true);
    expect(announced.map((e) => e.job.status)).toEqual(
      expect.arrayContaining(['running', 'succeeded']),
    );
  });

  it('detects phases and concepts, letting the LLM choose among validated candidates', async () => {
    // History on top of the fixture's single commit: recent work on authentication.
    const day = 86_400_000;
    const base = Date.now();
    await conn.db.insert(commits).values(
      (
        [
          [9, 'Add users table', ['src/db/schema.ts', 'drizzle/0000_init.sql']],
          [3, 'Add JWT verification', ['src/auth.ts']],
          [2, 'Add email queue', ['src/jobs/queue.ts']],
          [1, 'Protect routes with requireUser', ['src/auth.ts', 'src/server.ts']],
        ] as const
      ).map(([days, subject, files], i) => ({
        repositoryId,
        sha: `${i}`.repeat(40),
        authorName: 'Fixture',
        authoredAt: new Date(base - days * day),
        subject,
        files: [...files],
      })),
    );
    const llm = fakeLlmProvider([
      (req) => ({
        phase: 'auth',
        confidence: 0.9,
        rationale: 'The latest commits add token checks in src/auth.ts and protect routes.',
        evidence: [/\[(C\d+)\] commit \w+ "Protect routes/.exec(req.user)![1]],
      }),
    ]);
    const detect = (provider: LlmProvider | null, budget = 1) =>
      repoDetectHandler({ ...deps(), llm: provider, llmDailyBudgetUsd: budget });

    expect(await runJob(detectJobId, detect(llm))).toMatchObject({
      phase: 'auth',
      method: 'llm',
      llm: 'accepted',
    });
    const prompt = llm.requests[0]!.user;
    expect(prompt).toContain('src/auth.ts');
    expect(prompt).not.toMatch(/server\.pem|secrets\.json|BEGIN/);

    const [detection] = await conn.db
      .select()
      .from(phaseDetections)
      .where(eq(phaseDetections.repositoryId, repositoryId));
    expect(detection).toMatchObject({
      status: 'succeeded',
      currentPhase: 'auth',
      method: 'llm',
      confidence: 0.9,
    });
    expect(detection!.result!.llm).toMatchObject({ status: 'accepted', model: 'fake-model' });
    expect(detection!.result!.citations).toEqual([
      { kind: 'commit', sha: '3'.repeat(40), subject: 'Protect routes with requireUser' },
    ]);
    expect(
      detection!.result!.phases.filter((p) => p.status === 'current').map((p) => p.key),
    ).toEqual(['auth']);
    const concepts = await conn.db
      .select()
      .from(repositoryConcepts)
      .where(eq(repositoryConcepts.detectionId, detection!.id));
    expect(concepts.map((c) => c.conceptKey)).toEqual(
      expect.arrayContaining(['token-auth', 'job-queues', 'transactions', 'migrations']),
    );
    const usage = await conn.db
      .select()
      .from(llmUsage)
      .where(eq(llmUsage.repositoryId, repositoryId));
    expect(usage).toEqual([
      expect.objectContaining({
        purpose: 'phase.adjudicate',
        provider: 'fake',
        status: 'ok',
        inputTokens: 1000,
        costUsd: 0.0001,
        jobRunId: detectJobId,
      }),
    ]);

    // A detection is computed once per analysis run and detector version.
    const { job: again } = await enqueueJob(conn.db, {
      kind: 'repo.detect',
      projectId,
      repositoryId,
      dedupeKey: `test-again:${detection!.id}`,
      payload: { analysisRunId: detection!.analysisRunId },
    });
    await runJob(again.id, detect(llm));
    expect(await jobRun(again.id)).toMatchObject({
      status: 'skipped',
      message: 'Phases are already detected.',
    });

    // An answer citing evidence it was not shown is rejected and the rules decide.
    await conn.db.delete(phaseDetections).where(eq(phaseDetections.id, detection!.id));
    const { job: rejected } = await enqueueJob(conn.db, {
      kind: 'repo.detect',
      projectId,
      repositoryId,
      dedupeKey: `test-rejected:${detection!.id}`,
      payload: { analysisRunId: detection!.analysisRunId },
    });
    const liar = fakeLlmProvider([
      { phase: 'auth', confidence: 1, rationale: 'See src/auth/oauth.ts.', evidence: ['E1'] },
    ]);
    expect(await runJob(rejected.id, detect(liar))).toMatchObject({
      method: 'rules',
      llm: 'rejected',
    });
    const [ruled] = await conn.db
      .select()
      .from(phaseDetections)
      .where(eq(phaseDetections.repositoryId, repositoryId));
    expect(ruled).toMatchObject({ method: 'rules', currentPhase: 'auth' });
    expect(ruled!.result!.llm).toMatchObject({
      status: 'rejected',
      reason: expect.stringMatching(/not in the repository|not provided|supports/),
    });
    expect(ruled!.rationale).toMatch(/recent commit work/);

    // Over the daily budget, no call is made.
    await conn.db.delete(phaseDetections).where(eq(phaseDetections.id, ruled!.id));
    const { job: capped } = await enqueueJob(conn.db, {
      kind: 'repo.detect',
      projectId,
      repositoryId,
      dedupeKey: `test-capped:${detection!.id}`,
      payload: { analysisRunId: detection!.analysisRunId },
    });
    const unused = fakeLlmProvider([]);
    expect(await runJob(capped.id, detect(unused, 0))).toMatchObject({
      method: 'rules',
      llm: 'skipped',
    });
    expect(unused.requests).toHaveLength(0);
    expect(
      await conn.db.select().from(llmUsage).where(eq(llmUsage.repositoryId, repositoryId)),
    ).toHaveLength(2);
  });

  it('plans one lesson per concept, current phase and prerequisites first', async () => {
    const planned = await conn.db
      .select()
      .from(lessons)
      .where(eq(lessons.repositoryId, repositoryId))
      .orderBy(lessons.ordinal);
    const keys = planned.map((l) => l.conceptKey);
    expect(keys).toEqual(
      expect.arrayContaining(['token-auth', 'job-queues', 'migrations', 'transactions']),
    );
    expect(keys.indexOf('http-routing')).toBeLessThan(keys.indexOf('token-auth'));
    expect(keys.indexOf('token-auth')).toBeLessThan(keys.indexOf('migrations'));
    expect(planned.every((l) => l.status === 'active')).toBe(true);
  });

  it('indexes analysed code for hybrid retrieval and measures it on an evaluation set', async () => {
    const embedder = hashingEmbeddings();
    const result = (await runJob(
      indexJobId,
      repoIndexHandler({ ...deps(), embedder, llmDailyBudgetUsd: 1 }),
    )) as { indexId: string; chunks: number; embedded: number };
    expect(result.chunks).toBeGreaterThan(8);
    expect(result.embedded).toBe(result.chunks);
    const chunks = await conn.db
      .select()
      .from(knowledgeChunks)
      .where(eq(knowledgeChunks.indexId, result.indexId));
    const paths = new Set(chunks.map((c) => c.path));
    for (const never of [
      'certs/server.pem',
      'config/secrets.json',
      'vendor/lib/index.js',
      'logo.png',
      '.env.example',
    ])
      expect(paths.has(never), never).toBe(false);
    const auth = chunks.find((c) => c.path === 'src/auth.ts')!;
    expect(auth).toMatchObject({
      startLine: 3,
      symbol: 'UnauthorizedError, requireUser',
      embeddingModel: 'hashing-v1',
    });
    expect(auth.embedding).toHaveLength(1536);
    expect(
      (await conn.db.select().from(ragIndexes).where(eq(ragIndexes.id, result.indexId)))[0],
    ).toMatchObject({
      status: 'succeeded',
      embeddingModel: 'hashing-v1',
      reused: 0,
    });

    // Retrieval evaluation: natural questions → files that answer them.
    const evaluation: [string, string[]][] = [
      ['How are bearer tokens verified?', ['src/auth.ts']],
      ['Where are the database tables defined?', ['src/db/schema.ts', 'drizzle/0000_init.sql']],
      ['How is the email sent in the background?', ['src/jobs/queue.ts']],
      ['Which HTTP endpoints create and list todos?', ['src/server.ts']],
      ['How does the app connect to Postgres?', ['src/db/client.ts']],
      ['How is the app packaged into a container image?', ['Dockerfile']],
      ['What runs on every push in CI?', ['.github/workflows/ci.yml']],
      ['Which tests cover requireUser?', ['tests/server.test.ts']],
    ];
    const metrics: Record<string, ReturnType<typeof retrievalMetrics>> = {};
    for (const mode of ['text', 'vector', 'hybrid'] as const) {
      const runs = [];
      for (const [question, relevant] of evaluation) {
        const vector = (await embedder.embed([question])).vectors[0]!;
        const hits = await searchChunks(conn.db, {
          indexId: result.indexId,
          text: question,
          vector,
          mode,
          limit: 10,
        });
        runs.push({ results: [...new Set(hits.map((h) => h.path))], relevant });
      }
      metrics[mode] = retrievalMetrics(runs, 3);
    }
    // eslint-disable-next-line no-console -- the evaluation result is reported in the test output
    console.info(
      'retrieval evaluation (hashing embedder, recall@3 / MRR):',
      JSON.stringify(metrics),
    );
    expect(metrics.hybrid!.recallAtK).toBeGreaterThanOrEqual(0.75);
    expect(metrics.hybrid!.mrr).toBeGreaterThanOrEqual(0.7);
  });

  it('generates a lecture that cites real code, versions it and records usage', async () => {
    const [lesson] = await conn.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.repositoryId, repositoryId), eq(lessons.conceptKey, 'token-auth')));
    const lectureAnswer = (req: { user: string }) => {
      const ids = [...req.user.matchAll(/^\[(S\d+)\] /gm)].map((m) => m[1]!);
      return {
        title: 'Verifying JWTs in this API',
        summary: 'requireUser in src/auth.ts checks bearer tokens before any todo route runs.',
        objectives: ['Explain token verification', 'Protect a route'],
        sections: [
          {
            heading: 'The check',
            body: 'requireUser reads the header and verifies the token signature.',
            snippet: ids[0],
            snippetNote: 'Look at the verify call.',
          },
          {
            heading: 'Where it runs',
            body: 'Each todo handler calls requireUser first, so unauthenticated requests fail early.',
            snippet: ids[1],
            snippetNote: null,
          },
          {
            heading: 'Pitfalls',
            body: 'Tokens must always be verified, never just decoded.',
            snippet: null,
            snippetNote: null,
          },
        ],
        takeaways: ['Verify, do not decode', 'Fail closed'],
        quiz: [
          {
            question: 'What does jwt.verify check?',
            options: ['The signature', 'The colour', 'The size', 'Nothing'],
            answer: 0,
            explanation: 'It checks the signature with the secret.',
          },
          {
            question: 'When is requireUser called?',
            options: ['Before handling', 'After responding', 'Never', 'At build'],
            answer: 0,
            explanation: 'Handlers call it first.',
          },
        ],
      };
    };
    const llm = fakeLlmProvider([lectureAnswer, lectureAnswer]);
    const generate = (provider: LlmProvider | null) =>
      lectureGenerateHandler({
        ...deps(),
        llm: provider,
        embedder: hashingEmbeddings(),
        llmDailyBudgetUsd: 1,
      });
    const enqueue = async (force?: boolean) =>
      (
        await enqueueJob(conn.db, {
          kind: 'lecture.generate',
          projectId,
          repositoryId,
          dedupeKey: `test-lecture:${Math.random()}`,
          payload: { lessonId: lesson!.id, ...(force && { force }) },
        })
      ).job.id;

    const first = (await runJob(await enqueue(), generate(llm))) as {
      lectureId: string;
      diagramJobId: string;
      simulationJobId: string;
      version: number;
      cited: number;
      retrieval: string;
    };
    expect(first).toMatchObject({ version: 1, cited: 2, retrieval: 'hybrid' });
    const prompt = llm.requests[0]!.user;
    expect(prompt).toMatch(/\[S1\] src\/auth\.ts lines 3-/); // the concept's evidence comes first
    expect(prompt).not.toMatch(/server\.pem|secrets\.json/);
    const [stored] = await conn.db.select().from(lectures).where(eq(lectures.lessonId, lesson!.id));
    const spec = stored!.spec as {
      sections: { code: { path: string; startLine: number; content: string } | null }[];
    };
    expect(stored).toMatchObject({
      status: 'succeeded',
      version: 1,
      model: 'fake-model',
      promptVersion: 1,
    });
    expect(spec.sections[0]!.code).toMatchObject({ path: 'src/auth.ts', startLine: 3 });
    expect(spec.sections[0]!.code!.content).toContain('jwt.verify');

    // A succeeded lecture queues its diagrams. The LLM's first answer points at a source the
    // lecture does not have, so it is repaired once; then the deterministic code map is drawn
    // without an LLM. Every stored diagram must parse.
    expect(await jobRun(first.diagramJobId)).toMatchObject({
      kind: 'diagram.generate',
      status: 'pending',
    });
    const flow = (refId: string) => ({
      diagrams: [
        {
          kind: 'flowchart',
          title: 'Checking a token',
          caption: 'The request passes the auth middleware before reaching a handler.',
          flowchart: {
            direction: 'LR',
            nodes: [
              { id: 'req', label: 'Request', shape: 'external', ref: null },
              { id: 'auth', label: 'requireAuth', shape: 'box', ref: refId },
            ],
            edges: [{ from: 'req', to: 'auth', label: 'Bearer token', style: 'solid' }],
            groups: [],
          },
          sequence: null,
          er: null,
        },
      ],
    });
    const drawLlm = fakeLlmProvider([flow('S9'), flow('S1')]);
    const draw = (provider: LlmProvider | null) =>
      diagramGenerateHandler({ ...deps(), llm: provider, llmDailyBudgetUsd: 1 });
    expect(await runJob(first.diagramJobId, draw(drawLlm))).toMatchObject({
      diagrams: ['flowchart:llm'],
      attempts: 2,
    });
    expect(drawLlm.requests[1]!.user).toContain('unknown source ref "S9"');
    const drawn = await conn.db
      .select()
      .from(diagrams)
      .where(eq(diagrams.lectureId, first.lectureId));
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({
      method: 'llm',
      isValid: true,
      promptVersion: 1,
      model: 'fake-model',
    });
    expect(drawn[0]!.refs).toEqual([
      expect.objectContaining({ label: 'requireAuth', path: 'src/auth.ts', startLine: 3 }),
    ]);
    const redraw = (
      await enqueueJob(conn.db, {
        kind: 'diagram.generate',
        projectId,
        repositoryId,
        dedupeKey: `test-diagram:${Math.random()}`,
        payload: { lectureId: first.lectureId, force: true },
      })
    ).job.id;
    expect(await runJob(redraw, draw(null))).toMatchObject({
      diagrams: ['flowchart:fallback'],
      attempts: 0,
    });
    const all = await conn.db
      .select()
      .from(diagrams)
      .where(eq(diagrams.lectureId, first.lectureId));
    expect(all.map((d) => d.method)).toEqual(['fallback']);
    for (const d of all) expect(await parseMermaid(d.mermaidSource)).toMatchObject({ ok: true });
    expect(
      (await conn.db.select().from(llmUsage).where(eq(llmUsage.purpose, 'diagram.generate')))
        .filter((u) => u.repositoryId === repositoryId)
        .map((u) => u.status),
    ).toEqual(['rejected', 'ok']);

    // The lecture also queues its simulation. A spec that loops forever fails the dry run and is
    // repaired; the stored spec passes the engine's dry run again when re-checked.
    const looping = structuredClone(exampleSimulation);
    looping.steps[5]!.when = 'true';
    const simLlm = fakeLlmProvider([looping, exampleSimulation]);
    const simulate = (provider: LlmProvider | null) =>
      simulationGenerateHandler({ ...deps(), llm: provider, llmDailyBudgetUsd: 1 });
    expect(await runJob(first.simulationJobId, simulate(simLlm))).toMatchObject({
      method: 'llm',
      attempts: 2,
      dryRuns: 6,
    });
    expect(simLlm.requests[1]!.user).toMatch(/did not finish/);
    const [sim] = await conn.db
      .select()
      .from(simulations)
      .where(eq(simulations.lectureId, first.lectureId));
    expect(sim).toMatchObject({
      method: 'llm',
      dryRunPassed: true,
      schemaVersion: 1,
      model: 'fake-model',
    });
    expect(sim!.refs.map((r) => r.path)).toEqual(['src/auth.ts', expect.any(String)]);
    expect(dryRun(sim!.spec)).toMatchObject({ ok: true });
    // A repeat is skipped; a forced run without an LLM replaces it with the code walkthrough.
    const again2 = (
      await enqueueJob(conn.db, {
        kind: 'simulation.generate',
        projectId,
        repositoryId,
        dedupeKey: `t:${Math.random()}`,
        payload: { lectureId: first.lectureId },
      })
    ).job.id;
    await runJob(again2, simulate(simLlm));
    expect(await jobRun(again2)).toMatchObject({ status: 'skipped' });
    const forced = (
      await enqueueJob(conn.db, {
        kind: 'simulation.generate',
        projectId,
        repositoryId,
        dedupeKey: `t:${Math.random()}`,
        payload: { lectureId: first.lectureId, force: true },
      })
    ).job.id;
    expect(await runJob(forced, simulate(null))).toMatchObject({ method: 'fallback', attempts: 0 });
    const storedSims = await conn.db
      .select()
      .from(simulations)
      .where(eq(simulations.lectureId, first.lectureId));
    expect(storedSims).toHaveLength(1);
    expect(dryRun(storedSims[0]!.spec)).toMatchObject({ ok: true });

    // Without force an existing lecture is kept; with force a new version is written.
    const again = await enqueue();
    await runJob(again, generate(llm));
    expect(await jobRun(again)).toMatchObject({
      status: 'skipped',
      message: 'This lesson already has a lecture.',
    });
    expect(await runJob(await enqueue(true), generate(llm))).toMatchObject({ version: 2 });

    const usage = await conn.db
      .select()
      .from(llmUsage)
      .where(eq(llmUsage.purpose, 'lecture.generate'));
    expect(usage.filter((u) => u.repositoryId === repositoryId)).toHaveLength(2);

    // Without an LLM the job fails with an actionable message and is not retried.
    const noLlm = await enqueue(true);
    await expect(runJob(noLlm, generate(null))).rejects.toThrow(/OPENROUTER_API_KEY/);
    expect(await jobRun(noLlm)).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('renders a narrated video of a lecture into S3 (Floci), in sync with its narration', async () => {
    const [lecture] = await conn.db
      .select({ id: lectures.id })
      .from(lectures)
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .where(and(eq(lessons.repositoryId, repositoryId), eq(lectures.status, 'succeeded')))
      .limit(1);
    expect(lecture).toBeDefined();
    const media = s3Storage({
      endpoint: process.env.S3_ENDPOINT || 'http://localhost:4566',
      region: 'us-east-1',
      bucket: 'pipeline-test-media',
      accessKeyId: 'test',
      secretAccessKey: 'test',
    });
    const render = (tts: ReturnType<typeof toneTts> | null) =>
      videoGenerateHandler({
        ...deps(),
        llm: null,
        llmDailyBudgetUsd: 1,
        tts,
        media,
        workDir: join(root, 'video-work'),
      });
    const enqueueVideo = async (force?: boolean) =>
      (
        await enqueueJob(conn.db, {
          kind: 'video.generate',
          projectId,
          repositoryId,
          dedupeKey: `t:${Math.random()}`,
          payload: { lectureId: lecture!.id, ...(force && { force: true }) },
        })
      ).job.id;

    const first = (await runJob(await enqueueVideo(), render(toneTts()))) as {
      videoId: string;
      durationMs: number;
      method: string;
    };
    expect(first.method).toBe('fallback');
    const assets = await conn.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.lectureId, lecture!.id));
    expect(assets.map((a) => a.kind).sort()).toEqual(['captions', 'thumbnail', 'video']);
    const video = assets.find((a) => a.kind === 'video')!;
    const meta = video.metadata as {
      scenes: { startMs: number; endMs: number }[];
      measured: { videoMs: number; audioMs: number };
    };
    // Scenes tile the video and the file's picture and sound both last as planned.
    expect(meta.scenes[0]!.startMs).toBe(0);
    expect(meta.scenes.at(-1)!.endMs).toBe(video.durationMs);
    expect(Math.abs(meta.measured.videoMs - video.durationMs!)).toBeLessThanOrEqual(70);
    expect(Math.abs(meta.measured.audioMs - video.durationMs!)).toBeLessThanOrEqual(70);
    // The object is in S3 and serves byte ranges.
    const part = await media.get(video.storageKey, { start: 4, end: 7 });
    const chunks: Buffer[] = [];
    for await (const c of part!.body as Readable) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('ftyp');
    expect(part!.size).toBe(video.bytes);
    const captions = await media.get(assets.find((a) => a.kind === 'captions')!.storageKey);
    const vtt: Buffer[] = [];
    for await (const c of captions!.body as Readable) vtt.push(c as Buffer);
    expect(Buffer.concat(vtt).toString()).toMatch(/^WEBVTT\n\n00:00:00\.000 --> /);

    // A repeat is skipped; a forced re-recording replaces the objects and deletes the old ones.
    const again = await enqueueVideo();
    await runJob(again, render(toneTts()));
    expect(await jobRun(again)).toMatchObject({ status: 'skipped' });
    await runJob(await enqueueVideo(true), render(toneTts()));
    const replaced = await conn.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.lectureId, lecture!.id));
    expect(replaced).toHaveLength(3);
    expect(replaced.find((a) => a.kind === 'video')!.storageKey).not.toBe(video.storageKey);
    expect(await media.get(video.storageKey)).toBeNull();

    // Without text-to-speech the job fails at once with an actionable message.
    const noTts = await enqueueVideo(true);
    await expect(runJob(noTts, render(null))).rejects.toThrow(/TTS_PROVIDER/);
    expect(await jobRun(noTts)).toMatchObject({ status: 'failed', attempts: 1 });
  }, 120_000);

  it('is idempotent: a repeated sync of the same commit records nothing new', async () => {
    const { job } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    expect(await runJob(job.id, repoSyncHandler(deps()))).toMatchObject({
      newSnapshot: false,
      analysisJobId: null,
      detectionJobId: null,
      indexJobId: null,
    });
    // Without a detection by the current detector (e.g. after a detector upgrade), a re-sync
    // of an analysed commit queues detection again.
    await conn.db.delete(phaseDetections).where(eq(phaseDetections.repositoryId, repositoryId));
    const { job: resync } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    const resynced = (await runJob(resync.id, repoSyncHandler(deps()))) as {
      detectionJobId: string;
    };
    expect(resynced.detectionJobId).toBeTruthy();
    expect(await jobRun(resynced.detectionJobId)).toMatchObject({
      kind: 'repo.detect',
      status: 'pending',
    });
    // BullMQ redelivering a finished job is a no-op.
    expect(await runJob(job.id, repoSyncHandler(deps()))).toEqual({ duplicate: true });
    const snapshots = await conn.db
      .select()
      .from(repositorySnapshots)
      .where(eq(repositorySnapshots.repositoryId, repositoryId));
    expect(snapshots).toHaveLength(1);
  });

  it('records retries, then failure on the last attempt', async () => {
    const broken = { ...deps(), remoteUrl: () => join(root, 'missing-origin') };
    const { job } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    await expect(runJob(job.id, repoSyncHandler(broken), 0)).rejects.toThrow('git fetch failed');
    expect(await jobRun(job.id)).toMatchObject({ status: 'retrying', attempts: 1 });
    await expect(runJob(job.id, repoSyncHandler(broken), 2)).rejects.toThrow();
    const failed = await jobRun(job.id);
    expect(failed).toMatchObject({ status: 'failed', attempts: 3 });
    expect(failed.error).toContain('git fetch failed');
    expect(failed.error).not.toContain('installation-token-for-test');
  });

  it('skips work for repositories that are no longer monitored', async () => {
    await conn.db
      .update(repositoryConfiguration)
      .set({ monitoringEnabled: false })
      .where(eq(repositoryConfiguration.repositoryId, repositoryId));
    const { job } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    await runJob(job.id, repoSyncHandler(deps()));
    expect(await jobRun(job.id)).toMatchObject({
      status: 'skipped',
      message: 'Repository monitoring is turned off.',
    });
  });

  it('re-indexes a new commit, reusing embeddings of unchanged code', async () => {
    await conn.db
      .update(repositoryConfiguration)
      .set({ monitoringEnabled: true })
      .where(eq(repositoryConfiguration.repositoryId, repositoryId));
    await writeFile(
      join(origin, 'src/auth.ts'),
      `${await readFile(join(origin, 'src/auth.ts'), 'utf8')}\nexport const AUTH_SCHEME = 'Bearer';\n`,
    );
    git(origin, 'commit', '--quiet', '-am', 'Name the auth scheme');
    const { job } = await enqueueJob(conn.db, {
      kind: 'repo.sync',
      projectId,
      repositoryId,
      dedupeKey: syncDedupeKey(repositoryId),
    });
    const sync = (await runJob(job.id, repoSyncHandler(deps()))) as {
      newSnapshot: boolean;
      indexJobId: string;
    };
    expect(sync.newSnapshot).toBe(true);
    const embedder = hashingEmbeddings();
    const result = (await runJob(
      sync.indexJobId,
      repoIndexHandler({ ...deps(), embedder, llmDailyBudgetUsd: 1 }),
    )) as {
      chunks: number;
      embedded: number;
      reused: number;
    };
    expect(result.reused).toBeGreaterThan(5);
    expect(result.embedded).toBeLessThanOrEqual(2); // only the changed auth chunk(s)
    expect(result.reused + result.embedded).toBe(result.chunks);
  });
  it('turns a push into an updated phase and new lessons without manual steps', async () => {
    const started = new Date(Date.now() - 1000);
    // Nothing new on GitHub: polling records the check and queues nothing.
    const poll = () =>
      pollRepositories({ ...deps(), logger }, { intervalMs: 0, only: [repositoryId] });
    const idle = await poll();
    expect(idle).toMatchObject({ checked: 1, queued: [], failed: 0 });

    // A push: CI is added and the auth code changes.
    await mkdir(join(origin, '.github/workflows'), { recursive: true });
    await writeFile(
      join(origin, '.github/workflows/ci.yml'),
      'name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n',
    );
    await writeFile(
      join(origin, 'src/auth.ts'),
      `${await readFile(join(origin, 'src/auth.ts'), 'utf8')}\nexport const TOKEN_TTL_SECONDS = 900;\n`,
    );
    git(origin, 'add', '.');
    git(origin, 'commit', '--quiet', '-m', 'Add CI workflow and token expiry');
    const head = git(origin, 'rev-parse', 'HEAD').trim();

    const polled = await poll();
    expect(polled.queued).toEqual([{ repositoryId, head, jobId: expect.any(String) }]);
    expect(await poll()).toMatchObject({ queued: [] }); // a sync is already queued

    // Run whatever the pipeline queues by itself (lecture writing needs an LLM: checked below).
    const handlers: Partial<Record<string, JobHandler>> = {
      'repo.sync': repoSyncHandler(deps()),
      'repo.analyze': repoAnalyzeHandler(deps()),
      'repo.detect': repoDetectHandler({ ...deps(), llm: null, llmDailyBudgetUsd: 1 }),
      'repo.index': repoIndexHandler({
        ...deps(),
        embedder: hashingEmbeddings(),
        llmDailyBudgetUsd: 1,
        lectureRefresh: { max: 5 },
      }),
    };
    const results: Record<string, Record<string, unknown>[]> = {};
    for (let round = 0; round < 10; round++) {
      const pending = await conn.db
        .select()
        .from(jobRuns)
        .where(
          and(
            eq(jobRuns.repositoryId, repositoryId),
            eq(jobRuns.status, 'pending'),
            gt(jobRuns.createdAt, started),
            inArray(jobRuns.kind, Object.keys(handlers) as (typeof jobRuns.$inferSelect.kind)[]),
          ),
        )
        .orderBy(jobRuns.createdAt);
      if (!pending.length) break;
      for (const job of pending)
        (results[job.kind] ??= []).push(await runJob(job.id, handlers[job.kind]!));
    }
    expect(Object.keys(results).sort()).toEqual([
      'repo.analyze',
      'repo.detect',
      'repo.index',
      'repo.sync',
    ]);

    // Only the changed files were analysed again.
    const analysis = results['repo.analyze']![0] as { analysedFiles: number; reusedFiles: number };
    expect(analysis.reusedFiles).toBeGreaterThan(0);
    expect(analysis.reusedFiles).toBe(analysis.analysedFiles - 1); // only src/auth.ts is read again

    // The phase detection is for the new commit, and the new concept has a lesson.
    const [snapshot] = await conn.db
      .select()
      .from(repositorySnapshots)
      .where(eq(repositorySnapshots.repositoryId, repositoryId))
      .orderBy(desc(repositorySnapshots.createdAt))
      .limit(1);
    expect(snapshot!.commitSha).toBe(head);
    const [detection] = await conn.db
      .select({
        status: phaseDetections.status,
        currentPhase: phaseDetections.currentPhase,
        snapshotId: analysisRuns.snapshotId,
      })
      .from(phaseDetections)
      .innerJoin(analysisRuns, eq(analysisRuns.id, phaseDetections.analysisRunId))
      .where(eq(phaseDetections.repositoryId, repositoryId))
      .orderBy(desc(phaseDetections.createdAt))
      .limit(1);
    expect(detection).toMatchObject({ status: 'succeeded', snapshotId: snapshot!.id });
    expect(detection!.currentPhase).toEqual(expect.any(String));
    const ci = await conn.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.repositoryId, repositoryId), eq(lessons.conceptKey, 'ci-pipelines')));
    expect(ci).toMatchObject([{ status: 'active' }]);

    // Lectures that teach the changed code were queued for rewriting.
    const refresh = await conn.db
      .select()
      .from(jobRuns)
      .where(
        and(
          eq(jobRuns.repositoryId, repositoryId),
          eq(jobRuns.kind, 'lecture.generate'),
          gt(jobRuns.createdAt, started),
        ),
      );
    expect(refresh.length).toBeGreaterThan(0);
    for (const job of refresh)
      expect(job.payload).toMatchObject({
        force: true,
        reason: 'code-changed',
        changedPaths: expect.arrayContaining(['src/auth.ts']),
      });
  });
});
