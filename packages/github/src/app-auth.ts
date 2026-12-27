import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { AppError, ErrorCode } from '@app/shared';
import { z } from 'zod';

/**
 * GitHub App authentication for background work. Jobs run without a signed-in user, so code is
 * fetched with an installation token limited to one repository and read-only contents.
 */
export interface AppCredentials {
  appId: number;
  /** PEM private key of the GitHub App. */
  privateKey: string;
}

const b64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');

export function appJwt(credentials: AppCredentials, now = Date.now()): string {
  let key: KeyObject;
  try {
    key = createPrivateKey(credentials.privateKey.replace(/\\n/g, '\n'));
  } catch {
    throw new AppError(
      ErrorCode.SERVICE_UNAVAILABLE,
      'GITHUB_APP_PRIVATE_KEY is not a valid PEM key.',
    );
  }
  const issuedAt = Math.floor(now / 1000) - 60; // tolerate clock drift, as GitHub recommends
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({ iat: issuedAt, exp: issuedAt + 9 * 60, iss: String(credentials.appId) }),
  );
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(key);
  return `${header}.${payload}.${b64url(signature)}`;
}

const tokenResponse = z.object({ token: z.string().min(1), expires_at: z.string() });

export async function installationToken(
  credentials: AppCredentials,
  installationId: number,
  repositoryId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${appJwt(credentials)}`,
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ repository_ids: [repositoryId], permissions: { contents: 'read' } }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    },
  ).catch(() => {
    throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, 'GitHub is unavailable. Try again.');
  });
  if (response.status === 404 || response.status === 403 || response.status === 422)
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'The GitHub App can no longer access this repository. Check the installation.',
    );
  if (!response.ok)
    throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, `GitHub returned HTTP ${response.status}.`);
  const parsed = tokenResponse.safeParse(await response.json());
  if (!parsed.success)
    throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, 'Unexpected GitHub token response.');
  return parsed.data.token;
}
