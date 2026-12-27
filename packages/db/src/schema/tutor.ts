import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { repositories } from './github';
import { users } from './users';

export type StoredCitation =
  | { id: string; kind: 'code'; path: string; startLine: number; endLine: number }
  | { id: string; kind: 'lesson'; lessonId: string; title: string };

/** A learner's conversation with the tutor about one repository. */
export const tutorConversations = pgTable(
  'tutor_conversations',
  {
    id: uuid().primaryKey().defaultRandom(),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    ...timestamps,
  },
  (t) => [index('tutor_conversations_owner').on(t.userId, t.repositoryId, t.updatedAt)],
);

export const tutorMessages = pgTable(
  'tutor_messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid()
      .notNull()
      .references(() => tutorConversations.id, { onDelete: 'cascade' }),
    role: text({ enum: ['user', 'assistant'] }).notNull(),
    content: text().notNull(),
    /** Only sources the tutor was given; unknown markers are removed before storing. */
    citations: jsonb()
      .$type<StoredCitation[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text({ enum: ['streaming', 'complete', 'failed'] }).notNull(),
    error: text(),
    model: text(),
    promptVersion: integer(),
    ...timestamps,
  },
  (t) => [index('tutor_messages_conversation').on(t.conversationId, t.createdAt)],
);
