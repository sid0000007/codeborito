import {
  apiErrorBodySchema,
  conversationDetailSchema,
  conversationListSchema,
  conversationSummarySchema,
  errorCodeFromHttpStatus,
  tutorDeltaSchema,
  tutorErrorEventSchema,
  tutorMessageSchema,
  type TutorMessageDto,
} from '@app/shared';
import { apiClient } from '@/lib/api';
import { ApiClientError, ClientErrorCode } from '@/lib/api-client';
import { readSse } from './sse';

export const tutorKeys = {
  conversations: (repositoryId: string) => ['repositories', repositoryId, 'conversations'] as const,
  conversation: (id: string) => ['conversations', id] as const,
};

export const TUTOR_MAX_QUESTION = 2000;

export type AskEvent =
  | { type: 'user'; message: TutorMessageDto }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: TutorMessageDto }
  | { type: 'error'; code: string; message: string };

/** fetch() for endpoints the JSON client cannot handle (204, event streams). */
async function send(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, credentials: 'include' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError({
      code: ClientErrorCode.NETWORK_ERROR,
      message: 'Could not reach the server. Check your connection and try again.',
      status: null,
      cause: error,
    });
  }
  if (response.ok) return response;
  const envelope = apiErrorBodySchema.safeParse(await response.json().catch(() => undefined));
  if (envelope.success) {
    const { code, message, details, requestId } = envelope.data.error;
    throw new ApiClientError({ code, message, details, requestId, status: response.status });
  }
  throw new ApiClientError({
    code: errorCodeFromHttpStatus(response.status),
    message:
      response.status >= 500
        ? `The API is not responding (HTTP ${response.status}). Is it running?`
        : `Request failed with HTTP ${response.status}.`,
    status: response.status,
  });
}

const invalidEvent = (event: string) =>
  new ApiClientError({
    code: ClientErrorCode.INVALID_RESPONSE,
    message: `The server sent an unexpected "${event}" event.`,
    status: 200,
  });

function parseEvent(event: string, data: string): AskEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    throw invalidEvent(event);
  }
  const parse = <T>(result: { success: true; data: T } | { success: false }) => {
    if (!result.success) throw invalidEvent(event);
    return result.data;
  };
  switch (event) {
    case 'user':
      return { type: 'user', message: parse(tutorMessageSchema.safeParse(json)) };
    case 'delta':
      return { type: 'delta', text: parse(tutorDeltaSchema.safeParse(json)).text };
    case 'done':
      return { type: 'done', message: parse(tutorMessageSchema.safeParse(json)) };
    case 'error':
      return { type: 'error', ...parse(tutorErrorEventSchema.safeParse(json)) };
    default:
      return null; // Unknown events are ignored so the server can add new ones.
  }
}

export const tutorApi = {
  conversations: (repositoryId: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/repositories/${repositoryId}/conversations`,
      conversationListSchema,
      signal ? { signal } : {},
    ),
  createConversation: (repositoryId: string, title?: string) =>
    apiClient.request(`/api/v1/repositories/${repositoryId}/conversations`, {
      method: 'POST',
      schema: conversationSummarySchema,
      body: title ? { title } : {},
    }),
  conversation: (id: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/conversations/${id}`,
      conversationDetailSchema,
      signal ? { signal } : {},
    ),
  deleteConversation: async (id: string) => {
    await send(`/api/v1/conversations/${id}`, { method: 'DELETE' });
  },
  /**
   * Asks a question and yields the answer's server-sent events. Errors before the stream starts
   * (404, 409, 400, 503) throw ApiClientError; an `error` event is yielded, not thrown.
   */
  async *ask(
    conversationId: string,
    content: string,
    signal: AbortSignal,
  ): AsyncGenerator<AskEvent> {
    const response = await send(`/api/v1/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: { accept: 'text/event-stream', 'content-type': 'application/json' },
      body: JSON.stringify({ content }),
      signal,
    });
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream'))
      throw invalidEvent('response');
    for await (const { event, data } of readSse(response.body)) {
      const parsed = parseEvent(event, data);
      if (parsed) yield parsed;
    }
  },
};
