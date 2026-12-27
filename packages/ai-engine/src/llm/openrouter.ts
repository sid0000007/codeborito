import {
  type ChatRequest,
  type ChatStreamer,
  LlmError,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
} from './types';

export interface OpenRouterOptions {
  apiKey: string;
  /** e.g. `deepseek/deepseek-v4.1-flash`. */
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ChatCompletion {
  model?: string;
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string; code?: number | string };
}

/**
 * OpenRouter's OpenAI-compatible chat completions API. Structured output is requested with a
 * strict JSON schema, and routing is limited to providers that honour it. No app-identifying
 * headers are sent.
 */
export function openRouterProvider(options: OpenRouterOptions): LlmProvider {
  const baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;

  return {
    name: 'openrouter',
    model: options.model,
    async complete(request: LlmRequest): Promise<LlmResponse> {
      const started = Date.now();
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            messages: [
              { role: 'system', content: request.system },
              { role: 'user', content: request.user },
            ],
            max_tokens: request.maxTokens,
            temperature: 0,
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: request.schema.name,
                strict: true,
                schema: request.schema.schema,
              },
            },
            provider: { require_parameters: true },
            usage: { include: true },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        throw new LlmError(timedOut ? 'LLM request timed out' : 'LLM request failed to send', true);
      }

      let body: ChatCompletion;
      try {
        body = (await res.json()) as ChatCompletion;
      } catch {
        throw new LlmError(
          `LLM provider returned HTTP ${res.status} without JSON`,
          res.status >= 500,
        );
      }
      if (!res.ok || body.error) {
        const status = res.ok ? Number(body.error?.code) || 502 : res.status;
        const detail = (body.error?.message ?? '').slice(0, 200);
        throw new LlmError(
          `LLM provider error ${status}${detail ? `: ${detail}` : ''}`,
          status === 408 || status === 429 || status >= 500,
        );
      }

      const usage = {
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
        costUsd: typeof body.usage?.cost === 'number' ? body.usage.cost : null,
      };
      const choice = body.choices?.[0];
      const text = choice?.message?.content;
      if (!text) throw new LlmError('LLM returned no content', true, usage);
      if (choice.finish_reason === 'length')
        throw new LlmError('LLM answer was cut off at the token limit', false, usage);
      return { text, model: body.model ?? options.model, usage, latencyMs: Date.now() - started };
    },
  };
}

interface StreamChunk {
  model?: string;
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string; code?: number | string };
}

/**
 * Streaming free-text chat over OpenRouter's server-sent events. Usage (and cost) arrives in
 * the final chunk. A mid-stream provider error is raised as LlmError.
 */
export function openRouterChat(options: OpenRouterOptions): ChatStreamer {
  const baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 90_000;
  return {
    name: 'openrouter',
    model: options.model,
    async stream(request: ChatRequest, onDelta: (text: string) => void): Promise<LlmResponse> {
      const started = Date.now();
      const signals = [AbortSignal.timeout(timeoutMs), ...(request.signal ? [request.signal] : [])];
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            messages: [{ role: 'system', content: request.system }, ...request.messages],
            max_tokens: request.maxTokens,
            temperature: 0.2,
            stream: true,
            usage: { include: true },
          }),
          signal: AbortSignal.any(signals),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        throw new LlmError(timedOut ? 'LLM request timed out' : 'LLM request failed to send', true);
      }
      if (!res.ok || !res.body) {
        let detail = '';
        try {
          detail = ((await res.json()) as StreamChunk).error?.message?.slice(0, 200) ?? '';
        } catch {
          // no JSON body
        }
        throw new LlmError(
          `LLM provider error ${res.status}${detail ? `: ${detail}` : ''}`,
          res.status === 408 || res.status === 429 || res.status >= 500,
        );
      }
      let text = '';
      let model = options.model;
      let finish: string | null = null;
      let usage = { inputTokens: 0, outputTokens: 0, costUsd: null as number | null };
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
          throw new LlmError(
            `LLM provider error: ${(chunk.error.message ?? '').slice(0, 200)}`,
            true,
            usage,
          );
        if (chunk.model) model = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
        finish = chunk.choices?.[0]?.finish_reason ?? finish;
        if (chunk.usage)
          usage = {
            inputTokens: chunk.usage.prompt_tokens ?? 0,
            outputTokens: chunk.usage.completion_tokens ?? 0,
            costUsd: typeof chunk.usage.cost === 'number' ? chunk.usage.cost : null,
          };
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
        throw new LlmError('LLM stream was interrupted', true, usage);
      }
      if (!text) throw new LlmError('LLM returned no content', true, usage);
      if (finish === 'length') text += ' …';
      return { text, model, usage, latencyMs: Date.now() - started };
    },
  };
}
