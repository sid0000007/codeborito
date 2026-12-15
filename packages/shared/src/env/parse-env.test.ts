import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvValidationError, logLevelSchema, parseEnv } from './parse-env';

const schema = z.object({
  DATABASE_URL: z.url(),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: logLevelSchema,
});

describe('parseEnv', () => {
  it('parses, coerces and applies defaults', () => {
    const env = parseEnv(schema, {
      DATABASE_URL: 'postgres://u:p@localhost:5433/db',
      PORT: '5000',
    });

    expect(env).toEqual({
      DATABASE_URL: 'postgres://u:p@localhost:5433/db',
      PORT: 5000,
      LOG_LEVEL: 'info',
    });
  });

  it('treats empty strings as unset', () => {
    const env = parseEnv(schema, { DATABASE_URL: 'postgres://localhost/db', PORT: '' });
    expect(env.PORT).toBe(4000);
  });

  it('reports every invalid variable by name', () => {
    expect.assertions(3);
    try {
      parseEnv(schema, { DATABASE_URL: 'not-a-url', LOG_LEVEL: 'loud' });
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const issues = (error as EnvValidationError).issues.join('\n');
      expect(issues).toContain('DATABASE_URL');
      expect(issues).toContain('LOG_LEVEL');
    }
  });
});
