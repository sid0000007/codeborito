import { loadWorkspaceEnv } from '@app/shared/node';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseConnection, pingDatabase, users } from '../../src';

// Requires `pnpm infra:up` and `pnpm db:migrate`.
describe('database (integration)', () => {
  let connection: DatabaseConnection;

  beforeAll(() => {
    loadWorkspaceEnv();
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set; create the root .env first.');
    connection = createDatabase(url, { maxConnections: 1, applicationName: 'db-integration-test' });
  });

  afterAll(async () => {
    await connection?.close();
  });

  it('connects and executes a query', async () => {
    await expect(pingDatabase(connection.db)).resolves.toBeUndefined();
  });

  it('has the migrated users table', async () => {
    // postgres-js returns rows as an array (raw results differ between drivers).
    const rows = (await connection.db.execute(
      sql`select to_regclass('public.users')::text as "table"`,
    )) as unknown as { table: string | null }[];
    expect(rows[0]?.table).toBe('users');
  });

  it('round-trips a user through the ORM mapping (rolled back)', async () => {
    const rollback = new Error('rollback');

    await expect(
      connection.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({ githubUserId: 987654321, login: 'octocat-test' })
          .returning();

        expect(created?.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(created?.createdAt).toBeInstanceOf(Date);

        const found = await tx.select().from(users).where(eq(users.githubUserId, 987654321));
        expect(found).toHaveLength(1);
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    const after = await connection.db.select().from(users).where(eq(users.githubUserId, 987654321));
    expect(after).toHaveLength(0);
  });
});
