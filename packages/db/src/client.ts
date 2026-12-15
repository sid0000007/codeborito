import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseConnection {
  db: Database;
  close: () => Promise<void>;
}

export interface CreateDatabaseOptions {
  /** Pool size. Defaults to 10. */
  maxConnections?: number;
  /** Shown in pg_stat_activity, useful to tell api and worker connections apart. */
  applicationName?: string;
  connectTimeoutSeconds?: number;
}

/** Creates a pooled connection. Connections are opened lazily on first query. */
export function createDatabase(
  url: string,
  options: CreateDatabaseOptions = {},
): DatabaseConnection {
  const client = postgres(url, {
    max: options.maxConnections ?? 10,
    connect_timeout: options.connectTimeoutSeconds ?? 5,
    connection: { application_name: options.applicationName ?? 'learning-platform' },
    onnotice: () => {},
  });

  const db = drizzle({ client, schema, casing: 'snake_case' });

  return {
    db,
    close: () => client.end({ timeout: 5 }),
  };
}

/** Throws if the database cannot execute a trivial query. */
export async function pingDatabase(db: Database): Promise<void> {
  await db.execute(sql`select 1`);
}
