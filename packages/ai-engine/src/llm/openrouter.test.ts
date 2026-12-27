import { describe, expect, it, vi } from 'vitest';
import { openRouterChat, openRouterProvider } from './openrouter';
import { LlmError, type LlmRequest } from './types';

const request: LlmRequest = {
  purpose: 'test',
  system: 'sys',
  user: 'hello',
  schema: { name: 'answer', schema: { type: 'object' } },
  maxTokens: 100,
};

const respond = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

describe('openRouterProvider', () => {
  it('sends a strict JSON-schema request and reads content, usage and cost', async () => {
    const fetchImpl = respond(200, {
      model: 'deepseek/deepseek-v4.1-flash',
      choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 8, cost: 0.00002 },
    });
    const llm = openRouterProvider({
      apiKey: 'sk-or-secret',
      model: 'deepseek/deepseek-v4.1-flash',
      fetchImpl,
    });
    const res = await llm.complete(request);

    expect(res.text).toBe('{"ok":true}');
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 8, costUsd: 0.00002 });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const headers = init!.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-or-secret');
    expect(Object.keys(headers).sort()).toEqual(['authorization', 'content-type']);
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash',
      temperature: 0,
      max_tokens: 100,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true } },
      provider: { require_parameters: true },
    });
  });

  it('classifies errors as retryable or not without leaking the key', async () => {
    const cases: [number, unknown, boolean][] = [
      [429, { error: { message: 'rate limited' } }, true],
      [503, { error: { message: 'upstream down' } }, true],
      [401, { error: { message: 'bad key' } }, false],
      [200, { error: { code: 502, message: 'provider failed' } }, true],
    ];
    for (const [status, body, retryable] of cases) {
      const llm = openRouterProvider({
        apiKey: 'sk-or-secret',
        model: 'm',
        fetchImpl: respond(status, body),
      });
      const error = await llm.complete(request).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LlmError);
      expect((error as LlmError).retryable).toBe(retryable);
      expect((error as LlmError).message).not.toContain('sk-or-secret');
    }
  });

  it('rejects truncated answers', async () => {
    const llm = openRouterProvider({
      apiKey: 'k',
      model: 'm',
      fetchImpl: respond(200, {
        choices: [{ message: { content: '{"a":' }, finish_reason: 'length' }],
      }),
    });
    await expect(llm.complete(request)).rejects.toThrow(/cut off/);
  });
});

describe('openRouterChat', () => {
  const sse = (parts: string[]) =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const p of parts) c.enqueue(new TextEncoder().encode(p));
          c.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  const chunk = (o: object) => `data: ${JSON.stringify(o)}\n\n`;

  it('streams deltas across chunk boundaries and reads usage from the last chunk', async () => {
    const body = [
      ': OPENROUTER PROCESSING\n\n',
      chunk({ model: 'deepseek/x', choices: [{ delta: { content: 'Hel' } }] }).slice(0, 20),
      chunk({ model: 'deepseek/x', choices: [{ delta: { content: 'Hel' } }] }).slice(20),
      chunk({ choices: [{ delta: { content: 'lo [S1]' }, finish_reason: 'stop' }] }),
      chunk({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 8, cost: 0.00002 } }),
      'data: [DONE]\n\n',
    ];
    let sent: { stream?: boolean; messages?: { role: string }[] } = {};
    const chat = openRouterChat({
      apiKey: 'k',
      model: 'deepseek/x',
      fetchImpl: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return sse(body);
      },
    });
    const deltas: string[] = [];
    const res = await chat.stream(
      { purpose: 't', system: 'sys', messages: [{ role: 'user', content: 'q' }], maxTokens: 100 },
      (d) => deltas.push(d),
    );
    expect(deltas).toEqual(['Hel', 'lo [S1]']);
    expect(res).toMatchObject({
      text: 'Hello [S1]',
      model: 'deepseek/x',
      usage: { inputTokens: 120, outputTokens: 8, costUsd: 0.00002 },
    });
    expect(sent.stream).toBe(true);
    expect(sent.messages!.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('raises provider errors before and during the stream', async () => {
    const failing = openRouterChat({
      apiKey: 'k',
      model: 'm',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429 }),
    });
    await expect(
      failing.stream({ purpose: 't', system: 's', messages: [], maxTokens: 1 }, () => {}),
    ).rejects.toMatchObject({ retryable: true, message: expect.stringContaining('slow down') });
    const midway = openRouterChat({
      apiKey: 'k',
      model: 'm',
      fetchImpl: async () =>
        sse([
          chunk({ choices: [{ delta: { content: 'a' } }] }),
          chunk({ error: { message: 'overloaded' } }),
        ]),
    });
    await expect(
      midway.stream({ purpose: 't', system: 's', messages: [], maxTokens: 1 }, () => {}),
    ).rejects.toThrow(/overloaded/);
  });
});
