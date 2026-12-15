import { Octokit } from '@octokit/rest';
import { AppError, ErrorCode } from '@app/shared';
import { z } from 'zod';

export const settingsSchema = z.object({
  GITHUB_APP_ID: z.coerce.number().int().positive(),
  GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9-]+$/),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_WEBHOOK_SECRET: z.string().min(32),
  GITHUB_TOKEN_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
  WEB_ORIGIN: z
    .enum(['http://localhost:3000', 'http://127.0.0.1:3000'])
    .default('http://localhost:3000'),
});
export type Settings = z.infer<typeof settingsSchema>;
export type Installation = { id: number; accountId: number; login: string; suspended: boolean };
export type Repo = {
  githubId: number;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
};
export interface Gateway {
  exchange(code: string, verifier: string): Promise<string>;
  identity(token: string): Promise<{ id: number; login: string; avatar_url: string }>;
  installations(token: string): Promise<Installation[]>;
  repositories(token: string, installation: Installation): Promise<Repo[]>;
}
export const callbackUrl = (s: Settings) => `${s.WEB_ORIGIN}/api/v1/auth/github/callback`;

async function github<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (e) {
    // Octokit errors contain request headers; never forward or log the original object.
    const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined;
    if (status === 401)
      throw new AppError(
        ErrorCode.UNAUTHORIZED,
        'GitHub authorization expired or was revoked. Sign in again.',
      );
    if (status === 404)
      throw new AppError(ErrorCode.NOT_FOUND, 'GitHub resource is no longer available.');
    if (status === 403)
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'GitHub denied the request. Check installation permissions and rate limits.',
      );
    throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, 'GitHub is unavailable. Try again.');
  }
}

export function gateway(s: Settings): Gateway {
  const api = (auth: string) =>
    new Octokit({
      auth,
      request: { timeout: 15000 },
      log: { debug() {}, info() {}, warn() {}, error() {} },
    });
  return {
    async exchange(code, verifier) {
      const body = await github(async () => {
        const response = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          body: new URLSearchParams({
            client_id: s.GITHUB_CLIENT_ID,
            client_secret: s.GITHUB_CLIENT_SECRET,
            code,
            code_verifier: verifier,
            redirect_uri: callbackUrl(s),
          }),
        });
        if (!response.ok) throw new Error('exchange failed');
        return response.json() as Promise<unknown>;
      });
      const parsed = z.object({ access_token: z.string().min(1) }).safeParse(body);
      if (!parsed.success)
        throw new AppError(
          ErrorCode.UNAUTHORIZED,
          'Authorization was declined or expired. Sign in again.',
        );
      return parsed.data.access_token;
    },
    identity: (token) => github(async () => (await api(token).rest.users.getAuthenticated()).data),
    installations: (token) =>
      github(async () => {
        const client = api(token);
        const items = await client.paginate(
          client.rest.apps.listInstallationsForAuthenticatedUser,
          { per_page: 100 },
        );
        return items.flatMap((i) =>
          i.app_id === s.GITHUB_APP_ID && i.account && 'login' in i.account
            ? [
                {
                  id: i.id,
                  accountId: i.account.id,
                  login: i.account.login,
                  suspended: !!i.suspended_at,
                },
              ]
            : [],
        );
      }),
    repositories: (token, installation) =>
      github(async () => {
        const client = api(token);
        const items = await client.paginate(
          client.rest.apps.listInstallationReposForAuthenticatedUser,
          {
            installation_id: installation.id,
            per_page: 100,
          },
        );
        return items
          .filter((r) => r.owner.id === installation.accountId)
          .map((r) => ({
            githubId: r.id,
            fullName: r.full_name,
            defaultBranch: r.default_branch,
            isPrivate: r.private,
          }));
      }),
  };
}
