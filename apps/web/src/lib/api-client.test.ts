import { readinessSchema } from '@app/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiClientError, createApiClient } from './api-client';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const readiness = {
  status: 'unavailable',
  checks: { database: { status: 'down', latencyMs: 3, error: 'refused' } },
  timestamp: '2026-12-15T08:00:00.000Z',
};

async function captureError(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiClientError) return error;
    throw error;
  }
  throw new Error('expected the request to fail');
}

describe('createApiClient', () => {
  it('unwraps and validates the success envelope', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { data: { name: 'ok' } }));
    const client = createApiClient({ baseUrl: 'http://api.test', fetch });

    await expect(client.get('/api/v1/thing', z.object({ name: z.string() }))).resolves.toEqual({
      name: 'ok',
    });
    expect(fetch).toHaveBeenCalledWith(
      'http://api.test/api/v1/thing',
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
  });

  it('returns data for explicitly accepted non-2xx statuses', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(503, { data: readiness }));
    const client = createApiClient({ baseUrl: '', fetch });

    const result = await client.get('/api/v1/health/ready', readinessSchema, {
      acceptStatuses: [503],
    });
    expect(result.status).toBe('unavailable');
  });

  it('surfaces the server error envelope as ApiClientError', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Nope', requestId: 'r-1' } }),
      );
    const error = await captureError(
      createApiClient({ baseUrl: '', fetch }).get('/x', z.unknown()),
    );

    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Nope',
      status: 404,
      requestId: 'r-1',
    });
  });

  it('reports contract drift as INVALID_RESPONSE', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { data: { name: 42 } }));
    const error = await captureError(
      createApiClient({ baseUrl: '', fetch }).get('/x', z.object({ name: z.string() })),
    );

    expect(error.code).toBe('INVALID_RESPONSE');
  });

  it('reports an unreachable API (non-JSON 500 from the proxy)', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('Internal Server Error', { status: 500 }));
    const error = await captureError(
      createApiClient({ baseUrl: '', fetch }).get('/x', z.unknown()),
    );

    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(error.message).toContain('Is it running?');
  });

  it('maps fetch failures to NETWORK_ERROR', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const error = await captureError(
      createApiClient({ baseUrl: '', fetch }).get('/x', z.unknown()),
    );

    expect(error).toMatchObject({ code: 'NETWORK_ERROR', status: null });
  });

  it('rethrows aborts untouched so React Query can cancel', async () => {
    const abort = new DOMException('aborted', 'AbortError');
    const fetch = vi.fn().mockRejectedValue(abort);

    await expect(createApiClient({ baseUrl: '', fetch }).get('/x', z.unknown())).rejects.toBe(
      abort,
    );
  });
});
