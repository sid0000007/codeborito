import { projects, sessions, users, type Database } from '@app/db';
import { digest } from '@app/github';
import { AppError, ErrorCode } from '@app/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';

export const SESSION_COOKIE = 'elp_session';

/**
 * Attributes for every auth cookie (session and OAuth state), shared by all sign-in flows.
 * Secure whenever the site is served over HTTPS, and always in production (where the config
 * also requires an https WEB_ORIGIN).
 */
export function authCookieOptions(webOrigin: string) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/v1',
    secure: webOrigin.startsWith('https://') || process.env.NODE_ENV === 'production',
  } as const;
}

export interface Learner {
  userId: string;
  login: string;
  projectId: string;
}

/** Resolves the signed-in learner from the session cookie, or throws 401. */
export async function currentLearner(db: Database, req: FastifyRequest): Promise<Learner> {
  const session = req.cookies[SESSION_COOKIE];
  if (session) {
    const [row] = await db
      .select({ userId: users.id, login: users.login, projectId: projects.id })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(projects, eq(projects.ownerId, users.id))
      .where(and(eq(sessions.tokenHash, digest(session)), gt(sessions.expiresAt, new Date())));
    if (row) return row;
  }
  throw new AppError(ErrorCode.UNAUTHORIZED, 'Sign in with GitHub to continue.');
}

/** Cookie-authenticated state changes must come from the web origin (CSRF defence). */
export function assertSameOrigin(req: FastifyRequest, webOrigin: string) {
  if (req.headers.origin !== webOrigin)
    throw new AppError(ErrorCode.FORBIDDEN, 'Unexpected request origin.');
}
