import { openAiCompatibleChat, openAiCompatibleProvider } from './openai-compatible';
import type { ChatStreamer, LlmProvider } from './types';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export interface OpenRouterOptions {
  apiKey: string;
  /** e.g. `deepseek/deepseek-v4.1-flash`. */
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * OpenRouter preset of {@link openAiCompatibleProvider}: strict JSON-schema structured output,
 * routing limited to providers that honour it, cost reported. No app-identifying headers.
 */
export function openRouterProvider(options: OpenRouterOptions): LlmProvider {
  return openAiCompatibleProvider({
    ...options,
    baseUrl: options.baseUrl ?? OPENROUTER_BASE_URL,
    flavor: 'openrouter',
    timeoutMs: options.timeoutMs ?? 60_000,
  });
}

/** OpenRouter preset of {@link openAiCompatibleChat} (streaming tutor answers). */
export function openRouterChat(options: OpenRouterOptions): ChatStreamer {
  return openAiCompatibleChat({
    ...options,
    baseUrl: options.baseUrl ?? OPENROUTER_BASE_URL,
    flavor: 'openrouter',
    timeoutMs: options.timeoutMs ?? 90_000,
  });
}
