import { randomInt } from 'node:crypto';
import {
  analysisRuns,
  concepts,
  conceptPrerequisites,
  createDatabase,
  diagrams,
  githubInstallations,
  lectures,
  lessons,
  phaseDefinitions,
  phaseDetections,
  projects,
  repositories,
  repositoryConcepts,
  repositoryConfiguration,
  repositorySnapshots,
  sessions,
  simulations,
  users,
} from '@app/db';
import { digest, nonce } from '@app/github';
import { exampleSimulation } from '@app/simulation-engine';
import { eq, inArray } from 'drizzle-orm';

/** What the specs need to know about the seeded learner; written to a JSON file by globalSetup. */
export interface Fixture {
  userId: string;
  installationId: number;
  githubUserId: number;
  projectId: string;
  sessionToken: string;
  login: string;
  repository: { id: string; fullName: string; githubId: number };
  phaseName: string;
  /** The lesson with a ready lecture, diagram and simulation. */
  lesson: { id: string; title: string };
  /** A second lesson without a lecture (only listed, never opened: opening it queues a job). */
  otherLesson: { title: string };
  lecture: {
    title: string;
    sectionHeading: string;
    codePath: string;
    codeLine: string;
    diagramTitle: string;
    quiz: { question: string; correct: string };
  };
}

const COMMIT = 'e2e0'.padEnd(40, 'a');

/**
 * Seeds one learner with a monitored repository that has a finished analysis, a phase detection,
 * two lessons and a ready lecture (diagram + simulation). Catalog rows (phases, concepts) are
 * shared reference data: inserted only if missing and never deleted.
 */
