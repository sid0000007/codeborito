import {
  enqueueJob,
  githubAccounts,
  githubInstallations,
  projectInstallations,
  projects,
  repositories,
  repositoryConfiguration,
  sessions,
  syncDedupeKey,
  users,
  type Database,
} from '@app/db';
import {
  callbackUrl,
  digest,
  nonce,
  openToken,
  sealToken,
  type Gateway,
  type Settings,
} from '@app/github';
import { apiSuccessSchema, githubWorkspaceSchema, AppError, ErrorCode } from '@app/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { webhookRoutes } from './webhook';
import { authCookieOptions } from '../auth/session';

export interface GitHubModule {
  db: Database;
  settings: Settings;
  remote: Gateway;
}
const denied = () =>
  new AppError(ErrorCode.FORBIDDEN, 'This installation or repository is not accessible.');
const sessionAge = 8 * 60 * 60;

export const githubRoutes: FastifyPluginAsyncZod<{ integration?: GitHubModule }> = async (
  app,
  opts,
) => {
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
  });
  const mod = opts.integration;
  if (!mod) {
    const unavailable = async () => {
      throw new AppError(
        ErrorCode.SERVICE_UNAVAILABLE,
        'GitHub App is not configured. See the GitHub setup in README.',
      );
    };
    for (const prefix of ['/auth', '/github', '/webhooks'])
      for (const path of [prefix, `${prefix}/*`]) app.all(path, unavailable);
    app.post('/repositories', unavailable);
    return;
  }
  const { db, settings, remote } = mod;
  const cookieOptions = authCookieOptions(settings.WEB_ORIGIN);
  const key = Buffer.from(settings.GITHUB_TOKEN_KEY, 'hex');
  const ui = `${settings.WEB_ORIGIN}/repositories`;
  async function principal(req: FastifyRequest) {
    const session = req.cookies.elp_session;
    if (session) {
      const [row] = await db
        .select({
          userId: users.id,
          login: users.login,
          projectId: projects.id,
          credential: githubAccounts.encryptedToken,
        })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .innerJoin(projects, eq(projects.ownerId, users.id))
        .innerJoin(githubAccounts, eq(githubAccounts.userId, users.id))
        .where(and(eq(sessions.tokenHash, digest(session)), gt(sessions.expiresAt, new Date())));
      if (row) return { ...row, token: openToken(row.credential, key, row.userId) };
    }
    throw new AppError(ErrorCode.UNAUTHORIZED, 'Sign in with GitHub to continue.');
  }
  function sameOrigin(req: FastifyRequest) {
    if (req.headers.origin !== settings.WEB_ORIGIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Unexpected request origin.');
  }
  app.get('/auth/github/login', async (_req, reply) => {
    const verifier = nonce(),
      state = nonce();
    const params = new URLSearchParams({
      client_id: settings.GITHUB_CLIENT_ID,
      redirect_uri: callbackUrl(settings),
      state,
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    });
    return reply
      .setCookie('elp_oauth', `${verifier}.${state}`, { ...cookieOptions, maxAge: 600 })
      .redirect(`https://github.com/login/oauth/authorize?${params}`);
  });
  app.get(
    '/auth/github/callback',
    {
      logLevel: 'warn',
      schema: {
        querystring: z.object({ code: z.string().optional(), state: z.string().optional() }),
      },
    },
    async (req, reply) => {
      const [verifier, expected] = (req.cookies.elp_oauth ?? '').split('.');
      reply
        .clearCookie('elp_oauth', cookieOptions)
        .header('referrer-policy', 'no-referrer')
        .header('cache-control', 'no-store');
      if (!verifier || !expected || expected !== req.query.state || !req.query.code)
        return reply.redirect(`${ui}?connection=failed`);
      async function authorize(code: string, challenge: string) {
        const token = await remote.exchange(code, challenge);
        return { token, identity: await remote.identity(token) };
      }
      let authorization;
      try {
        authorization = await authorize(req.query.code, verifier);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        req.log.warn({ code: error.code }, 'GitHub sign-in failed');
        return reply.redirect(`${ui}?connection=failed`);
      }
      const { token, identity } = authorization;
      const session = nonce();
      await db.transaction(async (tx) => {
        const profile = { login: identity.login, avatarUrl: identity.avatar_url };
        const [user] = await tx
          .insert(users)
          .values({ githubUserId: identity.id, ...profile })
          .onConflictDoUpdate({ target: users.githubUserId, set: profile })
          .returning({ id: users.id });
        if (!user) throw new Error('GitHub user not persisted');
        const encryptedToken = sealToken(token, key, user.id);
        await tx
          .insert(githubAccounts)
          .values({ userId: user.id, encryptedToken })
          .onConflictDoUpdate({ target: githubAccounts.userId, set: { encryptedToken } });
        await tx
          .insert(projects)
          .values({ ownerId: user.id, name: 'My learning project' })
          .onConflictDoNothing();
        await tx.insert(sessions).values({
          userId: user.id,
          tokenHash: digest(session),
          expiresAt: new Date(Date.now() + sessionAge * 1000),
        });
      });
      return reply
        .setCookie('elp_session', session, { ...cookieOptions, maxAge: sessionAge })
        .redirect(ui);
    },
  );
  app.post('/auth/logout', async (req, reply) => {
    sameOrigin(req);
    if (req.cookies.elp_session)
      await db.delete(sessions).where(eq(sessions.tokenHash, digest(req.cookies.elp_session)));
    return reply.clearCookie('elp_session', cookieOptions).send({ data: { signedOut: true } });
  });
  app.get(
    '/github/workspace',
    { schema: { response: { 200: apiSuccessSchema(githubWorkspaceSchema) } } },
    async (req) => {
      const p = await principal(req);
      const installations = await remote.installations(p.token);
      const linked = await db
        .select()
        .from(projectInstallations)
        .innerJoin(
          githubInstallations,
          eq(githubInstallations.id, projectInstallations.installationId),
        )
        .where(eq(projectInstallations.projectId, p.projectId));
      const active = installations.filter((i) => !i.suspended);
      const selected = await db
        .select({ githubId: repositories.githubId, installationId: repositories.installationId })
        .from(repositories)
        .innerJoin(
          repositoryConfiguration,
          eq(repositoryConfiguration.repositoryId, repositories.id),
        )
        .where(
          and(
            eq(repositories.projectId, p.projectId),
            eq(repositoryConfiguration.monitoringEnabled, true),
          ),
        );
      const groups = await Promise.all(
        active.map(async (i) => ({
          installationId: i.id,
          repos: (await remote.repositories(p.token, i)).map((r) => ({
            ...r,
            selected: selected.some((s) => s.installationId === i.id && s.githubId === r.githubId),
          })),
        })),
      );
      return {
        data: {
          login: p.login,
          projectId: p.projectId,
          installUrl: `https://github.com/apps/${settings.GITHUB_APP_SLUG}/installations/new`,
          installations: [
            ...installations.map((i) => ({
              id: i.id,
              login: i.login,
              status: i.suspended ? ('suspended' as const) : ('active' as const),
            })),
            ...linked
              .filter((l) => !installations.some((i) => i.id === l.github_installations.id))
              .map((l) => ({
                id: l.github_installations.id,
                login: l.github_installations.login,
                status: 'unavailable' as const,
              })),
          ],
          groups,
        },
      };
    },
  );
  app.post(
    '/repositories',
    {
      schema: {
        body: z
          .object({
            installationId: z.number().int().positive(),
            githubId: z.number().int().positive(),
            selected: z.boolean(),
          })
          .strict(),
      },
    },
    async (req) => {
      sameOrigin(req);
      const p = await principal(req);
      const { installationId, githubId, selected } = req.body;
      const installation = (await remote.installations(p.token)).find(
        (i) => i.id === installationId && !i.suspended,
      );
      if (!installation) throw denied();
      const repo = (await remote.repositories(p.token, installation)).find(
        (r) => r.githubId === githubId,
      );
      if (!repo) throw denied();
      await db.transaction(async (tx) => {
        const inst = {
          accountId: installation.accountId,
          login: installation.login,
          status: 'active' as const,
        };
        await tx
          .insert(githubInstallations)
          .values({ id: installationId, ...inst })
          .onConflictDoUpdate({
            target: githubInstallations.id,
            set: inst,
            setWhere: and(
              eq(githubInstallations.accountId, inst.accountId),
              eq(githubInstallations.status, 'active'),
            ),
          });
        const [verified] = await tx
          .select()
          .from(githubInstallations)
          .where(
            and(
              eq(githubInstallations.id, installationId),
              eq(githubInstallations.accountId, inst.accountId),
              eq(githubInstallations.status, 'active'),
            ),
          );
        if (!verified) throw denied();
        await tx
          .insert(projectInstallations)
          .values({ projectId: p.projectId, installationId })
          .onConflictDoNothing();
        const [r] = await tx
          .insert(repositories)
          .values({ projectId: p.projectId, installationId, ...repo })
          .onConflictDoUpdate({
            target: [repositories.projectId, repositories.githubId],
            set: { installationId, ...repo },
          })
          .returning({ id: repositories.id });
        if (!r) throw new Error('Repository not persisted');
        await tx
          .insert(repositoryConfiguration)
          .values({ repositoryId: r.id, monitoringEnabled: selected })
          .onConflictDoUpdate({
            target: repositoryConfiguration.repositoryId,
            set: { monitoringEnabled: selected },
          });
        // Selecting a repository starts its first sync; analysis follows automatically.
        if (selected)
          await enqueueJob(tx, {
            kind: 'repo.sync',
            projectId: p.projectId,
            repositoryId: r.id,
            dedupeKey: syncDedupeKey(r.id),
            payload: { reason: 'selected' },
          });
      });
      return { data: { selected } };
    },
  );
  await app.register(webhookRoutes, { db, settings });
};
