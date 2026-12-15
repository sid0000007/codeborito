import { apiErrorBodySchema, apiSuccessSchema, errorCodeFromHttpStatus } from '@app/shared';
import type { z } from 'zod';

/** Client-side error codes in addition to the server's ErrorCode values. */
export const ClientErrorCode = {
  NETWORK_ERROR: 'NETWORK_ERROR',
  INVALID_RESPONSE: 'INVALID_RESPONSE',
} as const;

export class ApiClientError extends Error {
  override readonly name = 'ApiClientError';
  readonly code: string;
  /** HTTP status, or null when the request never got a response. */
  readonly status: number | null;
  readonly requestId: string | undefined;
  readonly details: unknown;

  constructor(init: {
    code: string;
    message: string;
    status: number | null;
    requestId?: string | undefined;
    details?: unknown;
    cause?: unknown;
  }) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.code = init.code;
    this.status = init.status;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

export interface ApiClientOptions {
  /** '' for same-origin browser calls (proxied by Next), absolute URL on the server. */
  baseUrl: string;
  fetch?: typeof fetch;
}

export interface RequestOptions<S extends z.ZodType> {
  schema: S;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Non-2xx statuses whose body is still a success envelope (e.g. 503 from readiness). */
  acceptStatuses?: readonly number[];
}

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * Typed fetch wrapper for the API envelope. Every response is validated against the
 * shared Zod schema, so contract drift surfaces as INVALID_RESPONSE instead of undefined data.
 */
export function createApiClient({
  baseUrl,
  fetch: fetchImpl = globalThis.fetch,
}: ApiClientOptions) {
  async function request<S extends z.ZodType>(
    path: string,
    { schema, method = 'GET', body, signal, acceptStatuses = [] }: RequestOptions<S>,
  ): Promise<z.output<S>> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal ? { signal } : {}),
        credentials: 'include',
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiClientError({
        code: ClientErrorCode.NETWORK_ERROR,
        message: 'Could not reach the server. Check your connection and try again.',
        status: null,
        cause: error,
      });
    }

    const requestId = response.headers.get('x-request-id') ?? undefined;
    const json: unknown = await response.json().catch(() => undefined);

    if (response.ok || acceptStatuses.includes(response.status)) {
      const parsed = apiSuccessSchema(schema).safeParse(json);
      if (!parsed.success) {
        throw new ApiClientError({
          code: ClientErrorCode.INVALID_RESPONSE,
          message: 'The server returned an unexpected response.',
          status: response.status,
          requestId,
          details: parsed.error.issues,
        });
      }
      // Zod cannot prove a generic `data` key is required, so narrow explicitly.
      return (parsed.data as { data: z.output<S> }).data;
    }

    const envelope = apiErrorBodySchema.safeParse(json);
    if (envelope.success) {
      const { code, message, details, requestId: bodyRequestId } = envelope.data.error;
      throw new ApiClientError({
        code,
        message,
        details,
        status: response.status,
        requestId: bodyRequestId ?? requestId,
      });
    }

    // No envelope: typically the Next proxy reporting that the API process is not reachable.
    throw new ApiClientError({
      code: errorCodeFromHttpStatus(response.status),
      message:
        response.status >= 500
          ? `The API is not responding (HTTP ${response.status}). Is it running?`
          : `Request failed with HTTP ${response.status}.`,
      status: response.status,
      requestId,
    });
  }

  return {
    request,
    get: <S extends z.ZodType>(
      path: string,
      schema: S,
      options: Omit<RequestOptions<S>, 'schema' | 'method' | 'body'> = {},
    ) => request(path, { ...options, schema, method: 'GET' }),
  };
}
