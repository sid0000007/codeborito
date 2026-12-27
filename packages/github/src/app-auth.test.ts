import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { appJwt, installationToken } from './app-auth';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const credentials = {
  appId: 123,
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

describe('GitHub App authentication', () => {
  it('signs a short-lived RS256 app JWT', () => {
    const now = Date.UTC(2026, 0, 1);
    const [header, payload, signature] = appJwt(credentials, now).split('.');
    const verified = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(publicKey, Buffer.from(signature!, 'base64url'));
    expect(verified).toBe(true);
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    expect(claims).toEqual({ iss: '123', iat: now / 1000 - 60, exp: now / 1000 - 60 + 540 });
  });

  it('requests a token scoped to one repository with read-only contents', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ token: 'ghs_x', expires_at: '2026-01-01T01:00:00Z' }, { status: 201 }),
    );
    await expect(installationToken(credentials, 7, 99, fetchImpl)).resolves.toBe('ghs_x');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/app/installations/7/access_tokens');
    expect(JSON.parse(init.body as string)).toEqual({
      repository_ids: [99],
      permissions: { contents: 'read' },
    });
  });

  it('reports a removed installation as forbidden', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 404 }));
    await expect(installationToken(credentials, 7, 99, fetchImpl)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
