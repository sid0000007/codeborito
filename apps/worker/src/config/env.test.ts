import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './env';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:5433/db',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadWorkerConfig LLM settings', () => {
  it('leaves the LLM off when the key is unset or empty', () => {
    expect(loadWorkerConfig(base).llm).toBeNull();
    expect(loadWorkerConfig({ ...base, OPENROUTER_API_KEY: '' }).llm).toBeNull();
  });

  it('defaults to a cheap DeepSeek model and a $1 daily budget', () => {
    expect(loadWorkerConfig({ ...base, OPENROUTER_API_KEY: 'sk-or-test' }).llm).toEqual({
      apiKey: 'sk-or-test',
      model: 'deepseek/deepseek-v4.1-flash',
      embeddingModel: 'openai/text-embedding-3-small',
      dailyBudgetUsd: 1,
      projectDailyBudgetUsd: 0.5,
    });
  });

  it('rejects a negative budget', () => {
    expect(() =>
      loadWorkerConfig({ ...base, OPENROUTER_API_KEY: 'k', LLM_DAILY_BUDGET_USD: '-1' }),
    ).toThrow(/LLM_DAILY_BUDGET_USD/);
  });
});

describe('polling settings', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5433/db',
    REDIS_URL: 'redis://localhost:6379',
  };
  it('polls every 10 minutes by default and can be turned off', () => {
    expect(loadWorkerConfig(base)).toMatchObject({ pollIntervalMs: 600_000, lectureRefreshMax: 5 });
    expect(loadWorkerConfig({ ...base, POLL_INTERVAL_MINUTES: '0' }).pollIntervalMs).toBe(0);
  });
});
