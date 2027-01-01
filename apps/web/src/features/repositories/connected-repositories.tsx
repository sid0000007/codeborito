'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FolderGit2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { Button, buttonClasses } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, jobKindLabel } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { errorText, isLocal, localizedMessage } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';

/** Monitored repositories with their latest sync/analysis job, updated live. */
export function ConnectedRepositories() {
  useJobEvents();
  const cache = useQueryClient();
  const mode = useLocalMode();
  const list = useQuery({
    queryKey: learningKeys.repositories,
    queryFn: ({ signal }) => learningApi.repositories(signal),
  });
  const sync = useMutation({
    mutationFn: learningApi.sync,
    onSuccess: () => cache.invalidateQueries({ queryKey: learningKeys.repositories }),
  });

  if (list.isPending) return <LoadingState label="Loading repositories" />;
  if (list.error)
    return (
      <ErrorState
        title="Repositories unavailable"
        message={errorText(list.error, mode)}
        onRetry={() => void list.refetch()}
      />
    );
  const monitored = list.data.filter((r) => r.monitoringEnabled);
  if (!monitored.length)
    return (
      <EmptyState
        icon={FolderGit2}
        title="No repositories are monitored"
        description="Select a repository below. Its first sync and analysis start automatically."
      />
    );
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white shadow-card">
        {monitored.map((repo) => (
          <li key={repo.id} className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50">
                <FolderGit2 className="size-5 text-brand-600" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/repositories/${repo.id}`}
                  className="block truncate text-[15px] font-semibold text-zinc-900 hover:text-brand-600"
                >
                  {repo.fullName}
                </Link>
                <p
                  className="truncate text-xs text-zinc-500"
                  title={
                    repo.lastCheckedAt
                      ? `${isLocal(mode) ? 'Checked' : 'Checked GitHub'} for new commits at ${new Date(repo.lastCheckedAt).toLocaleString()}`
                      : undefined
                  }
                >
                  {repo.latestSnapshot ? (
                    <>
                      Snapshot{' '}
                      <span className="font-mono text-brand-600">
                        {repo.latestSnapshot.commitSha.slice(0, 7)}
                      </span>
                    </>
                  ) : (
                    'Not synced yet'
                  )}
                  {repo.lastCheckedAt && ` · checked ${checkedAgo(repo.lastCheckedAt)}`}
                </p>
              </div>
              <div className="flex w-full items-center gap-2 sm:w-auto">
                {repo.latestJob && (
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-zinc-500 sm:flex-none">
                    {jobKindLabel(repo.latestJob.kind)} <JobStatusBadge job={repo.latestJob} />
                  </span>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  className="ml-auto h-10 sm:h-8"
                  disabled={sync.isPending}
                  onClick={() => sync.mutate(repo.id)}
                >
                  <RefreshCw aria-hidden />
                  Sync now
                </Button>
                <Link
                  href={`/repositories/${repo.id}`}
                  aria-label={`Open ${repo.fullName}`}
                  className={buttonClasses({ variant: 'ghost', size: 'icon' })}
                >
                  <ChevronRight aria-hidden />
                </Link>
              </div>
            </div>
            {repo.latestJob && <JobProgressBar job={repo.latestJob} />}
            {repo.latestJob?.status === 'failed' && repo.latestJob.error && (
              <p className="rounded-lg bg-red-50 p-2.5 text-sm text-red-700">
                {localizedMessage(repo.latestJob.error, mode)}
              </p>
            )}
          </li>
        ))}
      </ul>
      {sync.error && <ErrorState title="Sync not started" message={sync.error.message} />}
    </div>
  );
}

/** "just now", "5 min ago", "3 h ago": when the source was last asked for new commits. */
export function checkedAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
