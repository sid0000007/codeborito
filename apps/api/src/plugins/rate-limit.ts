import { createHash } from 'node:crypto';
import { AppError, ErrorCode } from '@app/shared';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type {
  RateLimitCheck,
  RateLimitStore,
  RateLimitWindow,
} from '../infrastructure/rate-limit-store';
import { SESSION_COOKIE } from '../modules/auth/session';
import type { AppInstance } from '../types';
import { defaultRateLimitSettings, type RateLimitSettings } from './rate-limit-settings';

export { defaultRateLimitSettings, type RateLimitSettings } from './rate-limit-settings';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface RateLimitPolicy {
  /** Counter namespace: routes that share a policy share their counters. */
  name: string;
  /**
   * learner: keyed by the session cookie (hashed) when present, else by client IP.
   * ip: always keyed by client IP (sign-in flows, webhooks).
   */
  scope: 'learner' | 'ip';
  windows: RateLimitWindow[];
  /** Don't also count the request against the per-IP ceiling (GitHub webhook deliveries). */
  skipIpCeiling?: boolean;
}

export interface RateLimitPolicies {
  /** `METHOD /full/route/:pattern` -> policy. Routes not listed use `fallback`. */
  routes: Map<string, RateLimitPolicy>;
  fallback: RateLimitPolicy;
  /** Applied to every limited request (unless the policy opts out), keyed by client IP. */
  ipCeiling: RateLimitPolicy;
  /** Route patterns never limited (health checks). */
  exempt: (routeUrl: string) => boolean;
}

/**
 * Central route -> policy map. Keys are Fastify route patterns as registered (with the
 * /api/v1 prefix), so route modules need no per-route options. Keep in sync when paths change.
 */
export function rateLimitPolicies(
  s: RateLimitSettings = defaultRateLimitSettings,
): RateLimitPolicies {
  const policy = (
    name: string,
    scope: RateLimitPolicy['scope'],
    windows: RateLimitWindow[],
    extra: Partial<RateLimitPolicy> = {},
  ): RateLimitPolicy => ({ name, scope, windows, ...extra });

  const tutor = policy('tutor', 'learner', [
    { limit: s.tutorPerMinute, windowMs: MINUTE },
    { limit: s.tutorPerDay, windowMs: DAY },
  ]);
  const lecture = policy('lecture', 'learner', [{ limit: s.lecturePerHour, windowMs: HOUR }]);
  const video = policy('video', 'learner', [{ limit: s.videoPerHour, windowMs: HOUR }]);
  const sync = policy('sync', 'learner', [{ limit: s.syncPerHour, windowMs: HOUR }]);
  // Sign-in flows run before a session exists (or with a stale one): key by IP.
  const auth = policy('auth', 'ip', [{ limit: s.authPerMinute, windowMs: MINUTE }]);
  // Calls GitHub with the learner's token.
  const github = policy('github', 'learner', [{ limit: 60, windowMs: MINUTE }]);
  const webhook = policy('webhook', 'ip', [{ limit: s.webhookPerMinute, windowMs: MINUTE }], {
    skipIpCeiling: true,
  });

  const v1 = '/api/v1';
  const routes = new Map<string, RateLimitPolicy>([
    [`POST ${v1}/conversations/:id/messages`, tutor],
    [`POST ${v1}/lessons/:id/generate`, lecture],
    [`POST ${v1}/lessons/:id/regenerate`, lecture],
    [`POST ${v1}/lessons/:id/video`, video],
    [`POST ${v1}/repositories/:id/sync`, sync],
    [`POST ${v1}/jobs/:id/retry`, sync],
    [`GET ${v1}/auth/dev-login`, auth],
    [`GET ${v1}/auth/github/login`, auth],
    [`GET ${v1}/auth/github/callback`, auth],
    [`POST ${v1}/auth/logout`, auth],
    [`GET ${v1}/github/workspace`, github],
    [`POST ${v1}/repositories`, github],
    [`POST ${v1}/webhooks/github`, webhook],
    // Registered instead of the real webhook route while the GitHub App is not configured.
    [`POST ${v1}/webhooks/*`, webhook],
  ]);
  return {
    routes,
    fallback: policy('default', 'learner', [{ limit: s.defaultPerMinute, windowMs: MINUTE }]),
    ipCeiling: policy('ip', 'ip', [{ limit: s.ipPerMinute, windowMs: MINUTE }]),
    exempt: (url) => url === `${v1}/health` || url.startsWith(`${v1}/health/`),
  };
}

