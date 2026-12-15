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
