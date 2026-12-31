import { LlmError, type LlmUsage } from './types';

/**
 * Which OpenAI-compatible server is on the other end. It decides only the small differences
 * between servers: OpenRouter-only body fields, OpenAI's `max_completion_tokens`, streaming
 * usage options and the default timeout.
 */
export type OpenAiFlavor = 'openrouter' | 'openai' | 'ollama' | 'lmstudio' | 'generic';

export interface OpenAiCompatibleOptions {
  /** API root including the version, e.g. `http://localhost:11434/v1`. */
  baseUrl: string;
  /** Optional: local servers (Ollama, LM Studio) need none. */
  apiKey?: string;
  model: string;
  flavor: OpenAiFlavor;
  /** Default: 300 s for local flavors (models load and run slowly), 120 s otherwise. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Extra request headers (e.g. a proxy's). */
  headers?: Record<string, string>;
}

const LOCAL_FLAVORS: ReadonlySet<OpenAiFlavor> = new Set(['ollama', 'lmstudio']);

export function defaultTimeoutMs(flavor: OpenAiFlavor): number {
  return LOCAL_FLAVORS.has(flavor) ? 300_000 : 120_000;
}

/** The provider name recorded in usage accounting. */
export function providerName(flavor: OpenAiFlavor): string {
  return flavor === 'generic' ? 'openai-compatible' : flavor;
}

export interface Endpoint {
  flavor: OpenAiFlavor;
  model: string;
  baseUrl: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  headers: Record<string, string>;
}

export function endpoint(options: OpenAiCompatibleOptions): Endpoint {
  return {
    flavor: options.flavor,
    model: options.model,
    baseUrl: options.baseUrl.replace(/\/+$/, ''),
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? defaultTimeoutMs(options.flavor),
    headers: {
      ...options.headers,
      ...(options.apiKey && { authorization: `Bearer ${options.apiKey}` }),
      'content-type': 'application/json',
    },
  };
}

/** Origin of a base URL without any credentials, safe for messages. */
export function safeOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return 'the configured base URL';
  }
}

/**
 * POST a JSON body. Network failures, timeouts and caller cancellation become LlmErrors of the
 * matching kind; the response is returned whatever its status.
 */
export async function postJson(
  ep: Endpoint,
  path: string,
  body: unknown,
  what: string,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(ep.timeoutMs);
  try {
    return await ep.fetchImpl(`${ep.baseUrl}${path}`, {
      method: 'POST',
      headers: ep.headers,
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted && !timeout.aborted)
      throw new LlmError(`${what} request was cancelled`, false, null, { kind: 'cancelled' });
    const timedOut = timeout.aborted || (error instanceof Error && error.name === 'TimeoutError');
    if (timedOut)
      throw new LlmError(
        `${what} request timed out after ${Math.round(ep.timeoutMs / 1000)}s`,
        true,
        null,
        { kind: 'timeout' },
      );
    throw new LlmError(
      `${what} request failed to send: could not reach ${safeOrigin(ep.baseUrl)}`,
      true,
      null,
      { kind: 'network' },
    );
  }
}

interface ErrorBody {
  error?: string | { message?: string; code?: number | string };
  message?: string;
}

/** Reads a response body as JSON; `raw` keeps the text for error messages when it is not. */
export async function readBody<T>(res: Response): Promise<{ json: T | null; raw: string }> {
  let raw = '';
  try {
    raw = await res.text();
  } catch {
    return { json: null, raw };
  }
  try {
    return { json: JSON.parse(raw) as T, raw };
  } catch {
    return { json: null, raw };
  }
}

/** An error message from any of the shapes servers use (OpenAI, Ollama, LM Studio, plain text). */
export function errorDetail(json: unknown, raw = ''): string {
  const body = (json ?? {}) as ErrorBody;
  const message =
    typeof body.error === 'string'
      ? body.error
      : (body.error?.message ?? body.message ?? (json ? '' : raw));
  return message.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** The status of an error answer: HTTP status, or the code of a 200 response carrying an error. */
export function errorStatus(res: Response, json: unknown): number {
  if (!res.ok) return res.status;
  const err = (json as ErrorBody | null)?.error;
  return (typeof err === 'object' && Number(err?.code)) || 502;
}

export function hasError(json: unknown): boolean {
  return Boolean((json as ErrorBody | null)?.error);
}

export function httpError(
  what: string,
  status: number,
  detail: string,
  usage: LlmUsage | null = null,
): LlmError {
  return new LlmError(
    `${what} provider error ${status}${detail ? `: ${detail}` : ''}`,
    status === 408 || status === 429 || status >= 500,
    usage,
    { status, kind: 'http' },
  );
}
