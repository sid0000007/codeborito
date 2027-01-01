import { sessions, type Database } from '@app/db';
import { digest, nonce } from '@app/github';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authCookieOptions, currentLearner, SESSION_COOKIE } from './session';

/** What the panel shows about the local CLI: the project and where the AI runs. */
export interface LocalInfo {
  mode: 'local';
  project: { name: string; branch: string; repositoryId: string };
  ai: {
    configured: boolean;
    /** e.g. "Ollama · qwen2.5-coder:7b" */
    label: string | null;
    /** True when the model runs on this machine: code never leaves it. */
    local: boolean;
    embeddings: boolean;
  };
}

/** Issues and redeems one-time sign-in codes for the local CLI's single learner. */
export interface LocalLogin {
  /** Returns the learner and repository for a valid, unused code (and burns it). */
  redeem(code: string): { userId: string; repositoryId: string } | null;
}

/** One-time codes kept in memory by the CLI process; each works once, for 10 minutes. */
export function localLoginCodes(learner: { userId: string; repositoryId: string }) {
  const codes = new Map<string, number>();
  return {
    issue(ttlMs = 10 * 60_000) {
      const code = nonce();
      codes.set(code, Date.now() + ttlMs);
      return code;
    },
    redeem(code: string) {
      const expires = codes.get(code);
      codes.delete(code);
      return expires && expires > Date.now() ? learner : null;
    },
  } satisfies LocalLogin & { issue(ttlMs?: number): string };
}

const SESSION_AGE = 30 * 24 * 3600;

/**
 * `GET /auth/local?code=…`: the link the CLI opens. Only registered by the local CLI, whose
 * server listens on 127.0.0.1; codes are single-use and short-lived.
 */
export const localLoginRoutes: FastifyPluginAsyncZod<{
  db: Database;
  webOrigin: string;
  login: LocalLogin;
  info: () => LocalInfo;
}> = async (app, { db, webOrigin, login, info }) => {
  /** `GET /local`: tells the panel it runs inside the CLI (no GitHub) and where the AI runs. */
  app.get('/local', async (req) => {
    await currentLearner(db, req);
    return { data: info() };
  });

  app.get(
    '/auth/local',
    { schema: { querystring: z.object({ code: z.string().min(16).max(128) }) } },
    async (req, reply) => {
      const learner = login.redeem(req.query.code);
      if (!learner)
        return reply
          .status(401)
          .type('text/plain; charset=utf-8')
          .send(
            'This sign-in link has expired or was already used. Run `codeborito` again for a new one.',
          );
      const token = nonce();
      await db.insert(sessions).values({
        userId: learner.userId,
        tokenHash: digest(token),
        expiresAt: new Date(Date.now() + SESSION_AGE * 1000),
      });
      return reply
        .setCookie(SESSION_COOKIE, token, { ...authCookieOptions(webOrigin), maxAge: SESSION_AGE })
        .redirect(`${webOrigin}/repositories/${learner.repositoryId}`);
    },
  );
};
