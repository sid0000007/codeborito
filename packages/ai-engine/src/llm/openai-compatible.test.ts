import { describe, expect, it, vi } from 'vitest';
import {
  openAiCompatibleChat,
  openAiCompatibleProvider,
  stripJsonWrapping,
} from './openai-compatible';
import { LlmError, type LlmRequest } from './types';

const request: LlmRequest = {
  purpose: 'test',
  system: 'sys',
  user: 'hello',
  schema: {
    name: 'answer',
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  },
  maxTokens: 100,
};

const completion = (content: string, usage?: object) =>
  new Response(
    JSON.stringify({
      model: 'served-model',
      choices: [{ message: { content }, finish_reason: 'stop' }],
      ...(usage && { usage }),
    }),
  );

const sentBody = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>, call = 0) =>
  JSON.parse(String(fetchImpl.mock.calls[call]![1]!.body)) as Record<string, unknown> & {
    messages: { role: string; content: string }[];
  };

describe('openAiCompatibleProvider', () => {
  it('sends OpenRouter-only fields only for the openrouter flavor', async () => {
    const orFetch = vi.fn<typeof fetch>(async () => completion('{"ok":true}'));
    await openAiCompatibleProvider({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'k',
      model: 'm',
      flavor: 'openrouter',
      fetchImpl: orFetch,
    }).complete(request);
    expect(sentBody(orFetch)).toMatchObject({
      provider: { require_parameters: true },
      usage: { include: true },
      max_tokens: 100,
    });

    const ollamaFetch = vi.fn<typeof fetch>(async () =>
      completion('{"ok":true}', { prompt_tokens: 30, completion_tokens: 4 }),
    );
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5-coder:7b',
      flavor: 'ollama',
      fetchImpl: ollamaFetch,
    });
    const res = await llm.complete(request);
    expect(llm.name).toBe('ollama');
    expect(res.usage).toEqual({ inputTokens: 30, outputTokens: 4, costUsd: null });
    const [url, init] = ollamaFetch.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(Object.keys(init!.headers as object)).toEqual(['content-type']);
    const body = sentBody(ollamaFetch);
    expect(body).not.toHaveProperty('provider');
    expect(body).not.toHaveProperty('usage');
    expect(body).toMatchObject({
      model: 'qwen2.5-coder:7b',
      max_tokens: 100,
      temperature: 0,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true } },
    });
  });

  it('uses max_completion_tokens for OpenAI', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => completion('{"ok":true}'));
    await openAiCompatibleProvider({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'k',
      model: 'gpt-4.1-mini',
      flavor: 'openai',
      fetchImpl,
    }).complete(request);
    const body = sentBody(fetchImpl);
    expect(body.max_completion_tokens).toBe(100);
    expect(body).not.toHaveProperty('max_tokens');
  });

  it('downgrades json_schema → json_object → prompt once per instance', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const format = (JSON.parse(String(init?.body)) as { response_format?: { type: string } })
        .response_format?.type;
      if (format === 'json_schema')
        return new Response(
          JSON.stringify({ error: { message: "'response_format.type' json_schema unsupported" } }),
          { status: 400 },
        );
      if (format === 'json_object')
        return new Response(
          JSON.stringify({ error: "response_format must be 'json_schema' or 'text'" }),
          { status: 400 },
        );
      return completion('{"ok":true}');
    });
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://localhost:1234/v1',
      model: 'local',
      flavor: 'lmstudio',
      fetchImpl,
    });
    expect((await llm.complete(request)).text).toBe('{"ok":true}');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sentBody(fetchImpl, 1).response_format).toEqual({ type: 'json_object' });
    const last = sentBody(fetchImpl, 2);
    expect(last).not.toHaveProperty('response_format');
    expect(last.messages[0]!.content).toContain('"required":["ok"]');
    expect(llm.structuredOutput).toBe('prompt');

    await llm.complete(request);
    expect(fetchImpl).toHaveBeenCalledTimes(4); // remembered: no more failed attempts
  });

  it('stops at json_object when the server accepts it, and drops an unsupported temperature', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        temperature?: number;
        response_format?: { type: string };
      };
      if (body.response_format?.type === 'json_schema')
        return new Response(JSON.stringify({ error: { message: 'json_schema not supported' } }), {
          status: 400,
        });
      if (body.temperature !== undefined)
        return new Response(
          JSON.stringify({ error: { message: "Unsupported value: 'temperature'" } }),
          { status: 400 },
        );
      return completion('{"ok":true}');
    });
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://x/v1',
      model: 'm',
      flavor: 'generic',
      fetchImpl,
    });
    await llm.complete(request);
    expect(llm.structuredOutput).toBe('json_object');
    expect(sentBody(fetchImpl, 2)).not.toHaveProperty('temperature');
    expect(sentBody(fetchImpl, 2).messages[0]!.content).toContain('JSON Schema');
  });

  it('does not downgrade on unrelated 400s', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: { message: 'context too long' } }), { status: 400 }),
    );
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://x',
      model: 'm',
      flavor: 'generic',
      fetchImpl,
    });
    await expect(llm.complete(request)).rejects.toMatchObject({ status: 400, retryable: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('strips code fences and think blocks from the answer', async () => {
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://x',
      model: 'm',
      flavor: 'ollama',
      fetchImpl: async () => completion('```json\n{"ok":true}\n```'),
    });
    expect((await llm.complete(request)).text).toBe('{"ok":true}');
    expect(stripJsonWrapping('<think>hmm</think>\n```\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripJsonWrapping('{"a":"```"}')).toBe('{"a":"```"}');
  });

  it('times out with a retryable timeout error', async () => {
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://localhost:11434/v1',
      model: 'm',
      flavor: 'ollama',
      timeoutMs: 20,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
        ),
    });
    const error = await llm.complete(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({ kind: 'timeout', retryable: true });
  });

  it('reports unreachable servers as network errors', async () => {
    const llm = openAiCompatibleProvider({
      baseUrl: 'http://localhost:11434/v1',
      model: 'm',
      flavor: 'ollama',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(llm.complete(request)).rejects.toMatchObject({
      kind: 'network',
      message: expect.stringContaining('http://localhost:11434'),
    });
  });
});

