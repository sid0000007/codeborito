import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseConnection } from './client';
import { createLocalDatabase } from './local';
import { searchChunks } from './retrieval';
import {
  githubInstallations,
  knowledgeChunks,
  projects,
  ragIndexes,
  repositories,
  repositorySnapshots,
  users,
} from './schema';

/** The local CLI's database: every migration and the hybrid search run on PGlite as on Postgres. */
describe('local database (PGlite)', () => {
  let conn: DatabaseConnection;
  beforeAll(async () => {
    conn = await createLocalDatabase(); // in memory
  }, 60_000);
  afterAll(() => conn.close());

  it('runs hybrid (full-text + pgvector) search over indexed chunks', async () => {
    const { db } = conn;
    const [user] = await db.insert(users).values({ githubUserId: 1, login: 'local' }).returning();
    const [project] = await db
      .insert(projects)
      .values({ ownerId: user!.id, name: 'local' })
      .returning();
    await db
      .insert(githubInstallations)
      .values({ id: 1, accountId: 1, login: 'local', status: 'active' });
    const [repo] = await db
      .insert(repositories)
      .values({
        projectId: project!.id,
        installationId: 1,
        githubId: 1,
        fullName: 'local/app',
        defaultBranch: 'main',
        isPrivate: true,
      })
      .returning();
    const [snapshot] = await db
      .insert(repositorySnapshots)
      .values({
        repositoryId: repo!.id,
        commitSha: 'a'.repeat(40),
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
      })
      .returning();
    const unit = (i: number) => Array.from({ length: 1536 }, (_, j) => (j === i ? 1 : 0));
    await db.insert(knowledgeChunks).values([
      {
        indexId: index!.id,
        repositoryId: repo!.id,
        path: 'src/auth.ts',
        startLine: 1,
        endLine: 3,
        content: 'export function requireUser(token) { verifyJwt(token) }',
        contentHash: 'h1',
        embedding: unit(0),
        embeddingModel: 'm',
      },
      {
        indexId: index!.id,
        repositoryId: repo!.id,
        path: 'src/queue.ts',
        startLine: 1,
        endLine: 2,
        content: 'export const emailQueue = new Queue("email")',
        contentHash: 'h2',
        embedding: unit(1),
        embeddingModel: 'm',
      },
    ]);

    const text = await searchChunks(db, {
      indexId: index!.id,
      text: 'require user token',
      mode: 'text',
    });
    expect(text.map((h) => h.path)).toEqual(['src/auth.ts']);
    const near = await searchChunks(db, {
      indexId: index!.id,
      text: '',
      vector: unit(1),
      mode: 'vector',
    });
    expect(near[0]!.path).toBe('src/queue.ts');
    const hybrid = await searchChunks(db, {
      indexId: index!.id,
      text: 'email queue',
      vector: unit(1),
    });
    expect(hybrid[0]!.path).toBe('src/queue.ts');
  });

  it('rolls back transactions', async () => {
    const { db } = conn;
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(users).values({ githubUserId: 2, login: 'gone' });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await db.select().from(users).where(eq(users.login, 'gone'))).toEqual([]);
  });
});
