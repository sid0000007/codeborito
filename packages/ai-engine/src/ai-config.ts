import { z } from 'zod';
import {
  type ChatStreamer,
  type LlmProvider,
  type OpenAiFlavor,
  OPENROUTER_BASE_URL,
  openAiCompatibleChat,
  openAiCompatibleEmbeddings,
  openAiCompatibleProvider,
  type SizedEmbeddingProvider,
} from './llm';

/**
 * Bring your own AI (Phase C2, D29): one OpenAI-compatible provider, configured by
 * `CODEBORITO_AI_*`, with presets for OpenRouter, OpenAI, Ollama and LM Studio.
 */
export const AI_PROVIDERS = ['openrouter', 'openai', 'ollama', 'lmstudio', 'custom'] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

interface Preset {
  label: string;
  flavor: OpenAiFlavor;
  baseUrl: string | null;
  needsKey: boolean;
  /** Null: the user must name one. */
  model: string | null;
  /** Null: no embeddings unless the user names a model. */
  embeddingModel: string | null;
}

export const AI_PRESETS: Readonly<Record<AiProviderId, Preset>> = {
  openrouter: {
    label: 'OpenRouter',
    flavor: 'openrouter',
    baseUrl: OPENROUTER_BASE_URL,
    needsKey: true,
    // D15: cheap, strong at structured output, routed to providers honouring strict schemas.
    model: 'deepseek/deepseek-v4.1-flash',
    embeddingModel: 'openai/text-embedding-3-small',
  },
  openai: {
    label: 'OpenAI',
    flavor: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    // Cheap, non-reasoning (so the whole token budget goes to the answer), strict JSON schema
    // and temperature supported.
    model: 'gpt-4.1-mini',
    embeddingModel: 'text-embedding-3-small',
  },
  ollama: {
    label: 'Ollama',
    flavor: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    needsKey: false,
    // ~4.7 GB, runs on a 16 GB laptop, good at code and at following a JSON schema.
    model: 'qwen2.5-coder:7b',
    // 768 dimensions (zero-padded to 1536), 274 MB.
    embeddingModel: 'nomic-embed-text',
  },
  lmstudio: {
    label: 'LM Studio',
    flavor: 'lmstudio',
    baseUrl: 'http://localhost:1234/v1',
    needsKey: false,
    // Model identifiers depend on what the user downloaded.
    model: null,
    embeddingModel: null,
  },
  custom: {
    label: 'OpenAI-compatible API',
    flavor: 'generic',
    baseUrl: null,
    needsKey: false,
    model: null,
    embeddingModel: null,
  },
};

const optionalText = () =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined);

/** AI env settings; spread into an app's env schema (like `mediaEnvShape`). */
export const aiEnvShape = {
  /** openrouter | openai | ollama | lmstudio | custom; unset or `none` → AI features off. */
  CODEBORITO_AI_PROVIDER: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() || undefined : v),
    z.enum([...AI_PROVIDERS, 'none']).optional(),
  ),
  /** Overrides the preset's API root (required for `custom`), e.g. http://gpu-box:11434/v1. */
  CODEBORITO_AI_BASE_URL: optionalText().pipe(z.url().optional()),
  /** Required for openrouter and openai; optional elsewhere. */
  CODEBORITO_AI_API_KEY: optionalText(),
  /** Chat model; defaults per preset (required for lmstudio and custom). */
  CODEBORITO_AI_MODEL: optionalText(),
  /** Embedding model; defaults per preset; `none` → full-text search only. */
  CODEBORITO_AI_EMBEDDING_MODEL: optionalText(),
  /** Back-compat (hosted track): used when CODEBORITO_AI_PROVIDER is unset. */
  OPENROUTER_API_KEY: optionalText(),
  OPENROUTER_MODEL: optionalText(),
  OPENROUTER_EMBEDDING_MODEL: optionalText(),
};

export type AiEnv = z.infer<z.ZodObject<typeof aiEnvShape>>;

export interface AiConfig {
  provider: AiProviderId;
  /** API root without a trailing slash. */
  baseUrl: string;
  apiKey: string | null;
  model: string;
  /** Null: no embeddings (full-text retrieval only). */
  embeddingModel: string | null;
  /**
   * True only when the base URL is a loopback host (localhost, 127.0.0.0/8, ::1): nothing
   * leaves the machine. Drives the panel's privacy indicator.
   */
  local: boolean;
  /** For display, e.g. `Ollama · qwen2.5-coder:7b`. Never contains the key. */
  label: string;
}