describe('openAiCompatibleChat', () => {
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

  it('streams an Ollama-shaped SSE response and reads usage from the final chunk', async () => {
    const base = { id: 'chatcmpl-1', object: 'chat.completion.chunk', model: 'qwen2.5-coder:7b' };
    const stream = [
      chunk({
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant', content: 'Hel' }, finish_reason: null }],
      }),
      chunk({
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant', content: 'lo' }, finish_reason: null }],
      }).slice(0, 30),
      chunk({
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant', content: 'lo' }, finish_reason: null }],
      }).slice(30),
      chunk({
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: 'stop' }],
      }),
      chunk({ ...base, choices: [], usage: { prompt_tokens: 42, completion_tokens: 3 } }),
      'data: [DONE]\n\n',
    ];
    const fetchImpl = vi.fn<typeof fetch>(async () => sse(stream));
    const chat = openAiCompatibleChat({
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5-coder:7b',
      flavor: 'ollama',
      fetchImpl,
    });
    const deltas: string[] = [];
    const res = await chat.stream(
      { purpose: 't', system: 'sys', messages: [{ role: 'user', content: 'q' }], maxTokens: 50 },
      (d) => deltas.push(d),
    );
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(res).toMatchObject({
      text: 'Hello',
      model: 'qwen2.5-coder:7b',
      usage: { inputTokens: 42, outputTokens: 3, costUsd: null },
    });
    const body = sentBody(fetchImpl);
    expect(body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(body).not.toHaveProperty('usage');
  });

  it('cancels when the caller aborts', async () => {
    const controller = new AbortController();
    const chat = openAiCompatibleChat({
      baseUrl: 'http://localhost:11434/v1',
      model: 'm',
      flavor: 'ollama',
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
        ),
    });
    const pending = chat.stream(
      { purpose: 't', system: 's', messages: [], maxTokens: 1, signal: controller.signal },
      () => {},
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled', retryable: false });
  });

  it('raises Ollama-style string errors', async () => {
    const chat = openAiCompatibleChat({
      baseUrl: 'http://localhost:11434/v1',
      model: 'nope',
      flavor: 'ollama',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { message: 'model "nope" not found, try pulling it first' } }),
          { status: 404 },
        ),
    });
    await expect(
      chat.stream({ purpose: 't', system: 's', messages: [], maxTokens: 1 }, () => {}),
    ).rejects.toMatchObject({ status: 404, message: expect.stringContaining('not found') });
  });
});
