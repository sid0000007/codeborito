import { EnvValidationError } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { loadApiConfig } from './env';

const valid = {
  DATABASE_URL: 'postgres://learning:learning@127.0.0.1:5433/learning_platform',
  REDIS_URL: 'redis://127.0.0.1:6379',
};

describe('loadApiConfig', () => {
  it('applies defaults for optional settings', () => {
    const config = loadApiConfig(valid);

    expect(config.server).toEqual({ host: '127.0.0.1', port: 4000 });
    expect(config.env).toBe('development');
    expect(config.logPretty).toBe(true);
    expect(config.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('rejects URLs with the wrong protocol', () => {
    expect(() =>
      loadApiConfig({ ...valid, DATABASE_URL: 'mysql://localhost/db', REDIS_URL: 'http://x' }),
    ).toThrow(EnvValidationError);
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => loadApiConfig({ REDIS_URL: valid.REDIS_URL })).toThrow(/DATABASE_URL/);
  });
});

describe('DEV_LOGIN_ENABLED', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://u:p@localhost:5433/db',
    REDIS_URL: 'redis://localhost:6379',
  };
  it('is off by default and refused in production', () => {
    expect(loadApiConfig(base).devLogin).toBe(false);
    expect(loadApiConfig({ ...base, DEV_LOGIN_ENABLED: 'true' }).devLogin).toBe(true);
    expect(() =>
      loadApiConfig({ ...base, NODE_ENV: 'production', DEV_LOGIN_ENABLED: 'true' }),
    ).toThrow(/production/);
  });
});

describe('production hardening', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5433/db',
    REDIS_URL: 'redis://localhost:6379',
  };
  it('requires an https WEB_ORIGIN in production', () => {
    expect(() => loadApiConfig({ ...base, NODE_ENV: 'production' })).toThrow(/WEB_ORIGIN/);
    expect(() =>
      loadApiConfig({ ...base, NODE_ENV: 'production', WEB_ORIGIN: 'http://app.example.com' }),
    ).toThrow(/https/);
    expect(
      loadApiConfig({ ...base, NODE_ENV: 'production', WEB_ORIGIN: 'https://app.example.com' })
        .webOrigin,
    ).toBe('https://app.example.com');
  });

  it('enables rate limits, a 256 KiB body limit and loopback proxy trust by default', () => {
    const config = loadApiConfig(base);
    expect(config.bodyLimit).toBe(262_144);
    expect(config.trustProxy).toEqual(['loopback']);
    expect(config.rateLimit).toMatchObject({ defaultPerMinute: 300, tutorPerMinute: 20 });
    expect(loadApiConfig({ ...base, RATE_LIMIT_ENABLED: 'false' }).rateLimit).toBeNull();
    expect(loadApiConfig({ ...base, RATE_LIMIT_TUTOR_PER_DAY: '50' }).rateLimit?.tutorPerDay).toBe(
      50,
    );
    expect(() => loadApiConfig({ ...base, RATE_LIMIT_DEFAULT_PER_MINUTE: '0' })).toThrow(
      /RATE_LIMIT_DEFAULT_PER_MINUTE/,
    );
  });

  it('parses API_TRUST_PROXY forms', () => {
    expect(loadApiConfig({ ...base, API_TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadApiConfig({ ...base, API_TRUST_PROXY: '10.0.0.0/8, 127.0.0.1' }).trustProxy).toEqual(
      ['10.0.0.0/8', '127.0.0.1'],
    );
    const hops = loadApiConfig({ ...base, API_TRUST_PROXY: '2' }).trustProxy;
    expect(typeof hops === 'function' && [hops('a', 1), hops('a', 2)]).toEqual([true, false]);
  });
});
