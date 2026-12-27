/** Provider-independent chat completion with a JSON-schema constrained answer. */
export interface LlmRequest {
  /** What the call is for; recorded in usage accounting (e.g. `phase.adjudicate`). */
  purpose: string;
  system: string;
  user: string;
  /** JSON Schema the answer must follow; providers that support it enforce it server-side. */
  schema: { name: string; schema: Record<string, unknown> };
  maxTokens: number;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** Provider-reported cost in USD, when the provider reports one. */
  costUsd: number | null;
}

export interface LlmResponse {
  text: string;
  /** The model that actually answered (a router may substitute a variant). */
  model: string;
  usage: LlmUsage;
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

/** A provider call that failed. Messages never contain credentials or prompt text. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly usage: LlmUsage | null = null,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** A free-text chat turn (the tutor). */
export interface ChatRequest {
  purpose: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxTokens: number;
  /** Aborts the request (e.g. the learner disconnected). */
  signal?: AbortSignal;
}

/** A provider that streams free-text answers. `onDelta` receives text as it arrives. */
export interface ChatStreamer {
  readonly name: string;
  readonly model: string;
  stream(request: ChatRequest, onDelta: (text: string) => void): Promise<LlmResponse>;
}
