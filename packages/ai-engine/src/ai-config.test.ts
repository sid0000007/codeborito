import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiConfigError, aiConfigFrom, aiEnvShape, createAi, isLoopbackUrl } from './ai-config';
import { checkAi } from './ai-check';

const parse = (env: Record<string, string>) => z.object(aiEnvShape).parse(env);
const config = (env: Record<string, string>) => aiConfigFrom(parse(env));

describe('aiConfigFrom', () => {
  it('is off without a provider, or with none', () => {
    expect(config({})).toBeNull();
    expect(config({ CODEBORITO_AI_PROVIDER: '' })).toBeNull();
    expect(config({ CODEBORITO_AI_PROVIDER: 'none', OPENROUTER_API_KEY: 'k' })).toBeNull();
  });

  it('applies presets', () => {
    expect(config({ CODEBORITO_AI_PROVIDER: 'ollama' })).toEqual({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: null,
      model: 'qwen2.5-coder:7b',
      embeddingModel: 'nomic-embed-text',
      local: true,
      label: 'Ollama · qwen2.5-coder:7b',
    });
    expect(
      config({ CODEBORITO_AI_PROVIDER: 'OpenAI', CODEBORITO_AI_API_KEY: 'sk-x' }),
    ).toMatchObject({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      embeddingModel: 'text-embedding-3-small',
      local: false,
    });
    expect(
      config({ CODEBORITO_AI_PROVIDER: 'openrouter', CODEBORITO_AI_API_KEY: 'k' }),
    ).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash',
      embeddingModel: 'openai/text-embedding-3-small',
      local: false,
    });
    expect(
      config({ CODEBORITO_AI_PROVIDER: 'lmstudio', CODEBORITO_AI_MODEL: 'qwen3-8b' }),
    ).toMatchObject({ baseUrl: 'http://localhost:1234/v1', embeddingModel: null, local: true });
  });

  it('honours overrides and `none` embeddings', () => {
    expect(
      config({
        CODEBORITO_AI_PROVIDER: 'ollama',
        CODEBORITO_AI_BASE_URL: 'http://127.0.0.1:11434',
        CODEBORITO_AI_MODEL: 'llama3.2:3b',
        CODEBORITO_AI_EMBEDDING_MODEL: 'none',
      }),
    ).toMatchObject({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'llama3.2:3b',
      embeddingModel: null,
      local: true,
    });
    expect(
      config({
        CODEBORITO_AI_PROVIDER: 'ollama',
        CODEBORITO_AI_BASE_URL: 'http://gpu-box.lan:11434/v1',
      }),
    ).toMatchObject({ local: false });
    expect(
      config({
        CODEBORITO_AI_PROVIDER: 'custom',
        CODEBORITO_AI_BASE_URL: 'https://api.groq.com/openai/v1/',
        CODEBORITO_AI_API_KEY: 'gsk',
        CODEBORITO_AI_MODEL: 'llama-3.3-70b-versatile',
      }),
    ).toMatchObject({
      baseUrl: 'https://api.groq.com/openai/v1',
      embeddingModel: null,
      label: 'api.groq.com · llama-3.3-70b-versatile',
      local: false,
    });
  });

  it('falls back to the OPENROUTER_* settings when no provider is set', () => {
    expect(
      config({
        OPENROUTER_API_KEY: 'sk-or',
        OPENROUTER_MODEL: 'x/y',
        OPENROUTER_EMBEDDING_MODEL: 'openai/text-embedding-3-large',
      }),
    ).toMatchObject({
      provider: 'openrouter',
      apiKey: 'sk-or',
      model: 'x/y',
      embeddingModel: 'openai/text-embedding-3-large',
    });
    expect(config({ OPENROUTER_API_KEY: 'sk-or' })).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash',
    });
    expect(config({ OPENROUTER_API_KEY: '' })).toBeNull();
  });

  it('explains settings that cannot work', () => {
    expect(() => config({ CODEBORITO_AI_PROVIDER: 'openai' })).toThrow(AiConfigError);
    expect(() => config({ CODEBORITO_AI_PROVIDER: 'openai' })).toThrow(/CODEBORITO_AI_API_KEY/);
    expect(() => config({ CODEBORITO_AI_PROVIDER: 'custom' })).toThrow(/CODEBORITO_AI_BASE_URL/);
    expect(() => config({ CODEBORITO_AI_PROVIDER: 'lmstudio' })).toThrow(/CODEBORITO_AI_MODEL/);
    expect(() => parse({ CODEBORITO_AI_PROVIDER: 'anthropic' })).toThrow();
    expect(() => parse({ CODEBORITO_AI_BASE_URL: 'not a url' })).toThrow();
  });
});

