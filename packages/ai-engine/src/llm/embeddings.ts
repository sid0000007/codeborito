import {
  endpoint,
  errorDetail,
  errorStatus,
  hasError,
  httpError,
  type OpenAiCompatibleOptions,
  postJson,
  providerName,
  readBody,
} from './http';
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

export interface OpenAiCompatibleEmbeddingOptions extends OpenAiCompatibleOptions {
  /** Inputs per request (default 64). */
  batchSize?: number;
}

/** An embedder whose native vector size is known once it has answered. */
export interface SizedEmbeddingProvider extends EmbeddingProvider {
  /** The model's own vector size (before padding); null until the first answer. */
  readonly dimensions: number | null;
}

interface EmbeddingResponse {
  model?: string;
  data?: { index: number; embedding: number[] }[];
  usage?: { prompt_tokens?: number; total_tokens?: number; cost?: number };
}

/**
 * Pads a vector with zeros to {@link EMBEDDING_DIMENSIONS} so models of any smaller size fit the
 * fixed `vector(1536)` column.
 *
 * This changes no ranking: for a ⊕ 0 and b ⊕ 0 the appended zeros add nothing to the dot
 * product (Σ aᵢbᵢ + Σ 0·0) nor to either norm (√(Σ aᵢ² + Σ 0²)), so inner product, cosine
 * distance and Euclidean distance are exactly those of the original vectors. Query and chunk
 * vectors come from the same model and are padded alike.
 */
export function padEmbedding(vector: number[]): number[] {
  if (vector.length > EMBEDDING_DIMENSIONS)
    throw new RangeError(`Cannot pad ${vector.length} dimensions to ${EMBEDDING_DIMENSIONS}`);
  if (vector.length === EMBEDDING_DIMENSIONS) return vector;
  return [...vector, ...new Array<number>(EMBEDDING_DIMENSIONS - vector.length).fill(0)];
}

/** OpenAI's text-embedding-3 models can shorten their vectors server-side (`dimensions`). */
const acceptsDimensions = (model: string) => /text-embedding-3/.test(model);

/**
 * Embeddings from any OpenAI-compatible `/embeddings` endpoint (OpenRouter, OpenAI, Ollama,
 * LM Studio, …). Inputs are sent in batches; vectors shorter than 1536 are zero-padded (see
 * {@link padEmbedding}); longer ones are rejected unless the model can shorten them.
 */
export function openAiCompatibleEmbeddings(
  options: OpenAiCompatibleEmbeddingOptions,
): SizedEmbeddingProvider {
  const ep = endpoint(options);
  const batchSize = Math.max(1, options.batchSize ?? 64);
  const sendDimensions =
    ep.flavor !== 'ollama' && ep.flavor !== 'lmstudio' && acceptsDimensions(ep.model);
  let dimensions: number | null = null;

  async function embedBatch(texts: string[]): Promise<EmbeddingResult> {
    const res = await postJson(
      ep,
      '/embeddings',
      {
        model: ep.model,
        input: texts,
        ...(sendDimensions && { dimensions: EMBEDDING_DIMENSIONS }),
        ...(ep.flavor === 'openrouter' && { usage: { include: true } }),
      },
      'Embedding',
    );
    const { json, raw } = await readBody<EmbeddingResponse>(res);
    if (!res.ok || hasError(json))
      throw httpError('Embedding', errorStatus(res, json), errorDetail(json, raw));
    if (!json)
      throw new LlmError(`Embedding provider returned HTTP ${res.status} without JSON`, true);
    const data = [...(json.data ?? [])].sort((a, b) => a.index - b.index);
    if (data.length !== texts.length)
      throw new LlmError(
        `Embedding provider returned ${data.length} vectors for ${texts.length} inputs`,
        true,
      );
    const size = data[0]!.embedding.length;
    if (!size || data.some((d) => d.embedding.length !== size))
      throw new LlmError('Embedding provider returned vectors of different sizes', true);
    if (size > EMBEDDING_DIMENSIONS)
      throw new LlmError(
        `Embedding model ${ep.model} returns ${size} dimensions; at most ${EMBEDDING_DIMENSIONS} are supported. ` +
          'Choose a smaller embedding model (e.g. nomic-embed-text, 768) or disable embeddings ' +
          '(full-text search only).',
        false,
      );
    dimensions = size;
    return {
      vectors: data.map((d) => padEmbedding(d.embedding)),
      model: json.model ?? ep.model,
      inputTokens: json.usage?.prompt_tokens ?? json.usage?.total_tokens ?? 0,
      costUsd: typeof json.usage?.cost === 'number' ? json.usage.cost : null,
    };
  }

  return {
    name: providerName(ep.flavor),
    model: ep.model,
    get dimensions() {
      return dimensions;
    },
    async embed(texts) {
      if (!texts.length) return { vectors: [], model: ep.model, inputTokens: 0, costUsd: 0 };
      const out: EmbeddingResult = { vectors: [], model: ep.model, inputTokens: 0, costUsd: null };
      for (let i = 0; i < texts.length; i += batchSize) {
        const r = await embedBatch(texts.slice(i, i + batchSize));
        out.vectors.push(...r.vectors);
        out.model = r.model;
        out.inputTokens += r.inputTokens;
        if (r.costUsd !== null) out.costUsd = (out.costUsd ?? 0) + r.costUsd;
      }
      return out;
    },
  };
}

/** OpenRouter preset of {@link openAiCompatibleEmbeddings}. */
export function openRouterEmbeddings(options: OpenRouterEmbeddingOptions): SizedEmbeddingProvider {
  return openAiCompatibleEmbeddings({
    ...options,
    baseUrl: options.baseUrl ?? 'https://openrouter.ai/api/v1',
    flavor: 'openrouter',
    timeoutMs: options.timeoutMs ?? 60_000,
  });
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
