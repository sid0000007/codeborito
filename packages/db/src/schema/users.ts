import { bigint, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps } from './columns';

/**
 * A learner, identified by their GitHub account.
 * OAuth tokens and sessions are separate tables introduced in Phase 2.
 */
export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  githubUserId: bigint({ mode: 'number' }).notNull().unique('users_github_user_id_unique'),
  login: text().notNull(),
  name: text(),
  avatarUrl: text(),
  ...timestamps,
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