describe('isLoopbackUrl', () => {
  it('accepts only loopback hosts', () => {
    for (const url of [
      'http://localhost:11434/v1',
      'http://127.0.0.1:1234',
      'http://127.8.0.1',
      'http://[::1]:11434',
      'http://ollama.localhost',
    ])
      expect(isLoopbackUrl(url), url).toBe(true);
    for (const url of [
      'https://openrouter.ai/api/v1',
      'http://192.168.1.5:11434',
      'http://0.0.0.0:11434',
      'http://localhost.evil.com',
      'http://127.0.0.1.nip.io',
      'nonsense',
    ])
      expect(isLoopbackUrl(url), url).toBe(false);
  });
});

describe('createAi', () => {
  it('builds providers named after the preset, with no embedder when off', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] }),
        ),
    );
    const ai = createAi(
      config({ CODEBORITO_AI_PROVIDER: 'lmstudio', CODEBORITO_AI_MODEL: 'qwen3-8b' })!,
      { fetchImpl },
    );
    expect(ai.llm.name).toBe('lmstudio');
    expect(ai.chat.model).toBe('qwen3-8b');
    expect(ai.embedder).toBeNull();
    await ai.llm.complete({
      purpose: 't',
      system: 's',
      user: 'u',
      schema: { name: 'n', schema: {} },
      maxTokens: 5,
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://localhost:1234/v1/chat/completions');
  });
});

describe('checkAi', () => {
  const ollama = config({ CODEBORITO_AI_PROVIDER: 'ollama' })!;

  it('reports success with latency and the native embedding size', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/embeddings')
        ? new Response(JSON.stringify({ data: [{ index: 0, embedding: new Array(768).fill(1) }] }))
        : new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
            }),
          ),
    );
    const res = await checkAi(ollama, { fetchImpl });
    expect(res.ok).toBe(true);
    expect(res.llm).toMatchObject({ ok: true, latencyMs: expect.any(Number) });
    expect(res.embeddings).toEqual({ ok: true, model: 'nomic-embed-text', dimensions: 768 });
    expect(res.notes.join(' ')).toMatch(/OLLAMA_CONTEXT_LENGTH/);
  });

  it('says how to start Ollama when it is not running', async () => {
    const res = await checkAi(ollama, {
      fetchImpl: async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      },
    });
    expect(res.ok).toBe(false);
    expect(res.llm.error).toBe(
      "Couldn't reach Ollama at http://localhost:11434 — is it running? Try `ollama serve` and `ollama pull qwen2.5-coder:7b`.",
    );
    expect(res.embeddings.error).toMatch(/ollama pull nomic-embed-text/);
  });

  it('explains a missing model and a rejected key', async () => {
    const missing = await checkAi(ollama, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: { message: 'model "qwen2.5-coder:7b" not found, try pulling it first' },
          }),
          { status: 404 },
        ),
    });
    expect(missing.llm.error).toMatch(
      /isn't available in Ollama — run `ollama pull qwen2.5-coder:7b`/,
    );

    const openai = config({ CODEBORITO_AI_PROVIDER: 'openai', CODEBORITO_AI_API_KEY: 'sk-bad' })!;
    const denied = await checkAi(openai, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-bad' } }), {
          status: 401,
        }),
    });
    expect(denied.llm.error).toBe('The API key was rejected (401) — check CODEBORITO_AI_API_KEY.');
    expect(denied.embeddings.error).toBe(denied.llm.error);
  });

  it('skips embeddings when they are off', async () => {
    const res = await checkAi(
      config({ CODEBORITO_AI_PROVIDER: 'ollama', CODEBORITO_AI_EMBEDDING_MODEL: 'none' })!,
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
            }),
          ),
      },
    );
    expect(res.ok).toBe(true);
    expect(res.embeddings).toEqual({ ok: true, skipped: true });
  });
});
