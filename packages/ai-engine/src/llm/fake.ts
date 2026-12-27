import type { ChatRequest, ChatStreamer, LlmProvider, LlmRequest, LlmResponse } from './types';

/**
 * A scripted provider for tests: each call takes the next answer (a string, an object to be
 * JSON-encoded, an Error to throw, or a function of the request returning one of those).
 * Requests are recorded for assertions.
 */
type FakeAnswer = string | object | Error;
export function fakeLlmProvider(answers: (FakeAnswer | ((request: LlmRequest) => FakeAnswer))[]) {
  const requests: LlmRequest[] = [];
  const provider: LlmProvider & { requests: LlmRequest[] } = {
    name: 'fake',
    model: 'fake-model',
    requests,
    async complete(request): Promise<LlmResponse> {
      requests.push(request);
      const scripted = answers.shift();
      if (scripted === undefined) throw new Error('fakeLlmProvider: no answer left');
      const next = typeof scripted === 'function' ? scripted(request) : scripted;
      if (next instanceof Error) throw next;
      return {
        text: typeof next === 'string' ? next : JSON.stringify(next),
        model: 'fake-model',
        usage: { inputTokens: 1000, outputTokens: 100, costUsd: 0.0001 },
        latencyMs: 1,
      };
    },
  };
  return provider;
}

/** A scripted streaming chat provider for tests: answers are streamed in small pieces. */
export function fakeChatStreamer(
  answers: (string | Error | ((request: ChatRequest) => string | Error))[],
) {
  const requests: ChatRequest[] = [];
  const streamer: ChatStreamer & { requests: ChatRequest[] } = {
    name: 'fake',
    model: 'fake-model',
    requests,
    async stream(request, onDelta): Promise<LlmResponse> {
      requests.push(request);
      const scripted = answers.shift();
      if (scripted === undefined) throw new Error('fakeChatStreamer: no answer left');
      const next = typeof scripted === 'function' ? scripted(request) : scripted;
      if (next instanceof Error) throw next;
      for (let i = 0; i < next.length; i += 7) onDelta(next.slice(i, i + 7));
      return {
        text: next,
        model: 'fake-model',
        usage: { inputTokens: 1500, outputTokens: 200, costUsd: 0.0002 },
        latencyMs: 1,
      };
    },
  };
  return streamer;
}
