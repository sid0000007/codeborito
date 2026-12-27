import { createLogger } from '@app/shared/node';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from '../app';
import { API_CSP, MEDIA_CSP } from './security-headers';

const logger = createLogger({ service: 'headers-test', level: 'silent', pretty: false });

describe('security headers', () => {
  let app: App | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function build(hsts = false) {
    app = await buildApp({ logger, version: 'test', healthChecks: {}, hsts });
    app.get('/api/v1/media/:id', async (_req, reply) =>
      reply.header('content-type', 'video/mp4').send(Buffer.from('mp4')),
    );
    app.get('/api/v1/stream', async (_req, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      reply.raw.end('data: 1\n\n');
    });
    return app;
  }

  it('sets them on JSON, error and 404 responses, without HSTS outside production', async () => {
    const a = await build();
    for (const url of ['/api/v1/health', '/api/v1/missing']) {
      const res = await a.inject({ method: 'GET', url });
      expect(res.headers).toMatchObject({
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'DENY',
        'content-security-policy': API_CSP,
      });
      expect(res.headers['strict-transport-security']).toBeUndefined();
    }
  });

  it('adds HSTS when enabled', async () => {
    const res = await (await build(true)).inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
  });

  it('keeps media and hijacked SSE content types, with a media-safe CSP for media', async () => {
    const a = await build();
    const media = await a.inject({ method: 'GET', url: '/api/v1/media/x' });
    expect(media.headers['content-type']).toBe('video/mp4');
    expect(media.headers['content-security-policy']).toBe(MEDIA_CSP);
    const sse = await a.inject({ method: 'GET', url: '/api/v1/stream' });
    expect(sse.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(sse.headers['x-content-type-options']).toBe('nosniff');
    expect(sse.body).toBe('data: 1\n\n');
  });

  it('limits request bodies to 256 KiB by default', async () => {
    const a = await build();
    a.post('/api/v1/echo', async () => ({ data: true }));
    const res = await a.inject({
      method: 'POST',
      url: '/api/v1/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ text: 'x'.repeat(300 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