/** The policy for a request, or undefined when it is exempt. Unknown routes (404s) use the fallback. */
export function resolvePolicy(
  policies: RateLimitPolicies,
  method: string,
  routeUrl: string | undefined,
): RateLimitPolicy | undefined {
  if (routeUrl === undefined) return policies.fallback;
  if (policies.exempt(routeUrl)) return undefined;
  const verb = method === 'HEAD' ? 'GET' : method;
  return policies.routes.get(`${verb} ${routeUrl}`) ?? policies.fallback;
}

/** Reads the session cookie straight from the header (rate limiting runs before cookie parsing). */
export function sessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = part.slice(eq + 1).trim();
      return value || undefined;
    }
  }
  return undefined;
}

/** Counter subject: hashed session token (never the raw token) or client IP. */
export function subjectFor(
  scope: RateLimitPolicy['scope'],
  ip: string,
  cookieHeader: string | undefined,
): string {
  const session = scope === 'learner' ? sessionCookie(cookieHeader) : undefined;
  if (session) return `s:${createHash('sha256').update(session).digest('base64url').slice(0, 32)}`;
  return `ip:${ip}`;
}

/** Builds the counter keys for one request: the policy's windows plus the IP ceiling. */
export function rateLimitChecks(
  prefix: string,
  policies: RateLimitPolicies,
  policy: RateLimitPolicy,
  ip: string,
  cookieHeader: string | undefined,
): RateLimitCheck[] {
  const subject = subjectFor(policy.scope, ip, cookieHeader);
  const checks = policy.windows.map((w) => ({
    ...w,
    key: `${prefix}:${policy.name}:${w.windowMs}:${subject}`,
  }));
  if (!policy.skipIpCeiling)
    for (const w of policies.ipCeiling.windows)
      checks.push({ ...w, key: `${prefix}:${policies.ipCeiling.name}:${w.windowMs}:ip:${ip}` });
  return checks;
}

export interface RateLimitOptions {
  store: RateLimitStore;
  policies?: RateLimitPolicies;
  /** Redis key prefix; tests use a unique one per run. */
  keyPrefix?: string;
  /** A store call slower than this fails open. */
  timeoutMs?: number;
}

const STORE_FAILURE_LOG_INTERVAL_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`rate limit store timed out after ${ms}ms`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Rejects over-limit requests with 429 RATE_LIMITED (standard envelope + retry-after) in an
 * onRequest hook, before the body is read. Fails open when the store is unavailable.
 * Must be registered on the root instance before the routes.
 */
export function registerRateLimit(app: AppInstance, options: RateLimitOptions): void {
  const policies = options.policies ?? rateLimitPolicies();
  const prefix = options.keyPrefix ?? 'ratelimit';
  const timeoutMs = options.timeoutMs ?? 500;
  let lastFailureLog = 0;

  const warnOnce = (log: FastifyBaseLogger, error: unknown) => {
    const now = Date.now();
    if (now - lastFailureLog < STORE_FAILURE_LOG_INTERVAL_MS) return;
    lastFailureLog = now;
    log.warn({ err: error }, 'rate limiter unavailable; allowing requests (fail open)');
  };

  app.addHook('onRequest', async (request: FastifyRequest, reply) => {
    const policy = resolvePolicy(policies, request.method, request.routeOptions.url);
    if (!policy) return;
    const checks = rateLimitChecks(prefix, policies, policy, request.ip, request.headers.cookie);
    let decision;
    try {
      decision = await withTimeout(options.store.consume(checks), timeoutMs);
    } catch (error) {
      warnOnce(request.log, error);
      return;
    }
    if (decision.allowed) return;
    const seconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
    reply.header('retry-after', String(seconds));
    throw new AppError(
      ErrorCode.RATE_LIMITED,
      `Too many requests. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`,
      { details: { policy: policy.name, retryAfterSeconds: seconds } },
    );
  });
}
