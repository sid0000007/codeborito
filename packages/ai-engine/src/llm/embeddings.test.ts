import { describe, expect, it, vi } from 'vitest';
import { EMBEDDING_DIMENSIONS, hashingEmbeddings, openRouterEmbeddings } from './embeddings';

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

  it('rejects vectors of the wrong size and makes no call for no input', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }] })),
    );
    const e = openRouterEmbeddings({ apiKey: 'k', model: 'm', fetchImpl });
    await expect(e.embed(['a'])).rejects.toThrow(/3 dimensions/);
    expect((await e.embed([])).vectors).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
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
