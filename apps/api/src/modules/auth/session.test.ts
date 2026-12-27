import { afterEach, describe, expect, it, vi } from 'vitest';
import { authCookieOptions } from './session';

describe('authCookieOptions', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is Secure over https and always in production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(authCookieOptions('http://localhost:3000').secure).toBe(false);
    expect(authCookieOptions('https://app.example.com')).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/v1',
      secure: true,
    });
    vi.stubEnv('NODE_ENV', 'production');
    expect(authCookieOptions('http://localhost:3000').secure).toBe(true);
  });
});
