import { LlmError } from './types';

/** Vector size stored in `knowledge_chunks.embedding`; every embedding model must produce it. */
export const EMBEDDING_DIMENSIONS = 1536;

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  inputTokens: number;
  costUsd: number | null;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

export interface OpenRouterEmbeddingOptions {
  apiKey: string;
  /** e.g. `openai/text-embedding-3-small`. */
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface EmbeddingResponse {
  model?: string;
  data?: { index: number; embedding: number[] }[];
  usage?: { prompt_tokens?: number; total_tokens?: number; cost?: number };
  error?: { message?: string; code?: number | string };
}

/** OpenRouter's OpenAI-compatible embeddings endpoint. */
export function openRouterEmbeddings(options: OpenRouterEmbeddingOptions): EmbeddingProvider {
  const baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    name: 'openrouter',
    model: options.model,
    async embed(texts) {
      if (!texts.length) return { vectors: [], model: options.model, inputTokens: 0, costUsd: 0 };
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/embeddings`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            input: texts,
            dimensions: EMBEDDING_DIMENSIONS,
            usage: { include: true },
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        throw new LlmError(
          timedOut ? 'Embedding request timed out' : 'Embedding request failed to send',
          true,
        );
      }
      let body: EmbeddingResponse;
      try {
        body = (await res.json()) as EmbeddingResponse;
      } catch {
        throw new LlmError(
          `Embedding provider returned HTTP ${res.status} without JSON`,
          res.status >= 500,
        );
      }
      if (!res.ok || body.error) {
        const status = res.ok ? Number(body.error?.code) || 502 : res.status;
        const detail = (body.error?.message ?? '').slice(0, 200);
        throw new LlmError(
          `Embedding provider error ${status}${detail ? `: ${detail}` : ''}`,
          status === 408 || status === 429 || status >= 500,
        );
      }
      const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
      if (data.length !== texts.length)
        throw new LlmError(
          `Embedding provider returned ${data.length} vectors for ${texts.length} inputs`,
          true,
        );
      for (const d of data)
        if (d.embedding.length !== EMBEDDING_DIMENSIONS)
          throw new LlmError(
            `Embedding model returned ${d.embedding.length} dimensions; ${EMBEDDING_DIMENSIONS} are required`,
            false,
          );
      return {
        vectors: data.map((d) => d.embedding),
        model: body.model ?? options.model,
        inputTokens: body.usage?.prompt_tokens ?? body.usage?.total_tokens ?? 0,
        costUsd: typeof body.usage?.cost === 'number' ? body.usage.cost : null,
      };
    },
  };
}

/**
 * Deterministic embedder for tests and offline evaluation: hashed bag of identifier parts,
 * L2-normalised. Captures lexical overlap only, never semantics.
 */
export function hashingEmbeddings(): EmbeddingProvider & { calls: number } {
  const provider = {
    name: 'hashing',
    model: 'hashing-v1',
    calls: 0,
    async embed(texts: string[]): Promise<EmbeddingResult> {
      provider.calls++;
      return {
        vectors: texts.map(hashVector),
        model: 'hashing-v1',
        inputTokens: texts.reduce((n, t) => n + Math.ceil(t.length / 4), 0),
        costUsd: 0,
      };
    },
  };
  return provider;
}

export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

function hashVector(text: string): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const token of tokenize(text)) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 16777619);
    v[(h >>> 0) % EMBEDDING_DIMENSIONS]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
