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
import {
  type ChatRequest,
  type ChatStreamer,
  LlmError,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmUsage,
} from './types';

export type { OpenAiCompatibleOptions, OpenAiFlavor } from './http';
export { defaultTimeoutMs } from './http';

/**
 * How structured output is requested. Servers that reject one mode are downgraded to the next
 * (once per provider instance): strict JSON schema → JSON mode + schema in the prompt → schema
 * in the prompt only (LM Studio, for one, rejects `json_object`). Callers validate and repair
 * answers, so a looser mode only costs some reliability.
 */
export type StructuredOutputMode = 'json_schema' | 'json_object' | 'prompt';

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
}

interface ChatCompletion {
  model?: string;
  choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: Usage;
}

const readUsage = (u: Usage | undefined): LlmUsage => ({
  inputTokens: u?.prompt_tokens ?? 0,
  outputTokens: u?.completion_tokens ?? 0,
  // Only when the provider reports it (OpenRouter does); local models report none.
  costUsd: typeof u?.cost === 'number' ? u.cost : null,
});

/** Does a 400 answer complain about the structured-output request? */
const rejectsResponseFormat = (detail: string) =>
  /response_format|json_schema|json_object|structured output|grammar/i.test(detail);
const rejectsTemperature = (detail: string) => /temperature/i.test(detail);

/**
 * Removes what models wrap around a JSON answer: a leading `<think>…</think>` block (reasoning
 * models served without a separate reasoning field) and ```json fences.
 */
