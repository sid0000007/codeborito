import { describe, expect, it, vi } from 'vitest';
import {
  EMBEDDING_DIMENSIONS,
  hashingEmbeddings,
  openAiCompatibleEmbeddings,
  openRouterEmbeddings,
  padEmbedding,
} from './embeddings';
import { LlmError } from './types';

const vec = (x: number) => new Array(EMBEDDING_DIMENSIONS).fill(x);

describe('openRouterEmbeddings', () => {
  it('requests the fixed dimension and returns vectors in input order', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: vec(2) },
              { index: 0, embedding: vec(1) },
            ],
            usage: { prompt_tokens: 12, cost: 0.0000002 },
          }),
        ),
    );
    const e = openRouterEmbeddings({
      apiKey: 'k',
      model: 'openai/text-embedding-3-small',
      fetchImpl,
    });
    const res = await e.embed(['a', 'b']);
    expect(res.vectors.map((v) => v[0])).toEqual([1, 2]);
    expect(res).toMatchObject({ inputTokens: 12, costUsd: 0.0000002 });
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string);
    expect(body).toMatchObject({
      model: 'openai/text-embedding-3-small',
      input: ['a', 'b'],
      dimensions: 1536,
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://openrouter.ai/api/v1/embeddings');
  });

  it('makes no call for no input', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const e = openRouterEmbeddings({ apiKey: 'k', model: 'm', fetchImpl });
    expect((await e.embed([])).vectors).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

const embeddingServer = (dims: number, extra: object = {}) =>
  vi.fn<typeof fetch>(async (_url, init) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    return new Response(
      JSON.stringify({
        data: input.map((t, index) => ({
          index,
          embedding: Array.from({ length: dims }, (_, i) => ((t.length + 1) * (i + 3)) % 7),
        })),
        usage: { prompt_tokens: input.length },
        ...extra,
      }),
    );
  });

describe('openAiCompatibleEmbeddings', () => {
  const cosine = (a: number[], b: number[]) => {
    const dot = a.reduce((s, v, i) => s + v * b[i]!, 0);
    return dot / (Math.hypot(...a) * Math.hypot(...b));
  };

  it('zero-pads short vectors without changing cosine similarity or inner product', () => {
    const a = [0.3, -1.2, 2.5, 0.1];
    const b = [1.1, 0.4, -0.7, 2.0];
    const pa = padEmbedding(a);
    const pb = padEmbedding(b);
    expect(pa).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(pa.slice(4).every((x) => x === 0)).toBe(true);
    expect(cosine(pa, pb)).toBeCloseTo(cosine(a, b), 12);
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    expect(dot(pa, pb)).toBeCloseTo(dot(a, b), 12);
  });

  it('pads an Ollama model (768 dims), records the native size and sends no dimensions', async () => {
    const fetchImpl = embeddingServer(768);
    const e = openAiCompatibleEmbeddings({
      baseUrl: 'http://localhost:11434/v1/',
      model: 'nomic-embed-text',
      flavor: 'ollama',
      fetchImpl,
    });
    expect(e.dimensions).toBeNull();
    const res = await e.embed(['abc', 'de']);
    expect(res.vectors.every((v) => v.length === EMBEDDING_DIMENSIONS)).toBe(true);
    expect(e.dimensions).toBe(768);
    expect(res.costUsd).toBeNull();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/v1/embeddings');
    const body = JSON.parse(String(init!.body));
    expect(body).toEqual({ model: 'nomic-embed-text', input: ['abc', 'de'] });
    expect(init!.headers).not.toHaveProperty('authorization');
  });

  it('rejects models above 1536 dimensions with a clear, non-retryable error', async () => {
    const e = openAiCompatibleEmbeddings({
      baseUrl: 'http://localhost:11434/v1',
      model: 'big-embed',
      flavor: 'ollama',
      fetchImpl: embeddingServer(3072),
    });
    const error = await e.embed(['a']).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).retryable).toBe(false);
    expect((error as LlmError).message).toMatch(/3072 dimensions; at most 1536/);
  });

  it('asks text-embedding-3 models for 1536 dimensions on OpenAI', async () => {
    const fetchImpl = embeddingServer(1536);
    const e = openAiCompatibleEmbeddings({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk',
      model: 'text-embedding-3-large',
      flavor: 'openai',
      fetchImpl,
    });
    await e.embed(['a']);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body))).toEqual({
      model: 'text-embedding-3-large',
      input: ['a'],
      dimensions: 1536,
    });
  });

  it('batches inputs, keeps order and sums usage and cost', async () => {
    const fetchImpl = embeddingServer(4, { usage: { prompt_tokens: 5, cost: 0.001 } });
    const e = openAiCompatibleEmbeddings({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'k',
      model: 'm',
      flavor: 'openrouter',
      batchSize: 64,
      fetchImpl,
    });
    const texts = Array.from({ length: 150 }, (_, i) => 'x'.repeat(i));
    const res = await e.embed(texts);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const sizes = fetchImpl.mock.calls.map(
      ([, init]) => (JSON.parse(String(init!.body)) as { input: string[] }).input.length,
    );
    expect(sizes).toEqual([64, 64, 22]);
    expect(res.vectors).toHaveLength(150);
    // Vector i was computed from text i (length i).
    expect(res.vectors[149]![0]).toBe((150 * 3) % 7);
    expect(res.inputTokens).toBe(15);
    expect(res.costUsd).toBeCloseTo(0.003);
  });
});

describe('hashingEmbeddings', () => {
  it('is deterministic, normalised and lexical', async () => {
    const e = hashingEmbeddings();
    const [a, b, c] = (await e.embed(['verifyToken jwt', 'jwt verify token', 'render list']))
      .vectors;
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    expect(dot(a!, a!)).toBeCloseTo(1);
    expect(dot(a!, b!)).toBeCloseTo(1);
    expect(dot(a!, c!)).toBeCloseTo(0);
  });
});
