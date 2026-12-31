import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Database, DatabaseConnection } from './client';
import * as schema from './schema';

/** The SQL migrations shipped with this package (the same ones Postgres deployments run). */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/**
 * An embedded database for the local CLI: PGlite with pgvector, stored in `dataDir` (or in
 * memory when omitted). Runs pending migrations before returning. One process at a time may
 * open a data directory.
 */
export async function createLocalDatabase(
  dataDir?: string,
  options: { migrations?: string } = {},
): Promise<DatabaseConnection & { client: PGlite }> {
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const client = await PGlite.create({ ...(dataDir && { dataDir }), extensions: { vector } });
  const db = drizzle({ client, schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder: options.migrations ?? migrationsFolder });
  return { db: db as unknown as Database, client, close: () => client.close() };
}
