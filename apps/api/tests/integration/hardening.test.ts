import { randomInt, randomUUID } from 'node:crypto';
import { createDatabase, type Database, projects, sessions, users } from '@app/db';
import { digest, nonce } from '@app/github';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { redisRateLimitStore } from '../../src/infrastructure/rate-limit-store';
import { closeRedis, createRedisClient, pingRedis } from '../../src/infrastructure/redis';
import { defaultRateLimitSettings, rateLimitPolicies } from '../../src/plugins/rate-limit';
import { API_CSP } from '../../src/plugins/security-headers';

const WEB_ORIGIN = 'http://localhost:3000';
const hub = { subscribe: () => () => {}, close: async () => {} };

it('adds security headers and enforces Redis-backed rate limits per learner and policy', async () => {
  loadWorkspaceEnv();
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
    throw new Error('Missing DATABASE_URL or REDIS_URL');
  const logger = createLogger({ service: 'hardening-test', level: 'silent', pretty: false });
  const redis = createRedisClient(process.env.REDIS_URL, logger);
  await pingRedis(redis, 3_000);
  const keyPrefix = `test:ratelimit:${randomUUID()}`;
  const conn = createDatabase(process.env.DATABASE_URL);
  const rollback = new Error('fixture rollback');
  const base = 9_700_000_000 + randomInt(1_000_000);
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        const db = tx as unknown as Database;
        async function learner(offset: number) {
          const [user] = await db
            .insert(users)
            .values({ githubUserId: base + offset, login: `h${offset}` })
            .returning();
          await db.insert(projects).values({ ownerId: user!.id, name: 'p' });
          const token = nonce();
          await db.insert(sessions).values({
            userId: user!.id,
            tokenHash: digest(token),
            expiresAt: new Date(Date.now() + 60_000),
          });
          return token;
        }
        const alice = await learner(1);
        const bob = await learner(2);

        const app = await buildApp({
          version: 'test',
          healthChecks: {},
          logger,
          learning: { db, events: hub, webOrigin: WEB_ORIGIN },
          rateLimit: {
            store: redisRateLimitStore(redis),
            keyPrefix,
            policies: rateLimitPolicies({
              ...defaultRateLimitSettings,
              defaultPerMinute: 3,
              tutorPerMinute: 1,
              ipPerMinute: 100,
            }),
          },
        });
        try {
          const get = (url: string, token?: string) =>
            app.inject({
              method: 'GET',
              url,
              ...(token && { cookies: { elp_session: token } }),
            });

          // Security headers on a JSON route.
          const first = await get('/api/v1/jobs', alice);
          expect(first.statusCode, first.body).toBe(200);
          expect(first.headers).toMatchObject({
            'content-type': expect.stringContaining('application/json'),
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            'x-frame-options': 'DENY',
            'content-security-policy': API_CSP,
          });
          expect(first.headers['strict-transport-security']).toBeUndefined();

          // Alice exhausts the default policy (3/min); the 4th request is rejected.
          expect((await get('/api/v1/jobs', alice)).statusCode).toBe(200);
          expect((await get('/api/v1/repositories', alice)).statusCode).toBe(200);
          const limited = await get('/api/v1/jobs', alice);
          expect(limited.statusCode).toBe(429);
          const retryAfter = Number(limited.headers['retry-after']);
          expect(retryAfter).toBeGreaterThanOrEqual(1);
          expect(retryAfter).toBeLessThanOrEqual(60);
          expect(limited.headers['x-content-type-options']).toBe('nosniff');
          expect(limited.json()).toEqual({
            error: {
              code: 'RATE_LIMITED',
              message: expect.stringContaining('Too many requests'),
              details: { policy: 'default', retryAfterSeconds: retryAfter },
              requestId: expect.any(String),
            },
          });

          // Bob (another session) and anonymous callers (by IP) have their own buckets.
          expect((await get('/api/v1/jobs', bob)).statusCode).toBe(200);
          expect((await get('/api/v1/jobs')).statusCode).toBe(401);

          // Health checks and webhook deliveries are not subject to the default policy.
          for (let i = 0; i < 5; i++) {
            expect((await get('/api/v1/health')).statusCode).toBe(200);
            // The GitHub App isn't configured here: 503 from the route, not 429.
            const hook = await app.inject({
              method: 'POST',
              url: '/api/v1/webhooks/github',
              payload: {},
            });
            expect(hook.statusCode).toBe(503);
          }

          // Expensive routes have their own policy: tutor asks are 1/min here, independent of
          // the default bucket. Rejected before the handler runs (no origin check reached).
          const conversation = `/api/v1/conversations/${randomUUID()}/messages`;
          const ask = () =>
            app.inject({
              method: 'POST',
              url: conversation,
              cookies: { elp_session: bob },
              headers: { origin: WEB_ORIGIN },
              payload: { question: 'What does this do?' },
            });
          expect((await ask()).statusCode).not.toBe(429);
          const askLimited = await ask();
          expect(askLimited.statusCode).toBe(429);
          expect(askLimited.json().error.details.policy).toBe('tutor');

          // Counters live in Redis under the run's prefix, keyed by session hash, never the token.
          const keys: string[] = [];
          let cursor = '0';
          do {
            const [next, batch] = await redis.scan(cursor, 'MATCH', `${keyPrefix}:*`, 'COUNT', 100);
            cursor = next;
            keys.push(...batch);
          } while (cursor !== '0');
          expect(keys.some((k) => k.startsWith(`${keyPrefix}:default:60000:s:`))).toBe(true);
          expect(keys.some((k) => k.startsWith(`${keyPrefix}:tutor:86400000:s:`))).toBe(true);
          expect(keys.join(' ')).not.toContain(alice);

          // SSE still streams with its content type (hijacked reply) and gets the headers.
          const address = await app.listen({ port: 0, host: '127.0.0.1' });
          const controller = new AbortController();
          const stream = await fetch(`${address}/api/v1/events`, {
            headers: { cookie: `elp_session=${bob}` },
            signal: controller.signal,
          });
          expect(stream.status).toBe(200);
          expect(stream.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
          expect(stream.headers.get('x-content-type-options')).toBe('nosniff');
          const reader = stream.body!.getReader();
          const chunk = await reader.read();
          expect(new TextDecoder().decode(chunk.value)).toContain('retry: 3000');
          controller.abort();
          await reader.cancel().catch(() => {});
        } finally {
          await app.close();
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    const stale = await redis.keys(`${keyPrefix}:*`);
    if (stale.length) await redis.del(...stale);
    await closeRedis(redis);
    await conn.close();
  }
});
