import {
  enqueueJob,
  githubInstallations,
  projects,
  repositories,
  repositoryConfiguration,
  sessions,
  syncDedupeKey,
  users,
  type Database,
} from '@app/db';
import { digest, nonce } from '@app/github';
import { AppError, ErrorCode } from '@app/shared';
import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authCookieOptions, SESSION_COOKIE } from './session';

export interface DevLoginOptions {
  db: Database;
  webOrigin: string;
  /** Looks up a public repository (tests replace it). */
  fetchImpl?: typeof fetch;
}

/** Placeholder identity and installation for local demos; never real GitHub ids (those are > 0). */
const DEMO_USER_ID = -1;
const DEMO_INSTALLATION_ID = -1;
const SESSION_AGE = 8 * 60 * 60;

/**
 * Local-development sign-in without a GitHub App: signs in a demo learner and connects one
 * public repository. Registered only when DEV_LOGIN_ENABLED=true outside production.
 */
export const devLoginRoutes: FastifyPluginAsyncZod<DevLoginOptions> = async (
  app,
  { db, webOrigin, fetchImpl = fetch },
) => {
  app.get(
    '/auth/dev-login',
    {
      schema: {
        querystring: z.object({
          repo: z
            .string()
            .regex(/^[\w.-]+\/[\w.-]+$/, 'use owner/name')
            .default('expressjs/express'),
        }),
      },
    },
    async (req, reply) => {
      const res = await fetchImpl(`https://api.github.com/repos/${req.query.repo}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'local-dev-login' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok)
        throw new AppError(
          ErrorCode.NOT_FOUND,
          `Public repository ${req.query.repo} not found on GitHub.`,
        );
      const gh = (await res.json()) as {
        id: number;
        full_name: string;
        default_branch: string;
        private: boolean;
      };
      if (gh.private)
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Demo sign-in works with public repositories only.',
        );

      const token = nonce();
      const repositoryId = await db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ githubUserId: DEMO_USER_ID, login: 'demo-learner' })
          .onConflictDoUpdate({ target: users.githubUserId, set: { updatedAt: sql`now()` } })
          .returning();
        const [project] = await tx
          .insert(projects)
          .values({ ownerId: user!.id, name: 'Demo' })
          .onConflictDoUpdate({ target: projects.ownerId, set: { updatedAt: sql`now()` } })
          .returning();
        await tx
          .insert(githubInstallations)
          .values({
            id: DEMO_INSTALLATION_ID,
            accountId: DEMO_INSTALLATION_ID,
            login: 'local-demo',
            status: 'active',
          })
          .onConflictDoUpdate({ target: githubInstallations.id, set: { status: 'active' } });
        const [repo] = await tx
          .insert(repositories)
          .values({
            projectId: project!.id,
            installationId: DEMO_INSTALLATION_ID,
            githubId: gh.id,
            fullName: gh.full_name,
            defaultBranch: gh.default_branch,
            isPrivate: false,
          })
          .onConflictDoUpdate({
            target: [repositories.projectId, repositories.githubId],
            set: { fullName: gh.full_name, defaultBranch: gh.default_branch },
          })
          .returning();
        await tx
          .insert(repositoryConfiguration)
          .values({ repositoryId: repo!.id, monitoringEnabled: true })
          .onConflictDoUpdate({
            target: repositoryConfiguration.repositoryId,
            set: { monitoringEnabled: true },
          });
        await enqueueJob(tx, {
          kind: 'repo.sync',
          projectId: project!.id,
          repositoryId: repo!.id,
          dedupeKey: syncDedupeKey(repo!.id),
          payload: { reason: 'dev-login' },
        });
        await tx.insert(sessions).values({
          userId: user!.id,
          tokenHash: digest(token),
          expiresAt: new Date(Date.now() + SESSION_AGE * 1000),
        });
        return repo!.id;
      });
      return reply
        .setCookie(SESSION_COOKIE, token, { ...authCookieOptions(webOrigin), maxAge: SESSION_AGE })
        .redirect(`${webOrigin}/repositories/${repositoryId}`);
    },
  );
};