export async function seed(databaseUrl: string): Promise<Fixture> {
  const { db, close } = createDatabase(databaseUrl);
  // Real GitHub ids are positive; dev-login uses -1. Use a random high range that tests also avoid.
  const base = 9_700_000_000 + randomInt(1_000_000);
  try {
    return await db.transaction(async (tx) => {
      const login = `e2e-learner-${base}`;
      const [user] = await tx.insert(users).values({ githubUserId: base, login }).returning();
      const [project] = await tx
        .insert(projects)
        .values({ ownerId: user!.id, name: 'E2E' })
        .returning();
      const sessionToken = nonce();
      await tx.insert(sessions).values({
        userId: user!.id,
        tokenHash: digest(sessionToken),
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      });
      await tx
        .insert(githubInstallations)
        .values({ id: base, accountId: base, login: 'e2e-fixture', status: 'active' });
      const fullName = `e2e-fixture/shop-${base}`;
      const [repo] = await tx
        .insert(repositories)
        .values({
          projectId: project!.id,
          installationId: base,
          githubId: base,
          fullName,
          defaultBranch: 'main',
          isPrivate: false,
        })
        .returning();
      await tx
        .insert(repositoryConfiguration)
        .values({ repositoryId: repo!.id, monitoringEnabled: true });

      await tx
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
      await tx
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
        ])
        .onConflictDoNothing();
      await tx
        .insert(conceptPrerequisites)
        .values({ conceptKey: 'sessions-cookies', prerequisiteKey: 'http-routing' })
        .onConflictDoNothing();
      // The catalog may predate this suite with other wording: assert on what is stored.
      const names = new Map(
        [
          ...(await tx
            .select({ key: phaseDefinitions.key, name: phaseDefinitions.name })
            .from(phaseDefinitions)
            .where(inArray(phaseDefinitions.key, ['api', 'auth']))),
          ...(await tx
            .select({ key: concepts.key, name: concepts.name })
            .from(concepts)
            .where(inArray(concepts.key, ['http-routing', 'sessions-cookies']))),
        ].map((r) => [r.key, r.name]),
      );

      const [snapshot] = await tx
        .insert(repositorySnapshots)
        .values({
          repositoryId: repo!.id,
          commitSha: COMMIT,
          ref: 'main',
          committedAt: new Date(),
          fileCount: 3,
          totalBytes: 2048,
        })
        .returning();
      const [run] = await tx
        .insert(analysisRuns)
        .values({
          snapshotId: snapshot!.id,
          analyzerVersion: 3,
          status: 'succeeded',
          finishedAt: new Date(),
          summary: {
            analysedFiles: 3,
            skipped: {},
            languages: [{ language: 'TypeScript', files: 3, lines: 120, bytes: 2048 }],
            manifests: [],
          },
        })
        .returning();
      const evidence = [{ path: 'src/session.ts', startLine: 4, endLine: 9 }];
      const [detection] = await tx
        .insert(phaseDetections)
        .values({
          repositoryId: repo!.id,
          snapshotId: snapshot!.id,
          analysisRunId: run!.id,
          detectorVersion: 1,
          status: 'succeeded',
          currentPhase: 'auth',
          method: 'rules',
          confidence: 0.8,
          rationale: 'Sessions were added recently.',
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
            timeline: [],
            rules: { phase: 'auth', confidence: 0.8, margin: 0.3, rationale: 'rules' },
            llm: null,
            citations: [{ kind: 'code', ...evidence[0]! }],
          },
        })
        .returning();
      await tx.insert(repositoryConcepts).values({
        detectionId: detection!.id,
        conceptKey: 'sessions-cookies',
        confidence: 0.9,
        occurrences: 2,
        evidence,
      });

      const [, sessionsLesson] = await tx
        .insert(lessons)
        .values([
          {
            repositoryId: repo!.id,
            conceptKey: 'http-routing',
            phaseKey: 'api',
            detectionId: detection!.id,
            ordinal: 1,
            reason: 'Comes before Sessions and cookies, which builds on it.',
          },
          {
            repositoryId: repo!.id,
            conceptKey: 'sessions-cookies',
            phaseKey: 'auth',
            detectionId: detection!.id,
            ordinal: 2,
            reason: 'Your recent work is in authentication and security.',
          },
        ])
        .returning();

      const lecture = {
        title: 'How this app remembers who you are',
        sectionHeading: 'Looking up the session',
        codePath: 'src/session.ts',
        codeLine: 'const session = await store.get(digest(token));',
        diagramTitle: 'Finding the session for a request',
        quiz: {
          question: 'What does the server store instead of the raw session token?',
          correct: 'A hash of the token',
        },
      };
      const spec = {
        title: lecture.title,
        summary: 'Each request carries a cookie; the server looks the session up by its hash.',
        objectives: ['Explain why the cookie is `httpOnly`', 'Trace a request to its session'],
        sections: [
          {
            heading: lecture.sectionHeading,
            body: 'The handler hashes the cookie value and reads the matching row.',
            code: {
              path: lecture.codePath,
              startLine: 4,
              endLine: 6,
              language: 'TypeScript',
              content: `export async function current(token: string) {\n  ${lecture.codeLine}\n  return session ?? null;\n`,
              note: 'Only the hash is stored.',
            },
          },
        ],
        takeaways: ['Store token hashes, not tokens.', 'Expire sessions.'],
        quiz: [
          {
            question: lecture.quiz.question,
            options: ['The token itself', lecture.quiz.correct, 'The user password', 'Nothing'],
            answer: 1,
            explanation: 'A leaked table then does not leak usable tokens.',
          },
        ],
        sources: [{ path: lecture.codePath, startLine: 4, endLine: 6, cited: true }],
      };
      const [lectureRow] = await tx
        .insert(lectures)
        .values({
          lessonId: sessionsLesson!.id,
          snapshotId: snapshot!.id,
          version: 1,
          status: 'succeeded',
          spec,
          model: 'fixture',
          promptVersion: 1,
          finishedAt: new Date(),
        })
        .returning();
      const ref = { label: 'Session store', path: lecture.codePath, startLine: 4, endLine: 6 };
      await tx.insert(diagrams).values({
        lectureId: lectureRow!.id,
        ordinal: 1,
        kind: 'flowchart',
        title: lecture.diagramTitle,
        caption: 'The cookie is hashed, then looked up.',
        spec: {},
        mermaidSource: 'flowchart LR\n  n_a["Cookie"] --> n_b["Session row"]',
        isValid: true,
        method: 'llm',
        refs: [ref],
        engineVersion: 1,
      });
      await tx.insert(simulations).values({
        lectureId: lectureRow!.id,
        title: exampleSimulation.title,
        spec: { ...exampleSimulation },
        schemaVersion: 1,
        dryRunPassed: true,
        dryRuns: 6,
        method: 'llm',
        refs: [{ actor: 'api', ...ref }],
      });

      return {
        userId: user!.id,
        installationId: base,
        githubUserId: base,
        projectId: project!.id,
        sessionToken,
        login,
        repository: { id: repo!.id, fullName, githubId: base },
        phaseName: names.get('auth')!,
        lesson: { id: sessionsLesson!.id, title: names.get('sessions-cookies')! },
        otherLesson: { title: names.get('http-routing')! },
        lecture,
      } satisfies Fixture;
    });
  } finally {
    await close();
  }
}

/** Deletes the seeded learner; projects, repositories and everything below cascade. */
export async function cleanup(
  databaseUrl: string,
  fixture: Pick<Fixture, 'userId' | 'installationId'>,
) {
  const { db, close } = createDatabase(databaseUrl);
  try {
    await db.transaction(async (tx) => {
      await tx.delete(users).where(eq(users.id, fixture.userId));
      await tx
        .delete(githubInstallations)
        .where(eq(githubInstallations.id, fixture.installationId));
    });
  } finally {
    await close();
  }
}
