import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { users } from './users';

const userRef = () =>
  uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const ghId = () => bigint({ mode: 'number' });

export const githubAccounts = pgTable('github_accounts', {
  userId: userRef().primaryKey(),
  encryptedToken: text().notNull(),
  ...timestamps,
});
export const sessions = pgTable('sessions', {
  tokenHash: text().primaryKey(),
  userId: userRef(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});
export const projects = pgTable('projects', {
  id: uuid().primaryKey().defaultRandom(),
  ownerId: userRef().unique('projects_owner_unique'),
  name: text().notNull(),
  ...timestamps,
});
export const githubInstallations = pgTable('github_installations', {
  id: ghId().primaryKey(),
  accountId: ghId().notNull(),
  login: text().notNull(),
  status: text({ enum: ['active', 'suspended', 'deleted'] }).notNull(),
  ...timestamps,
});
export const projectInstallations = pgTable(
  'project_installations',
  {
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    installationId: ghId()
      .notNull()
      .references(() => githubInstallations.id),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.installationId] })],
);
export const repositories = pgTable(
  'repositories',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    installationId: ghId()
      .notNull()
      .references(() => githubInstallations.id),
    githubId: ghId().notNull(),
    fullName: text().notNull(),
    defaultBranch: text().notNull(),
    isPrivate: boolean().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('repositories_project_github_unique').on(t.projectId, t.githubId),
    index('repositories_installation_lookup').on(t.installationId, t.githubId),
  ],
);
export const repositoryConfiguration = pgTable('repository_configuration', {
  repositoryId: uuid()
    .primaryKey()
    .references(() => repositories.id, { onDelete: 'cascade' }),
  monitoringEnabled: boolean().notNull().default(true),
  /** When the worker last asked GitHub for the default branch head (polling, Phase 10). */
  lastPolledAt: timestamp({ withTimezone: true }),
  /** The head commit seen then; a different head queues a sync. */
  lastRemoteSha: text(),
  ...timestamps,
});

// The inbox doubles as a transactional outbox: no Redis write is required to acknowledge GitHub.
export const webhookEvents = pgTable(
  'github_webhook_events',
  {
    deliveryId: text().primaryKey(),
    event: text().notNull(),
    installationId: ghId(),
    githubRepoId: ghId(),
    payload: jsonb().notNull(),
    state: text({ enum: ['pending', 'queued', 'handled'] }).notNull(),
    attempts: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [index('github_webhook_pending').on(t.state, t.createdAt)],
);
