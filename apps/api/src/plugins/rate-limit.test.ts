import { createLogger } from '@app/shared/node';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from '../app';
import { memoryRateLimitStore, type RateLimitStore } from '../infrastructure/rate-limit-store';
import {
  defaultRateLimitSettings,
  rateLimitChecks,
  rateLimitPolicies,
  resolvePolicy,
  sessionCookie,
  subjectFor,
} from './rate-limit';

const logger = createLogger({ service: 'rate-limit-test', level: 'silent', pretty: false });

function fakeClock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('memoryRateLimitStore', () => {
  it('allows up to the limit, then rejects until the window resets', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const check = [{ key: 'k', limit: 2, windowMs: 1_000 }];

    expect(await store.consume(check)).toEqual({ allowed: true, retryAfterMs: 0, remaining: 1 });
    expect(await store.consume(check)).toEqual({ allowed: true, retryAfterMs: 0, remaining: 0 });
    clock.advance(400);
    expect(await store.consume(check)).toEqual({ allowed: false, retryAfterMs: 600, remaining: 0 });
    clock.advance(600);
    expect((await store.consume(check)).allowed).toBe(true);
  });

  it('only counts a request in the long window when every window has room', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const checks = [
      { key: 'minute', limit: 1, windowMs: 60_000 },
      { key: 'day', limit: 3, windowMs: 86_400_000 },
    ];
    expect((await store.consume(checks)).allowed).toBe(true);
    // Hammering the minute window must not burn the daily allowance.
    for (let i = 0; i < 10; i++) expect((await store.consume(checks)).allowed).toBe(false);
    clock.advance(60_000);
    expect((await store.consume(checks)).allowed).toBe(true);
    clock.advance(60_000);
    expect(await store.consume(checks)).toMatchObject({ allowed: true, remaining: 0 });
    clock.advance(60_000);
    const rejected = await store.consume(checks);
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterMs).toBe(86_400_000 - 180_000);
  });
});

describe('policy resolution', () => {
  const policies = rateLimitPolicies();

  it('maps expensive routes to their own policies and everything else to the default', () => {
    expect(resolvePolicy(policies, 'POST', '/api/v1/conversations/:id/messages')?.name).toBe(
      'tutor',
    );
    expect(resolvePolicy(policies, 'POST', '/api/v1/lessons/:id/regenerate')?.name).toBe('lecture');
    expect(resolvePolicy(policies, 'POST', '/api/v1/lessons/:id/video')?.name).toBe('video');
    expect(resolvePolicy(policies, 'POST', '/api/v1/repositories/:id/sync')?.name).toBe('sync');
    expect(resolvePolicy(policies, 'GET', '/api/v1/auth/github/callback')?.name).toBe('auth');
    expect(resolvePolicy(policies, 'GET', '/api/v1/lessons/:id')?.name).toBe('default');
    expect(resolvePolicy(policies, 'HEAD', '/api/v1/auth/dev-login')?.name).toBe('auth');
    // 404s have no route pattern.
    expect(resolvePolicy(policies, 'GET', undefined)?.name).toBe('default');
  });

  it('never limits health checks and gives webhooks their own IP policy without the ceiling', () => {
    expect(resolvePolicy(policies, 'GET', '/api/v1/health')).toBeUndefined();
    expect(resolvePolicy(policies, 'GET', '/api/v1/health/ready')).toBeUndefined();
    const webhook = resolvePolicy(policies, 'POST', '/api/v1/webhooks/github')!;
    expect(webhook).toMatchObject({ name: 'webhook', scope: 'ip', skipIpCeiling: true });
    expect(rateLimitChecks('p', policies, webhook, '1.2.3.4', undefined)).toEqual([
      { key: 'p:webhook:60000:ip:1.2.3.4', limit: 1000, windowMs: 60_000 },
    ]);
  });

  it('builds tutor checks for both windows plus the IP ceiling', () => {
    const tutor = resolvePolicy(policies, 'POST', '/api/v1/conversations/:id/messages')!;
    const checks = rateLimitChecks('p', policies, tutor, '1.2.3.4', 'elp_session=abc');
    expect(checks.map((c) => [c.limit, c.windowMs])).toEqual([
      [defaultRateLimitSettings.tutorPerMinute, 60_000],
      [defaultRateLimitSettings.tutorPerDay, 86_400_000],
      [defaultRateLimitSettings.ipPerMinute, 60_000],
    ]);
    expect(checks[2]!.key).toBe('p:ip:60000:ip:1.2.3.4');
  });
});

describe('client keys', () => {
  it('reads the session cookie among others', () => {
    expect(sessionCookie('a=1; elp_session=tok.en; b=2')).toBe('tok.en');
    expect(sessionCookie('elp_session_x=1')).toBeUndefined();
    expect(sessionCookie('elp_session=')).toBeUndefined();
    expect(sessionCookie(undefined)).toBeUndefined();
  });

  it('keys learners by a hash of the session (never the raw token), else by IP', () => {
    const subject = subjectFor('learner', '1.2.3.4', 'elp_session=secret-token');
    expect(subject).toMatch(/^s:[\w-]{32}$/);
    expect(subject).not.toContain('secret-token');
    expect(subjectFor('learner', '1.2.3.4', 'elp_session=other')).not.toBe(subject);
    expect(subjectFor('learner', '1.2.3.4', undefined)).toBe('ip:1.2.3.4');
    expect(subjectFor('ip', '1.2.3.4', 'elp_session=secret-token')).toBe('ip:1.2.3.4');
  });
});

describe('rate limit hook', () => {
  let app: App | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function build(store: RateLimitStore, defaultPerMinute = 2) {
    app = await buildApp({
      logger,
      version: 'test',
      healthChecks: {},
      rateLimit: {
        store,
        policies: rateLimitPolicies({ ...defaultRateLimitSettings, defaultPerMinute }),
        timeoutMs: 50,
      },
    });
    app.get('/api/v1/ping', async () => ({ data: 'pong' }));
    return app;
  }

  it('answers 429 RATE_LIMITED in the error envelope with retry-after', async () => {
    const clock = fakeClock();
    const a = await build(memoryRateLimitStore(clock.now));
    const get = () => a.inject({ method: 'GET', url: '/api/v1/ping' });
    expect((await get()).statusCode).toBe(200);
    expect((await get()).statusCode).toBe(200);
    clock.advance(20_500);
    const res = await get();
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('40');
    expect(res.json()).toMatchObject({
      error: {
        code: 'RATE_LIMITED',
        details: { policy: 'default', retryAfterSeconds: 40 },
        requestId: expect.any(String),
      },
    });
    // Health stays reachable.
    expect((await a.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
  });

  it('fails open when the store errors or hangs', async () => {
    const failing = await build({ consume: () => Promise.reject(new Error('redis down')) }, 1);
    for (let i = 0; i < 3; i++)
      expect((await failing.inject({ method: 'GET', url: '/api/v1/ping' })).statusCode).toBe(200);
    await failing.close();

    const hanging = await build({ consume: () => new Promise(() => {}) }, 1);
    expect((await hanging.inject({ method: 'GET', url: '/api/v1/ping' })).statusCode).toBe(200);
  });
});
