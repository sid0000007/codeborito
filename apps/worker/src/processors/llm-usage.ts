import { llmUsage, type Database } from '@app/db';
import { and, eq, gt, sql } from 'drizzle-orm';

/** USD spent on LLM and embedding calls in the last 24 hours, overall or for one project. */
export async function llmSpentLastDay(db: Database, projectId?: string): Promise<number> {
  const recent = gt(llmUsage.createdAt, sql`now() - interval '1 day'`);
  const [row] = await db
    .select({ usd: sql<string>`coalesce(sum(${llmUsage.costUsd}), 0)` })
    .from(llmUsage)
    .where(projectId ? and(recent, eq(llmUsage.projectId, projectId)) : recent);
  return Number(row?.usd ?? 0);
}

export interface LlmBudget {
  db: Database;
  /** Cap across all projects in a rolling 24 hours. */
  llmDailyBudgetUsd: number;
  /** Cap per project in a rolling 24 hours, so one learner cannot use everyone's budget. */
  llmProjectDailyBudgetUsd?: number;
}

/** True when either the global or the project's rolling 24-hour LLM budget is used up. */
export async function overLlmBudget(deps: LlmBudget, projectId: string): Promise<boolean> {
  if ((await llmSpentLastDay(deps.db)) >= deps.llmDailyBudgetUsd) return true;
  return (
    deps.llmProjectDailyBudgetUsd !== undefined &&
    (await llmSpentLastDay(deps.db, projectId)) >= deps.llmProjectDailyBudgetUsd
  );
}

export type UsageRow = typeof llmUsage.$inferInsert;

export async function recordUsage(db: Database, row: UsageRow): Promise<void> {
  await db.insert(llmUsage).values(row);
}
