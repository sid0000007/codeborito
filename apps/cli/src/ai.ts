import {
  type AiConfig,
  aiConfigFrom,
  type ChatStreamer,
  createAi,
  type EmbeddingProvider,
  type LlmProvider,
} from '@app/ai-engine';

export interface LocalAi {
  config: AiConfig | null;
  llm: LlmProvider | null;
  chat: ChatStreamer | null;
  embedder: EmbeddingProvider | null;
  /** Spending cap per rolling 24 hours (USD); only counts providers that report cost. */
  dailyBudgetUsd: number;
}

/** The learner's own AI, from CODEBORITO_AI_* (or OPENROUTER_API_KEY); null parts when unset. */
export function aiFromSettings(settings: Record<string, string | undefined>): LocalAi {
  const config = aiConfigFrom(settings);
  const budget = Number(settings.CODEBORITO_AI_DAILY_BUDGET_USD ?? settings.LLM_DAILY_BUDGET_USD);
  const dailyBudgetUsd = Number.isFinite(budget) && budget > 0 ? budget : 2;
  if (!config) return { config: null, llm: null, chat: null, embedder: null, dailyBudgetUsd };
  return { config, ...createAi(config), dailyBudgetUsd };
}

/** One line for the terminal and the panel: where code excerpts go. */
export function privacyNote(ai: LocalAi): string {
  if (!ai.config)
    return 'No AI configured: phases and code facts only. Set CODEBORITO_AI_PROVIDER (see `codeborito --help`).';
  return ai.config.local
    ? `AI: ${ai.config.label} on this machine. Your code never leaves it.`
    : `AI: ${ai.config.label}. Code excerpts are sent to this provider; nothing goes to codeborito.`;
}
