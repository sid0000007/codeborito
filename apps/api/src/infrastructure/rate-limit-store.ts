import type { Redis } from 'ioredis';

/** One counting window of a policy, e.g. 20 requests per 60 000 ms. */
export interface RateLimitWindow {
  limit: number;
  windowMs: number;
}

export interface RateLimitCheck extends RateLimitWindow {
  /** Fully qualified counter key (one per window). */
  key: string;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** When rejected: milliseconds until the exhausted window(s) reset. 0 when allowed. */
  retryAfterMs: number;
  /** Requests left in the tightest window after this one (0 when rejected). */
  remaining: number;
}

/**
 * Atomically checks several fixed windows and counts the request in all of them only when
 * every window still has room, so requests rejected by a short window don't use up a long one.
 */
export interface RateLimitStore {
  consume(checks: readonly RateLimitCheck[]): Promise<RateLimitDecision>;
}

/**
 * KEYS = counter keys; ARGV = limit1, windowMs1, limit2, windowMs2, ...
 * Returns { allowed (1/0), retryAfterMs, remaining }.
 * Each window starts at its first request (INCR, then PEXPIRE on the first count).
 */
const CONSUME_SCRIPT = `
local retry = 0
local remaining = -1
for i, key in ipairs(KEYS) do
  local limit = tonumber(ARGV[i * 2 - 1])
  local count = tonumber(redis.call('GET', key) or '0')
  if count >= limit then
    local ttl = redis.call('PTTL', key)
    if ttl < 0 then
      ttl = tonumber(ARGV[i * 2])
      redis.call('PEXPIRE', key, ttl)
    end
    if ttl > retry then retry = ttl end
  end
end
if retry > 0 then return {0, retry, 0} end
for i, key in ipairs(KEYS) do
  local limit = tonumber(ARGV[i * 2 - 1])
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('PEXPIRE', key, tonumber(ARGV[i * 2])) end
  local left = limit - count
  if remaining < 0 or left < remaining then remaining = left end
end
return {1, 0, remaining}
`;

/** Redis-backed store: counters are shared by every API instance using the same Redis. */
export function redisRateLimitStore(redis: Redis): RateLimitStore {
  return {
    async consume(checks) {
      if (checks.length === 0) return { allowed: true, retryAfterMs: 0, remaining: Infinity };
      const args = checks.flatMap((c) => [c.limit, c.windowMs]);
      const [allowed, retryAfterMs, remaining] = (await redis.eval(
        CONSUME_SCRIPT,
        checks.length,
        ...checks.map((c) => c.key),
        ...args,
      )) as [number, number, number];
      return { allowed: allowed === 1, retryAfterMs, remaining: Math.max(0, remaining) };
    },
  };
}

/** In-process store with the same semantics, for unit tests (injectable clock). */
export function memoryRateLimitStore(now: () => number = Date.now): RateLimitStore {
  const counters = new Map<string, { count: number; resetAt: number }>();
  const current = (key: string) => {
    const entry = counters.get(key);
    if (entry && entry.resetAt <= now()) {
      counters.delete(key);
      return undefined;
    }
    return entry;
  };
  return {
    async consume(checks) {
      let retryAfterMs = 0;
      for (const check of checks) {
        const entry = current(check.key);
        if (entry && entry.count >= check.limit)
          retryAfterMs = Math.max(retryAfterMs, entry.resetAt - now());
      }
      if (retryAfterMs > 0) return { allowed: false, retryAfterMs, remaining: 0 };
      let remaining = Infinity;
      for (const check of checks) {
        const entry = current(check.key) ?? { count: 0, resetAt: now() + check.windowMs };
        entry.count += 1;
        counters.set(check.key, entry);
        remaining = Math.min(remaining, check.limit - entry.count);
      }
      return { allowed: true, retryAfterMs: 0, remaining };
    },
  };
}
