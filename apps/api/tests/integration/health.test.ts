import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type App, buildApp } from '../../src/app';
import { loadApiConfig } from '../../src/config/env';
import { type ApiContainer, createContainer } from '../../src/container';

// Requires `pnpm infra:up`. Exercises the real database and Redis wiring.
describe('api health (integration)', () => {
  let container: ApiContainer;
  let app: App;

  beforeAll(async () => {
    loadWorkspaceEnv();
    const config = loadApiConfig();
    const logger = createLogger({ service: 'api-int-test', level: 'silent', pretty: false });
    container = createContainer(config, logger);
    app = await buildApp({ logger, version: config.version, healthChecks: container.healthChecks });
  });

  afterAll(async () => {
    await app?.close();
    await container?.close();
  });

  it('reports database and redis as up', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/ready' });

    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({
      status: 'ok',
      checks: { database: { status: 'up' }, redis: { status: 'up' } },
    });
  });
});
