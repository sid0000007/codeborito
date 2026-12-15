import { AppError, ErrorCode } from '@app/shared';
import { createLogger } from '@app/shared/node';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type App, buildApp } from './app';
import type { HealthChecks } from './modules/health/health.service';

const logger = createLogger({ service: 'api-test', level: 'silent', pretty: false });
const healthy: HealthChecks = { database: async () => {}, redis: async () => {} };

describe('api app', () => {
  let app: App | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function build(checks: HealthChecks = healthy, extend?: (app: App) => void) {
    app = await buildApp({
      logger,
      version: '1.2.3',
      healthChecks: checks,
      healthCheckTimeoutMs: 50,
    });
    extend?.(app);
    return app;
  }

  describe('GET /api/v1/health', () => {
    it('returns liveness in the success envelope with a request id header', async () => {
      const res = await (await build()).inject({ method: 'GET', url: '/api/v1/health' });

      expect(res.statusCode).toBe(200);
      expect(res.headers['x-request-id']).toBeTypeOf('string');
      expect(res.json()).toMatchObject({
        data: { status: 'ok', service: 'api', version: '1.2.3' },
      });
    });

    it('echoes a caller-supplied x-request-id', async () => {
      const res = await (
        await build()
      ).inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { 'x-request-id': 'trace-123' },
      });
      expect(res.headers['x-request-id']).toBe('trace-123');
    });
  });

  describe('GET /api/v1/health/ready', () => {
    it('returns 200 when every dependency is up', async () => {
      const res = await (await build()).inject({ method: 'GET', url: '/api/v1/health/ready' });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        status: 'ok',
        checks: { database: { status: 'up' }, redis: { status: 'up' } },
      });
    });

    it('returns 503 with per-dependency detail when a check fails or hangs', async () => {
      const res = await (
        await build({
          database: async () => {
            throw new Error('connection refused');
          },
          redis: () => new Promise<void>(() => {}),
        })
      ).inject({ method: 'GET', url: '/api/v1/health/ready' });

      expect(res.statusCode).toBe(503);
      expect(res.json().data).toMatchObject({
        status: 'unavailable',
        checks: {
          database: { status: 'down', error: 'connection refused' },
          redis: { status: 'down', error: 'timed out after 50ms' },
        },
      });
    });
  });

  describe('error handling', () => {
    it('returns the error envelope for unknown routes', async () => {
      const res = await (await build()).inject({ method: 'GET', url: '/api/v1/nope' });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'Route GET /api/v1/nope not found',
          requestId: res.headers['x-request-id'],
        },
      });
    });

    it('maps AppError to its code, status and details', async () => {
      const app = await build(healthy, (a) => {
        a.get('/boom', async () => {
          throw new AppError(ErrorCode.CONFLICT, 'Already connected', { details: { repo: 'x' } });
        });
      });
      const res = await app.inject({ method: 'GET', url: '/boom' });

      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({
        code: 'CONFLICT',
        message: 'Already connected',
        details: { repo: 'x' },
      });
    });

    it('hides unexpected error messages behind INTERNAL_ERROR', async () => {
      const app = await build(healthy, (a) => {
        a.get('/crash', async () => {
          throw new Error('secret internal detail');
        });
      });
      const res = await app.inject({ method: 'GET', url: '/crash' });

      expect(res.statusCode).toBe(500);
      expect(res.json().error).toMatchObject({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      });
      expect(res.body).not.toContain('secret internal detail');
    });

    it('returns VALIDATION_ERROR with field details for invalid input', async () => {
      const app = await build(healthy, (a) => {
        a.post(
          '/echo',
          { schema: { body: z.object({ name: z.string().min(1) }) } },
          async (request) => ({ data: request.body }),
        );
      });
      const res = await app.inject({ method: 'POST', url: '/echo', payload: { name: '' } });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
      expect(res.json().error.details[0].path).toContain('name');
    });

    it('maps framework 4xx errors (malformed JSON) to the envelope', async () => {
      const app = await build(healthy, (a) => {
        a.post('/echo', async (request) => ({ data: request.body }));
      });
      const res = await app.inject({
        method: 'POST',
        url: '/echo',
        payload: '{bad json',
        headers: { 'content-type': 'application/json' },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('BAD_REQUEST');
    });
  });
});