export function stripJsonWrapping(text: string): string {
  let t = text.replace(/^\s*<think>[\s\S]*?<\/think>/i, '').trim();
  const fenced = /^```[a-zA-Z]*[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/.exec(t);
  if (fenced) t = fenced[1]!.trim();
  return t;
}

function schemaInstruction(schema: LlmRequest['schema']): string {
  return (
    '\n\nAnswer with one JSON object only: no prose, no code fences. It must match this JSON ' +
    `Schema:\n${JSON.stringify(schema.schema)}`
  );
}

/**
 * Chat completions with a JSON-schema constrained answer against any OpenAI-compatible API:
 * OpenRouter, OpenAI, Groq, Together, Ollama (`/v1`), LM Studio, vLLM, ….
 */
export function openAiCompatibleProvider(
  options: OpenAiCompatibleOptions,
): LlmProvider & { readonly structuredOutput: StructuredOutputMode } {
  const ep = endpoint(options);
  let mode: StructuredOutputMode = 'json_schema';
  let sendTemperature = true;

  const body = (request: LlmRequest) => ({
    model: ep.model,
    messages: [
      {
        role: 'system',
        content:
          mode === 'json_schema'
            ? request.system
            : request.system + schemaInstruction(request.schema),
      },
      { role: 'user', content: request.user },
    ],
    // OpenAI's reasoning models accept only the newer name; every OpenAI model accepts it.
    [ep.flavor === 'openai' ? 'max_completion_tokens' : 'max_tokens']: request.maxTokens,
    ...(sendTemperature && { temperature: 0 }),
    ...(mode === 'json_schema' && {
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schema.name, strict: true, schema: request.schema.schema },
      },
    }),
    ...(mode === 'json_object' && { response_format: { type: 'json_object' } }),
    // OpenRouter: route only to providers that honour every parameter, and report cost.
    ...(ep.flavor === 'openrouter' && {
      provider: { require_parameters: true },
      usage: { include: true },
    }),
  });

  return {
    name: providerName(ep.flavor),
    model: ep.model,
    get structuredOutput() {
      return mode;
    },
    async complete(request: LlmRequest): Promise<LlmResponse> {
      const started = Date.now();
      for (let attempt = 0; ; attempt++) {
        const res = await postJson(ep, '/chat/completions', body(request), 'LLM');
        const { json, raw } = await readBody<ChatCompletion>(res);
        if (!res.ok || hasError(json)) {
          const status = errorStatus(res, json);
          const detail = errorDetail(json, raw);
          if (attempt < 3 && (status === 400 || status === 422)) {
            if (mode !== 'prompt' && rejectsResponseFormat(detail)) {
              mode = mode === 'json_schema' ? 'json_object' : 'prompt';
              continue;
            }
            if (sendTemperature && rejectsTemperature(detail)) {
              sendTemperature = false;
              continue;
            }
          }
          throw httpError('LLM', status, detail);
        }
        if (!json)
          throw new LlmError(`LLM provider returned HTTP ${res.status} without JSON`, true);

        const usage = readUsage(json.usage);
        const choice = json.choices?.[0];
        const text = stripJsonWrapping(choice?.message?.content ?? '');
        if (!choice || !text) throw new LlmError('LLM returned no content', true, usage);
        if (choice.finish_reason === 'length')
          throw new LlmError('LLM answer was cut off at the token limit', false, usage);
        return { text, model: json.model ?? ep.model, usage, latencyMs: Date.now() - started };
      }
    },
  };
}

interface StreamChunk {
  model?: string;
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: Usage | null;
  error?: string | { message?: string };
}

/**
 * Streaming free-text chat over server-sent events (`data: {…}` chunks ending with
 * `data: [DONE]`), as OpenAI, OpenRouter, Ollama and LM Studio send them. Usage arrives in the
 * final chunk (OpenRouter: `usage.include`; OpenAI and Ollama: `stream_options.include_usage`).
 * A mid-stream provider error is raised as LlmError.
 */
export function openAiCompatibleChat(options: OpenAiCompatibleOptions): ChatStreamer {
  const ep = endpoint(options);
  let sendTemperature = true;
  return {
    name: providerName(ep.flavor),
    model: ep.model,
    async stream(request: ChatRequest, onDelta: (text: string) => void): Promise<LlmResponse> {
      const started = Date.now();
      let res: Response;
      for (let attempt = 0; ; attempt++) {
        res = await postJson(
          ep,
          '/chat/completions',
          {
            model: ep.model,
            messages: [{ role: 'system', content: request.system }, ...request.messages],
            [ep.flavor === 'openai' ? 'max_completion_tokens' : 'max_tokens']: request.maxTokens,
            ...(sendTemperature && { temperature: 0.2 }),
            stream: true,
            ...(ep.flavor === 'openrouter' && { usage: { include: true } }),
            ...((ep.flavor === 'openai' || ep.flavor === 'ollama') && {
              stream_options: { include_usage: true },
            }),
          },
          'LLM',
          request.signal,
        );
        if (res.ok && res.body) break;
        const { json, raw } = await readBody(res);
        const detail = errorDetail(json, raw);
        if (attempt < 2 && res.status === 400 && sendTemperature && rejectsTemperature(detail)) {
          sendTemperature = false;
          continue;
        }
        throw httpError('LLM', res.status, detail);
      }

      let text = '';
      let model = ep.model;
      let finish: string | null = null;
      let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, costUsd: null };
      const decoder = new TextDecoder();
      let buffer = '';
      const handle = (line: string) => {
        if (!line.startsWith('data:')) return; // comments (": OPENROUTER PROCESSING") and blanks
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let chunk: StreamChunk;
        try {
          chunk = JSON.parse(data) as StreamChunk;
        } catch {
          return;
        }
        if (chunk.error)
          throw new LlmError(`LLM provider error: ${errorDetail(chunk)}`, true, usage, {
            kind: 'http',
          });
        if (chunk.model) model = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
        finish = chunk.choices?.[0]?.finish_reason ?? finish;
        if (chunk.usage) usage = readUsage(chunk.usage);
      };
      try {
        for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
          buffer += decoder.decode(part, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            handle(buffer.slice(0, nl).trimEnd());
            buffer = buffer.slice(nl + 1);
          }
        }
        handle(buffer.trim());
      } catch (error) {
        if (error instanceof LlmError) throw error;
        if (request.signal?.aborted)
          throw new LlmError('LLM request was cancelled', false, usage, { kind: 'cancelled' });
        throw new LlmError('LLM stream was interrupted', true, usage, { kind: 'network' });
      }
      if (!text) throw new LlmError('LLM returned no content', true, usage);
      if (finish === 'length') text += ' …';
      return { text, model, usage, latencyMs: Date.now() - started };
    },
  };
}
