import {
  enqueueJob,
  githubInstallations,
  jobRuns,
  repositories,
  repositoryConfiguration,
  repositorySnapshots,
  syncDedupeKey,
} from '@app/db';
import type { Logger } from '@app/shared/node';
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  loadMonitoredRepository,
  remoteDefaultHead,
  type RepositoryAccessDeps,
} from '../processors/repository-access';

export interface PollOptions {
  /** How long a repository goes unchecked before it is polled again. */
  intervalMs: number;
  /** Repositories checked per round (oldest check first). */
  batchSize?: number;
  /** Limit polling to these repositories (tests). */
  only?: string[];
}

export interface PollResult {
  checked: number;
  queued: { repositoryId: string; head: string; jobId: string }[];
  failed: number;
}

/**
 * Polls GitHub for new commits on monitored repositories (`git ls-remote`, nothing is
 * downloaded). A head that differs from the newest snapshot queues a sync, unless one is already
 * queued or running. Covers repositories without webhooks (public demo repositories, local
 * development) and webhooks that were missed. Errors are recorded per repository and the round
 * continues.
 */
export async function pollRepositories(
  deps: RepositoryAccessDeps & { logger: Logger },
  { intervalMs, batchSize = 25, only }: PollOptions,
): Promise<PollResult> {
  const due = await deps.db
    .select({ id: repositories.id })
    .from(repositories)
    .innerJoin(repositoryConfiguration, eq(repositoryConfiguration.repositoryId, repositories.id))
    .innerJoin(githubInstallations, eq(githubInstallations.id, repositories.installationId))
    .where(
      and(
        eq(repositoryConfiguration.monitoringEnabled, true),
        eq(githubInstallations.status, 'active'),
        only ? inArray(repositories.id, only) : undefined,
        or(
          isNull(repositoryConfiguration.lastPolledAt),
          lt(
            repositoryConfiguration.lastPolledAt,
            sql`now() - make_interval(secs => ${intervalMs / 1000})`,
          ),
        ),
      ),
    )
    .orderBy(sql`${repositoryConfiguration.lastPolledAt} asc nulls first`, asc(repositories.id))
    .limit(batchSize);

  const result: PollResult = { checked: 0, queued: [], failed: 0 };
  for (const { id } of due) {
    let head: string | null = null;
    try {
      const repo = await loadMonitoredRepository(deps.db, id);
      head = await remoteDefaultHead(deps, repo);
      result.checked++;
      if (head) {
        const [latest] = await deps.db
          .select({ sha: repositorySnapshots.commitSha })
          .from(repositorySnapshots)
          .where(eq(repositorySnapshots.repositoryId, id))
          .orderBy(desc(repositorySnapshots.createdAt))
          .limit(1);
        const [active] = await deps.db
          .select({ id: jobRuns.id })
          .from(jobRuns)
          .where(
            and(
              eq(jobRuns.repositoryId, id),
              eq(jobRuns.kind, 'repo.sync'),
              inArray(jobRuns.status, ['pending', 'queued', 'running']),
            ),
          )
          .limit(1);
        if (latest?.sha !== head && !active) {
          const { job } = await enqueueJob(deps.db, {
            kind: 'repo.sync',
            projectId: repo.projectId,
            repositoryId: id,
            dedupeKey: syncDedupeKey(id),
            payload: { reason: 'poll', after: head },
          });
          result.queued.push({ repositoryId: id, head, jobId: job.id });
        }
      }
    } catch (err) {
      result.failed++;
      deps.logger.warn({ err, repositoryId: id }, 'polling a repository failed');
    }
    await deps.db
      .update(repositoryConfiguration)
      .set({ lastPolledAt: new Date(), ...(head && { lastRemoteSha: head }) })
      .where(eq(repositoryConfiguration.repositoryId, id));
  }
  return result;
}

/**
 * Runs polling rounds every `tickMs`. With several workers, `acquire` (a Redis lock) makes sure
 * only one of them polls in each round.
 */
export function startPoller(
  deps: RepositoryAccessDeps & { logger: Logger },
  options: PollOptions & { tickMs?: number; acquire?: () => Promise<boolean> },
) {
  const tickMs = options.tickMs ?? 60_000;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<unknown> = Promise.resolve();
  const tick = () => {
    current = (async () => {
      if (options.acquire && !(await options.acquire())) return;
      const r = await pollRepositories(deps, options);
      if (r.checked || r.failed)
        deps.logger.info(
          { checked: r.checked, queued: r.queued.length, failed: r.failed },
          'polled repositories for new commits',
        );
    })()
      .catch((err: unknown) => deps.logger.error({ err }, 'polling round failed'))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, tickMs);
      });
  };
  timer = setTimeout(tick, 5_000);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}
