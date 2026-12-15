import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, githubAccounts, webhookEvents } from '@app/db';
import { type Gateway, type Settings } from '@app/github';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { eq } from 'drizzle-orm';
import { it, expect } from 'vitest';
import { buildApp } from '../../src/app';
import push from './push.fixture.json';

it('binds selections to verified users and installations, persists signed deliveries exactly once and handles removal', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const owner = push.repository.owner.id,
    install = push.installation.id,
    repo = push.repository.id;
  const settings: Settings = {
    GITHUB_APP_ID: 1,
    GITHUB_APP_SLUG: 'fixture',
    GITHUB_CLIENT_ID: 'fixture',
    GITHUB_CLIENT_SECRET: 'fixture',
    GITHUB_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
    GITHUB_TOKEN_KEY: randomBytes(32).toString('hex'),
    WEB_ORIGIN: 'http://localhost:3000',
  };
  const remote: Gateway = {
    exchange: async (code) => `test-token-${code}`,
    identity: async (t) => ({
      id: t.endsWith('owner') ? owner : owner + 10,
      login: 'fixture',
      avatar_url: '',
    }),
    installations: async (t) =>
      t.endsWith('owner')
        ? [{ id: install, login: 'fixture', suspended: false, accountId: owner }]
        : [],
    repositories: async () => [
      {
        githubId: repo,
        fullName: push.repository.full_name,
        defaultBranch: 'main',
        isPrivate: true,
      },
    ],
  };
  try {
    await expect(
      conn.db.transaction(async (db) => {
        const app = await buildApp({
          version: 'test',
          healthChecks: {},
          logger: createLogger({ service: 'github-test', level: 'silent', pretty: false }),
          github: { db, settings, remote },
        });
        const url = '/api/v1';
        async function login(code: string) {
          const start = await app.inject({ url: `${url}/auth/github/login` });
          const state = new URL(start.headers.location!).searchParams.get('state')!;
          const cookies = { elp_oauth: start.cookies[0]!.value };
          const callback = await app.inject({
            url: `${url}/auth/github/callback?code=${code}&state=${state}`,
            cookies,
          });
          return { elp_session: callback.cookies.find((c) => c.name === 'elp_session')!.value };
        }
        const hook = (event: string, payload: object, delivery = randomUUID(), valid = true) => {
          const raw = JSON.stringify(payload, null, 2);
          return app.inject({
            method: 'POST',
            url: `${url}/webhooks/github`,
            payload: raw,
            headers: {
              'content-type': 'application/json',
              'x-github-delivery': delivery,
              'x-github-event': event,
              'x-hub-signature-256': valid
                ? 'sha256=' +
                  createHmac('sha256', settings.GITHUB_WEBHOOK_SECRET).update(raw).digest('hex')
                : 'bad',
            },
          });
        };
        try {
          const invalid = await app.inject({ url: `${url}/auth/github/callback?state=bad&code=x` });
          expect(invalid.cookies.some((c) => c.name === 'elp_session')).toBe(false);
          const cookies = await login('owner'),
            other = await login('other');
          const select = (auth: typeof cookies, id: number, origin: string = settings.WEB_ORIGIN) =>
            app.inject({
              method: 'POST',
              url: `${url}/repositories`,
              cookies: auth,
              headers: { origin },
              payload: { installationId: install, githubId: id, selected: true },
            });
          expect((await select(other, repo)).statusCode).toBe(403);
          expect((await select(cookies, repo + 1)).statusCode).toBe(403);
          expect((await select(cookies, repo, 'https://other.invalid')).statusCode).toBe(403);
          expect((await select(cookies, repo)).statusCode).toBe(200);
          const workspace = await app.inject({ url: `${url}/github/workspace`, cookies });
          expect(workspace.json().data.groups[0].repos[0]).toMatchObject({
            selected: true,
            fullName: push.repository.full_name,
          });
          expect(workspace.body).not.toContain('test-token');
          expect(
            (await db.select().from(githubAccounts)).some((a) =>
              a.encryptedToken.includes('test-token'),
            ),
          ).toBe(false);
          expect(
            (await app.inject({ url: `${url}/github/workspace`, cookies: other })).body,
          ).not.toContain(push.repository.full_name);
          const delivery = randomUUID();
          expect((await hook('push', push, delivery, false)).statusCode).toBe(401);
          expect(
            (await hook('push', { ...push, repository: { ...push.repository, owner: { id: 99 } } }))
              .statusCode,
          ).toBe(403);
          expect((await hook('push', push, delivery)).statusCode).toBe(202);
          expect((await hook('push', push, delivery)).json().data.status).toBe('duplicate');
          expect(
            await db.select().from(webhookEvents).where(eq(webhookEvents.deliveryId, delivery)),
          ).toMatchObject([{ state: 'pending', payload: push }]);
          for (const kind of ['create', 'delete', 'pull_request']) {
            expect(
              (
                await hook(kind, {
                  ...push,
                  ref: 'topic',
                  ref_type: 'branch',
                  action: 'opened',
                  pull_request: { id: 1 },
                })
              ).statusCode,
            ).toBe(202);
          }
          await hook('installation_repositories', {
            installation: { id: install, app_id: 1, account: { id: owner } },
            action: 'removed',
            repositories_removed: [{ id: repo }],
          });
          expect((await hook('push', push)).json().data.status).toBe('unmonitored');
          await hook('installation', {
            installation: { id: install, app_id: 1, account: { id: owner } },
            action: 'deleted',
          });
          expect((await select(cookies, repo)).statusCode).toBe(403);
          await hook('github_app_authorization', { action: 'revoked', sender: { id: owner } });
          expect((await app.inject({ url: `${url}/github/workspace`, cookies })).statusCode).toBe(
            401,
          );
        } finally {
          await app.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await conn.close();
  }
});