/** A setting combination that cannot work; the message says what to set. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigError';
  }
}

/** Is the URL's host a loopback address? Hostnames other than `localhost` are not trusted. */
export function isLoopbackUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (/^::ffff:127\./.test(host)) return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function normaliseBaseUrl(provider: AiProviderId, url: string): string {
  const trimmed = url.replace(/\/+$/, '');
  // `OLLAMA_HOST`-style values (http://host:11434) lack the OpenAI-compatible `/v1` root.
  if ((provider === 'ollama' || provider === 'lmstudio') && new URL(trimmed).pathname === '/')
    return `${trimmed}/v1`;
  return trimmed;
}

/**
 * Resolves the AI settings, or null when AI is off. Throws AiConfigError for settings that
 * cannot work (missing key, model or base URL).
 */
export function aiConfigFrom(env: Partial<AiEnv>): AiConfig | null {
  let provider = env.CODEBORITO_AI_PROVIDER;
  let model = env.CODEBORITO_AI_MODEL;
  let embeddingModel = env.CODEBORITO_AI_EMBEDDING_MODEL;
  let apiKey = env.CODEBORITO_AI_API_KEY;
  if (!provider && env.OPENROUTER_API_KEY) {
    provider = 'openrouter';
    apiKey = env.OPENROUTER_API_KEY;
    model ??= env.OPENROUTER_MODEL;
    embeddingModel ??= env.OPENROUTER_EMBEDDING_MODEL;
  }
  if (!provider || provider === 'none') return null;
  if (provider === 'openrouter') apiKey ??= env.OPENROUTER_API_KEY;

  const preset = AI_PRESETS[provider];
  const rawBase = env.CODEBORITO_AI_BASE_URL ?? preset.baseUrl;
  if (!rawBase)
    throw new AiConfigError(
      `CODEBORITO_AI_BASE_URL is required for CODEBORITO_AI_PROVIDER=${provider} (e.g. https://api.groq.com/openai/v1)`,
    );
  if (preset.needsKey && !apiKey)
    throw new AiConfigError(
      `CODEBORITO_AI_API_KEY is required for CODEBORITO_AI_PROVIDER=${provider}`,
    );
  const chatModel = model ?? preset.model;
  if (!chatModel)
    throw new AiConfigError(
      `CODEBORITO_AI_MODEL is required for CODEBORITO_AI_PROVIDER=${provider}` +
        (provider === 'lmstudio' ? ' (the model identifier shown in LM Studio)' : ''),
    );
  const embedding = embeddingModel ?? preset.embeddingModel;

  if (!URL.canParse(rawBase)) throw new AiConfigError('CODEBORITO_AI_BASE_URL is not a valid URL');
  const baseUrl = normaliseBaseUrl(provider, rawBase);
  const local = isLoopbackUrl(baseUrl);
  const name = provider === 'custom' ? new URL(baseUrl).host : preset.label;
  return {
    provider,
    baseUrl,
    apiKey: apiKey ?? null,
    model: chatModel,
    embeddingModel: embedding && embedding.toLowerCase() !== 'none' ? embedding : null,
    local,
    label: `${name} · ${chatModel}`,
  };
}

export interface CreateAiOptions {
  fetchImpl?: typeof fetch;
  /** Overrides the per-flavor default (300 s local, 120 s remote). */
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export interface Ai {
  llm: LlmProvider;
  chat: ChatStreamer;
  /** Null when embeddings are off. */
  embedder: SizedEmbeddingProvider | null;
}

/** Builds the providers for a resolved configuration. */
export function createAi(config: AiConfig, options: CreateAiOptions = {}): Ai {
  const flavor = AI_PRESETS[config.provider].flavor;
  // A custom server on this machine is as slow as Ollama.
  const timeoutMs = options.timeoutMs ?? (config.local ? 300_000 : undefined);
  const common = {
    baseUrl: config.baseUrl,
    flavor,
    ...(config.apiKey && { apiKey: config.apiKey }),
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(options.fetchImpl && { fetchImpl: options.fetchImpl }),
    ...(options.headers && { headers: options.headers }),
  };
  return {
    llm: openAiCompatibleProvider({ ...common, model: config.model }),
    chat: openAiCompatibleChat({ ...common, model: config.model }),
    embedder: config.embeddingModel
      ? openAiCompatibleEmbeddings({ ...common, model: config.embeddingModel })
      : null,
  };
}
