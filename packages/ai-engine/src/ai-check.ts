import { type AiConfig, createAi, type CreateAiOptions } from './ai-config';
import { LlmError } from './llm';

export interface AiCheckResult {
  ok: boolean;
  llm: { ok: boolean; latencyMs: number; model: string; error?: string };
  /** `skipped` when embeddings are off (full-text search only). */
  embeddings: {
    ok: boolean;
    skipped?: boolean;
    model?: string;
    /** The model's native vector size (stored zero-padded to 1536). */
    dimensions?: number;
    error?: string;
  };
  /** Advice that is not an error (e.g. Ollama's context window). */
  notes: string[];
}

const CHECK_SCHEMA = {
  name: 'doctor_check',
  schema: {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
    additionalProperties: false,
  },
};

/**
 * Tests a configuration end to end for `codeborito doctor`: one tiny structured completion and
 * one embedding, with messages that say what to do.
 */
export async function checkAi(
  config: AiConfig,
  options: CreateAiOptions = {},
): Promise<AiCheckResult> {
  const ai = createAi(config, options);
  const notes: string[] = [];
  if (config.provider === 'ollama')
    notes.push(
      'Ollama uses a small context window by default; lessons need more. Start it with ' +
        '`OLLAMA_CONTEXT_LENGTH=16384 ollama serve` (or more if your machine allows).',
    );

  const started = Date.now();
  let llm: AiCheckResult['llm'];
  try {
    const res = await ai.llm.complete({
      purpose: 'doctor.check',
      system: 'You are a health check. Answer with JSON only.',
      user: 'Reply with {"ok": true}.',
      schema: CHECK_SCHEMA,
      maxTokens: 256,
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      parsed = null;
    }
    llm =
      parsed && typeof parsed === 'object'
        ? { ok: true, latencyMs: Date.now() - started, model: res.model }
        : {
            ok: false,
            latencyMs: Date.now() - started,
            model: res.model,
            error: `${config.label} answered, but not with JSON. Structured output may not be supported by this model; try another model.`,
          };
  } catch (error) {
    llm = {
      ok: false,
      latencyMs: Date.now() - started,
      model: config.model,
      error: friendlyAiError(error, config, 'chat'),
    };
  }

  let embeddings: AiCheckResult['embeddings'];
  if (!ai.embedder) {
    embeddings = { ok: true, skipped: true };
    notes.push('Embeddings are off: the tutor uses full-text search only.');
  } else {
    try {
      await ai.embedder.embed(['codeborito doctor']);
      embeddings = {
        ok: true,
        model: ai.embedder.model,
        ...(ai.embedder.dimensions !== null && { dimensions: ai.embedder.dimensions }),
      };
    } catch (error) {
      embeddings = {
        ok: false,
        model: ai.embedder.model,
        error: friendlyAiError(error, config, 'embedding'),
      };
    }
  }

  return { ok: llm.ok && embeddings.ok, llm, embeddings, notes };
}

/** Turns a provider failure into a sentence that says what to do. */
export function friendlyAiError(
  error: unknown,
  config: AiConfig,
  which: 'chat' | 'embedding',
): string {
  const model = which === 'chat' ? config.model : (config.embeddingModel ?? config.model);
  const modelVar = which === 'chat' ? 'CODEBORITO_AI_MODEL' : 'CODEBORITO_AI_EMBEDDING_MODEL';
  const origin = (() => {
    try {
      return new URL(config.baseUrl).origin;
    } catch {
      return config.baseUrl;
    }
  })();
  if (!(error instanceof LlmError))
    return `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
  const detail = error.message;

  switch (error.kind) {
    case 'network':
      if (config.provider === 'ollama')
        return `Couldn't reach Ollama at ${origin} — is it running? Try \`ollama serve\` and \`ollama pull ${model}\`.`;
      if (config.provider === 'lmstudio')
        return `Couldn't reach LM Studio at ${origin} — start its local server (Developer tab, or \`lms server start\`) and load ${model}.`;
      return `Couldn't reach ${origin}${config.local ? ' — is the server running?' : ' — check your internet connection and CODEBORITO_AI_BASE_URL.'}`;
    case 'timeout':
      return `${config.label} didn't answer in time (${detail.replace(/^.*timed out /, 'timed out ')}).${config.local ? ' Local models can be slow on first load; try again, or use a smaller model.' : ''}`;
    case 'cancelled':
      return 'The check was cancelled.';
    default:
      break;
  }

  const status = error.status;
  const notFound =
    status === 404 ||
    /model.*(not found|does not exist|not exist|unknown)|no such model/i.test(detail);
  if (notFound) {
    if (config.provider === 'ollama')
      return `Model "${model}" isn't available in Ollama — run \`ollama pull ${model}\` (see \`ollama list\` for what you have) or change ${modelVar}.`;
    if (config.provider === 'lmstudio')
      return `Model "${model}" isn't loaded in LM Studio — download/load it, or set ${modelVar} to the identifier LM Studio shows.`;
    return `Model "${model}" was not found at ${config.label.split(' · ')[0]} — check the name in ${modelVar}.`;
  }
  if (status === 401 || status === 403)
    return `The API key was rejected (${status}) — check CODEBORITO_AI_API_KEY.`;
  if (status === 402)
    return 'The provider says the account is out of credits (402) — top up or use another key.';
  if (status === 429) return 'Rate limited by the provider (429) — wait a moment and try again.';
  if (
    which === 'embedding' &&
    error.kind === 'http' &&
    /does not support|not support.*embed|embedding/i.test(detail)
  )
    return `"${model}" can't produce embeddings: ${detail}. Set ${modelVar} to an embedding model, or to none for full-text search only.`;
  return detail;
}
